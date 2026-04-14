"""
Document Layout Detection — Identifies question/answer regions in scanned pages.

Uses LayoutParser with Detectron2 backend when available,
falls back to heuristic segmentation based on spatial analysis.
"""

import sys
import json
import os
import re
import numpy as np
from PIL import Image
import cv2

try:
    import fitz  # PyMuPDF — no external binaries needed
    PYMUPDF_AVAILABLE = True
except ImportError:
    PYMUPDF_AVAILABLE = False

try:
    import layoutparser as lp
    LAYOUTPARSER_AVAILABLE = True
except ImportError:
    LAYOUTPARSER_AVAILABLE = False


# ── Layout detection with LayoutParser ────────────────────────────────

_lp_model = None


def get_lp_model():
    """Singleton LayoutParser model."""
    global _lp_model
    if _lp_model is None and LAYOUTPARSER_AVAILABLE:
        _lp_model = lp.Detectron2LayoutModel(
            "lp://PubLayNet/faster_rcnn_R_50_FPN_3x/config",
            extra_config=["MODEL.ROI_HEADS.SCORE_THRESH_TEST", 0.5],
            label_map={0: "Text", 1: "Title", 2: "List", 3: "Table", 4: "Figure"},
        )
    return _lp_model


def detect_layout_lp(image_np):
    """Detect layout regions using LayoutParser + Detectron2."""
    model = get_lp_model()
    if model is None:
        raise RuntimeError("LayoutParser model not available")

    layout = model.detect(image_np)

    regions = []
    for block in layout:
        regions.append({
            "type": block.type,
            "bbox": [
                int(block.block.x_1),
                int(block.block.y_1),
                int(block.block.x_2),
                int(block.block.y_2),
            ],
            "score": round(float(block.score), 4),
        })

    # Sort regions top-to-bottom
    regions.sort(key=lambda r: r["bbox"][1])
    return regions


# ── Heuristic layout detection (fallback) ────────────────────────────

def detect_layout_heuristic(image_np):
    """
    Heuristic layout detection based on contour analysis.
    Groups text blocks by vertical proximity to form answer regions.
    """
    if len(image_np.shape) == 3:
        gray = cv2.cvtColor(image_np, cv2.COLOR_BGR2GRAY)
    else:
        gray = image_np

    # Threshold
    _, binary = cv2.threshold(gray, 180, 255, cv2.THRESH_BINARY_INV)

    # Horizontal projection to find text rows
    h_proj = np.sum(binary, axis=1)
    height = image_np.shape[0]
    width = image_np.shape[1]

    # Find text line clusters
    threshold = width * 2  # minimum ink to count as a text line
    in_text = False
    regions = []
    region_start = 0

    for y in range(height):
        if h_proj[y] > threshold and not in_text:
            in_text = True
            region_start = y
        elif h_proj[y] <= threshold and in_text:
            in_text = False
            regions.append((region_start, y))

    if in_text:
        regions.append((region_start, height - 1))

    # Merge nearby regions (within 40px gap) into answer blocks
    merged = []
    for start, end in regions:
        if merged and (start - merged[-1][1]) < 40:
            merged[-1] = (merged[-1][0], end)
        else:
            merged.append((start, end))

    # Convert to structured blocks
    blocks = []
    for i, (y1, y2) in enumerate(merged):
        block_height = y2 - y1
        blocks.append({
            "type": "Title" if block_height < 50 else "Text",
            "bbox": [0, int(y1), int(width), int(y2)],
            "score": 0.8,
        })

    return blocks


def detect_layout(image_np):
    """Detect layout using best available method."""
    if LAYOUTPARSER_AVAILABLE:
        try:
            return detect_layout_lp(image_np)
        except Exception:
            pass
    return detect_layout_heuristic(image_np)


# ── Question-Answer segmentation ─────────────────────────────────────

QUESTION_PATTERN = re.compile(
    r"^(?:Q(?:uestion)?|Ans(?:wer)?)?\.?\s*(\d+)[.\s:)\-]",
    re.IGNORECASE | re.MULTILINE,
)


def segment_answers(ocr_result):
    """
    Segment OCR-extracted text into question-answer pairs.
    Uses regex to detect question markers and splits accordingly.
    """
    full_text = ocr_result.get("full_text", "")
    if not full_text.strip():
        return []

    # Find all question markers
    markers = list(QUESTION_PATTERN.finditer(full_text))

    if not markers:
        # No question markers found — treat entire text as one answer
        return [{"question_number": 1, "answer_text": full_text.strip()}]

    segments = []
    for i, match in enumerate(markers):
        start = match.end()
        end = markers[i + 1].start() if i + 1 < len(markers) else len(full_text)
        answer_text = full_text[start:end].strip()
        # Always number sequentially from 1 regardless of what the OCR detected
        segments.append({
            "question_number": i + 1,
            "answer_text": answer_text,
        })

    return segments


def pdf_to_images(pdf_path, dpi=300):
    """Convert PDF to PIL images using PyMuPDF (no poppler needed)."""
    if not PYMUPDF_AVAILABLE:
        raise RuntimeError("PyMuPDF is not installed. Run: pip install pymupdf")
    doc = fitz.open(pdf_path)
    images = []
    scale = dpi / 72
    mat = fitz.Matrix(scale, scale)
    for page in doc:
        pix = page.get_pixmap(matrix=mat, alpha=False)
        images.append(Image.frombytes("RGB", [pix.width, pix.height], pix.samples))
    doc.close()
    return images


def analyze_pdf_layout(pdf_path):
    """
    Full layout analysis pipeline for a PDF.
    Returns detected regions and segmented answers per page.
    """
    images = pdf_to_images(pdf_path)
    pages = []

    for page_num, pil_image in enumerate(images, start=1):
        image_np = np.array(pil_image)
        regions = detect_layout(image_np)
        pages.append({
            "page": page_num,
            "regions": regions,
            "region_count": len(regions),
        })

    return {
        "file": os.path.basename(pdf_path),
        "total_pages": len(pages),
        "pages": pages,
    }


# ── CLI entry point ──────────────────────────────────────────────────
if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: python layout.py <pdf_path>"}))
        sys.exit(1)

    result = analyze_pdf_layout(sys.argv[1])
    print(json.dumps(result, ensure_ascii=False))
