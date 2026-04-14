import { createContext, useContext, useReducer } from 'react';

const EvaluationContext = createContext(null);

let _groupId = 0;
function nextId() { return ++_groupId; }

const initialState = {
  fileGroups: [],   // [{id, type:'folder'|'files', name, count, files:[]}]
  studentFiles: [], // flat array of all File objects — sent to the API
  referenceFile: null,
  results: null,
  loading: false,
  error: null,
  progress: 0,

  // Evaluation settings
  evalSettings: {
    evalType: 'normal',          // 'liberal' | 'normal' | 'strict'
    maxMarksPerQuestion: 10,     // configurable per question max
    questionCount: null,         // auto-detected or user-set
    detectedFromRef: false,      // whether questionCount came from auto-detection
  },
  referenceAnalysis: null,       // result from /api/analyze
  analyzingRef: false,           // loading state for reference analysis
};

function dedupeKey(f) { return `${f.name}::${f.size}`; }

function rebuildFlat(groups) {
  return groups.flatMap((g) => g.files);
}

function addGroup(state, group) {
  const existing = new Set(state.studentFiles.map(dedupeKey));
  const uniqueFiles = group.files.filter((f) => !existing.has(dedupeKey(f)));
  if (!uniqueFiles.length) return state;

  const newGroup = { ...group, files: uniqueFiles, count: uniqueFiles.length };
  const groups = [...state.fileGroups, newGroup];
  return { ...state, fileGroups: groups, studentFiles: rebuildFlat(groups), error: null };
}

function reducer(state, action) {
  switch (action.type) {
    case 'SET_STUDENT_FILES': {
      const group = { id: nextId(), type: 'files', name: `${action.payload.length} file(s)`, files: action.payload, count: action.payload.length };
      return { ...state, fileGroups: [group], studentFiles: action.payload, error: null };
    }

    case 'ADD_STUDENT_FILES': {
      const group = { id: nextId(), type: 'files', name: `${action.payload.length} file(s)`, files: action.payload, count: action.payload.length };
      return addGroup(state, group);
    }

    case 'ADD_STUDENT_FOLDER': {
      const { folderName, files } = action.payload;
      const group = { id: nextId(), type: 'folder', name: folderName, files, count: files.length };
      return addGroup(state, group);
    }

    case 'REMOVE_FILE_GROUP': {
      const groups = state.fileGroups.filter((g) => g.id !== action.payload);
      return { ...state, fileGroups: groups, studentFiles: rebuildFlat(groups), error: null };
    }

    case 'REMOVE_STUDENT_FILE':
      return { ...state, studentFiles: state.studentFiles.filter((_, i) => i !== action.payload), error: null };

    case 'SET_REFERENCE_FILE':
      return {
        ...state,
        referenceFile: action.payload,
        referenceAnalysis: null,
        analyzingRef: false,
        error: null,
        evalSettings: action.payload
          ? state.evalSettings
          : { ...state.evalSettings, questionCount: null, detectedFromRef: false },
      };

    case 'ANALYZE_REF_START':
      return { ...state, analyzingRef: true };
    case 'ANALYZE_REF_SUCCESS': {
      const analysis = action.payload;
      const newSettings = { ...state.evalSettings };
      if (analysis.question_count) {
        newSettings.questionCount = analysis.question_count;
        newSettings.detectedFromRef = true;
      }
      return { ...state, analyzingRef: false, referenceAnalysis: analysis, evalSettings: newSettings };
    }
    case 'ANALYZE_REF_ERROR':
      return { ...state, analyzingRef: false };

    case 'SET_EVAL_SETTINGS':
      return { ...state, evalSettings: { ...state.evalSettings, ...action.payload } };

    case 'CLEAR_FILES':
      return {
        ...state,
        fileGroups: [],
        studentFiles: [],
        referenceFile: null,
        referenceAnalysis: null,
        analyzingRef: false,
        error: null,
        evalSettings: { ...state.evalSettings, questionCount: null, detectedFromRef: false },
      };

    case 'EVAL_START':
      return { ...state, loading: true, error: null, progress: 0, results: null };
    case 'EVAL_PROGRESS':
      return { ...state, progress: action.payload };
    case 'EVAL_SUCCESS':
      return { ...state, loading: false, results: action.payload, progress: 100 };
    case 'EVAL_ERROR':
      return { ...state, loading: false, error: action.payload, progress: 0 };
    case 'CLEAR_RESULTS':
      return { ...state, results: null, error: null, progress: 0 };

    default:
      return state;
  }
}

export function EvaluationProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  return (
    <EvaluationContext.Provider value={{ state, dispatch }}>
      {children}
    </EvaluationContext.Provider>
  );
}

export function useEvaluation() {
  const ctx = useContext(EvaluationContext);
  if (!ctx) throw new Error('useEvaluation must be used within EvaluationProvider');
  return ctx;
}
