/**
 * Scoring utilities — hybrid scoring, grading (S–F), normalization, analytics.
 *
 * Hybrid weights:
 *   Semantic similarity:  70%
 *   Keyword coverage:     20%
 *   Answer completeness:  10%
 *
 * Grade scale:
 *   S  91–100%  10 pts  Superior
 *   A  81–90%    9 pts  Excellent
 *   B  71–80%    8 pts  Very Good
 *   C  61–70%    7 pts  Good
 *   D  50–60%    6 pts  Average
 *   E  40–49%    5 pts  Below Average
 *   F   0–39%    0 pts  Fail
 */

const { normalizeText, extractKeywords } = require('./preprocessing');

const WEIGHTS = { SEMANTIC: 0.70, KEYWORD: 0.20, COMPLETENESS: 0.10 };

// ── Grading ──────────────────────────────────────────────────────────

const GRADE_TABLE = [
  { min: 91, grade: 'S', points: 10, label: 'Superior' },
  { min: 81, grade: 'A', points: 9,  label: 'Excellent' },
  { min: 71, grade: 'B', points: 8,  label: 'Very Good' },
  { min: 61, grade: 'C', points: 7,  label: 'Good' },
  { min: 50, grade: 'D', points: 6,  label: 'Average' },
  { min: 40, grade: 'E', points: 5,  label: 'Below Average' },
  { min: 0,  grade: 'F', points: 0,  label: 'Fail' },
];

function getGrade(percentage) {
  for (const row of GRADE_TABLE) {
    if (percentage >= row.min) return { ...row };
  }
  return { ...GRADE_TABLE[GRADE_TABLE.length - 1] };
}

function getQuestionGrade(scoreOutOfMax, maxMarks = 10) {
  const pct = maxMarks > 0 ? (scoreOutOfMax / maxMarks) * 100 : 0;
  return getGrade(pct);
}

// ── Scoring components ───────────────────────────────────────────────

function keywordCoverage(studentText, referenceKeywords) {
  if (!referenceKeywords || !referenceKeywords.length) return 0;
  const studentNorm = normalizeText(studentText);
  const matched = referenceKeywords.filter((kw) =>
    studentNorm.includes(kw.word ? kw.word.toLowerCase() : kw.toLowerCase())
  );
  return matched.length / referenceKeywords.length;
}

function completenessScore(studentText, referenceText) {
  const refWords = referenceText.split(/\s+/).filter(Boolean).length || 1;
  const stuWords = studentText.split(/\s+/).filter(Boolean).length;
  const ratio = stuWords / refWords;
  return Math.min(1.0, 1.0 / (1.0 + Math.exp(-5 * (ratio - 0.5))));
}

function computeHybridScore(semanticSim, keywordCov, completeness) {
  const score =
    WEIGHTS.SEMANTIC * semanticSim +
    WEIGHTS.KEYWORD * keywordCov +
    WEIGHTS.COMPLETENESS * completeness;
  return Math.round(Math.max(0, Math.min(1, score)) * 10000) / 10000;
}

// ── Compute full scores ──────────────────────────────────────────────

/**
 * @param {Array} evaluations - array of question evaluation objects
 * @param {number} maxMarks - max marks per question (default 10)
 */
function computeAllScores(evaluations, maxMarks = 10) {
  return evaluations.map((item) => {
    const refKw = extractKeywords(item.referenceAnswer);
    const kwCov = keywordCoverage(item.studentAnswer, refKw);
    const comp = completenessScore(item.studentAnswer, item.referenceAnswer);
    const hybrid = computeHybridScore(item.semanticSimilarity, kwCov, comp);
    const scoreOutOfMax = Math.round(hybrid * maxMarks * 100) / 100;
    const percentage = Math.round(hybrid * 1000) / 10;
    const grade = getQuestionGrade(scoreOutOfMax, maxMarks);

    return {
      ...item,
      keywordCoverage: Math.round(kwCov * 10000) / 10000,
      completeness: Math.round(comp * 10000) / 10000,
      hybridScore: hybrid,
      scoreOutOf10: scoreOutOfMax,      // kept for backward compat
      scoreOutOfMax,
      maxMarks,
      percentage,
      grade: grade.grade,
      gradeLabel: grade.label,
      gradePoints: grade.points,
      referenceKeywords: refKw.map((k) => k.word || k),
      confidence: item.confidence ?? null,
      needsReview: item.needsReview ?? false,
    };
  });
}

// ── Analytics ────────────────────────────────────────────────────────

/**
 * @param {Array} questionResults
 * @param {number} maxMarks - max marks per question (default 10)
 */
function computeAnalytics(questionResults, maxMarks = 10) {
  if (!questionResults.length) {
    return { totalScore: 0, maxScore: 0, percentage: 0, grade: 'F',
             gradeLabel: 'Fail', gradePoints: 0, distribution: {} };
  }

  const totalScore = questionResults.reduce((s, q) => s + (q.scoreOutOfMax || q.scoreOutOf10 || 0), 0);
  const maxScore = questionResults.length * maxMarks;
  const percentage = Math.round((totalScore / maxScore) * 10000) / 100;
  const grade = getGrade(percentage);

  const distribution = { excellent: 0, good: 0, average: 0, poor: 0 };
  for (const q of questionResults) {
    const qPct = maxMarks > 0 ? ((q.scoreOutOfMax || q.scoreOutOf10 || 0) / maxMarks) * 100 : 0;
    if (qPct >= 80) distribution.excellent++;
    else if (qPct >= 60) distribution.good++;
    else if (qPct >= 40) distribution.average++;
    else distribution.poor++;
  }

  return {
    totalScore: Math.round(totalScore * 100) / 100,
    maxScore,
    percentage,
    grade: grade.grade,
    gradeLabel: grade.label,
    gradePoints: grade.points,
    distribution,
  };
}

