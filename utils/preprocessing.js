/**
 * Text preprocessing utilities for the evaluation pipeline.
 * Handles text normalization, cleaning, and preparation for scoring.
 */

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
  'should', 'may', 'might', 'shall', 'can', 'need', 'dare', 'ought',
  'used', 'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from',
  'as', 'into', 'through', 'during', 'before', 'after', 'above', 'below',
  'between', 'out', 'off', 'over', 'under', 'again', 'further', 'then',
  'once', 'here', 'there', 'when', 'where', 'why', 'how', 'all', 'both',
  'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor',
  'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 'just',
  'because', 'but', 'and', 'or', 'if', 'while', 'about', 'up', 'it',
  'its', 'this', 'that', 'these', 'those', 'i', 'me', 'my', 'we', 'our',
  'you', 'your', 'he', 'him', 'his', 'she', 'her', 'they', 'them', 'their',
  'what', 'which', 'who', 'whom',
]);

/**
 * Normalize and clean text input.
 */
function normalizeText(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')   // remove punctuation
    .replace(/\s+/g, ' ')       // collapse whitespace
    .trim();
}

/**
 * Remove stop words from text.
 */
function removeStopWords(text) {
  return text
    .split(' ')
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .join(' ');
}

/**
 * Simple stemmer — strips common English suffixes.
 */
function simpleStem(word) {
  const suffixes = ['ing', 'tion', 'sion', 'ment', 'ness', 'able', 'ible', 'ful', 'less', 'ous', 'ive', 'ly', 'ed', 'er', 'est', 'es', 's'];
  for (const suffix of suffixes) {
    if (word.length > suffix.length + 3 && word.endsWith(suffix)) {
      return word.slice(0, -suffix.length);
    }
  }
  return word;
}

/**
 * Full preprocessing pipeline: normalize → remove stopwords → stem.
 */
function preprocessText(text) {
  const normalized = normalizeText(text);
  const filtered = removeStopWords(normalized);
  return filtered
    .split(' ')
    .map(simpleStem)
    .filter(Boolean)
    .join(' ');
}

/**
 * Compute TF-IDF-like keyword scores for a single document.
 */
function extractKeywords(text, topN = 10) {
  const processed = normalizeText(text);
  const words = processed.split(' ').filter((w) => w.length > 2 && !STOP_WORDS.has(w));

  const freq = {};
  for (const word of words) {
    freq[word] = (freq[word] || 0) + 1;
  }

  return Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([word, count]) => ({ word, count, weight: count / words.length }));
}

/**
 * Validate that a file buffer is a PDF.
 */
function isValidPdf(buffer) {
  if (!buffer || buffer.length < 5) return false;
  const header = buffer.slice(0, 5).toString('ascii');
  return header === '%PDF-';
}

module.exports = {
  normalizeText,
  extractKeywords,
  isValidPdf,
};
