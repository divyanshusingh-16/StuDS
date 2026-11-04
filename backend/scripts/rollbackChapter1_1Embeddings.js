/**
 * STUDS — Chapter 1.1 RAG Embedding Rollback Script
 * 
 * Safely restores Chapter 1.1 DocumentChunk records from the latest JSON backup.
 * 
 * Usage:
 *   node backend/scripts/rollbackChapter1_1Embeddings.js           # Audit / Pre-flight check
 *   node backend/scripts/rollbackChapter1_1Embeddings.js --execute # Live rollback to MongoDB
 */

const path = require('path');
const fs = require('fs');
const dns = require('dns');
try { dns.setServers(['8.8.8.8', '1.1.1.1']); } catch (e) {}

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const DocumentChunk = require('../models/DocumentChunk');

const CHAPTER_1_1_ID = '09455e6f-b461-4263-8524-4a4b75c5ba52';
const isExecute = process.argv.includes('--execute');

async function rollbackChapter1_1Embeddings() {
  console.log('================================================================');
  console.log('       STUDS Chapter 1.1 RAG Vector Rollback Utility');
  console.log(`       Mode: ${isExecute ? 'LIVE ROLLBACK (--execute)' : 'AUDIT / DRY-RUN'}`);
  console.log('================================================================\n');

  const backupFile = path.join(__dirname, '../backups/chunks_backup_Chapter1_1_latest.json');
  if (!fs.existsSync(backupFile)) {
    console.error(`❌ [ERROR] Backup file not found at: ${backupFile}`);
    console.error('   Cannot perform rollback without a valid backup file.');
    process.exit(1);
  }

  const rawData = fs.readFileSync(backupFile, 'utf-8');
  let chunksBackup;
  try {
    chunksBackup = JSON.parse(rawData);
    if (!Array.isArray(chunksBackup) || chunksBackup.length === 0) {
      throw new Error('Backup file contains invalid or empty chunk array.');
    }
  } catch (parseErr) {
    console.error(`❌ [ERROR] Failed to parse backup file: ${parseErr.message}`);
    process.exit(1);
  }

  console.log(`✅ Loaded backup file: ${backupFile}`);
  console.log(`   Found ${chunksBackup.length} chunks ready for restoration.`);

  // Isolation verification: ensure backup belongs strictly to target chapter
  const foreignChapterChunks = chunksBackup.filter(c => c.chapterId !== CHAPTER_1_1_ID);
  if (foreignChapterChunks.length > 0) {
    console.error(`❌ [SAFETY VIOLATION] Backup contains ${foreignChapterChunks.length} chunks for a different chapterId! Rollback aborted.`);
    process.exit(1);
  }

  if (!isExecute) {
    console.log('\nℹ️  AUDIT / DRY-RUN COMPLETE. Database was NOT modified.');
    console.log('   To restore these chunks to MongoDB Atlas, run:');
    console.log('   node backend/scripts/rollbackChapter1_1Embeddings.js --execute\n');
    return;
  }

  console.log('\nConnecting to MongoDB Atlas...');
  await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB_NAME || 'StuDS' });

  console.log('Restoring backed-up chunks to MongoDB with transaction protection...');
  let session = null;
  try {
    session = await mongoose.startSession();
  } catch (_) {
    session = null;
  }

  try {
    const sanitizedChunks = chunksBackup.map(c => {
      const { _id, __v, ...rest } = c;
      return rest;
    });

    if (session) {
      await session.withTransaction(async () => {
        const deleteRes = await DocumentChunk.deleteMany({ chapterId: CHAPTER_1_1_ID }, { session });
        console.log(`   [Transaction] Deleted ${deleteRes.deletedCount} existing chunks.`);

        const insertRes = await DocumentChunk.insertMany(sanitizedChunks, { session });
        console.log(`   [Transaction] Restored ${insertRes.length} original chunks from backup.`);
      });
    } else {
      const deleteRes = await DocumentChunk.deleteMany({ chapterId: CHAPTER_1_1_ID });
      console.log(`   Deleted ${deleteRes.deletedCount} existing chunks.`);

      const insertRes = await DocumentChunk.insertMany(sanitizedChunks);
      console.log(`   Restored ${insertRes.length} original chunks from backup.`);
    }

    const count = await DocumentChunk.countDocuments({ chapterId: CHAPTER_1_1_ID });
    console.log(`✅ [ROLLBACK COMPLETE] Total verified chunks in database: ${count}\n`);
  } catch (dbErr) {
    console.error(`❌ [DATABASE ERROR] Rollback transaction failed: ${dbErr.message}`);
  } finally {
    if (session) {
      await session.endSession();
    }
  }

  await mongoose.disconnect();
}

rollbackChapter1_1Embeddings().catch(err => {
  console.error('Fatal rollback error:', err);
  process.exit(1);
});
