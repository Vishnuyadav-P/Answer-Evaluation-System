"""
OCR Engine — Handwritten text extraction (80-90 % target accuracy).

Primary: Google Gemini API (free tier, 1000 req/day)
  Sends full-page scans to gemini-2.5-flash-lite for text extraction.
  No GPU required, no local model downloads.

Fallback chain: EasyOCR → Tesseract (if API unavailable)

Safety: degeneration detector rejects repetitive/numeric garbage output
"""

import os, sys, json, re, cv2, math, base64, io
import numpy as np
from PIL import Image, ImageFilter, ImageEnhance

# Load .env before reading env vars
try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.env'))
except ImportError:
    pass

os.environ.setdefault('USE_TF', '0')
os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '3')
os.environ.setdefault('TOKENIZERS_PARALLELISM', 'false')

try:
    import fitz; PYMUPDF = True
except ImportError:
    PYMUPDF = False
try:
    import requests; REQUESTS = True
except ImportError:
    REQUESTS = False
try:
    if not hasattr(Image, 'ANTIALIAS'):
        Image.ANTIALIAS = Image.LANCZOS
    import easyocr; EASYOCR = True
except ImportError:
    EASYOCR = False
try:
    import pytesseract; TESSERACT = True
except ImportError:
    TESSERACT = False

# ── Config ────────────────────────────────────────────────────────────
OCR_DPI       = 300
MIN_H, MIN_W  = 18, 50

# Gemini API (Google AI Studio — free, no credit card)
GEMINI_API_KEY = os.environ.get('GEMINI_API_KEY', '').strip()
GEMINI_MODEL   = os.environ.get('GEMINI_MODEL', 'gemini-2.5-flash-lite').strip()
GEMINI_URL     = ('https://generativelanguage.googleapis.com/v1beta/models/'
                  + GEMINI_MODEL + ':generateContent')
USE_GEMINI     = bool(REQUESTS and GEMINI_API_KEY)

# ── English word list for scoring OCR quality ─────────────────────────
_COMMON_WORDS = None

def _load_words():
    global _COMMON_WORDS
    if _COMMON_WORDS is not None:
        return _COMMON_WORDS
    _COMMON_WORDS = set(
        'the be to of and a in that have i it for not on with he as you do at '
        'this but his by from they we say her she or an will my one all would '
        'there their what so up out if about who get which go me when make can '
        'like time no just him know take people into year your good some could '
        'them see other than then now look only come its over think also back '
        'after use two how our work first well way even new want because any '
        'these give day most us is are was were been has had did does do not '
        'should may might shall can need would could must will have been being '
        'having done doing made making used using said saying gone going '
        'data system computer science technology algorithm machine learning '
        'artificial intelligence network model process method function '
        'application software hardware program code analysis design pattern '
        'information knowledge question answer text write written '
        'natural language processing deep neural digital autonomous vehicles '
        'healthcare robotics problem solving decision understanding tasks '
        'human focused capable performing branch systems capable '
        'include speech recognition planning reasoning perception '
        'define explain describe discuss compare contrast evaluate analyze '
        'example important because however therefore although since while '
        'different similar between through within without during before after '
        'based using such many more most very much each every both another '
        'where when what which who whom whose why how '
        'world state country city area place part point form number '
        'study field research result theory practice approach '
        'type kind class group set list order level degree '
        'way case fact thing idea concept term word name '
        'help need used able called known given made found '
        'high low large small long short old new great big little '
        'real true right left hand side end line page section '
        'over time from virtual assistants like siri alexa advanced '
        'applications health care finance industries enhancing efficiency '
        'enabling capabilities patterns decisions improve'.split()
    )
    return _COMMON_WORDS

def english_word_ratio(text):
    """Fraction of tokens that are common English words."""
    words = _load_words()
    tokens = re.findall(r'[a-zA-Z]{2,}', text.lower())
    if not tokens:
        return 0.0
    return sum(1 for t in tokens if t in words) / len(tokens)

# ── Degeneration detector ─────────────────────────────────────────────

def _is_degenerate(text):
    """Detect garbage output: repetitive numbers, single-char loops."""
    t = text.strip()
    if not t or len(t) < 2:
        return True
    alpha = sum(1 for c in t if c.isalpha())
    digits = sum(1 for c in t if c.isdigit())
    if len(t) > 10 and digits > 0 and digits / max(1, digits + alpha) > 0.6:
        return True
    words = t.split()
    if len(words) > 4:
        from collections import Counter
        mc = Counter(words).most_common(1)[0][1]
        if mc / len(words) > 0.6:
            return True
    nums = re.findall(r'\d{2,}', t)
    if len(nums) >= 4:
        try:
            ints = [int(n) for n in nums[:10]]
            diffs = [ints[i+1] - ints[i] for i in range(len(ints)-1)]
            if len(set(diffs)) == 1:
                return True
        except (ValueError, IndexError):
            pass
    unique_chars = set(t.replace(' ', ''))
    if len(t) > 8 and len(unique_chars) <= 2:
        return True
    return False

