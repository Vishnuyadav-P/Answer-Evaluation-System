/**
 * POST /api/evaluate — Serverless function (works on Vercel + local dev)
 *
 * Accepts multipart form data:
 *   - studentFiles        : one or more student answer PDFs
 *   - referenceFile       : single reference answer PDF
 *   - evalType            : 'liberal' | 'normal' | 'strict'
 *   - maxMarksPerQuestion : number (default 10)
 *   - questionCount       : number (optional)
 *
 * Uses Server-Sent Events (SSE) so the browser receives live progress
 * updates while processing, eliminating timeout issues.
 *
 * All ML processing happens in Node.js via Gemini API — no Python required.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { formidable } = require('formidable');

const { isValidPdf } = require('../utils/preprocessing');
const { computeAllScores, computeAnalytics, computeValidationMetrics } = require('../utils/scoring');
const { evaluateOne, evaluateBatch } = require('../utils/evaluation');



const EVAL_TIMEOUT_MS = 5 * 60 * 1000; // 5 min hard cap
const MAX_FILE_SIZE = 20 * 1024 * 1024;  // 20 MB per file

// ── Multipart parser ──────────────────────────────────────────────────

function parseForm(req) {
  return new Promise((resolve, reject) => {
    const uploadDir = path.join(os.tmpdir(), `eval-${crypto.randomBytes(16).toString('hex')}`);
    fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
    const form = formidable({
      uploadDir,
      keepExtensions: true,
      maxFileSize: MAX_FILE_SIZE,
      multiples: true,
    });
    form.parse(req, (err, fields, files) => {
      if (err) return reject(err);
      resolve({ fields, files, uploadDir });
    });
  });
}

// ── File normaliser ───────────────────────────────────────────────────

function normalizeFiles(field) {
  if (!field) return [];
  if (Array.isArray(field)) return field.flat();
  if (field.filepath) return [field];
  return Object.values(field).flat();
}

// ── Field normaliser ──────────────────────────────────────────────────

function getField(fields, name, defaultVal) {
  const val = fields[name];
  if (val == null) return defaultVal;
  if (Array.isArray(val)) return val[0] || defaultVal;
  return val || defaultVal;
}

// ── SSE helpers ───────────────────────────────────────────────────────

function sseWrite(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

// ── Handler ───────────────────────────────────────────────────────────

async function handler(req, res) {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  // Terminate the SSE connection if processing exceeds hard cap
  res.setTimeout(EVAL_TIMEOUT_MS + 60_000);

  let uploadDir;
  try {
    sseWrite(res, 'progress', { step: 'upload', pct: 5, message: 'Receiving files…' });

    const { fields, files, uploadDir: dir } = await parseForm(req);
    uploadDir = dir;

    // Parse evaluation settings from form fields
    const evalType = getField(fields, 'evalType', 'normal');
    const maxMarksPerQuestion = parseInt(getField(fields, 'maxMarksPerQuestion', '10'), 10) || 10;

    const studentFiles = normalizeFiles(files.studentFiles);
    const referenceFiles = normalizeFiles(files.referenceFile);

    if (!studentFiles.length) {
      sseWrite(res, 'error', { error: 'At least one student PDF is required.' });
      return res.end();
    }
    if (!referenceFiles.length) {
      sseWrite(res, 'error', { error: 'A reference answer PDF is required.' });
      return res.end();
    }

    // Validate PDFs (check magic bytes)
    for (const f of [...studentFiles, ...referenceFiles]) {
      const buf = fs.readFileSync(f.filepath).slice(0, 5);
      if (buf.toString('ascii') !== '%PDF-') {
        sseWrite(res, 'error', { error: 'One or more uploaded files are not valid PDFs.' });
        return res.end();
      }
    }

    sseWrite(res, 'progress', { step: 'ocr', pct: 15, message: `Processing ${studentFiles.length} student file(s)…` });

    const referencePath = referenceFiles[0].filepath;
    const studentPaths = studentFiles.map((f) => f.filepath);

    // Map temp filenames back to original PDF names
    const nameMap = {};
    for (const f of studentFiles) {
      const tempName = path.basename(f.filepath);
      nameMap[tempName] = (f.originalFilename || f.newFilename || tempName).replace(/\.pdf$/i, '');
    }

    const ping = setInterval(() => sseWrite(res, 'ping', { ts: Date.now() }), 10_000);

    sseWrite(res, 'progress', { step: 'ml', pct: 30, message: `Running AI evaluation (${evalType} mode)…` });

    // Run evaluation using Node.js + Gemini API (no Python!)
    let evalResults;
    if (studentPaths.length === 1) {
      const result = await evaluateOne(studentPaths[0], referencePath, {
        evalType,
        maxMarks: maxMarksPerQuestion,
      });
      evalResults = [result];
    } else {
      evalResults = await evaluateBatch(studentPaths, referencePath, {
        evalType,
        maxMarks: maxMarksPerQuestion,
        onProgress: (step, pct, msg) => {
          sseWrite(res, 'progress', { step, pct: 30 + Math.round(pct * 0.55), message: msg });
        },
      });
    }

    clearInterval(ping);
    sseWrite(res, 'progress', { step: 'scoring', pct: 85, message: 'Computing scores…' });

    const enriched = evalResults.map((result) => {
      if (result.error) return result;

      const scored = computeAllScores(
        (result.questions || []).map((q) => ({
          questionNumber: q.question_number,
          studentAnswer: q.student_answer,
          referenceAnswer: q.reference_answer,
          semanticSimilarity: q.semantic_similarity,
          confidence: q.confidence,
          needsReview: q.needs_review,
          feedback: q.feedback || '',
        })),
        maxMarksPerQuestion
      );

      const analytics = computeAnalytics(scored, maxMarksPerQuestion);

      const originalName = nameMap[result.student_file] || result.student_file.replace(/\.pdf$/i, '');

      return {
        studentFile: originalName,
        referenceFile: result.reference_file,
        totalQuestions: result.total_questions,
        totalScore: analytics.totalScore,
        maxScore: analytics.maxScore,
        percentage: analytics.percentage,
        grade: analytics.grade,
        gradeLabel: analytics.gradeLabel,
        gradePoints: analytics.gradePoints,
        distribution: analytics.distribution,
        scoreVariance: result.score_variance ?? null,
        reviewFlagCount: result.review_flag_count ?? 0,
        timings: result.timings || {},
        questions: scored,
      };
    });

    // Compute validation / fairness metrics across all students
    const validation = computeValidationMetrics(enriched, maxMarksPerQuestion);

    sseWrite(res, 'progress', { step: 'done', pct: 100, message: 'Complete!' });
    sseWrite(res, 'result', {
      success: true,
      timestamp: new Date().toISOString(),
      resultCount: enriched.length,
      evalType,
      maxMarksPerQuestion,
      results: enriched,
      validation,
    });
  } catch (err) {
    console.error('[evaluate] Error:', err.message);
    // Return a generic message — full error is server-side only
    const clientMsg = err.message.startsWith('Evaluation processing failed')
      ? err.message
      : 'An error occurred during evaluation. Please try again.';
    sseWrite(res, 'error', { error: clientMsg });
  } finally {
    if (uploadDir && fs.existsSync(uploadDir)) {
      fs.rmSync(uploadDir, { recursive: true, force: true });
    }
    res.end();
  }
}

module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
