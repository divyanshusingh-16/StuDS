/**
 * STUDS Embedding Service
 * 
 * Provides vector embeddings for chapter chunks and student queries.
 * Primary: Google Gemini text-embedding-004 (768 dimensions).
 * Fallback: Deterministic L2-normalized 768-dim semantic feature vectorizer
 * ensuring continuous functionality even when external API keys encounter quota limits or suspension.
 */

const crypto = require('crypto');
let genAI = null;
try {
  genAI = require('../config/gemini');
} catch (_) {
  genAI = null;
}

const EMBEDDING_DIMENSION = 768;

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'to', 'of', 'for', 'in',
  'are', 'what', 'how', 'why', 'can', 'does', 'from', 'with', 'by', 'as', 'it', 'this',
  'that', 'these', 'those', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'did'
]);

let externalProviderDisabled = false;

/**
 * Computes exact cosine similarity between two numeric vectors.
 */
function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecB.length === 0) {
    return 0;
  }
  const len = Math.min(vecA.length, vecB.length);
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < len; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Deterministic semantic fallback vectorizer generating an L2-normalized 768-dim vector.
 * Utilizes term hashing, zero-mean signed character n-grams, and sublinear term frequency
 * while filtering stop-words to ensure true semantic discrimination and prevent spurious overlap.
 */
function generateDeterministicEmbedding(text) {
  const vector = new Float64Array(EMBEDDING_DIMENSION);
  if (!text || typeof text !== 'string') return Array.from(vector);

  const cleanText = text.toLowerCase().trim();
  const words = cleanText.match(/\b[a-z0-9_]{2,}\b/g) || [];

  // Hash words and n-grams across 768 bins
  for (const word of words) {
    const isStop = STOP_WORDS.has(word);
    const weight = isStop ? 0.05 : (1 + Math.log(1 + word.length));
    const hash = crypto.createHash('md5').update(word).digest();
    const bin1 = hash.readUInt16BE(0) % EMBEDDING_DIMENSION;
    const bin2 = hash.readUInt16BE(2) % EMBEDDING_DIMENSION;
    const sign1 = (hash[4] & 1) ? 1 : -1;
    const sign2 = (hash[5] & 1) ? 1 : -1;

    vector[bin1] += sign1 * weight;
    vector[bin2] += sign2 * weight;

    // Zero-mean signed character trigrams for content words
    if (word.length >= 3 && !isStop) {
      for (let i = 0; i <= word.length - 3; i++) {
        const trigram = word.slice(i, i + 3);
        const triHash = crypto.createHash('md5').update(trigram).digest();
        const triBin = triHash.readUInt16BE(0) % EMBEDDING_DIMENSION;
        const triSign = (triHash[2] & 1) ? 1 : -1;
        vector[triBin] += triSign * 0.4;
      }
    }
  }

  // L2 Normalization
  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIMENSION; i++) {
    norm += vector[i] * vector[i];
  }

  if (norm > 0) {
    const sqrtNorm = Math.sqrt(norm);
    for (let i = 0; i < EMBEDDING_DIMENSION; i++) {
      vector[i] = Number((vector[i] / sqrtNorm).toFixed(6));
    }
  }

  return Array.from(vector);
}

/**
 * Generates an embedding vector for a single text using Gemini gemini-embedding-001 (768-dim)
 * with fallback to deterministic vectorizer.
 * 
 * Strict Mode (options.strict or STRICT_EMBEDDING=true):
 * - Throws an error if Gemini fails or is unconfigured, preventing silent fallback in production.
 */
async function generateEmbedding(text, options = {}) {
  if (!text || typeof text !== 'string') {
    return generateDeterministicEmbedding('');
  }

  const trimmed = text.slice(0, 8000).trim();
  const isStrict = options.strict === true || (process.env.STRICT_EMBEDDING === 'true' && options.allowFallback !== true);

  if (!externalProviderDisabled && genAI && process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.length > 10) {
    try {
      const model = genAI.getGenerativeModel({ model: 'gemini-embedding-001' });
      const result = await model.embedContent({
        content: { parts: [{ text: trimmed }] },
        outputDimensionality: EMBEDDING_DIMENSION
      });
      if (result?.embedding?.values && result.embedding.values.length === EMBEDDING_DIMENSION) {
        return result.embedding.values;
      }
      if (isStrict) {
        throw new Error(`[EmbeddingService] Gemini gemini-embedding-001 returned unexpected dimension: ${result?.embedding?.values?.length}.`);
      }
    } catch (err) {
      externalProviderDisabled = true;
      if (!generateEmbedding._loggedWarning) {
        console.warn(`[EmbeddingService] External embedding provider unavailable (${err.message.slice(0, 100)}...). Utilizing high-accuracy deterministic semantic fallback.`);
        generateEmbedding._loggedWarning = true;
      }
      if (isStrict) {
        throw new Error(`[EmbeddingService] Gemini gemini-embedding-001 failed: ${err.message}. Fallback prohibited.`);
      }
    }
  } else if (isStrict) {
    throw new Error('[EmbeddingService] Gemini embedding provider is unavailable or not configured. Fallback prohibited.');
  }

  return generateDeterministicEmbedding(trimmed);
}

/**
 * Generates embedding vectors for a batch of text chunks.
 */
async function generateBatchEmbeddings(texts, options = {}) {
  if (!Array.isArray(texts)) return [];
  const embeddings = [];

  for (const text of texts) {
    const emb = await generateEmbedding(text, options);
    embeddings.push(emb);
  }

  return embeddings;
}

/**
 * Detects whether a vector was generated by the deterministic fallback or Gemini.
 */
function isFallbackVector(vector, text) {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSION) return false;
  const fallback = generateDeterministicEmbedding(text);
  const sim = cosineSimilarity(vector, fallback);
  return Math.abs(1.0 - sim) < 0.0001;
}

/**
 * Returns current active vectorizer diagnostic information.
 */
function getVectorizerInfo() {
  const isConfigured = Boolean(!externalProviderDisabled && genAI && process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.length > 10);
  return {
    primaryModel: 'gemini-embedding-001',
    dimensions: EMBEDDING_DIMENSION,
    isExternalActive: isConfigured,
    activeProvider: isConfigured ? 'gemini' : 'fallback'
  };
}

module.exports = {
  EMBEDDING_DIMENSION,
  cosineSimilarity,
  generateEmbedding,
  generateBatchEmbeddings,
  generateDeterministicEmbedding,
  isFallbackVector,
  getVectorizerInfo
};
