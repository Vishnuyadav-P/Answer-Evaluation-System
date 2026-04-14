"""
Semantic Embeddings Engine — Generates sentence embeddings and computes similarity.

Uses Sentence Transformers (all-MiniLM-L6-v2) as primary model,
with TF-IDF fallback when transformer models are unavailable.
"""

import os
# Tell transformers/sentence-transformers to use PyTorch only — avoids
# Keras 3 / tf-keras incompatibility errors when TensorFlow is installed.
os.environ.setdefault('USE_TF', '0')
os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '3')

import sys
import json
import numpy as np

try:
    from sentence_transformers import SentenceTransformer
    ST_AVAILABLE = True
except ImportError:
    ST_AVAILABLE = False

from sklearn.metrics.pairwise import cosine_similarity
from sklearn.feature_extraction.text import TfidfVectorizer

# ── Model singleton ──────────────────────────────────────────────────

_st_model = None
MODEL_NAME = "all-MiniLM-L6-v2"


def get_model():
    """Load Sentence Transformer model (cached singleton)."""
    global _st_model
    if _st_model is None and ST_AVAILABLE:
        _st_model = SentenceTransformer(MODEL_NAME)
    return _st_model


# ── Embedding generation ─────────────────────────────────────────────

def generate_embeddings(texts):
    """
    Generate dense embeddings for a list of texts.
    Returns numpy array of shape (n_texts, embedding_dim).
    """
    model = get_model()
    if model is not None:
        embeddings = model.encode(texts, convert_to_numpy=True, show_progress_bar=False)
        return embeddings

    # Fallback: TF-IDF sparse vectors
    vectorizer = TfidfVectorizer(max_features=512)
    tfidf_matrix = vectorizer.fit_transform(texts)
    return tfidf_matrix.toarray()


def compute_similarity(embedding_a, embedding_b):
    """Compute cosine similarity between two embedding vectors."""
    if embedding_a.ndim == 1:
        embedding_a = embedding_a.reshape(1, -1)
    if embedding_b.ndim == 1:
        embedding_b = embedding_b.reshape(1, -1)
    return float(cosine_similarity(embedding_a, embedding_b)[0][0])


def compute_similarity_matrix(student_embeddings, reference_embeddings):
    """
    Compute pairwise cosine similarity between student and reference embeddings.
    Returns matrix of shape (n_student, n_reference).
    """
    return cosine_similarity(student_embeddings, reference_embeddings).tolist()


def batch_similarity(student_answers, reference_answers):
    """
    Compute per-question similarity between student and reference answers.

    Args:
        student_answers: list of answer strings
        reference_answers: list of reference strings (same length)

    Returns:
        list of similarity scores (one per question)
    """
    all_texts = student_answers + reference_answers
    embeddings = generate_embeddings(all_texts)

    n = len(student_answers)
    student_embs = embeddings[:n]
    reference_embs = embeddings[n:]

    scores = []
    for i in range(n):
        sim = compute_similarity(student_embs[i], reference_embs[i])
        scores.append(round(max(0, min(1, sim)), 4))

    return scores


# ── CLI entry point ──────────────────────────────────────────────────
if __name__ == "__main__":
    # Expects JSON via stdin: {"student_answers": [...], "reference_answers": [...]}
    input_data = json.loads(sys.stdin.read())
    student = input_data["student_answers"]
    reference = input_data["reference_answers"]
    scores = batch_similarity(student, reference)
    print(json.dumps({"similarity_scores": scores}))
