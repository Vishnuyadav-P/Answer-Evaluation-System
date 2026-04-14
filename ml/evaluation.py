"""
Evaluation Orchestrator — End-to-end pipeline.

Performance optimisations:
  - Reference PDF processed ONCE and cached across the whole batch
  - Concurrent student evaluation via ThreadPoolExecutor
  - KeyBERT disabled in favour of fast TF-IDF keyword extraction
  - Batch embedding call processes all answers in a single model forward pass

Hybrid Scoring (Normal mode):
  Semantic similarity  70%
  Keyword coverage     20%
  Answer completeness  10%

Evaluation modes:
  Liberal  — lenient (55% semantic, 20% keyword, 25% completeness)
  Normal   — balanced (70/20/10)
  Strict   — rigorous (80% semantic, 15% keyword, 5% completeness)

Per-question confidence:
  Combines semantic similarity strength, keyword agreement, and answer
  length ratio into a single 0–1 confidence value.  Questions below
  the REVIEW_THRESHOLD are flagged for manual review.
"""

import os
os.environ.setdefault('USE_TF', '0')
os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '3')

import sys
import json
import re
import string
import math
import time
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed

import numpy as np

import nltk
from nltk.corpus import stopwords
from sklearn.feature_extraction.text import TfidfVectorizer

try:
    nltk.data.find('corpora/stopwords')
except LookupError:
    nltk.download('stopwords', quiet=True)

from ocr import extract_text_from_pdf
from layout import segment_answers
from embeddings import batch_similarity

# ── Evaluation mode weights ──────────────────────────────────────────

EVAL_WEIGHTS = {
    'liberal': {'semantic': 0.55, 'keyword': 0.20, 'completeness': 0.25},
    'normal':  {'semantic': 0.70, 'keyword': 0.20, 'completeness': 0.10},
    'strict':  {'semantic': 0.80, 'keyword': 0.15, 'completeness': 0.05},
}

REVIEW_THRESHOLD = 0.45  # questions with confidence below this are flagged

# ── Preprocessing ─────────────────────────────────────────────────────

_stop_words = set(stopwords.words('english'))

_SUFFIXES = ('ing', 'tion', 'sion', 'ment', 'ness', 'able', 'ible',
             'ful', 'less', 'ous', 'ive', 'edly', 'ly', 'ed', 'er', 'es', 's')


def _stem(word):
    for sfx in _SUFFIXES:
        if len(word) > len(sfx) + 3 and word.endswith(sfx):
            return word[:-len(sfx)]
    return word


def preprocess_text(text):
    text = text.lower().translate(str.maketrans('', '', string.punctuation))
    return ' '.join(_stem(t) for t in text.split() if t not in _stop_words and len(t) > 1)


# ── Keyword extraction (TF-IDF only — fast, no model loading) ─────────

def extract_keywords_tfidf(text, top_n=10):
    sentences = [s.strip() for s in text.split('.') if s.strip()]
    if len(sentences) < 2:
        sentences = [text, 'placeholder']
    try:
        vectorizer = TfidfVectorizer(max_features=300, stop_words='english', ngram_range=(1, 2))
        tfidf = vectorizer.fit_transform(sentences)
        names = vectorizer.get_feature_names_out()
        scores = np.asarray(tfidf.sum(axis=0)).flatten()
        return [names[i] for i in scores.argsort()[-top_n:][::-1]]
    except Exception:
        return []


# ── Scoring ───────────────────────────────────────────────────────────

def keyword_coverage_score(student_text, ref_keywords):
    if not ref_keywords:
        return 0.0
    student_lower = preprocess_text(student_text)
    return sum(1 for kw in ref_keywords if kw.lower() in student_lower) / len(ref_keywords)


def completeness_score(student_text, reference_text):
    ref_len = max(len(reference_text.split()), 1)
    ratio = len(student_text.split()) / ref_len
    return min(1.0, 1.0 / (1.0 + math.exp(-5 * (ratio - 0.5))))


