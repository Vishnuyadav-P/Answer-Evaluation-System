/**
 * POST /api/analyze — Analyze reference PDF to detect question count.
 *
 * Uses pdf-parse for direct text extraction (instant for digital PDFs).
 * Falls back to Gemini Vision for handwritten PDFs.
 *
 * No Python required — works on Vercel serverless.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { formidable } = require('formidable');

const { extractTextFromPDF } = require('../utils/ocr');
const { detectQuestionCount } = require('../utils/segmentation');
const { geminiAnalyzeQuestions } = require('../utils/gemini');



const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB

function parseForm(req) {
  return new Promise((resolve, reject) => {
    const uploadDir = path.join(os.tmpdir(), `analyze-${crypto.randomBytes(16).toString('hex')}`);
    fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
    const form = formidable({
      uploadDir,
      keepExtensions: true,
      maxFileSize: MAX_FILE_SIZE,
    });
    form.parse(req, (err, fields, files) => {
      if (err) return reject(err);
      resolve({ files, uploadDir });
    });
  });
}

async function handler(req, res) {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let uploadDir;
  try {
    const { files, uploadDir: dir } = await parseForm(req);
    uploadDir = dir;

    const refFile = files.referenceFile;
    const file = Array.isArray(refFile) ? refFile[0] : refFile;
    if (!file || !file.filepath) {
      return res.status(400).json({ error: 'No reference PDF provided.' });
    }

    // Validate PDF magic bytes
    const buf = fs.readFileSync(file.filepath).slice(0, 5);
    if (buf.toString('ascii') !== '%PDF-') {
      return res.status(400).json({ error: 'Uploaded file is not a valid PDF.' });
    }

    // Extract text from the PDF
    const ocrResult = await extractTextFromPDF(file.filepath);
    const fullText = ocrResult.full_text || '';

    // Detect question count
    let analysis = detectQuestionCount(fullText);

    // If regex/heuristic detection failed and we have text, try Gemini
    if (analysis.question_count === null && fullText.length >= 30) {
      try {
        const geminiResult = await geminiAnalyzeQuestions(fullText);
        if (geminiResult.question_count) {
          analysis = {
            ...analysis,
            question_count: geminiResult.question_count,
            questions: geminiResult.questions || [],
            method: 'gemini',
          };
        }
      } catch (err) {
        console.warn('[analyze] Gemini analysis failed:', err.message);
      }
    }

    res.json({
      ...analysis,
      total_pages: ocrResult.total_pages || 1,
    });
  } catch (err) {
    console.error('[analyze] Error:', err.message);
    res.status(500).json({ error: err.message || 'Analysis failed.' });
  } finally {
    if (uploadDir && fs.existsSync(uploadDir)) {
      fs.rmSync(uploadDir, { recursive: true, force: true });
    }
  }
}

module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
