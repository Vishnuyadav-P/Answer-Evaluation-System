/**
 * OCR Module (Node.js) — PDF text extraction using pdf-parse + Gemini Vision.
 *
 * Pipeline:
 *   1. Try direct text extraction via pdf-parse (instant for digital PDFs)
 *   2. If text is too sparse (handwritten), fall back to Gemini Vision API
 *
 * No Python or native binaries required — works on Vercel serverless.
 */

const fs = require('fs');
const path = require('path');
const pdfParse = require('pdf-parse');
const { geminiOCR } = require('./gemini');

// Minimum character threshold — below this, PDF is likely handwritten/scanned
const MIN_DIRECT_TEXT = 50;

/**
 * Wrapper around pdf-parse that suppresses noisy TrueType font warnings.
 * pdf-parse's internal PDF.js emits "Warning: TT: undefined function: N"
 * for certain TrueType fonts — these are harmless and don't affect extraction.
 */
async function safePdfParse(buffer) {
  const originalWarn = console.warn;
  console.warn = (...args) => {
    const msg = typeof args[0] === 'string' ? args[0] : '';
    if (msg.includes('TT: undefined function')) return; // suppress TT font warnings
    originalWarn.apply(console, args);
  };
  try {
    return await pdfParse(buffer);
  } finally {
    console.warn = originalWarn;
  }
}

/**
 * Extract text from a PDF file.
 *
 * @param {string} filePath - absolute path to the PDF
 * @returns {Promise<object>} { file, total_pages, pages, full_text, method }
 */
async function extractTextFromPDF(filePath) {
  const buffer = fs.readFileSync(filePath);
  const fileName = path.basename(filePath);

  // ── Step 1: Try direct text extraction ──
  try {
    const parsed = await safePdfParse(buffer);
    const directText = (parsed.text || '').trim();

    if (directText.length >= MIN_DIRECT_TEXT) {
      // Split by page using form feed character or estimate from text
      const pageTexts = splitPagesFromText(directText, parsed.numpages || 1);
      const pages = pageTexts.map((text, i) => ({
        page: i + 1,
        full_text: text.trim(),
        confidence: 1.0,
        method: 'direct',
      }));

      return {
        file: fileName,
        total_pages: pages.length,
        pages,
        full_text: pages.map((p) => p.full_text).join(' '),
        method: 'direct',
      };
    }
  } catch (err) {
    console.warn('[ocr] Direct text extraction failed:', err.message);
  }

  // ── Step 2: Gemini Vision OCR (for handwritten/scanned PDFs) ──
  console.log('[ocr] Sparse text — using Gemini Vision OCR...');

  // Convert PDF pages to images for Gemini Vision
  const pageImages = await pdfToImages(buffer);
  const pages = [];

  for (let i = 0; i < pageImages.length; i++) {
    console.log(`[ocr] Processing page ${i + 1}/${pageImages.length}...`);
    try {
      const text = await geminiOCR(pageImages[i], 'image/png');
      const cleaned = fixOCR(text);
      pages.push({
        page: i + 1,
        full_text: cleaned,
        confidence: estimateConfidence(cleaned),
        method: 'gemini',
      });
    } catch (err) {
      console.error(`[ocr] Gemini OCR failed for page ${i + 1}:`, err.message);
      pages.push({
        page: i + 1,
        full_text: '',
        confidence: 0,
        method: 'gemini_failed',
      });
    }
  }

  return {
    file: fileName,
    total_pages: pages.length,
    pages,
    full_text: pages.map((p) => p.full_text).join(' '),
    method: 'gemini',
  };
}

/**
 * Convert PDF buffer to page images (PNG buffers).
 * Uses pdf-parse's render callback or a lightweight canvas approach.
 *
 * For Vercel, we send the raw PDF pages to Gemini as-is if image
 * extraction isn't possible. Gemini can handle PDF pages directly.
 */
async function pdfToImages(pdfBuffer) {
  // pdf2pic or canvas-based PDF renderers require native deps.
  // Instead, we'll split the PDF into per-page PDFs and send each to Gemini.
  // Gemini accepts PDF content directly in its multipart API.

  // For simplicity, we use the whole PDF buffer as a single "image"
  // and let Gemini process it. We split by asking Gemini to process
  // one page at a time using the page-aware API.
  //
  // Actually, the simpler approach: send the full PDF as inline data
  // and ask Gemini to extract text from all pages at once.
  return [pdfBuffer];
}

/**
 * Extract text from entire PDF using Gemini (sends PDF directly).
 * This is used for handwritten/scanned PDFs.
 *
 * @param {Buffer} pdfBuffer - raw PDF bytes
 * @returns {Promise<string>} extracted text
 */
async function geminiOCRFromPDF(pdfBuffer) {
  const { getModel } = require('./gemini');
  const model = getModel();

  const base64 = pdfBuffer.toString('base64');

  const result = await model.generateContent({
    contents: [{
      role: 'user',
      parts: [
        {
          text: 'You are an OCR engine. Extract every word of handwritten text from this scanned PDF exactly as written. Preserve line breaks and separate each page with "--- PAGE BREAK ---". Output only the extracted text, nothing else. No commentary, no markdown.',
        },
        {
          inlineData: { mimeType: 'application/pdf', data: base64 },
        },
      ],
    }],
    generationConfig: {
      temperature: 0.0,
      maxOutputTokens: 8192,
    },
  });

  return result.response.text().trim();
}

