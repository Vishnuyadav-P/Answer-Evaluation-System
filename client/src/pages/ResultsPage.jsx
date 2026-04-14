import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useEvaluation } from '../context/EvaluationContext';
import ScoreCard from '../components/ScoreCard';
import QuestionDetail from '../components/QuestionDetail';
import ExportButtons from '../components/ExportButtons';

const gradeColors = {
  S: 'purple', A: 'green', B: 'blue', C: 'yellow', D: 'yellow', E: 'red', F: 'red',
};

export default function ResultsPage() {
  const { state } = useEvaluation();
  const [selectedStudent, setSelectedStudent] = useState(0);

  if (!state.results) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <div className="mb-4 text-5xl text-gray-300">&#128196;</div>
        <h2 className="text-xl font-semibold text-gray-700">No Results Yet</h2>
        <p className="mt-2 text-gray-500">Upload and evaluate answer sheets to see results here.</p>
        <Link to="/" className="btn-primary mt-6">Go to Upload</Link>
      </div>
    );
  }

  const { results: evalResults, evalType, maxMarksPerQuestion } = state.results;
  const maxMarks = maxMarksPerQuestion || 10;
  const current = evalResults[selectedStudent];
  const [showReviewOnly, setShowReviewOnly] = useState(false);

  const visibleQuestions = useMemo(() => {
    const qs = current?.questions || [];
    return showReviewOnly ? qs.filter((q) => q.needsReview) : qs;
  }, [current, showReviewOnly]);

  const hasReviewItems = (current?.questions || []).some((q) => q.needsReview);

  if (!current || current.error) {
    return (
      <div className="card text-center text-red-600">
        <p>Error processing this file: {current?.error || 'Unknown error'}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Evaluation Results</h2>
          <p className="text-sm text-gray-500">
            {evalResults.length} student(s) evaluated
            {evalType && evalType !== 'normal' && (
              <span className="ml-2 rounded bg-primary-100 px-1.5 py-0.5 text-xs font-medium text-primary-700 capitalize">
                {evalType} mode
              </span>
            )}
          </p>
        </div>
        <ExportButtons results={evalResults} fileGroups={state.fileGroups} maxMarks={maxMarks} />
      </div>

      {/* Student selector */}
      {evalResults.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {evalResults.map((r, i) => (
            <button
              key={i}
              onClick={() => setSelectedStudent(i)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                i === selectedStudent
                  ? 'bg-primary-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {r.studentFile || `Student ${i + 1}`}
            </button>
          ))}
        </div>
      )}

      {/* Score overview — Grade, Marks, Percentage + Review flag */}
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
        <ScoreCard
          title="Grade"
          value={`${current.grade} — ${current.gradeLabel}`}
          color={gradeColors[current.grade] || 'blue'}
        />
        <ScoreCard
          title="Marks"
          value={`${current.totalScore} / ${current.maxScore}`}
          color="blue"
        />
        <ScoreCard
          title="Percentage"
          value={`${current.percentage}%`}
          color={current.percentage >= 50 ? 'green' : 'red'}
        />
        {current.reviewFlagCount > 0 && (
          <ScoreCard
            title="Needs Review"
            value={`${current.reviewFlagCount} question(s)`}
            color="yellow"
          />
        )}
      </div>

      {/* Timing breakdown */}
      {current.timings && Object.keys(current.timings).length > 0 && (
        <div className="flex flex-wrap gap-3 text-xs text-gray-500">
          <span className="font-medium text-gray-600">Processing time:</span>
          {current.timings.ocr_ms != null && <span>OCR {(current.timings.ocr_ms / 1000).toFixed(1)}s</span>}
          {current.timings.segmentation_ms != null && <span>Segmentation {current.timings.segmentation_ms}ms</span>}
          {current.timings.embedding_ms != null && <span>Embedding {(current.timings.embedding_ms / 1000).toFixed(1)}s</span>}
          {current.timings.scoring_ms != null && <span>Scoring {current.timings.scoring_ms}ms</span>}
        </div>
      )}

      {/* Question details */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-gray-900">Question-wise Evaluation</h3>
          {hasReviewItems && (
            <button
              onClick={() => setShowReviewOnly(!showReviewOnly)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                showReviewOnly
                  ? 'bg-amber-500 text-white'
                  : 'bg-amber-100 text-amber-700 hover:bg-amber-200'
              }`}
            >
              {showReviewOnly ? 'Show All' : 'Show Needs Review'}
            </button>
          )}
        </div>
        {visibleQuestions.map((q, idx) => (
          <QuestionDetail key={q.questionNumber || idx} question={q} index={q.questionNumber ? q.questionNumber - 1 : idx} />
        ))}
        {showReviewOnly && visibleQuestions.length === 0 && (
          <p className="text-center text-sm text-gray-400">No questions flagged for review.</p>
        )}
      </div>
    </div>
  );
}
