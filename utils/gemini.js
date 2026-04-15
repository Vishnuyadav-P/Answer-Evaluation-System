/**
 * Gemini API Client — Handles OCR and semantic evaluation via Google Gemini.
 *
 * Uses the @google/generative-ai SDK for:
 *   1. Vision-based OCR (handwritten text extraction from page images)
 *   2. Semantic answer evaluation (comparing student vs reference answers)
 *
 * Free tier: ~15 RPM for gemini-2.5-flash-lite
 */

const { GoogleGenerativeAI } = require('@google/generative-ai');

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 2000;

let _genAI = null;
let _model = null;

function getModel() {
  if (!GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY environment variable is not set.');
  }
  if (!_genAI) {
    _genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  }
  if (!_model) {
    _model = _genAI.getGenerativeModel({ model: GEMINI_MODEL });
  }
  return _model;
}

/**
 * Sleep utility for retry backoff.
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Retry wrapper for Gemini API calls.
 */
async function withRetry(fn, retries = MAX_RETRIES) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const isRateLimit = err.status === 429 || (err.message && err.message.includes('429'));
      const isRetryable = isRateLimit || err.status === 503 || err.status === 500;

      if (attempt === retries || !isRetryable) throw err;

      const delay = RETRY_DELAY_MS * attempt * (isRateLimit ? 2 : 1);
      console.warn(`[gemini] Attempt ${attempt} failed (${err.status || err.message}), retrying in ${delay}ms...`);
      await sleep(delay);
    }
  }
}

// ── OCR ──────────────────────────────────────────────────────────────

/**
 * Extract handwritten text from a page image using Gemini Vision.
 *
 * @param {Buffer} imageBuffer - JPEG/PNG image buffer
 * @param {string} mimeType - 'image/jpeg' or 'image/png'
 * @returns {Promise<string>} extracted text
 */
async function geminiOCR(imageBuffer, mimeType = 'image/jpeg') {
  const model = getModel();
  const base64 = imageBuffer.toString('base64');

  const result = await withRetry(() =>
    model.generateContent({
      contents: [{
        role: 'user',
        parts: [
          {
            text: 'You are an OCR engine. Extract every word of handwritten text from this scanned page exactly as written. Preserve line breaks. Output only the extracted text, nothing else. No commentary, no markdown.',
          },
          {
            inlineData: { mimeType, data: base64 },
          },
        ],
      }],
      generationConfig: {
        temperature: 0.0,
        maxOutputTokens: 4096,
      },
    })
  );

  const response = result.response;
  return response.text().trim();
}

// ── Semantic Evaluation ──────────────────────────────────────────────

/**
 * Use Gemini to evaluate student answers against reference answers.
 * Returns an array of objects with similarity scores (0–1) and detailed feedback.
 *
 * Sends all Q&A pairs in a single prompt to minimize API calls.
 *
 * @param {Array<{student: string, reference: string}>} pairs
 * @param {string} evalType - 'liberal' | 'normal' | 'strict'
 * @returns {Promise<Array<{score: number, feedback: string}>>} scores and feedback
 */
