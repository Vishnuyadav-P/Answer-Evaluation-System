/**
 * Local Express development server.
 * Wraps the Vercel-style serverless functions for local development.
 */

const express = require('express');
const cors = require('cors');
const path = require('path');

const evaluateHandler = require('./evaluate');
const healthHandler = require('./health');
const analyzeHandler = require('./analyze');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// API routes (match Vercel function names)
app.all('/api/evaluate', (req, res) => evaluateHandler(req, res));
app.all('/api/analyze', (req, res) => analyzeHandler(req, res));
app.all('/api/health', (req, res) => healthHandler(req, res));

// Serve static frontend in production
const distPath = path.join(__dirname, '..', 'dist');
app.use(express.static(distPath));
app.get('*', (req, res) => {
  res.sendFile(path.join(distPath, 'index.html'));
});

const server = app.listen(PORT, () => {
  console.log(`API server running on http://localhost:${PORT}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`Port ${PORT} is busy, trying ${+PORT + 1}...`);
    server.close();
    app.listen(+PORT + 1, () => {
      console.log(`API server running on http://localhost:${+PORT + 1}`);
    });
  } else {
    throw err;
  }
});
