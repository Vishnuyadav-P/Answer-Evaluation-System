/**
 * Evaluation Pipeline (Node.js) — End-to-end student answer evaluation.
 *
 * Replaces the Python evaluation.py pipeline with a pure Node.js version
 * that uses the Gemini API for semantic evaluation.
 *
 * Pipeline:
 *   1. OCR: Extract text from PDFs (direct or Gemini Vision)
 *   2. Segmentation: Split text into question-answer pairs
 *   3. Semantic evaluation: Compare answers via Gemini API
 *   4. Keyword coverage: TF-IDF-like keyword extraction
 *   5. Completeness: Word count ratio with sigmoid
 *   6. Hybrid scoring: Weighted combination of all signals
 *
 * Evaluation modes:
 *   Liberal  — lenient (55% semantic, 20% keyword, 25% completeness)
 *   Normal   — balanced (70/20/10)
 *   Strict   — rigorous (80% semantic, 15% keyword, 5% completeness)
 */

const { extractTextFromPDF } = require('./ocr');
const { segmentAnswers } = require('./segmentation');
const { geminiEvaluate } = require('./gemini');
const { normalizeText, extractKeywords } = require('./preprocessing');

// ── Evaluation mode weights ──────────────────────────────────────────

const EVAL_WEIGHTS = {
  liberal:  { semantic: 0.55, keyword: 0.20, completeness: 0.25 },
  normal:   { semantic: 0.70, keyword: 0.20, completeness: 0.10 },
  strict:   { semantic: 0.80, keyword: 0.15, completeness: 0.05 },
};

const REVIEW_THRESHOLD = 0.45;

// ── Scoring functions ────────────────────────────────────────────────

function keywordCoverageScore(studentText, refKeywords) {
  if (!refKeywords || !refKeywords.length) return 0;
  const studentNorm = normalizeText(studentText);
  const matched = refKeywords.filter((kw) => {
    const word = kw.word ? kw.word.toLowerCase() : kw.toLowerCase();
    return studentNorm.includes(word);
  });
  return matched.length / refKeywords.length;
}

function completenessScore(studentText, referenceText) {
  const refLen = Math.max((referenceText || '').split(/\s+/).filter(Boolean).length, 1);
  const stuLen = (studentText || '').split(/\s+/).filter(Boolean).length;
  const ratio = stuLen / refLen;
  return Math.min(1.0, 1.0 / (1.0 + Math.exp(-5 * (ratio - 0.5))));
}

function hybridScore(sem, kw, comp, evalType = 'normal') {
  const w = EVAL_WEIGHTS[evalType] || EVAL_WEIGHTS.normal;
  let score = w.semantic * sem + w.keyword * kw + w.completeness * comp;

  // Liberal gets a slight boost, strict gets a slight penalty
  if (evalType === 'liberal') {
    score = Math.min(1.0, score * 1.08);
  } else if (evalType === 'strict') {
    score = score * 0.92;
  }

  return Math.round(Math.max(0, Math.min(1, score)) * 10000) / 10000;
}

function questionConfidence(sem, kw, comp) {
  const raw = 0.50 * sem + 0.30 * kw + 0.20 * comp;
  const conf = 1.0 / (1.0 + Math.exp(-10 * (raw - 0.4)));
  return Math.round(Math.max(0, Math.min(1, conf)) * 10000) / 10000;
}

// ── Core evaluation for one student ──────────────────────────────────

/**
 * Evaluate a single student PDF against the reference.
 *
 * @param {string} studentPdfPath
 * @param {string} referencePdfPath
 * @param {object} [cachedRefOcr] - pre-computed reference OCR result
 * @param {Array}  [cachedRefSegments] - pre-computed reference segments
 * @param {string} [evalType='normal']
 * @param {number} [maxMarks=10]
 * @param {(step: string, pct: number, msg: string) => void} [onProgress]
 * @returns {Promise<object>} evaluation result
 */