def hybrid_score(sem, kw, comp, eval_type='normal'):
    w = EVAL_WEIGHTS.get(eval_type, EVAL_WEIGHTS['normal'])
    score = w['semantic'] * sem + w['keyword'] * kw + w['completeness'] * comp

    # Liberal gets a slight boost, strict gets a slight penalty
    if eval_type == 'liberal':
        score = min(1.0, score * 1.08)
    elif eval_type == 'strict':
        score = score * 0.92

    return round(max(0.0, min(1.0, score)), 4)


def question_confidence(sem, kw, comp):
    """
    Compute a 0–1 confidence value for a single question evaluation.

    High confidence requires:
      - Strong semantic match (≥0.6)
      - Reasonable keyword overlap (≥0.3)
      - Non-trivial answer length (completeness ≥0.3)

    The three signals are weighted 50/30/20 respectively, then pushed
    through a sigmoid so scores near the boundary are more spread out.
    """
    raw = 0.50 * sem + 0.30 * kw + 0.20 * comp
    # Sigmoid centred at 0.4 so that marginal answers sit around 0.5
    conf = 1.0 / (1.0 + math.exp(-10 * (raw - 0.4)))
    return round(max(0.0, min(1.0, conf)), 4)


# ── Core evaluation for one student ──────────────────────────────────

def evaluate_one(student_pdf_path, reference_pdf_path,
                 cached_ref_ocr=None, cached_ref_segments=None,
                 eval_type='normal', max_marks=10):
    """
    Evaluate a single student PDF against the reference.
    """
    timings = {}

    t = time.time()
    student_ocr = extract_text_from_pdf(student_pdf_path)
    ref_ocr = cached_ref_ocr or extract_text_from_pdf(reference_pdf_path)
    timings['ocr_ms'] = round((time.time() - t) * 1000)

    t = time.time()
    student_segments = segment_answers(student_ocr)
    ref_segments = cached_ref_segments or segment_answers(ref_ocr)
    timings['segmentation_ms'] = round((time.time() - t) * 1000)

    ref_lookup = {s['question_number']: s['answer_text'] for s in ref_segments}

    student_texts, reference_texts, question_numbers = [], [], []
    for i, seg in enumerate(student_segments):
        q_num = seg['question_number']
        ref_text = ref_lookup.get(q_num) or (
            ref_segments[i]['answer_text'] if i < len(ref_segments) else ''
        )
        student_texts.append(seg['answer_text'])
        reference_texts.append(ref_text)
        question_numbers.append(q_num)

    # Single batch embedding call for all questions
    t = time.time()
    semantic_scores = (
        batch_similarity(
            [preprocess_text(t_) for t_ in student_texts],
            [preprocess_text(t_) for t_ in reference_texts],
        )
        if student_texts else []
    )
    timings['embedding_ms'] = round((time.time() - t) * 1000)

    t = time.time()
    results = []
    total_score = 0
    review_flags = 0
    for i, q_num in enumerate(question_numbers):
        stu_text = student_texts[i]
        ref_text = reference_texts[i]
        ref_kw = extract_keywords_tfidf(ref_text)
        sem = semantic_scores[i] if i < len(semantic_scores) else 0
        kw = keyword_coverage_score(stu_text, ref_kw)
        comp = completeness_score(stu_text, ref_text)
        score = hybrid_score(sem, kw, comp, eval_type)
        conf = question_confidence(sem, kw, comp)
        needs_review = conf < REVIEW_THRESHOLD
        if needs_review:
            review_flags += 1
        q_score = round(score * max_marks, 2)
        total_score += q_score
        results.append({
            'question_number': q_num,
            'student_answer': stu_text[:500],
            'reference_answer': ref_text[:500],
            'semantic_similarity': round(sem, 4),
            'keyword_coverage': round(kw, 4),
            'completeness': round(comp, 4),
            'hybrid_score': score,
            'confidence': conf,
            'needs_review': needs_review,
            'score_out_of_max': q_score,
            'max_marks': max_marks,
        })
    timings['scoring_ms'] = round((time.time() - t) * 1000)

    max_score = len(results) * max_marks
    accuracy = round((total_score / max_score) * 100, 2) if max_score > 0 else 0
    ocr_conf = student_ocr.get('pages', [{}])[0].get('confidence', 0) if student_ocr.get('pages') else 0

    # Per-student score variance (consistency across questions)
    q_scores = [r['score_out_of_max'] for r in results]
    score_variance = round(float(np.var(q_scores)), 4) if len(q_scores) > 1 else 0.0

    return {
        'student_file': os.path.basename(student_pdf_path),
        'reference_file': os.path.basename(reference_pdf_path),
        'total_questions': len(results),
        'total_score': round(total_score, 2),
        'max_score': max_score,
        'max_marks_per_question': max_marks,
        'eval_type': eval_type,
        'accuracy_percentage': accuracy,
        'ocr_confidence': round(ocr_conf, 4),
        'ocr_method': student_ocr.get('method', 'ocr'),
        'score_variance': score_variance,
        'review_flag_count': review_flags,
        'timings': timings,
        'questions': results,
    }


