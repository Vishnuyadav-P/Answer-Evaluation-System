# Automated Subjective Answer Evaluation System

AI-driven system that processes scanned handwritten answer sheets and reference PDFs to automatically evaluate subjective answers using OCR, document layout detection, and semantic deep learning models.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18 + Vite + Tailwind CSS + React Router |
| Backend | Node.js + Express (Vercel-compatible serverless) |
| OCR | EasyOCR (primary) + Tesseract (fallback) |
| Layout Detection | LayoutParser + Detectron2 (heuristic fallback) |
| Semantic Models | Sentence Transformers (`all-MiniLM-L6-v2`) |
| Keyword Extraction | KeyBERT / TF-IDF |
| Charts | Chart.js + react-chartjs-2 |

## Architecture

```
Frontend (React/Vite)
    |
API Routes (/api — Node.js)
    |
ML Processing Layer (Python):
    ├── OCR Engine (EasyOCR / Tesseract)
    ├── Layout Detection (LayoutParser / Heuristic)
    ├── Embeddings (Sentence Transformers / TF-IDF)
    └── Evaluation (Hybrid Scoring)
```

## Hybrid Scoring Formula

| Component | Weight |
|-----------|--------|
| Semantic Similarity (cosine similarity of embeddings) | 70% |
| Keyword Coverage (reference term matching) | 20% |
| Answer Completeness (length ratio) | 10% |

## Project Structure

```
root/
├── client/                  # React frontend
│   ├── src/
│   │   ├── api/             # Axios API client
│   │   ├── components/      # Reusable UI components
│   │   │   └── charts/      # Chart.js visualizations
│   │   ├── context/         # React Context state management
│   │   └── pages/           # Upload, Results, Analytics pages
│   └── index.html
├── api/                     # Vercel serverless functions
│   ├── evaluate.js          # POST /api/evaluate
│   ├── health.js            # GET /api/health
│   └── server.js            # Local Express dev server
├── ml/                      # Python ML pipeline
│   ├── ocr.py               # Handwritten text extraction
│   ├── layout.py            # Document structure detection
│   ├── embeddings.py        # Sentence embeddings & similarity
│   ├── evaluation.py        # End-to-end evaluation orchestrator
│   └── requirements.txt     # Python dependencies
├── utils/                   # Node.js utilities
│   ├── preprocessing.js     # Text normalization & cleaning
│   └── scoring.js           # Hybrid scoring & analytics
├── vercel.json              # Vercel deployment config
└── package.json
```

## Setup

### Prerequisites

- Node.js >= 18
- Python >= 3.9
- poppler-utils (for pdf2image — `apt install poppler-utils` or `brew install poppler`)

### Installation

```bash
# Install Node.js dependencies
npm install

# Install Python ML dependencies
pip install -r ml/requirements.txt

# Download NLTK data (handled automatically on first run)
python -c "import nltk; nltk.download('stopwords'); nltk.download('wordnet'); nltk.download('punkt_tab')"
```

### Development

```bash
# Run both frontend and API server concurrently
npm run dev:all

# Or run separately:
npm run dev       # Vite dev server (port 5173)
npm run api:dev   # Express API server (port 3001)
```

### Production Build

```bash
npm run build     # Outputs to dist/
npm start         # Serves built frontend + API
```

## API

### POST /api/evaluate

**Input** (multipart/form-data):
- `studentFiles` — one or more student answer PDFs
- `referenceFile` — single reference answer PDF

**Output**:
```json
{
  "success": true,
  "timestamp": "2024-01-01T00:00:00.000Z",
  "resultCount": 1,
  "results": [
    {
      "studentFile": "student1.pdf",
      "totalQuestions": 5,
      "totalScore": 38.5,
      "maxScore": 50,
      "accuracyPercentage": 77.0,
      "questions": [
        {
          "questionNumber": 1,
          "scoreOutOf10": 8.2,
          "semanticSimilarity": 0.85,
          "keywordCoverage": 0.70,
          "completeness": 0.90,
          "feedback": "Good answer covering the topic well."
        }
      ]
    }
  ]
}
```

### GET /api/health

Returns service health status.

## Deployment (Vercel)

```bash
# Install Vercel CLI
npm i -g vercel

# Deploy
vercel
```

Note: The Python ML pipeline requires a Python runtime. For Vercel deployment, you may need to:
1. Use Vercel's Python runtime for the ML functions, or
2. Deploy the ML pipeline as a separate service (e.g., AWS Lambda, Railway), or
3. Use a hosted ML API and update the API route to call it.

## Features

- **Drag-and-drop upload** — Multiple student PDFs + reference PDF
- **Multi-page PDF support** — Handles documents of any length
- **Real-time progress** — Visual progress indicator during processing
- **Question-wise scoring** — Detailed breakdown per question
- **Analytics dashboard** — Score distribution, performance charts, radar plots
- **Feedback generation** — Identifies missing concepts, weak areas, improvement suggestions
- **Export** — Download results as CSV or JSON
- **Batch processing** — Evaluate multiple students simultaneously
