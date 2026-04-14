import { useCallback, useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useEvaluation } from '../context/EvaluationContext';
import { submitEvaluation, analyzeReference } from '../api/client';
import FileDropZone from '../components/FileDropZone';
import ProgressBar from '../components/ProgressBar';

const EVAL_TYPES = [
  { value: 'liberal', label: 'Liberal', desc: 'Lenient scoring — gives benefit of the doubt', icon: '🟢' },
  { value: 'normal', label: 'Normal', desc: 'Balanced evaluation — standard academic grading', icon: '🔵' },
  { value: 'strict', label: 'Strict', desc: 'Rigorous grading — demands precision & depth', icon: '🔴' },
];

// Estimate: ~10s reference + ~30s per student file
function estimateTime(numFiles) {
  const totalSec = 10 + numFiles * 30;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min === 0) return `~${sec}s`;
  return sec > 0 ? `~${min}m ${sec}s` : `~${min}m`;
}

export default function UploadPage() {
  const { state, dispatch } = useEvaluation();
  const navigate = useNavigate();
  const [statusMsg, setStatusMsg] = useState('');
  const [elapsed, setElapsed] = useState(0);

  const { evalSettings } = state;

  // ── File handlers ────────────────────────────────────────────────────

  const handleStudentFiles = useCallback(
    (files) => dispatch({ type: 'ADD_STUDENT_FILES', payload: files }),
    [dispatch]
  );
  const handleStudentFolder = useCallback(
    (folderName, files) => dispatch({ type: 'ADD_STUDENT_FOLDER', payload: { folderName, files } }),
    [dispatch]
  );
  const handleRemoveGroup = useCallback(
    (id) => dispatch({ type: 'REMOVE_FILE_GROUP', payload: id }),
    [dispatch]
  );
  const handleReferenceFile = useCallback(
    (files) => dispatch({ type: 'SET_REFERENCE_FILE', payload: files[0] || null }),
    [dispatch]
  );
  const clearAll = () => { dispatch({ type: 'CLEAR_FILES' }); setStatusMsg(''); };

  // ── Auto-analyze reference PDF when uploaded ─────────────────────────

  useEffect(() => {
    if (!state.referenceFile || state.referenceAnalysis || state.analyzingRef) return;

    let cancelled = false;
    dispatch({ type: 'ANALYZE_REF_START' });

    analyzeReference(state.referenceFile)
      .then((result) => {
        if (!cancelled) dispatch({ type: 'ANALYZE_REF_SUCCESS', payload: result });
      })
      .catch(() => {
        if (!cancelled) dispatch({ type: 'ANALYZE_REF_ERROR' });
      });

    return () => { cancelled = true; };
  }, [state.referenceFile]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Elapsed timer during evaluation ──────────────────────────────────

  useEffect(() => {
    if (!state.loading) { setElapsed(0); return; }
    const t0 = Date.now();
    setElapsed(0);
    const tick = setInterval(() => {
      setElapsed(Math.floor((Date.now() - t0) / 1000));
    }, 1000);
    return () => clearInterval(tick);
  }, [state.loading]);

  // ── Settings handlers ────────────────────────────────────────────────

  const setEvalType = (v) => dispatch({ type: 'SET_EVAL_SETTINGS', payload: { evalType: v } });
  const setMaxMarks = (v) => dispatch({ type: 'SET_EVAL_SETTINGS', payload: { maxMarksPerQuestion: Math.max(1, Math.min(100, Number(v) || 10)) } });
  const setQuestionCount = (v) => dispatch({ type: 'SET_EVAL_SETTINGS', payload: { questionCount: v ? Number(v) : null, detectedFromRef: false } });

  // ── Submit ───────────────────────────────────────────────────────────

  const handleSubmit = async () => {
    if (!state.studentFiles.length || !state.referenceFile) return;
    dispatch({ type: 'EVAL_START' });
    setStatusMsg('Uploading files…');
    setElapsed(0);

    try {
      const data = await submitEvaluation(
        state.studentFiles,
        state.referenceFile,
        evalSettings,
        (pct, message) => {
          dispatch({ type: 'EVAL_PROGRESS', payload: pct });
          if (message) setStatusMsg(message);
        }
      );
      dispatch({ type: 'EVAL_SUCCESS', payload: data });
      navigate('/results');
    } catch (err) {
      dispatch({ type: 'EVAL_ERROR', payload: err.message || 'Evaluation failed' });
      setStatusMsg('');
    }
  };

  const ready = state.studentFiles.length > 0 && state.referenceFile !== null;
  const totalFiles = state.studentFiles.length;
  const groups = state.fileGroups || [];

  const estTime = useMemo(() => estimateTime(totalFiles), [totalFiles]);

  const formatElapsed = (s) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
  };

  return (
    <div className="space-y-8">
      {/* Hero */}
      <div className="text-center">
        <h2 className="text-2xl font-bold text-gray-900">Upload Answer Sheets</h2>
        <p className="mt-2 text-gray-500">
          Upload a reference answer PDF and student answer PDFs to begin AI-powered evaluation.
        </p>
      </div>

      {/* Upload zones — Reference FIRST, Students SECOND */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Reference (left) */}
        <div className="card">
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">
            <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary-100 text-xs font-bold text-primary-700">1</span>
            Reference Answers
          </h3>
          <FileDropZone
            onFilesAccepted={handleReferenceFile}
            multiple={false}
            allowFolder={false}
            label="Drop reference answer PDF here"
            sublabel="Single PDF with model answers"
            files={state.referenceFile ? [state.referenceFile] : []}
          />

          {/* Analysis result */}
          {state.analyzingRef && (
            <div className="mt-3 flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-700">
              <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              Analyzing reference PDF…
            </div>
          )}
          {state.referenceAnalysis && !state.analyzingRef && (
            <div className="mt-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">
              {state.referenceAnalysis.question_count ? (
                <>Detected <strong>{state.referenceAnalysis.question_count}</strong> question(s) in reference PDF</>
              ) : (
                <>Handwritten reference — set question count manually below</>
              )}
            </div>
          )}
        </div>

        {/* Student sheets (right) */}
        <div className="card">
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">
            <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary-100 text-xs font-bold text-primary-700">2</span>
            Student Answer Sheets
          </h3>
          <FileDropZone
            onFilesAccepted={handleStudentFiles}
            onFolderAccepted={handleStudentFolder}
            multiple
            allowFolder
            label="Drop student answer PDFs here"
            sublabel="Drag files, select multiple, or upload an entire folder"
            files={[]}
          />

          {/* Group badges */}
          {groups.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {groups.map((g) => (
                <li
                  key={g.id}
                  className="flex items-center gap-2 rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-700"
                >
                  {g.type === 'folder' ? (
                    <svg className="h-4 w-4 shrink-0 text-yellow-500" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" />
                    </svg>
                  ) : (
                    <svg className="h-4 w-4 shrink-0 text-red-500" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M4 18h12a2 2 0 002-2V6l-4-4H4a2 2 0 00-2 2v12a2 2 0 002 2zm8-14l4 4h-4V4z" />
                    </svg>
                  )}
                  <span className="flex-1 truncate font-medium">{g.name}</span>
                  <span className="shrink-0 rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-500">
                    {g.count} PDF{g.count !== 1 ? 's' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveGroup(g.id)}
                    className="shrink-0 rounded p-0.5 text-gray-400 hover:bg-gray-200 hover:text-red-500"
                    title="Remove"
                  >
                    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* ── Evaluation Settings Panel ──────────────────────────────────── */}
      {(state.referenceFile || totalFiles > 0) && (
        <div className="card space-y-5">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-500">
            <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary-100 text-xs font-bold text-primary-700">3</span>
            Evaluation Settings
          </h3>

          {/* Evaluation Type */}
          <div>
            <label className="mb-2 block text-sm font-medium text-gray-700">Evaluation Type</label>
            <div className="grid gap-3 sm:grid-cols-3">
              {EVAL_TYPES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setEvalType(t.value)}
                  className={`rounded-xl border-2 p-3 text-left transition-all ${
                    evalSettings.evalType === t.value
                      ? 'border-primary-500 bg-primary-50 shadow-sm'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-lg">{t.icon}</span>
                    <span className="text-sm font-semibold text-gray-800">{t.label}</span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">{t.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Marks Configuration */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="maxMarks" className="mb-1 block text-sm font-medium text-gray-700">
                Max Marks Per Question
              </label>
              <input
                id="maxMarks"
                type="number"
                min="1"
                max="100"
                value={evalSettings.maxMarksPerQuestion}
                onChange={(e) => setMaxMarks(e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              />
              <p className="mt-1 text-xs text-gray-400">Score per question (default: 10)</p>
            </div>

            <div>
              <label htmlFor="qCount" className="mb-1 block text-sm font-medium text-gray-700">
                Number of Questions
                {evalSettings.detectedFromRef && (
                  <span className="ml-2 rounded bg-green-100 px-1.5 py-0.5 text-xs font-normal text-green-700">
                    Auto-detected
                  </span>
                )}
              </label>
              <input
                id="qCount"
                type="number"
                min="1"
                max="50"
                value={evalSettings.questionCount || ''}
                onChange={(e) => setQuestionCount(e.target.value)}
                placeholder="Auto-detect from PDFs"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              />
              <p className="mt-1 text-xs text-gray-400">
                {evalSettings.detectedFromRef
                  ? 'Detected from reference PDF — adjust if needed'
                  : 'Leave blank to auto-detect from PDFs'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Summary bar */}
      {(totalFiles > 0 || state.referenceFile) && (
        <div className="card flex flex-wrap items-center justify-between gap-3 py-3">
          <p className="text-sm text-gray-600">
            <span className="font-semibold text-gray-900">{totalFiles}</span> student file(s) ready
            {state.referenceFile && (
              <> &middot; reference: <span className="font-semibold text-gray-900">{state.referenceFile.name}</span></>
            )}
          </p>
          <div className="flex items-center gap-4">
            {totalFiles > 0 && (
              <span className="flex items-center gap-1.5 text-xs text-gray-500">
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Est. time: <strong>{estTime}</strong>
              </span>
            )}
            <button onClick={clearAll} className="text-sm text-red-500 hover:text-red-700">
              Clear all
            </button>
          </div>
        </div>
      )}

      {/* Progress */}
      {state.loading && (
        <div className="card space-y-3">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium text-gray-700">{statusMsg || 'Processing…'}</span>
            <div className="flex items-center gap-3 text-gray-500">
              <span>{formatElapsed(elapsed)} elapsed</span>
              <span>{state.progress}%</span>
            </div>
          </div>
          <ProgressBar value={state.progress} />
          <div className="flex items-center justify-between text-xs text-gray-400">
            <span>Running OCR, layout detection, and semantic evaluation. Please wait.</span>
            <span>Estimated total: {estTime}</span>
          </div>
        </div>
      )}

      {/* Error */}
      {state.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <strong>Error:</strong> {state.error}
        </div>
      )}

      {/* Submit */}
      <div className="flex justify-center">
        <button
          onClick={handleSubmit}
          disabled={!ready || state.loading}
          className="btn-primary px-10 py-3 text-base"
        >
          {state.loading ? 'Evaluating…' : 'Start Evaluation'}
        </button>
      </div>
    </div>
  );
}