// ── Validation / fairness metrics ────────────────────────────────────

/**
 * Compute fairness and bias validation data across all students.
 *
 * @param {Array} allStudentResults - array of per-student result objects
 * @param {number} maxMarks - max marks per question
 * @returns {{ questionDifficulty, scoreStats, discriminationIndex, reviewSummary }}
 */
function computeValidationMetrics(allStudentResults, maxMarks = 10) {
  const valid = allStudentResults.filter((r) => !r.error);
  if (!valid.length) return null;

  // ── Per-question difficulty index ──
  // difficulty = 1 - (avgScore / maxMarks).  0 = easy, 1 = hard
  const qMap = {};
  valid.forEach((r) => {
    (r.questions || []).forEach((q, i) => {
      const key = i + 1;
      if (!qMap[key]) qMap[key] = { scores: [], confidences: [], reviewCount: 0 };
      const s = q.scoreOutOfMax ?? q.scoreOutOf10 ?? 0;
      qMap[key].scores.push(s);
      if (q.confidence != null) qMap[key].confidences.push(q.confidence);
      if (q.needsReview) qMap[key].reviewCount++;
    });
  });

  const questionDifficulty = Object.entries(qMap).map(([num, d]) => {
    const avg = d.scores.reduce((a, b) => a + b, 0) / d.scores.length;
    const difficulty = 1 - avg / maxMarks;
    const avgConf = d.confidences.length
      ? d.confidences.reduce((a, b) => a + b, 0) / d.confidences.length
      : null;
    return {
      question: `Q${num}`,
      avgScore: Math.round(avg * 100) / 100,
      difficulty: Math.round(difficulty * 10000) / 10000,
      avgConfidence: avgConf !== null ? Math.round(avgConf * 10000) / 10000 : null,
      reviewCount: d.reviewCount,
    };
  });

  // ── Discrimination index (top 27% vs bottom 27% on each question) ──
  const sorted = [...valid].sort((a, b) => b.percentage - a.percentage);
  const n27 = Math.max(1, Math.round(sorted.length * 0.27));
  const top = sorted.slice(0, n27);
  const bottom = sorted.slice(-n27);

  const discriminationIndex = Object.entries(qMap).map(([num, d]) => {
    const idx = parseInt(num, 10) - 1;
    const topAvg = top.reduce((s, r) => {
      const q = (r.questions || [])[idx];
      return s + (q ? (q.scoreOutOfMax ?? q.scoreOutOf10 ?? 0) : 0);
    }, 0) / top.length;
    const botAvg = bottom.reduce((s, r) => {
      const q = (r.questions || [])[idx];
      return s + (q ? (q.scoreOutOfMax ?? q.scoreOutOf10 ?? 0) : 0);
    }, 0) / bottom.length;
    const di = maxMarks > 0 ? (topAvg - botAvg) / maxMarks : 0;
    return {
      question: `Q${num}`,
      index: Math.round(di * 10000) / 10000,
      // >0.3 = good, 0.2-0.3 = acceptable, <0.2 = poor discrimination
      quality: di >= 0.3 ? 'good' : di >= 0.2 ? 'acceptable' : 'poor',
    };
  });

  // ── Overall score statistics ──
  const pcts = valid.map((r) => r.percentage);
  const mean = pcts.reduce((a, b) => a + b, 0) / pcts.length;
  const sortedPcts = [...pcts].sort((a, b) => a - b);
  const median = sortedPcts.length % 2 === 0
    ? (sortedPcts[sortedPcts.length / 2 - 1] + sortedPcts[sortedPcts.length / 2]) / 2
    : sortedPcts[Math.floor(sortedPcts.length / 2)];
  const variance = pcts.reduce((s, p) => s + (p - mean) ** 2, 0) / pcts.length;
  const stdDev = Math.sqrt(variance);

  const scoreStats = {
    mean: Math.round(mean * 100) / 100,
    median: Math.round(median * 100) / 100,
    stdDev: Math.round(stdDev * 100) / 100,
    min: Math.round(Math.min(...pcts) * 100) / 100,
    max: Math.round(Math.max(...pcts) * 100) / 100,
    range: Math.round((Math.max(...pcts) - Math.min(...pcts)) * 100) / 100,
  };

  // ── Review summary ──
  const totalQuestionEvals = valid.reduce((s, r) => s + (r.questions || []).length, 0);
  const totalReviewFlags = valid.reduce((s, r) => {
    return s + (r.questions || []).filter((q) => q.needsReview).length;
  }, 0);

  const reviewSummary = {
    totalEvaluations: totalQuestionEvals,
    flaggedForReview: totalReviewFlags,
    reviewRate: totalQuestionEvals > 0
      ? Math.round((totalReviewFlags / totalQuestionEvals) * 10000) / 100
      : 0,
  };

  return { questionDifficulty, discriminationIndex, scoreStats, reviewSummary };
}

module.exports = {
  WEIGHTS,
  GRADE_TABLE,
  getGrade,
  getQuestionGrade,
  keywordCoverage,
  completenessScore,
  computeHybridScore,
  computeAllScores,
  computeAnalytics,
  computeValidationMetrics,
};
