const express = require('express');
const Subject = require('../models/Subject');
const Unit = require('../models/Unit');
const Content = require('../models/Content');
const { requireAuth } = require('../middleware/authMiddleware');

const router = express.Router();

// Enforce authentication on all student portal data routes
router.use(requireAuth);

router.get('/subjects/:semester', async (req, res) => {
  try {
    const semester = parseInt(req.params.semester, 10);
    const { course } = req.query;

    const filter = {
      semester,
      subjectCode: { $not: /^CONT_/i },
      subjectName: { $not: /^CONT_/i }
    };
    if (course) {
      // Use case-insensitive exact match to handle minor encoding/naming differences
      filter.course = { $regex: `^${course.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' };
    }
    if (semester === 5) {
      filter.subjectName = {
        ...filter.subjectName,
        $nin: ['Soft Skills-III', 'Soft Skills – III', 'Soft Skills - III']
      };
    }

    const subjects = await Subject.find(filter)
      .select('_id subjectName subjectCode semester department course specialization order')
      .sort({ order: 1, subjectName: 1 })
      .lean();

    // Clean subject names and deduplicate
    const seenNames = new Set();
    const cleanSubjects = [];

    for (const sub of subjects) {
      // Remove any leading code prefix like "CS501 - " or "CS501: " if present
      let cleanName = (sub.subjectName || '')
        .replace(/^[A-Z0-9_-]+\s*[-:]\s*/i, '')
        .trim();

      // Normalize hyphens for consistency
      cleanName = cleanName.replace(/\s*-\s*II/g, ' – II').replace(/\s*-\s*III/g, ' – III');

      if (/^CONT_/i.test(cleanName) || /^CONT_/i.test(sub.subjectCode)) {
        continue;
      }
      if (semester === 5 && /^Soft Skills/i.test(cleanName)) {
        continue;
      }

      // Deduplicate by clean name
      const normalizedKey = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (seenNames.has(normalizedKey)) {
        continue;
      }
      seenNames.add(normalizedKey);

      cleanSubjects.push({
        _id: sub._id,
        subjectName: cleanName,
        subjectCode: sub.subjectCode,
        semester: sub.semester,
        department: sub.department,
        course: sub.course,
        specialization: sub.specialization,
        order: sub.order || 0
      });
    }

    res.json(cleanSubjects);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/units/:subjectId', async (req, res) => {
  try {
    const { subjectId } = req.params;
    const units = await Unit.find({ subjectId })
      .sort({ unitNumber: 1 })
      .lean();
    res.json(units);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

function normalizeSearchText(str) {
  if (!str) return '';
  return str
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, '-')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function scoreSearchMatch(targetStr, query, tokens) {
  if (!targetStr) return 0;
  const targetNorm = normalizeSearchText(targetStr);
  if (!targetNorm) return 0;
  let score = 0;

  if (targetNorm === query) score += 1000;
  else if (targetNorm.startsWith(query)) score += 600;
  else if (targetNorm.includes(query)) score += 400;

  const targetWords = targetNorm.split(' ');
  let allTokensMatched = true;

  for (const token of tokens) {
    const tokenStem = token.replace(/s$/, '');
    let tokenMatched = false;
    for (const tw of targetWords) {
      const twStem = tw.replace(/s$/, '');
      if (tw === token) {
        score += 300;
        tokenMatched = true;
        break;
      } else if (twStem.length > 2 && twStem === tokenStem) {
        score += 280;
        tokenMatched = true;
        break;
      } else if (tw.startsWith(token)) {
        score += 200;
        tokenMatched = true;
        break;
      } else if (tw.includes(token)) {
        score += 80;
        tokenMatched = true;
        break;
      }
    }
    if (!tokenMatched) allTokensMatched = false;
  }

  if (tokens.length > 1 && allTokensMatched) {
    score += 400;
  }

  return score;
}

router.get('/search', async (req, res) => {
  try {
    const rawQuery = req.query.q;
    const currentSem = parseInt(req.query.semester, 10);
    if (!rawQuery || typeof rawQuery !== 'string' || rawQuery.trim().length < 2) {
      return res.json([]);
    }

    const normQ = normalizeSearchText(rawQuery);
    const tokens = normQ.split(' ').filter(Boolean);
    if (tokens.length === 0) return res.json([]);

    const subjects = await Subject.find({
      subjectCode: { $not: /^CONT_/i },
      subjectName: { $not: /^CONT_/i }
    }).lean();
    const units = await Unit.find({}).lean();
    const contents = await Content.find({}).lean();

    const results = [];
    const seen = new Set();

    // 1. Search Subjects
    for (const sub of subjects) {
      if (sub.semester === 5 && /^Soft Skills/i.test(sub.subjectName)) continue;
      const codeScore = scoreSearchMatch(sub.subjectCode, normQ, tokens) * 1.6;
      const nameScore = scoreSearchMatch(sub.subjectName, normQ, tokens) > 0
        ? scoreSearchMatch(sub.subjectName, normQ, tokens) + 60
        : 0;
      let score = Math.max(codeScore, nameScore);

      // Boost if in current semester
      if (currentSem && sub.semester === currentSem && score > 0) {
        score += 80;
      }

      if (score >= 80) {
        const key = `sub_${sub._id}`;
        if (!seen.has(key)) {
          seen.add(key);
          results.push({
            id: String(sub._id),
            type: 'subject',
            title: sub.subjectName,
            code: sub.subjectCode,
            parentContext: `Semester ${sub.semester} • ${sub.department || 'Course'}`,
            snippet: `${sub.course || ''} ${sub.specialization ? '• ' + sub.specialization : ''}`.trim(),
            score: Math.round(score),
            semester: sub.semester,
            subjectId: sub._id,
            unitId: null,
            chapterId: null
          });
        }
      }
    }

    const subMap = new Map();
    subjects.forEach(s => subMap.set(String(s._id), s));

    // 2. Search Units & Chapters
    for (const u of units) {
      const parentSub = subMap.get(String(u.subjectId));
      if (!parentSub) continue;

      let unitScore = scoreSearchMatch(u.unitName, normQ, tokens);
      if (currentSem && parentSub.semester === currentSem && unitScore > 0) {
        unitScore += 80;
      }
      if (unitScore >= 80) {
        const key = `unit_${u._id}`;
        if (!seen.has(key)) {
          seen.add(key);
          results.push({
            id: String(u._id),
            type: 'unit',
            title: `Unit ${u.unitNumber}: ${u.unitName}`,
            code: parentSub.subjectCode,
            parentContext: `${parentSub.subjectName} • Unit ${u.unitNumber}`,
            snippet: `${parentSub.subjectCode} • Semester ${parentSub.semester}`,
            score: Math.round(unitScore * 0.95),
            semester: parentSub.semester,
            subjectId: parentSub._id,
            unitId: u._id,
            chapterId: null
          });
        }
      }

      for (const ch of (u.chapters || [])) {
        const cleanChTitle = (ch.chapterName || '').replace(/^(\d+(\.\d+)*\s*[-–—:]*\s*)/, '');
        const chScore = Math.max(
          scoreSearchMatch(ch.chapterName, normQ, tokens),
          scoreSearchMatch(cleanChTitle, normQ, tokens)
        );
        const contextNorm = normalizeSearchText(`${parentSub.subjectName} ${u.unitName} ${ch.chapterName}`);
        let contextBonus = 0;
        if (tokens.length > 1 && tokens.every(t => contextNorm.includes(t))) {
          contextBonus = 200;
        }
        let totalScore = Math.max(chScore, (chScore > 0 ? chScore + contextBonus : 0));
        if (currentSem && parentSub.semester === currentSem && totalScore > 0) {
          totalScore += 80;
        }

        if (totalScore >= 80) {
          const key = `ch_${ch.chapterId}`;
          if (!seen.has(key)) {
            seen.add(key);
            results.push({
              id: ch.chapterId,
              type: 'chapter',
              title: ch.chapterName,
              code: parentSub.subjectCode,
              parentContext: `${parentSub.subjectName} • Unit ${u.unitNumber} ${u.unitName}`,
              snippet: `${parentSub.subjectName} (${parentSub.subjectCode}) • Unit ${u.unitNumber}`,
              score: Math.round(totalScore),
              semester: parentSub.semester,
              subjectId: parentSub._id,
              unitId: u._id,
              chapterId: ch.chapterId
            });
          }
        }
      }
    }

    // 3. Search Published Content & Notes
    for (const content of contents) {
      const publishedNotes = (content.notes || []).filter(n => n.status === 'published');
      for (const note of publishedNotes) {
        const noteScore = scoreSearchMatch(note.title, normQ, tokens);
        if (noteScore >= 80) {
          for (const u of units) {
            const ch = (u.chapters || []).find(c => c.chapterId === content.chapterId);
            if (ch) {
              const parentSub = subMap.get(String(u.subjectId));
              const key = `note_${note._id || note.title}`;
              if (!seen.has(key)) {
                seen.add(key);
                results.push({
                  id: String(note._id || content.chapterId),
                  type: 'resource',
                  title: note.title,
                  code: parentSub?.subjectCode || null,
                  parentContext: `${ch.chapterName} • Notes`,
                  snippet: `${parentSub?.subjectName || ''} • Academic Reference Notes`,
                  score: Math.round(noteScore * 0.85),
                  semester: parentSub?.semester || 5,
                  subjectId: parentSub?._id,
                  unitId: u._id,
                  chapterId: ch.chapterId
                });
              }
            }
          }
        }
      }
    }

    results.sort((a, b) => b.score - a.score);
    res.json(results.slice(0, 15));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

function normalizeMediaUrl(url, req) {
  if (!url || typeof url !== 'string') return url;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(url)) {
    const host = req.get('x-forwarded-host') || req.get('host');
    if (host && !host.includes('localhost') && !host.includes('127.0.0.1')) {
      const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
      const path = url.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/, '');
      return `${proto}://${host}${path}`;
    }
  }
  return url;
}

router.get('/content/:chapterId', async (req, res) => {
  try {
    const { chapterId } = req.params;
    const content = await Content.findOne({ chapterId }).lean();
    
    if (!content) {
      return res.status(404).json({ error: 'No study materials uploaded for this chapter yet.' });
    }

    // Only return published notes to students & dynamically normalize media URLs
    if (content.notes && Array.isArray(content.notes)) {
      content.notes = content.notes
        .filter(note => note.status === 'published')
        .map(note => ({
          ...note,
          fileUrl: normalizeMediaUrl(note.fileUrl, req),
          originalDocumentUrl: normalizeMediaUrl(note.originalDocumentUrl, req)
        }));
    }

    if (content.pastPapers && Array.isArray(content.pastPapers)) {
      content.pastPapers = content.pastPapers.map(pyq => ({
        ...pyq,
        fileUrl: normalizeMediaUrl(pyq.fileUrl, req)
      }));
    }

    // Only return published study resources to students
    if (content.studyResources && content.studyResources.status !== 'published') {
      delete content.studyResources;
    }

    // Requirement 8: NEVER expose correct answers or explanations before submission
    if (content.quizQuestions && Array.isArray(content.quizQuestions)) {
      content.quizQuestions = content.quizQuestions
        .filter(q => q.status === 'published')
        .map(q => ({
          _id: q._id,
          question: q.question,
          options: q.options
        }));
    }

    if (content.quizData && Array.isArray(content.quizData)) {
      content.quizData = content.quizData.map(q => ({
        question: q.question,
        options: q.options
      }));
    }

    // Critical Rule: Never expose draft or staging resources to students
    delete content.draftStudyResources;
    delete content.draftQuizQuestions;
    delete content.draftFullNotesMarkdown;
    delete content.extractedText;
    delete content.extractedChunks;
    delete content.processingError;
    delete content.shortfallNotice;
    
    res.json(content);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// SECURE CHAPTER QUIZ PRACTICE ENDPOINTS
// ==========================================

// GET /quiz/:chapterId/attempt — 5 distinct random questions without answers
router.get('/quiz/:chapterId/attempt', async (req, res) => {
  try {
    const { chapterId } = req.params;
    const content = await Content.findOne({ chapterId }).lean();

    if (!content) {
      return res.status(404).json({ error: 'Chapter content not found.' });
    }

    // Filter for approved/published questions
    let publishedQuestions = (content.quizQuestions || []).filter(q => q.status === 'published');
    
    // Fallback to quizData if quizQuestions not populated yet
    if (publishedQuestions.length === 0 && content.quizData && content.quizData.length > 0) {
      publishedQuestions = content.quizData.map((q, idx) => ({
        _id: `legacy_${idx}`,
        question: q.question,
        options: q.options,
        correctAnswer: q.correctAnswer,
        explanation: 'Standard chapter syllabus review question.'
      }));
    }

    if (publishedQuestions.length === 0) {
      return res.status(404).json({
        error: 'No published quiz questions available for this chapter yet.'
      });
    }

    // Requirement 7: Shuffle and randomly select exactly 5 distinct questions
    const pool = [...publishedQuestions];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    const selectedCount = Math.min(5, pool.length);
    const selected = pool.slice(0, selectedCount);

    const attemptId = `att_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

    // Requirement 8: Never leak correctAnswer or explanation in attempt
    const sanitizedQuestions = selected.map(q => ({
      _id: q._id ? q._id.toString() : q.question,
      question: q.question,
      options: q.options
    }));

    return res.json({
      success: true,
      attemptId,
      chapterId,
      totalAvailable: publishedQuestions.length,
      questionCount: sanitizedQuestions.length,
      questions: sanitizedQuestions
    });
  } catch (error) {
    console.error('[Quiz Attempt]', error.message);
    return res.status(500).json({ error: error.message });
  }
});

// POST /quiz/:chapterId/submit — Server-side score validation & explanation reveal
router.post('/quiz/:chapterId/submit', async (req, res) => {
  try {
    const { chapterId } = req.params;
    const { attemptId, answers } = req.body;

    if (!answers) {
      return res.status(400).json({ error: 'Answers payload is required.' });
    }

    const content = await Content.findOne({ chapterId }).lean();
    if (!content) {
      return res.status(404).json({ error: 'Chapter content not found.' });
    }

    // Combine published questions lookup dictionary (never grade against drafts)
    const allQuestions = (content.quizQuestions || []).filter(q => q.status === 'published');
    if (content.quizData) {
      content.quizData.forEach((q, idx) => {
        allQuestions.push({
          _id: `legacy_${idx}`,
          question: q.question,
          options: q.options,
          correctAnswer: q.correctAnswer,
          explanation: 'Standard syllabus question.'
        });
      });
    }

    // Normalize answers into an array
    let normalizedAnswers = [];
    if (Array.isArray(answers)) {
      normalizedAnswers = answers;
    } else if (typeof answers === 'object') {
      normalizedAnswers = Object.entries(answers).map(([questionId, selectedAnswer]) => ({
        questionId,
        selectedAnswer
      }));
    }

    let score = 0;
    const results = [];

    for (const ans of normalizedAnswers) {
      const qId = String(ans.questionId || ans.id || '');
      const selected = String(ans.selectedAnswer || '').trim();

      // Find question by _id or question text
      const questionDoc = allQuestions.find(q =>
        (q._id && q._id.toString() === qId) ||
        (q.question && q.question.trim().toLowerCase() === qId.toLowerCase())
      );

      if (!questionDoc) {
        results.push({
          questionId: qId,
          question: 'Question not found in database',
          selectedAnswer: selected,
          correctAnswer: null,
          isCorrect: false,
          explanation: 'This question could not be verified against the chapter question bank.'
        });
        continue;
      }

      const isCorrect = selected === String(questionDoc.correctAnswer).trim();
      if (isCorrect) score++;

      results.push({
        questionId: questionDoc._id ? questionDoc._id.toString() : qId,
        question: questionDoc.question,
        selectedAnswer: selected,
        correctAnswer: questionDoc.correctAnswer,
        isCorrect,
        explanation: questionDoc.explanation || `The correct answer is ${questionDoc.correctAnswer}.`
      });
    }

    const total = results.length;
    const percentage = total > 0 ? Math.round((score / total) * 100) : 0;

    return res.json({
      success: true,
      attemptId: attemptId || null,
      chapterId,
      score,
      total,
      percentage,
      results
    });
  } catch (error) {
    console.error('[Quiz Submit]', error.message);
    return res.status(500).json({ error: error.message });
  }
});

// ── Chapter-Aware RAG Doubt Solving Endpoints ──────────────────────────────
const rateLimit = require('express-rate-limit');
const doubtLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many doubt solving requests. Please wait a few minutes before asking more questions.' }
});

router.post('/doubt/ask', doubtLimiter, async (req, res) => {
  try {
    const { question, chapterId, history } = req.body;
    if (!question || typeof question !== 'string') {
      return res.status(400).json({ error: 'A valid question string is required.' });
    }
    if (!chapterId || typeof chapterId !== 'string') {
      return res.status(400).json({ error: 'A valid chapterId is required.' });
    }

    const cleanQuestion = question.trim();
    if (cleanQuestion.length < 3) {
      return res.status(400).json({ error: 'Question must be at least 3 characters long.' });
    }
    if (cleanQuestion.length > 1000) {
      return res.status(400).json({ error: 'Question exceeds maximum limit of 1000 characters.' });
    }

    const { answerStudentDoubt } = require('../services/ragService');
    const result = await answerStudentDoubt({
      question: cleanQuestion,
      chapterId,
      conversationHistory: Array.isArray(history) ? history.slice(-6) : [],
      userId: req.user?._id
    });

    if (result && Array.isArray(result.sources)) {
      result.sources = result.sources.map(s => ({
        ...s,
        sourcePdfUrl: normalizeMediaUrl(s.sourcePdfUrl, req)
      }));
    }

    return res.status(200).json({
      success: true,
      ...result
    });
  } catch (error) {
    console.error('[RAG Doubt Ask]', error.message);
    const status = error.message.includes('not found') ? 404 : 500;
    return res.status(status).json({ success: false, error: error.message });
  }
});

router.get('/doubt/status/:chapterId', async (req, res) => {
  try {
    const { chapterId } = req.params;
    const { getChapterRagStatus } = require('../services/ragService');
    const status = await getChapterRagStatus(chapterId);
    return res.status(200).json({ success: true, ...status });
  } catch (error) {
    console.error('[RAG Doubt Status]', error.message);
    return res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
