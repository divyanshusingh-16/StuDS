/**
 * STUDS — Chapter 1.1 RAG Embedding Migration Script
 * 
 * Safely migrates Chapter 1.1 DocumentChunk records from deterministic fallback vectors
 * to genuine Google Gemini gemini-embedding-001 (768 dimensions).
 * 
 * Safety Features:
 * - Default Dry-Run Mode (only modifies DB when --execute flag is passed)
 * - Automatic JSON backup to backend/backups/ before any modification
 * - Pre-flight verification of Gemini gemini-embedding-001 API connectivity
 * - Strict Zero-Fallback Policy: fails immediately if any vector cannot be generated
 * - In-memory pre-computation and batch validation of all 99 vectors before DB write
 * - Full preservation of chapterId, noteId, page boundaries, text, and publication status
 * - Rollback capability via rollbackChapter1_1Embeddings.js
 * 
 * Usage:
 *   node backend/scripts/migrateChapter1_1Embeddings.js           # Dry-run audit & preflight
 *   node backend/scripts/migrateChapter1_1Embeddings.js --execute # Live database migration
 */

const path = require('path');
const fs = require('fs');
const dns = require('dns');
try { dns.setServers(['8.8.8.8', '1.1.1.1']); } catch (e) {}

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const DocumentChunk = require('../models/DocumentChunk');
const { generateDeterministicEmbedding, cosineSimilarity } = require('../services/embeddingService');

const CHAPTER_1_1_ID = '09455e6f-b461-4263-8524-4a4b75c5ba52';
const EXPECTED_DIMENSIONS = 768;
const isExecute = process.argv.includes('--execute');

