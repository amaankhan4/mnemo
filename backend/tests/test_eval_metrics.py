from eval.metrics import mrr, ndcg_at_k, recall_at_k


def test_recall_at_k():
    relevant = {"a": 2, "b": 1}
    assert recall_at_k(["x", "a", "y"], relevant, 5) == 0.5
    assert recall_at_k(["a", "b"], relevant, 2) == 1.0
    assert recall_at_k([], relevant, 5) == 0.0


def test_mrr():
    relevant = {"a": 2}
    assert mrr(["x", "y", "a"], relevant) == 1 / 3
    assert mrr(["a"], relevant) == 1.0
    assert mrr(["x"], relevant) == 0.0


def test_ndcg_prefers_high_grades_first():
    relevant = {"a": 2, "b": 1}
    assert ndcg_at_k(["a", "b"], relevant, 10) == 1.0
    assert ndcg_at_k(["b", "a"], relevant, 10) < 1.0


def test_ndcg_without_relevant_is_zero():
    assert ndcg_at_k(["x"], {}, 10) == 0.0