# ── Batch evaluation (concurrent) ────────────────────────────────────

def evaluate_batch(student_pdf_paths, reference_pdf_path,
                   eval_type='normal', max_marks=10):
    """
    Evaluate multiple students concurrently.
    Reference PDF is processed once and shared across all workers.
    """
    ref_ocr = extract_text_from_pdf(reference_pdf_path)
    ref_segments = segment_answers(ref_ocr)

    results = [None] * len(student_pdf_paths)
    max_workers = min(4, len(student_pdf_paths))

    def run(idx, path):
        try:
            return idx, evaluate_one(path, reference_pdf_path, ref_ocr, ref_segments,
                                     eval_type, max_marks)
        except Exception as e:
            return idx, {'student_file': os.path.basename(path), 'error': str(e)}

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = [pool.submit(run, i, p) for i, p in enumerate(student_pdf_paths)]
        for fut in as_completed(futures):
            idx, res = fut.result()
            results[idx] = res

    return results


# ── CLI ───────────────────────────────────────────────────────────────

def parse_args():
    """Parse CLI args: reference_pdf student_pdf [student_pdf ...] [--eval-type X] [--max-marks N]"""
    positional = []
    flags = {}
    args = sys.argv[1:]
    i = 0
    while i < len(args):
        if args[i] == '--eval-type' and i + 1 < len(args):
            flags['eval_type'] = args[i + 1]
            i += 2
        elif args[i] == '--max-marks' and i + 1 < len(args):
            flags['max_marks'] = int(args[i + 1])
            i += 2
        else:
            positional.append(args[i])
            i += 1
    return positional, flags


if __name__ == '__main__':
    positional, flags = parse_args()

    if len(positional) < 2:
        print(json.dumps({'error': 'Usage: python evaluation.py <reference_pdf> <student_pdf> [...] [--eval-type X] [--max-marks N]'}))
        sys.exit(1)

    reference_pdf = positional[0]
    student_pdfs = positional[1:]
    eval_type = flags.get('eval_type', 'normal')
    max_marks = flags.get('max_marks', 10)

    t0 = time.time()
    if len(student_pdfs) == 1:
        result = evaluate_one(student_pdfs[0], reference_pdf,
                              eval_type=eval_type, max_marks=max_marks)
    else:
        result = evaluate_batch(student_pdfs, reference_pdf,
                                eval_type=eval_type, max_marks=max_marks)

    print(json.dumps(result, ensure_ascii=False))
    sys.stdout.flush()
    sys.stderr.write(f'[eval] done in {time.time()-t0:.1f}s\n')
    sys.stderr.flush()