/**
 * Full OCR pipeline for handwritten PDFs — sends PDF directly to Gemini.
 * Returns the same structured output as extractTextFromPDF.
 */
async function extractTextFromPDFViaGemini(filePath) {
  const buffer = fs.readFileSync(filePath);
  const fileName = path.basename(filePath);

  const rawText = await geminiOCRFromPDF(buffer);

  // Split by page breaks if Gemini inserted them
  const pageTexts = rawText.split(/---\s*PAGE\s*BREAK\s*---/i).filter((t) => t.trim());
  const pages = pageTexts.map((text, i) => ({
    page: i + 1,
    full_text: fixOCR(text.trim()),
    confidence: estimateConfidence(text),
    method: 'gemini',
  }));

  if (!pages.length) {
    pages.push({ page: 1, full_text: fixOCR(rawText), confidence: estimateConfidence(rawText), method: 'gemini' });
  }

  return {
    file: fileName,
    total_pages: pages.length,
    pages,
    full_text: pages.map((p) => p.full_text).join(' '),
    method: 'gemini',
  };
}

/**
 * Smart text extraction: tries direct first, then Gemini for whole PDF.
 */
async function smartExtractText(filePath) {
  const buffer = fs.readFileSync(filePath);
  const fileName = path.basename(filePath);

  // Step 1: Try direct extraction
  try {
    const parsed = await safePdfParse(buffer);
    const directText = (parsed.text || '').trim();

    if (directText.length >= MIN_DIRECT_TEXT) {
      const pageTexts = splitPagesFromText(directText, parsed.numpages || 1);
      const pages = pageTexts.map((text, i) => ({
        page: i + 1,
        full_text: text.trim(),
        confidence: 1.0,
        method: 'direct',
      }));

      return {
        file: fileName,
        total_pages: pages.length,
        pages,
        full_text: pages.map((p) => p.full_text).join(' '),
        method: 'direct',
      };
    }
  } catch (err) {
    console.warn('[ocr] Direct extraction failed:', err.message);
  }

  // Step 2: Gemini OCR (send PDF directly)
  return extractTextFromPDFViaGemini(filePath);
}

// ── Helpers ──────────────────────────────────────────────────────────

/**
 * Split extracted text into approximate pages.
 * pdf-parse concatenates all pages; we use form-feed chars if present,
 * otherwise split evenly.
 */
function splitPagesFromText(text, numPages) {
  // Try form-feed split first
  if (text.includes('\f')) {
    const parts = text.split('\f').filter((t) => t.trim());
    if (parts.length >= numPages) return parts.slice(0, numPages);
  }

  if (numPages <= 1) return [text];

  // Split approximately evenly by paragraph
  const paragraphs = text.split('\n\n');
  const perPage = Math.ceil(paragraphs.length / numPages);
  const pages = [];
  for (let i = 0; i < numPages; i++) {
    const start = i * perPage;
    const end = Math.min(start + perPage, paragraphs.length);
    pages.push(paragraphs.slice(start, end).join('\n\n'));
  }
  return pages;
}

/**
 * Post-OCR text cleanup.
 */
function fixOCR(text) {
  if (!text) return '';
  return text
    // Fix common OCR char substitutions
    .replace(/(?<=[a-zA-Z])0(?=[a-zA-Z])/g, 'o')
    .replace(/(?<=[a-zA-Z])1(?=[a-zA-Z])/g, 'l')
    // Remove noise characters
    .replace(/[~`@#^*_\\|<>{}[\]]+/g, ' ')
    // Collapse whitespace
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Estimate OCR confidence based on English word ratio.
 */
function estimateConfidence(text) {
  if (!text || text.length < 10) return 0;
  const words = text.toLowerCase().match(/[a-z]{2,}/g) || [];
  if (!words.length) return 0;

  const commonWords = new Set([
    'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'it',
    'for', 'not', 'on', 'with', 'he', 'as', 'you', 'do', 'at', 'this',
    'but', 'his', 'by', 'from', 'they', 'we', 'say', 'her', 'she', 'or',
    'an', 'will', 'my', 'one', 'all', 'would', 'there', 'their', 'what',
    'so', 'up', 'out', 'if', 'about', 'who', 'get', 'which', 'go', 'me',
    'when', 'make', 'can', 'like', 'time', 'no', 'just', 'him', 'know',
    'take', 'people', 'into', 'year', 'your', 'good', 'some', 'could',
    'them', 'see', 'other', 'than', 'then', 'now', 'look', 'only', 'come',
    'its', 'over', 'think', 'also', 'back', 'after', 'use', 'two', 'how',
    'our', 'work', 'first', 'well', 'way', 'even', 'new', 'want', 'because',
    'any', 'these', 'give', 'day', 'most', 'us', 'is', 'are', 'was', 'were',
    'data', 'system', 'computer', 'technology', 'algorithm', 'machine',
    'learning', 'artificial', 'intelligence', 'network', 'model', 'process',
    'define', 'explain', 'describe', 'discuss', 'compare', 'evaluate', 'analyze',
  ]);

  const matched = words.filter((w) => commonWords.has(w)).length;
  const ratio = matched / words.length;
  return Math.round(Math.min(0.95, ratio + 0.15) * 100) / 100;
}

module.exports = {
  extractTextFromPDF: smartExtractText,
  fixOCR,
  estimateConfidence,
};
