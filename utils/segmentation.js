/**
 * Answer Segmentation — Splits OCR-extracted text into question-answer pairs.
 *
 * Port of ml/layout.py's segment_answers() to Node.js.
 * Uses regex-based question marker detection.
 */

// Matches patterns like: Q1, Q.1, Question 1, Ans 1, 1., 1), etc.
const QUESTION_PATTERN = /^(?:Q(?:uestion)?|Ans(?:wer)?)?\.?\s*(\d+)[.\s:)\-]/gim;

/**
 * Segment text into question-answer pairs.
 *
 * @param {object} ocrResult - { full_text, pages, ... }
 * @returns {Array<{question_number: number, answer_text: string}>}
 */
function segmentAnswers(ocrResult) {
  const fullText = ocrResult.full_text || '';
  if (!fullText.trim()) return [];

  // Find all question markers
  const markers = [];
  let match;
  const regex = new RegExp(QUESTION_PATTERN.source, QUESTION_PATTERN.flags);

  while ((match = regex.exec(fullText)) !== null) {
    markers.push({
      index: match.index,
      endIndex: match.index + match[0].length,
      questionNumber: parseInt(match[1], 10),
    });
  }

  if (!markers.length) {
    // No question markers found — treat entire text as one answer
    return [{ question_number: 1, answer_text: fullText.trim() }];
  }

  const segments = [];
  for (let i = 0; i < markers.length; i++) {
    const start = markers[i].endIndex;
    const end = i + 1 < markers.length ? markers[i + 1].index : fullText.length;
    const answerText = fullText.slice(start, end).trim();

    // Number sequentially from 1
    segments.push({
      question_number: i + 1,
      answer_text: answerText,
    });
  }

  return segments;
}

/**
 * Detect question count from reference text using multiple heuristics.
 *
 * @param {string} text - full reference text
 * @returns {{ question_count: number|null, method: string, questions: number[] }}
 */
function detectQuestionCount(text) {
  if (!text || text.trim().length < 30) {
    return {
      question_count: null,
      method: 'none',
      is_handwritten: true,
      message: 'Handwritten PDF detected — set question count manually',
    };
  }

  // Try regex-based question detection
  const regex = new RegExp(QUESTION_PATTERN.source, QUESTION_PATTERN.flags);
  const matches = [];
  let m;
  while ((m = regex.exec(text)) !== null) {
    matches.push(parseInt(m[1], 10));
  }

  if (matches.length > 0) {
    const uniqueNums = [...new Set(matches)].sort((a, b) => a - b);
    return {
      question_count: uniqueNums.length,
      method: 'regex',
      is_handwritten: false,
      questions: uniqueNums,
    };
  }

  // Try numbered items (1. or 1) style)
  const numberedRegex = /^\s*(\d+)[.)]\s/gm;
  const numberedMatches = [];
  while ((m = numberedRegex.exec(text)) !== null) {
    numberedMatches.push(parseInt(m[1], 10));
  }

  if (numberedMatches.length > 0) {
    const uniqueNums = [...new Set(numberedMatches)].sort((a, b) => a - b);
    return {
      question_count: uniqueNums.length,
      method: 'numbered',
      is_handwritten: false,
      questions: uniqueNums,
    };
  }

  // Count distinct paragraph blocks
  const paragraphs = text.split('\n\n').filter((p) => p.trim().length > 30);
  const count = Math.max(1, paragraphs.length);
  return {
    question_count: count,
    method: 'paragraphs',
    is_handwritten: false,
    message: `No question markers found — detected ${count} paragraph(s)`,
  };
}

module.exports = {
  segmentAnswers,
  detectQuestionCount,
};