# ── Singletons ────────────────────────────────────────────────────────
_reader = None

def get_easyocr():
    global _reader
    if _reader is None and EASYOCR:
        sys.stderr.write('[ocr] Loading EasyOCR...\n'); sys.stderr.flush()
        _reader = easyocr.Reader(['en'], gpu=False, verbose=False)
        sys.stderr.write('[ocr] EasyOCR ready.\n'); sys.stderr.flush()
    return _reader

# ── PDF handling ──────────────────────────────────────────────────────

def extract_text_direct(pdf_path):
    if not PYMUPDF:
        return None
    doc = fitz.open(pdf_path)
    pages = [(i+1, p.get_text('text').strip()) for i, p in enumerate(doc)]
    doc.close()
    return pages if sum(len(t) for _, t in pages) >= 50 else None

def pdf_to_images(pdf_path, dpi=OCR_DPI):
    if not PYMUPDF:
        raise RuntimeError('pip install pymupdf')
    doc = fitz.open(pdf_path)
    mat = fitz.Matrix(dpi/72, dpi/72)
    imgs = []
    for p in doc:
        px = p.get_pixmap(matrix=mat, alpha=False)
        imgs.append(np.frombuffer(px.samples, np.uint8).reshape(
            px.height, px.width, 3).copy())
    doc.close()
    return imgs

# ── Image helpers ─────────────────────────────────────────────────────

def to_gray(img):
    return cv2.cvtColor(img, cv2.COLOR_RGB2GRAY) if img.ndim == 3 else img

def clahe(gray):
    return cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8)).apply(gray)

# ── Gemini API ────────────────────────────────────────────────────────

def _pil_to_base64(pil_img, fmt='JPEG'):
    """Convert PIL image to base64. JPEG for smaller payload."""
    buf = io.BytesIO()
    pil_img.save(buf, format=fmt, quality=90)
    return base64.b64encode(buf.getvalue()).decode('utf-8')


def _gemini_ocr_page(pil_img):
    """
    Send a full-page image to Gemini and return (text, confidence).
    Uses 1 API call per page.  Free tier: 1000 req/day.
    """
    b64 = _pil_to_base64(pil_img)
    mime = 'image/jpeg'

    payload = {
        'contents': [{
            'parts': [
                {'text': (
                    'You are an OCR engine. Extract every word of handwritten '
                    'text from this scanned page exactly as written. '
                    'Preserve line breaks. Output only the extracted text, '
                    'nothing else. No commentary, no markdown.'
                )},
                {'inline_data': {'mime_type': mime, 'data': b64}},
            ]
        }],
        'generationConfig': {
            'temperature': 0.0,
            'maxOutputTokens': 2048,
        },
    }

    url = GEMINI_URL + '?key=' + GEMINI_API_KEY

    try:
        resp = requests.post(url, json=payload, timeout=60)
        if resp.status_code != 200:
            sys.stderr.write('[ocr] Gemini %d: %s\n'
                             % (resp.status_code, resp.text[:300]))
            return '', 0.0

        data = resp.json()
        # Gemini response: candidates[0].content.parts[0].text
        text = ''
        candidates = data.get('candidates', [])
        if candidates:
            parts = candidates[0].get('content', {}).get('parts', [])
            for p in parts:
                if 'text' in p:
                    text += p['text']
        text = text.strip()

        if not text:
            sys.stderr.write('[ocr] Gemini returned empty text\n')
            return '', 0.0

        en_ratio = english_word_ratio(text)
        conf = min(0.95, en_ratio + 0.15)
        return text, conf

    except Exception as e:
        sys.stderr.write('[ocr] Gemini request failed: %s\n' % e)
        return '', 0.0


# ── OCR core ──────────────────────────────────────────────────────────

