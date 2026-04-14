import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useEvaluation } from '../context/EvaluationContext';
import QuestionPerformanceChart from '../components/charts/QuestionPerformanceChart';
import GradeDistributionChart from '../components/charts/GradeDistributionChart';
import ScoreCard from '../components/ScoreCard';

const gradeColors = {
  S: 'purple', A: 'green', B: 'blue', C: 'yellow', D: 'yellow', E: 'red', F: 'red',
};

export default function AnalyticsPage() {
  const { state } = useEvaluation();

  const analytics = useMemo(() => {
    if (!state.results?.results?.length) return null;
    const allResults = state.results.results.filter((r) => !r.error);
    if (!allResults.length) return null;
    const maxMarks = state.results.maxMarksPerQuestion || 10;

    const pcts = allResults.map((r) => r.percentage);
    const avgPct = pcts.reduce((a, b) => a + b, 0) / pcts.length;
    const passCount = allResults.filter((r) => r.percentage >= 40).length;
    const passRate = (passCount / allResults.length) * 100;

    // Grade distribution
    const gradeDist = { S: 0, A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 };
    allResults.forEach((r) => { gradeDist[r.grade] = (gradeDist[r.grade] || 0) + 1; });

    // Question-level aggregation
    const qMap = {};
    allResults.forEach((r) => {
      (r.questions || []).forEach((q, i) => {
        const key = i + 1;
        if (!qMap[key]) qMap[key] = { scores: [] };
        qMap[key].scores.push(q.scoreOutOfMax ?? q.scoreOutOf10 ?? 0);
      });
    });
    const questionStats = Object.entries(qMap).map(([num, d]) => ({
      question: `Q${num}`,
      avgScore: d.scores.reduce((a, b) => a + b, 0) / d.scores.length,
      maxMarks,
    }));

    // Class grouping (folder name = class)
    const classMap = {};
    for (const g of (state.fileGroups || [])) {
      if (g.type === 'folder') {
        for (const f of g.files || []) {
          classMap[f.name.replace(/\.pdf$/i, '')] = g.name;
        }
      }
    }
    const classes = {};
    allResults.forEach((r) => {
      const cls = classMap[r.studentFile] || 'All Students';
      if (!classes[cls]) classes[cls] = [];
      classes[cls].push(r);
    });

    // Per-student variance (consistency across questions)
    const studentVariances = allResults
      .filter((r) => r.scoreVariance != null)
      .map((r) => r.scoreVariance);
    const avgVariance = studentVariances.length
      ? studentVariances.reduce((a, b) => a + b, 0) / studentVariances.length
      : null;

    return {
      totalStudents: allResults.length,
      avgPct: avgPct.toFixed(1),
      passRate: passRate.toFixed(1),
      gradeDist,
      questionStats,
      classes,
      maxMarks,
      evalType: state.results.evalType || 'normal',
      validation: state.results.validation || null,
      avgVariance: avgVariance !== null ? avgVariance.toFixed(2) : null,
    };
  }, [state.results, state.fileGroups]);

  if (!analytics) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <div className="mb-4 text-5xl text-gray-300">&#128202;</div>
        <h2 className="text-xl font-semibold text-gray-700">No Analytics Available</h2>
        <p className="mt-2 text-gray-500">Evaluate answer sheets first to see analytics.</p>
        <Link to="/" className="btn-primary mt-6">Go to Upload</Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold text-gray-900">Analytics Dashboard</h2>
        <p className="text-sm text-gray-500">
          Performance insights across {analytics.totalStudents} student(s).
          {analytics.evalType !== 'normal' && (
            <span className="ml-2 rounded bg-primary-100 px-1.5 py-0.5 text-xs font-medium text-primary-700 capitalize">
              {analytics.evalType} mode
            </span>
          )}
        </p>
      </div>

      {/* Summary */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <ScoreCard title="Students Evaluated" value={analytics.totalStudents} color="blue" />
        <ScoreCard title="Class Average" value={`${analytics.avgPct}%`} color="green" />
        <ScoreCard title="Pass Rate" value={`${analytics.passRate}%`} color={parseFloat(analytics.passRate) >= 60 ? 'green' : 'red'} />
        <ScoreCard title="Top Grade Count" value={`S: ${analytics.gradeDist.S}  A: ${analytics.gradeDist.A}`} color="purple" />
      </div>

      {/* Charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card">
          <h3 className="mb-4 text-base font-semibold text-gray-700">Grade Distribution</h3>
          <GradeDistributionChart gradeDist={analytics.gradeDist} />
        </div>
        <div className="card">
          <h3 className="mb-4 text-base font-semibold text-gray-700">Question Performance</h3>
          <QuestionPerformanceChart questionStats={analytics.questionStats} />
        </div>
      </div>

      {/* Validation & Fairness Metrics */}
      {analytics.validation && (
        <div className="space-y-6">
          <h3 className="text-lg font-semibold text-gray-900">Validation & Fairness Metrics</h3>

          {/* Score statistics */}
          {analytics.validation.scoreStats && (
            <div className="card">
              <h4 className="mb-3 text-sm font-semibold text-gray-700">Score Distribution Statistics</h4>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {Object.entries(analytics.validation.scoreStats).map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-gray-50 p-3 text-center">
                    <p className="text-xs uppercase text-gray-400">{k}</p>
                    <p className="text-lg font-bold text-gray-800">{v}%</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Question difficulty + discrimination */}
          {analytics.validation.questionDifficulty && (
            <div className="card overflow-x-auto">
              <h4 className="mb-3 text-sm font-semibold text-gray-700">Question Difficulty & Discrimination</h4>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-xs uppercase text-gray-500">
                    <th className="pb-2 pr-4">Question</th>
                    <th className="pb-2 pr-4">Avg Score</th>
                    <th className="pb-2 pr-4">Difficulty</th>
                    <th className="pb-2 pr-4">Avg Confidence</th>
                    <th className="pb-2 pr-4">Discrimination</th>
                    <th className="pb-2">Review Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.validation.questionDifficulty.map((qd, i) => {
                    const di = analytics.validation.discriminationIndex?.[i];
                    return (
                      <tr key={qd.question} className="border-b border-gray-100">
                        <td className="py-2 pr-4 font-medium">{qd.question}</td>
                        <td className="py-2 pr-4">{qd.avgScore}/{analytics.maxMarks}</td>
                        <td className="py-2 pr-4">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            qd.difficulty >= 0.7 ? 'bg-red-100 text-red-700'
                              : qd.difficulty >= 0.4 ? 'bg-yellow-100 text-yellow-700'
                                : 'bg-green-100 text-green-700'
                          }`}>
                            {(qd.difficulty * 100).toFixed(0)}% {qd.difficulty >= 0.7 ? 'Hard' : qd.difficulty >= 0.4 ? 'Medium' : 'Easy'}
                          </span>
                        </td>
                        <td className="py-2 pr-4">
                          {qd.avgConfidence != null ? `${(qd.avgConfidence * 100).toFixed(0)}%` : '—'}
                        </td>
                        <td className="py-2 pr-4">
                          {di && (
                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              di.quality === 'good' ? 'bg-green-100 text-green-700'
                                : di.quality === 'acceptable' ? 'bg-yellow-100 text-yellow-700'
                                  : 'bg-red-100 text-red-700'
                            }`}>
                              {di.index.toFixed(2)} ({di.quality})
                            </span>
                          )}
                        </td>
                        <td className="py-2">
                          {qd.reviewCount > 0 ? (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">{qd.reviewCount}</span>
                          ) : '0'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Review summary */}
          {analytics.validation.reviewSummary && analytics.validation.reviewSummary.flaggedForReview > 0 && (
            <div className="card border-amber-200 bg-amber-50">
              <h4 className="mb-2 text-sm font-semibold text-amber-800">Manual Review Required</h4>
              <p className="text-sm text-amber-700">
                <strong>{analytics.validation.reviewSummary.flaggedForReview}</strong> of{' '}
                {analytics.validation.reviewSummary.totalEvaluations} question evaluations
                ({analytics.validation.reviewSummary.reviewRate}%) have low confidence and should be reviewed manually.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Class-wise tables */}
      {Object.entries(analytics.classes).map(([className, students]) => {
        const classAvg = (students.reduce((s, r) => s + r.percentage, 0) / students.length).toFixed(1);
        const classPass = ((students.filter((r) => r.percentage >= 40).length / students.length) * 100).toFixed(0);

        return (
          <div key={className} className="card">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-gray-700">
                {className === 'All Students' ? 'Student Rankings' : `Class: ${className}`}
              </h3>
              <div className="flex gap-4 text-xs text-gray-500">
                <span>Avg: <strong>{classAvg}%</strong></span>
                <span>Pass rate: <strong>{classPass}%</strong></span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-xs uppercase text-gray-500">
                    <th className="pb-3 pr-4">#</th>
                    <th className="pb-3 pr-4">Roll Number</th>
                    <th className="pb-3 pr-4">Marks</th>
                    <th className="pb-3 pr-4">Percentage</th>
                    <th className="pb-3 pr-4">Grade</th>
                    <th className="pb-3">Review</th>
                  </tr>
                </thead>
                <tbody>
                  {[...students]
                    .sort((a, b) => b.percentage - a.percentage)
                    .map((s, i) => (
                      <tr key={i} className="border-b border-gray-100">
                        <td className="py-2 pr-4 text-gray-400">{i + 1}</td>
                        <td className="py-2 pr-4 font-medium text-gray-800">{s.studentFile}</td>
                        <td className="py-2 pr-4">{s.totalScore}/{s.maxScore}</td>
                        <td className="py-2 pr-4">{s.percentage}%</td>
                        <td className="py-2 pr-4">
                          <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            gradeColors[s.grade] === 'green' ? 'bg-green-100 text-green-700'
                              : gradeColors[s.grade] === 'purple' ? 'bg-purple-100 text-purple-700'
                                : gradeColors[s.grade] === 'blue' ? 'bg-blue-100 text-blue-700'
                                  : gradeColors[s.grade] === 'yellow' ? 'bg-yellow-100 text-yellow-700'
                                    : 'bg-red-100 text-red-700'
                          }`}>
                            {s.grade}
                          </span>
                        </td>
                        <td className="py-2">
                          {s.reviewFlagCount > 0 && (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
                              {s.reviewFlagCount}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
