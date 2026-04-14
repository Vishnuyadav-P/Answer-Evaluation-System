"""
Quick reference PDF analysis — detect question count without full OCR.
Uses PyMuPDF direct text extraction (instant) for digital PDFs.
For handwritten PDFs, returns null so the user sets count manually.
"""

import sys
import json
import re

try:
    import fitz
except ImportError:
    print(json.dumps({'error': 'pymupdf not installed'}))
    sys.exit(1)

QUESTION_PATTERN = re.compile(
    r"^(?:Q(?:uestion)?|Ans(?:wer)?)?\.?\s*(\d+)[.\s:)\-]",
    re.IGNORECASE | re.MULTILINE,
)


def analyze(pdf_path):
    doc = fitz.open(pdf_path)
    full_text = ''
    total_pages = len(doc)
    for page in doc:
        full_text += page.get_text('text') + '\n'
    doc.close()

    # If very little extractable text, it's likely handwritten
    if len(full_text.strip()) < 30:
        return {
            'question_count': None,
            'total_pages': total_pages,
            'method': 'none',
            'is_handwritten': True,
            'message': 'Handwritten PDF detected — set question count manually',
        }

    # Try regex-based question detection
    markers = list(QUESTION_PATTERN.finditer(full_text))
    if markers:
        question_nums = sorted(set(int(m.group(1)) for m in markers))
        return {
            'question_count': len(question_nums),
            'total_pages': total_pages,
            'method': 'regex',
            'is_handwritten': False,
            'questions': question_nums,
        }

    # Try numbered items (1. or 1) style)
    numbered = re.findall(r'^\s*(\d+)[.)]\s', full_text, re.MULTILINE)
    if numbered:
        unique_nums = sorted(set(int(n) for n in numbered))
        return {
            'question_count': len(unique_nums),
            'total_pages': total_pages,
            'method': 'numbered',
            'is_handwritten': False,
            'questions': unique_nums,
        }

    # Count distinct paragraph blocks as a rough heuristic
    paragraphs = [p.strip() for p in full_text.split('\n\n') if len(p.strip()) > 30]
    count = max(1, len(paragraphs))
    return {
        'question_count': count,
        'total_pages': total_pages,
        'method': 'paragraphs',
        'is_handwritten': False,
        'message': f'No question markers found — detected {count} paragraph(s)',
    }


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(json.dumps({'error': 'Usage: python analyze_reference.py <pdf>'}))
        sys.exit(1)
    result = analyze(sys.argv[1])
    print(json.dumps(result, ensure_ascii=False))
    sys.stdout.flush()
