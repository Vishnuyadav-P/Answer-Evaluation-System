import { Routes, Route, NavLink } from 'react-router-dom';
import UploadPage from './pages/UploadPage';
import ResultsPage from './pages/ResultsPage';
import AnalyticsPage from './pages/AnalyticsPage';
import { EvaluationProvider } from './context/EvaluationContext';

const navLinks = [
  { to: '/', label: 'Upload' },
  { to: '/results', label: 'Results' },
  { to: '/analytics', label: 'Analytics' },
];

export default function App() {
  return (
    <EvaluationProvider>
      <div className="flex min-h-screen flex-col">
        {/* Header */}
        <header className="border-b border-gray-200 bg-white shadow-sm">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-600 text-sm font-bold text-white">
                AI
              </div>
              <div>
                <h1 className="text-lg font-semibold text-gray-900">
                  Subjective Answer Evaluator
                </h1>
                <p className="text-xs text-gray-500">AI-Powered Assessment System</p>
              </div>
            </div>
            <nav className="flex gap-1">
              {navLinks.map((link) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  end={link.to === '/'}
                  className={({ isActive }) =>
                    `rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-primary-50 text-primary-700'
                        : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                    }`
                  }
                >
                  {link.label}
                </NavLink>
              ))}
            </nav>
          </div>
        </header>

        {/* Main */}
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
          <Routes>
            <Route path="/" element={<UploadPage />} />
            <Route path="/results" element={<ResultsPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
          </Routes>
        </main>

        {/* Footer */}
        <footer className="border-t border-gray-200 bg-white py-4 text-center text-xs text-gray-400">
          Automated Subjective Answer Evaluation System &mdash; Powered by OCR, NLP &amp; Deep Learning
        </footer>
      </div>
    </EvaluationProvider>
  );
}