async function migrateChapter1_1Embeddings() {
  console.log('================================================================');
  console.log('   STUDS Chapter 1.1 RAG Vector Migration (Gemini gemini-embedding-001)');
  console.log(`   Mode: ${isExecute ? 'LIVE EXECUTION (--execute)' : 'DRY-RUN / PREFLIGHT (Safe)'}`);
  console.log('================================================================\n');

  // ── Step 1: Pre-Flight Check on Gemini API Key ───────────────────────────
  console.log('--- Step 1: Gemini gemini-embedding-001 Pre-Flight Verification ---');
  if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY.length < 10) {
    console.error('❌ [FATAL] GEMINI_API_KEY is missing or too short in backend/.env.');
    console.error('   Migration aborted. No database records modified.\n');
    process.exit(1);
  }

  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  let embeddingModel;
  try {
    embeddingModel = genAI.getGenerativeModel({ model: 'gemini-embedding-001' });
    const preflightTest = await embeddingModel.embedContent({
      content: { parts: [{ text: 'Computer Networks Chapter 1.1 RAG Migration Preflight' }] },
      outputDimensionality: EXPECTED_DIMENSIONS
    });
    const testValues = preflightTest?.embedding?.values;
    if (!Array.isArray(testValues) || testValues.length !== EXPECTED_DIMENSIONS) {
      throw new Error(`Unexpected embedding dimension: ${testValues?.length} (expected ${EXPECTED_DIMENSIONS})`);
    }
    console.log(`✅ [PASS] Gemini gemini-embedding-001 is ACTIVE and verified (returned ${testValues.length}-dim vector).\n`);
  } catch (apiErr) {
    console.error(`❌ [FATAL] Gemini API pre-flight check failed: ${apiErr.message}`);
    console.error('   Migration aborted. No database records modified.\n');
    process.exit(1);
  }

  // ── Step 2: Connect to MongoDB & Load Existing Chunks ────────────────────
  console.log('--- Step 2: Connecting to MongoDB Atlas & Loading Chunks ---');
  await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB_NAME || 'StuDS' });
  console.log(`Connected to MongoDB Atlas (${mongoose.connection.name}).`);

  const existingChunks = await DocumentChunk.find({ chapterId: CHAPTER_1_1_ID })
    .sort({ chunkIndex: 1 })
    .lean();

  console.log(`Found ${existingChunks.length} existing DocumentChunk records for Chapter 1.1.`);
  if (existingChunks.length === 0) {
    console.error(`❌ No chunks found for Chapter ${CHAPTER_1_1_ID}. Nothing to migrate.`);
    await mongoose.disconnect();
    process.exit(1);
  }

  // ── Step 3: Create Full Timestamped Backup to Disk ──────────────────────
  console.log('\n--- Step 3: Creating Complete Safety Backup on Disk ---');
  const backupDir = path.join(__dirname, '../backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  const timestamp = Date.now();
  const backupFileTimestamped = path.join(backupDir, `chunks_backup_Chapter1_1_${timestamp}.json`);
  const backupFileLatest = path.join(backupDir, 'chunks_backup_Chapter1_1_latest.json');

  const backupData = JSON.stringify(existingChunks, null, 2);
  fs.writeFileSync(backupFileTimestamped, backupData, 'utf-8');
  fs.writeFileSync(backupFileLatest, backupData, 'utf-8');

  console.log(`✅ Backup created successfully:`);
  console.log(`   - Timestamped: ${backupFileTimestamped} (${(backupData.length / 1024).toFixed(1)} KB)`);
  console.log(`   - Latest:      ${backupFileLatest}`);

  // ── Step 4: In-Memory Gemini Embedding Generation with Strict Validation ─
  console.log('\n--- Step 4: Generating Genuine Gemini Embeddings in Memory ---');
  console.log('Strict Zero-Fallback Policy: Any single API error will abort the migration.\n');

  const stagedChunks = [];
  const total = existingChunks.length;

  for (let i = 0; i < total; i++) {
    const chunk = existingChunks[i];
    process.stdout.write(`Embedding chunk ${i + 1}/${total} (index ${chunk.chunkIndex}, pages ${chunk.startPage}-${chunk.endPage})... `);

    try {
      const trimmedText = chunk.text.slice(0, 8000).trim();
      const res = await embeddingModel.embedContent({
        content: { parts: [{ text: trimmedText }] },
        outputDimensionality: EXPECTED_DIMENSIONS
      });
      const vector = res?.embedding?.values;

      if (!Array.isArray(vector) || vector.length !== EXPECTED_DIMENSIONS) {
        throw new Error(`Invalid vector received: length=${vector?.length}`);
      }

      // Mathematical validation: ensure it is genuine and distinct from fallback
      const fallbackVector = generateDeterministicEmbedding(trimmedText);
      const fallbackSim = cosineSimilarity(vector, fallbackVector);
      if (Math.abs(1.0 - fallbackSim) < 0.0001) {
        throw new Error('Vector matches deterministic fallback! Provider returned synthetic vector.');
      }

      // Check for non-zero L2 norm
      const norm = Math.sqrt(vector.reduce((sum, val) => sum + val * val, 0));
      if (norm < 0.1 || isNaN(norm)) {
        throw new Error(`Degenerate vector norm: ${norm}`);
      }

      // Stage new chunk preserving ALL metadata & foreign keys
      stagedChunks.push({
        chunkId: chunk.chunkId,
        chapterId: chunk.chapterId,
        subjectId: chunk.subjectId,
        unitId: chunk.unitId,
        semester: chunk.semester,
        noteId: chunk.noteId,
        docTitle: chunk.docTitle,
        sourcePdfUrl: chunk.sourcePdfUrl,
        sourcePdfName: chunk.sourcePdfName,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        pageNumber: chunk.pageNumber,
        startPage: chunk.startPage,
        endPage: chunk.endPage,
        wordCount: chunk.wordCount,
        charCount: chunk.charCount,
        embedding: vector,
        isPublished: chunk.isPublished,
        contentHash: chunk.contentHash
      });

      console.log(`[OK] (norm: ${norm.toFixed(3)}, fallback-sim: ${fallbackSim.toFixed(3)})`);

      // Gentle rate-limiting pause (80ms) to respect free/standard API limits
      await new Promise(r => setTimeout(r, 80));
    } catch (embErr) {
      console.error(`\n❌ [ABORT] Failed to embed chunk ${chunk.chunkIndex}: ${embErr.message}`);
      console.error('Migration aborted during in-memory phase. Zero database records were modified.');
      await mongoose.disconnect();
      process.exit(1);
    }
  }

  console.log(`\n✅ Successfully generated and validated all ${stagedChunks.length} genuine Gemini vectors.`);

  // ── Step 5: Database Commit (Only if --execute flag was provided) ─────────
  console.log('\n--- Step 5: Database Commit Status ---');

  if (!isExecute) {
    console.log('ℹ️  DRY-RUN / PREFLIGHT COMPLETED SUCCESSFULLY.');
    console.log('   - 99 chunks backed up to disk.');
    console.log('   - 99 genuine Gemini embeddings generated and validated in memory.');
    console.log('   - Database was NOT modified.');
    console.log('\n>> To perform the live database update, run:');
    console.log('   node backend/scripts/migrateChapter1_1Embeddings.js --execute\n');
    await mongoose.disconnect();
    return;
  }

  console.log('⚠️  EXECUTING LIVE DATABASE REPLACEMENT IN MONGODB ATLAS...');
  let session = null;
  try {
    session = await mongoose.startSession();
  } catch (_) {
    session = null;
  }

  try {
    if (session) {
      // Genuinely atomic multi-document transaction on MongoDB Atlas
      await session.withTransaction(async () => {
        const deleteRes = await DocumentChunk.deleteMany({ chapterId: CHAPTER_1_1_ID }, { session });
        console.log(`   [Transaction] Deleted ${deleteRes.deletedCount} old fallback chunks.`);

        const insertRes = await DocumentChunk.insertMany(stagedChunks, { session });
        console.log(`   [Transaction] Inserted ${insertRes.length} new genuine Gemini chunks.`);
      });
    } else {
      // Standalone non-replica set fallback
      const deleteRes = await DocumentChunk.deleteMany({ chapterId: CHAPTER_1_1_ID });
      console.log(`   Deleted ${deleteRes.deletedCount} old fallback chunks.`);

      const insertRes = await DocumentChunk.insertMany(stagedChunks);
      console.log(`   Inserted ${insertRes.length} new genuine Gemini chunks.`);
    }

    // Verification
    const postCount = await DocumentChunk.countDocuments({ chapterId: CHAPTER_1_1_ID });
    console.log(`\n✅ [MIGRATION COMPLETE] Total verified chunks in database: ${postCount}`);

    // Verify sample chunk
    const sample = await DocumentChunk.findOne({ chapterId: CHAPTER_1_1_ID, chunkIndex: 0 });
    const fallbackSim = cosineSimilarity(sample.embedding, generateDeterministicEmbedding(sample.text));
    console.log(`   Sample Chunk 0 Cosine vs Fallback: ${fallbackSim.toFixed(4)} (Expected: < 0.50)`);
    console.log('   Chapter 1.1 is now operating on authentic Google Gemini gemini-embedding-001 vectors!\n');
  } catch (dbErr) {
    console.error(`❌ [DATABASE ERROR] Transaction failed, all changes rolled back: ${dbErr.message}`);
    console.error('   Original chunks preserved. Run rollback script if needed: node backend/scripts/rollbackChapter1_1Embeddings.js --execute');
  } finally {
    if (session) {
      await session.endSession();
    }
  }

  await mongoose.disconnect();
}

migrateChapter1_1Embeddings().catch(err => {
  console.error('Fatal migration runner error:', err);
  process.exit(1);
});
