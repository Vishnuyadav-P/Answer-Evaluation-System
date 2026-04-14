/**
 * POST /api/analyze — Analyze reference PDF to detect question count.
 *
 * Quick endpoint: uses PyMuPDF direct text extraction (no OCR),
 * so it returns in under 2 seconds for digital PDFs.
 */

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { formidable } = require('formidable');

module.exports.config = { api: { bodyParser: false } };

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB

// Whitelisted env vars for subprocess — do not inherit full process env
const PYTHON_ENV = {
  PATH: process.env.PATH || '',
  HOME: process.env.HOME || '',
  TEMP: process.env.TEMP || '',
  TMP: process.env.TMP || '',
  PYTHONIOENCODING: 'utf-8',
  PYTHONUNBUFFERED: '1',
  USE_TF: '0',
  TF_CPP_MIN_LOG_LEVEL: '3',
};

function parseForm(req) {
  return new Promise((resolve, reject) => {
    const uploadDir = path.join(os.tmpdir(), `analyze-${crypto.randomBytes(16).toString('hex')}`);
    fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
    const form = formidable({
      uploadDir,
      keepExtensions: true,
      maxFileSize: MAX_FILE_SIZE,
    });
    form.parse(req, (err, fields, files) => {
      if (err) return reject(err);
      resolve({ files, uploadDir });
    });
  });
}

function runPython(script, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn('python', [script, ...args], {
      cwd: path.join(__dirname, '..', 'ml'),
      env: PYTHON_ENV,
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => (stdout += d.toString()));
    proc.stderr.on('data', (d) => (stderr += d.toString()));
    proc.on('close', (code) => {
      if (code !== 0) {
        console.error('[analyze] Python stderr:', stderr);
        return reject(new Error('Reference analysis failed. Check server logs for details.'));
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        console.error('[analyze] Unparseable Python output:', stdout.slice(0, 500));
        reject(new Error('Could not parse analysis output.'));
      }
    });
    proc.on('error', (err) => {
      console.error('[analyze] Spawn error:', err.message);
      reject(new Error('Failed to start analysis process.'));
    });
  });
}

module.exports = async function handler(req, res) {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let uploadDir;
  try {
    const { files, uploadDir: dir } = await parseForm(req);
    uploadDir = dir;

    const refFile = files.referenceFile;
    const file = Array.isArray(refFile) ? refFile[0] : refFile;
    if (!file || !file.filepath) {
      return res.status(400).json({ error: 'No reference PDF provided.' });
    }

    // Validate PDF magic bytes
    const buf = fs.readFileSync(file.filepath).slice(0, 5);
    if (buf.toString('ascii') !== '%PDF-') {
      return res.status(400).json({ error: 'Uploaded file is not a valid PDF.' });
    }

    const script = path.join(__dirname, '..', 'ml', 'analyze_reference.py');
    const result = await runPython(script, [file.filepath]);
    res.json(result);
  } catch (err) {
    console.error('[analyze] Error:', err.message);
    res.status(500).json({ error: err.message || 'Analysis failed.' });
  } finally {
    if (uploadDir && fs.existsSync(uploadDir)) {
      fs.rmSync(uploadDir, { recursive: true, force: true });
    }
  }
};
