import { useState } from 'react';

const gradeBadge = {
  S: 'bg-purple-100 text-purple-700',
  A: 'bg-green-100 text-green-700',
  B: 'bg-blue-100 text-blue-700',
  C: 'bg-yellow-100 text-yellow-700',
  D: 'bg-orange-100 text-orange-700',
  E: 'bg-red-100 text-red-600',
  F: 'bg-red-200 text-red-800',
};

export default function QuestionDetail({ question, index }) {
  const [expanded, setExpanded] = useState(false);
  const q = question;
  const maxMarks = q.maxMarks || 10;
  const score = q.scoreOutOfMax ?? q.scoreOutOf10 ?? 0;
  const pct = maxMarks > 0 ? (score / maxMarks) * 100 : 0;

  const scoreColor =
    pct >= 80 ? 'text-green-600'
      : pct >= 50 ? 'text-yellow-600'
        : 'text-red-600';

  const confPct = q.confidence != null ? Math.round(q.confidence * 100) : null;
  const confColor =
    confPct >= 70 ? 'text-green-600'
      : confPct >= 45 ? 'text-yellow-600'
        : 'text-red-600';

  return (
    <div className={`card ${q.needsReview ? 'ring-2 ring-amber-400' : ''}`}>
      {/* Header */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center justify-between text-left"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-sm font-semibold text-gray-600">
            {index + 1}
          </span>
          <span className="text-sm font-medium text-gray-800">
            Question {index + 1}
          </span>
          {q.needsReview && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
              Needs Review
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          {confPct !== null && (
            <span className={`text-xs font-medium ${confColor}`} title="Confidence">
              {confPct}%
            </span>
          )}
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${gradeBadge[q.grade] || 'bg-gray-100 text-gray-600'}`}>
            {q.grade}
          </span>
          <span className={`text-lg font-bold ${scoreColor}`}>
            {score}/{maxMarks}
          </span>
          <svg
            className={`h-5 w-5 text-gray-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {/* Expanded */}
      {expanded && (
        <div className="mt-4 space-y-4 border-t border-gray-100 pt-4">
          {/* Grade + marks row */}
          <div className="flex flex-wrap gap-4 text-sm">
            <div><span className="text-gray-400">Grade:</span> <span className="font-semibold">{q.grade} ({q.gradeLabel})</span></div>
            <div><span className="text-gray-400">Marks:</span> <span className="font-semibold">{score}/{maxMarks}</span></div>
            <div><span className="text-gray-400">Percentage:</span> <span className="font-semibold">{q.percentage}%</span></div>
            {confPct !== null && (
              <div><span className="text-gray-400">Confidence:</span>{' '}
                <span className={`font-semibold ${confColor}`}>{confPct}%</span>
              </div>
            )}
          </div>

          {/* Confidence bar */}
          {confPct !== null && (
            <div>
              <div className="mb-1 flex justify-between text-xs text-gray-400">
                <span>Evaluation Confidence</span>
                <span className={confColor}>{confPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    confPct >= 70 ? 'bg-green-500' : confPct >= 45 ? 'bg-yellow-500' : 'bg-red-500'
                  }`}
                  style={{ width: `${confPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Answers */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-semibold uppercase text-gray-400">Student Answer</p>
              <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
                {q.studentAnswer || 'No answer extracted'}
              </p>
            </div>
            <div>
              <p className="mb-1 text-xs font-semibold uppercase text-gray-400">Reference Answer</p>
              <p className="rounded-lg bg-blue-50 p-3 text-sm text-gray-700">
                {q.referenceAnswer || 'No reference available'}
              </p>
            </div>
          </div>

          {/* AI Feedback */}
          {q.feedback && (
            <div className="rounded-lg border border-indigo-200 bg-gradient-to-r from-indigo-50 to-purple-50 p-4">
              <div className="mb-2 flex items-center gap-2">
                <svg className="h-4 w-4 text-indigo-500" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2L14.09 8.26L20 9.27L15.55 13.97L16.91 20L12 16.9L7.09 20L8.45 13.97L4 9.27L9.91 8.26L12 2Z" />
                </svg>
                <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">AI Feedback</p>
              </div>
              <p className="text-sm leading-relaxed text-gray-700">{q.feedback}</p>
            </div>
          )}

          {/* Keywords */}
          {q.referenceKeywords?.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase text-gray-400">Key Terms</p>
              <div className="flex flex-wrap gap-1.5">
                {q.referenceKeywords.map((kw, i) => {
                  const found = (q.studentAnswer || '').toLowerCase().includes(kw.toLowerCase());
                  return (
                    <span
                      key={i}
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        found ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'
                      }`}
                    >
                      {kw}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

        </div>
      )}
    </div>
  );
}