async function evaluateOne(studentPdfPath, referencePdfPath, {
  cachedRefOcr = null,
  cachedRefSegments = null,
  evalType = 'normal',
  maxMarks = 10,
  onProgress = null,
} = {}) {
  const timings = {};

  // ── OCR ──
  let t = Date.now();
  if (onProgress) onProgress('ocr', 20, 'Extracting text from PDFs...');

  const studentOcr = await extractTextFromPDF(studentPdfPath);
  const refOcr = cachedRefOcr || await extractTextFromPDF(referencePdfPath);
  timings.ocr_ms = Date.now() - t;

  // ── Segmentation ──
  t = Date.now();
  if (onProgress) onProgress('segment', 35, 'Segmenting answers...');

  const studentSegments = segmentAnswers(studentOcr);
  const refSegments = cachedRefSegments || segmentAnswers(refOcr);
  timings.segmentation_ms = Date.now() - t;

  // Build reference lookup
  const refLookup = {};
  for (const seg of refSegments) {
    refLookup[seg.question_number] = seg.answer_text;
  }

  // Pair student answers with reference
  const pairs = [];
  const questionNumbers = [];
  const studentTexts = [];
  const referenceTexts = [];

  for (let i = 0; i < studentSegments.length; i++) {
    const seg = studentSegments[i];
    const qNum = seg.question_number;
    const refText = refLookup[qNum] || (
      i < refSegments.length ? refSegments[i].answer_text : ''
    );
    studentTexts.push(seg.answer_text);
    referenceTexts.push(refText);
    questionNumbers.push(qNum);
    pairs.push({ student: seg.answer_text, reference: refText });
  }

  // ── Semantic evaluation via Gemini ──
  t = Date.now();
  if (onProgress) onProgress('semantic', 50, `Running AI evaluation (${evalType} mode)...`);

  let semanticResults = [];
  if (pairs.length > 0) {
    try {
      semanticResults = await geminiEvaluate(pairs, evalType);
    } catch (err) {
      console.error('[evaluation] Gemini evaluation failed:', err.message);
      // Fallback: use 0.5 for all with no feedback
      semanticResults = pairs.map(() => ({ score: 0.5, feedback: '' }));
    }
  }
  timings.semantic_ms = Date.now() - t;

  // ── Compute hybrid scores ──
  t = Date.now();
  if (onProgress) onProgress('scoring', 75, 'Computing scores...');

  const results = [];
  let totalScore = 0;
  let reviewFlags = 0;

  for (let i = 0; i < questionNumbers.length; i++) {
    const stuText = studentTexts[i];
    const refText = referenceTexts[i];
    const refKw = extractKeywords(refText);
    const semResult = semanticResults[i] || { score: 0, feedback: '' };
    const sem = semResult.score || 0;
    const aiFeedback = semResult.feedback || '';
    const kw = keywordCoverageScore(stuText, refKw);
    const comp = completenessScore(stuText, refText);
    const score = hybridScore(sem, kw, comp, evalType);
    const conf = questionConfidence(sem, kw, comp);
    const needsReview = conf < REVIEW_THRESHOLD;

    if (needsReview) reviewFlags++;

    const qScore = Math.round(score * maxMarks * 100) / 100;
    totalScore += qScore;

    results.push({
      question_number: questionNumbers[i],
      student_answer: stuText.slice(0, 500),
      reference_answer: refText.slice(0, 500),
      semantic_similarity: Math.round(sem * 10000) / 10000,
      keyword_coverage: Math.round(kw * 10000) / 10000,
      completeness: Math.round(comp * 10000) / 10000,
      hybrid_score: score,
      confidence: conf,
      needs_review: needsReview,
      score_out_of_max: qScore,
      max_marks: maxMarks,
      feedback: aiFeedback,
    });
  }
  timings.scoring_ms = Date.now() - t;

  const maxScore = results.length * maxMarks;
  const accuracy = maxScore > 0 ? Math.round((totalScore / maxScore) * 10000) / 100 : 0;

  // Score variance (consistency across questions)
  const qScores = results.map((r) => r.score_out_of_max);
  let scoreVariance = 0;
  if (qScores.length > 1) {
    const mean = qScores.reduce((a, b) => a + b, 0) / qScores.length;
    scoreVariance = Math.round(
      qScores.reduce((s, v) => s + (v - mean) ** 2, 0) / qScores.length * 10000
    ) / 10000;
  }

  return {
    student_file: require('path').basename(studentPdfPath),
    reference_file: require('path').basename(referencePdfPath),
    total_questions: results.length,
    total_score: Math.round(totalScore * 100) / 100,
    max_score: maxScore,
    max_marks_per_question: maxMarks,
    eval_type: evalType,
    accuracy_percentage: accuracy,
    ocr_method: studentOcr.method || 'unknown',
    score_variance: scoreVariance,
    review_flag_count: reviewFlags,
    timings,
    questions: results,
  };
}

/**
 * Evaluate multiple students concurrently.
 * Reference PDF is processed once and shared across all evaluations.
 *
 * @param {string[]} studentPdfPaths
 * @param {string} referencePdfPath
 * @param {object} options
 * @returns {Promise<object[]>}
 */
async function evaluateBatch(studentPdfPaths, referencePdfPath, {
  evalType = 'normal',
  maxMarks = 10,
  onProgress = null,
} = {}) {
  // Pre-process reference once
  if (onProgress) onProgress('ref', 10, 'Processing reference PDF...');
  const refOcr = await extractTextFromPDF(referencePdfPath);
  const refSegments = segmentAnswers(refOcr);

  const results = [];

  for (let i = 0; i < studentPdfPaths.length; i++) {
    const pct = 15 + Math.round((i / studentPdfPaths.length) * 70);
    if (onProgress) {
      onProgress('student', pct, `Evaluating student ${i + 1}/${studentPdfPaths.length}...`);
    }

    try {
      const result = await evaluateOne(studentPdfPaths[i], referencePdfPath, {
        cachedRefOcr: refOcr,
        cachedRefSegments: refSegments,
        evalType,
        maxMarks,
      });
      results.push(result);
    } catch (err) {
      console.error(`[evaluation] Failed for student ${i + 1}:`, err.message);
      results.push({
        student_file: require('path').basename(studentPdfPaths[i]),
        error: err.message,
      });
    }
  }

  return results;
}

module.exports = {
  evaluateOne,
  evaluateBatch,
  EVAL_WEIGHTS,
  REVIEW_THRESHOLD,
};
