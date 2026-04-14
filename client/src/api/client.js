/**
 * API client — uses Server-Sent Events for the evaluate endpoint so the
 * browser never hits a timeout regardless of how long ML processing takes.
 */

/**
 * Submit PDFs for evaluation and stream progress events back.
 *
 * @param {File[]} studentFiles
 * @param {File}   referenceFile
 * @param {object} evalSettings - { evalType, maxMarksPerQuestion, questionCount }
 * @param {(pct: number, message: string) => void} onProgress
 * @returns {Promise<object>} final result payload
 */
export function submitEvaluation(studentFiles, referenceFile, evalSettings, onProgress) {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    studentFiles.forEach((f) => formData.append('studentFiles', f));
    formData.append('referenceFile', referenceFile);

    // Append evaluation settings as form fields
    if (evalSettings) {
      formData.append('evalType', evalSettings.evalType || 'normal');
      formData.append('maxMarksPerQuestion', String(evalSettings.maxMarksPerQuestion || 10));
      if (evalSettings.questionCount) {
        formData.append('questionCount', String(evalSettings.questionCount));
      }
    }

    fetch('/api/evaluate', { method: 'POST', body: formData })
      .then((response) => {
        if (!response.ok) {
          return response.json().then((e) => { throw new Error(e.error || 'Server error'); });
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let settled = false;

        function processSSEBuffer(raw) {
          const parts = raw.split('\n\n');
          const remainder = parts.pop(); // last piece is incomplete

          for (const msg of parts) {
            if (settled) break;
            const eventMatch = msg.match(/^event:\s*(.+)$/m);
            const dataMatch = msg.match(/^data:\s*(.+)$/m);
            if (!eventMatch || !dataMatch) continue;

            const event = eventMatch[1].trim();
            let payload;
            try { payload = JSON.parse(dataMatch[1]); } catch { continue; }

            if (event === 'progress' && onProgress) {
              onProgress(payload.pct ?? 0, payload.message ?? '');
            } else if (event === 'result') {
              settled = true;
              resolve(payload);
            } else if (event === 'error') {
              settled = true;
              reject(new Error(payload.error || 'Evaluation failed'));
            }
            // 'ping' events are ignored
          }

          return remainder;
        }

        function pump() {
          return reader.read().then(({ done, value }) => {
            if (settled) return;

            if (done) {
              // Stream closed — try to process any leftover data in buffer
              if (buffer.trim()) {
                processSSEBuffer(buffer + '\n\n');
              }
              if (!settled) {
                reject(new Error('Stream ended without a result.'));
              }
              return;
            }

            buffer += decoder.decode(value, { stream: true });
            buffer = processSSEBuffer(buffer);
            if (settled) return;

            return pump();
          });
        }

        return pump();
      })
      .catch((err) => {
        if (!err.message?.includes('Stream ended')) {
          reject(err);
        }
      });
  });
}

/**
 * Analyze reference PDF to detect question count.
 * Returns { question_count, total_pages, method, is_handwritten }
 */
export async function analyzeReference(referenceFile) {
  const formData = new FormData();
  formData.append('referenceFile', referenceFile);

  const res = await fetch('/api/analyze', { method: 'POST', body: formData });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Analysis failed' }));
    throw new Error(err.error || 'Analysis failed');
  }
  return res.json();
}

/**
 * Health check.
 */
export async function checkHealth() {
  const res = await fetch('/api/health');
  return res.json();
}