async function geminiEvaluate(pairs, evalType = 'normal') {
  if (!pairs.length) return [];

  const model = getModel();

  const modeInstructions = {
    liberal: 'Be lenient — accept paraphrasing, partial answers, and alternative valid explanations. Give credit for understanding even if the wording differs significantly.',
    normal: 'Be balanced — accept reasonable paraphrasing and valid alternative answers, but expect the core concepts and key points to be present.',
    strict: 'Be rigorous — expect precise terminology, comprehensive coverage of all key points, and close alignment with the reference answer.',
  };

  // Build the Q&A pairs block
  const pairsText = pairs.map((p, i) =>
    `--- Question ${i + 1} ---\nReference Answer:\n${p.reference.slice(0, 1000)}\n\nStudent Answer:\n${p.student.slice(0, 1000)}`
  ).join('\n\n');

  const prompt = `You are an answer evaluation engine for a subjective exam grading system.

Evaluation Mode: ${evalType.toUpperCase()}
${modeInstructions[evalType] || modeInstructions.normal}

Compare each student answer against its reference answer and:
1. Assign a semantic similarity score from 0.0 to 1.0
2. Provide brief, constructive feedback explaining the score

Scoring guidelines:
- 0.9–1.0: Excellent — covers all key concepts, accurate and complete
- 0.7–0.89: Good — covers most key concepts with minor gaps
- 0.5–0.69: Partial — covers some concepts but misses important points
- 0.3–0.49: Weak — minimal relevant content, major gaps
- 0.0–0.29: Poor — irrelevant, incorrect, or mostly empty

Feedback guidelines:
- Start with what the student got right (strengths)
- Then mention what was missed or incorrect (areas for improvement)
- Be specific — name the concepts, terms, or points that were covered or missing
- Keep each feedback to 2-3 sentences max
- Be encouraging but honest

${pairsText}

RESPOND WITH ONLY a JSON array of objects, one per question.
Example for 3 questions:
[{"score":0.85,"feedback":"Correctly explained the concept of osmosis and its role in cells. Minor gap: did not mention the semipermeable membrane."},{"score":0.62,"feedback":"Partially covered the topic. Mentioned evaporation but missed condensation and precipitation steps in the water cycle."},{"score":0.91,"feedback":"Excellent answer covering all key points including definition, examples, and applications."}]
Do not include any other text, explanation, or markdown formatting.`;

  const result = await withRetry(() =>
    model.generateContent({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 2048,
      },
    })
  );

  const responseText = result.response.text().trim();

  // Parse the JSON array from the response
  try {
    // Handle cases where Gemini wraps in markdown code block
    const cleaned = responseText.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) throw new Error('Not an array');

    return parsed.map((item) => {
      // Handle both new format {score, feedback} and old format (plain number)
      if (typeof item === 'number') {
        return {
          score: Math.max(0, Math.min(1, isNaN(item) ? 0 : Math.round(item * 10000) / 10000)),
          feedback: '',
        };
      }
      const num = Number(item.score ?? item);
      return {
        score: Math.max(0, Math.min(1, isNaN(num) ? 0 : Math.round(num * 10000) / 10000)),
        feedback: (item.feedback || '').trim(),
      };
    });
  } catch (parseErr) {
    console.error('[gemini] Failed to parse evaluation response:', responseText.slice(0, 300));

    // Fallback: try to extract numbers from the text
    const nums = responseText.match(/\d+\.\d+/g);
    if (nums && nums.length === pairs.length) {
      return nums.map((n) => ({
        score: Math.max(0, Math.min(1, parseFloat(n))),
        feedback: '',
      }));
    }

    // Return neutral scores as last resort
    console.warn('[gemini] Using fallback scores (0.5) for all questions');
    return pairs.map(() => ({ score: 0.5, feedback: 'Unable to generate feedback — evaluation ran in fallback mode.' }));
  }
}

// ── Reference Analysis ───────────────────────────────────────────────

/**
 * Analyze reference PDF text to detect question structure using Gemini.
 * Used when regex-based detection fails (e.g., handwritten scans).
 *
 * @param {string} text - full extracted text from reference PDF
 * @returns {Promise<{question_count: number, questions: number[]}>}
 */
async function geminiAnalyzeQuestions(text) {
  const model = getModel();

  const prompt = `Analyze this exam answer sheet text and identify how many distinct questions/answers are present.
Look for question numbers, numbered items, or distinct answer sections.

Text:
${text.slice(0, 3000)}

Respond with ONLY a JSON object: {"question_count": <number>, "questions": [1, 2, 3, ...]}
No other text or formatting.`;

  const result = await withRetry(() =>
    model.generateContent({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.0,
        maxOutputTokens: 256,
      },
    })
  );

  try {
    const cleaned = result.response.text().trim()
      .replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '').trim();
    return JSON.parse(cleaned);
  } catch {
    return { question_count: null, questions: [] };
  }
}

module.exports = {
  geminiOCR,
  geminiEvaluate,
  geminiAnalyzeQuestions,
  getModel,
};