def ocr_image(img):
    """
    OCR a page image.
      1. Gemini API (full page, 1 call)
      2. Fallback: EasyOCR
      3. Fallback: Tesseract
    """
    # ── Gemini API ─────────────────────────────────────────────────────
    gemini_text = ''
    if USE_GEMINI:
        sys.stderr.write('[ocr] Using Gemini API (%s)...\n' % GEMINI_MODEL)
        sys.stderr.flush()
        page_pil = Image.fromarray(img).convert('RGB')
        api_text, api_conf = _gemini_ocr_page(page_pil)
        if api_text:
            lines = []
            for line in api_text.split('\n'):
                line = line.strip()
                if line and not _is_degenerate(line):
                    lines.append(line)
            gemini_text = fix_ocr('\n'.join(lines))
            sys.stderr.write('[ocr] Gemini: %d chars, quality=%.2f\n'
                             % (len(gemini_text), english_word_ratio(gemini_text)))

    # ── EasyOCR fallback ───────────────────────────────────────────────
    easy_text = ''
    if EASYOCR and not gemini_text:
        try:
            reader = get_easyocr()
            g = clahe(to_gray(img))
            res = reader.readtext(g, detail=1, paragraph=False,
                                  contrast_ths=0.1, adjust_contrast=0.5)
            parts = []
            for item in res:
                if len(item) == 3:
                    _, txt, conf = item
                elif len(item) == 2:
                    _, txt = item; conf = 1.0
                else:
                    continue
                if conf > 0.15 and txt.strip():
                    parts.append(txt.strip())
            easy_text = fix_ocr(' '.join(parts))
            sys.stderr.write('[ocr] EasyOCR: %d chars, quality=%.2f\n'
                             % (len(easy_text), english_word_ratio(easy_text)))
        except Exception as e:
            sys.stderr.write('[ocr] EasyOCR fail: %s\n' % e)

    # ── Tesseract fallback ─────────────────────────────────────────────
    tess_text = ''
    if TESSERACT and not gemini_text:
        try:
            g = clahe(to_gray(img))
            _, bw = cv2.threshold(g, 0, 255,
                                  cv2.THRESH_BINARY + cv2.THRESH_OTSU)
            tess_text = fix_ocr(pytesseract.image_to_string(
                Image.fromarray(bw), config='--oem 3 --psm 6'))
            sys.stderr.write('[ocr] Tesseract: %d chars, quality=%.2f\n'
                             % (len(tess_text), english_word_ratio(tess_text)))
        except Exception as e:
            sys.stderr.write('[ocr] Tesseract fail: %s\n' % e)

    # ── Pick best ──────────────────────────────────────────────────────
    candidates = [(t, english_word_ratio(t)) for t in
                  [gemini_text, easy_text, tess_text] if t.strip()]

    if not candidates:
        raise RuntimeError(
            'All OCR engines failed. Set GEMINI_API_KEY env var '
            'or pip install easyocr pytesseract')

    best, quality = max(candidates, key=lambda x: x[1])
    conf = round(min(0.95, quality + 0.3), 2)
    sys.stderr.write('[ocr] BEST: quality=%.2f, conf=%.2f, len=%d\n'
                     % (quality, conf, len(best)))
    sys.stderr.flush()
    return best, conf

# ── Post-OCR corrections ─────────────────────────────────────────────

_FIXES = [
    (re.compile(r'(?<=[a-zA-Z])0(?=[a-zA-Z])'), 'o'),
    (re.compile(r'(?<=[a-zA-Z])1(?=[a-zA-Z])'), 'l'),
    (re.compile(r'(?<=[a-zA-Z])3(?=[a-zA-Z])'), 'e'),
    (re.compile(r'(?<=[a-zA-Z])5(?=[a-zA-Z])'), 's'),
    (re.compile(r'(?<=[a-zA-Z])8(?=[a-zA-Z])'), 'b'),
    (re.compile(r'(?<=[a-zA-Z])9(?=[a-zA-Z])'), 'g'),
    (re.compile(r'\b0(?=[a-zA-Z]{2})'), 'O'),
    (re.compile(r'\b1(?=[a-zA-Z]{2})'), 'I'),
]
_NOISE = re.compile(r'[~`@#\^*_\\|<>{}\[\]]+')

def fix_ocr(text):
    for p, r in _FIXES:
        text = p.sub(r, text)
    text = _NOISE.sub(' ', text)
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip()

# ── Main entry ────────────────────────────────────────────────────────

def extract_text_from_pdf(pdf_path):
    direct = extract_text_direct(pdf_path)
    if direct is not None:
        pages = [{'page': n, 'full_text': t, 'confidence': 1.0,
                  'method': 'direct'} for n, t in direct]
        return {'file': os.path.basename(pdf_path),
                'total_pages': len(pages), 'pages': pages,
                'full_text': ' '.join(p['full_text'] for p in pages),
                'method': 'direct'}

    images = pdf_to_images(pdf_path)
    method_name = 'gemini' if USE_GEMINI else 'ocr'
    pages = []
    for num, img in enumerate(images, 1):
        sys.stderr.write('[ocr] processing page %d/%d...\n' % (num, len(images)))
        sys.stderr.flush()
        text, conf = ocr_image(img)
        pages.append({'page': num, 'full_text': text,
                      'confidence': round(conf, 4), 'method': method_name})
        sys.stderr.write('[ocr] p%d: %d chars\n' % (num, len(text)))
        sys.stderr.flush()

    return {'file': os.path.basename(pdf_path),
            'total_pages': len(pages), 'pages': pages,
            'full_text': ' '.join(p['full_text'] for p in pages),
            'method': method_name}

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(json.dumps({'error': 'Usage: python ocr.py <pdf>'}))
        sys.exit(1)
    if not os.path.exists(sys.argv[1]):
        print(json.dumps({'error': 'Not found: %s' % sys.argv[1]}))
        sys.exit(1)
    r = extract_text_from_pdf(sys.argv[1])
    print(json.dumps(r, ensure_ascii=False))
    sys.stdout.flush()
