"""Ranking metrics for the search evaluation.

All functions take a ranked list of document keys and a relevance map
{key: grade} where grade 2 = highly relevant, 1 = partially relevant.
"""

import math


def recall_at_k(ranked: list[str], relevant: dict[str, int], k: int) -> float:
    if not relevant:
        return 0.0
    retrieved = set(ranked[:k])
    found = sum(1 for key in relevant if key in retrieved)
    return found / len(relevant)


def mrr(ranked: list[str], relevant: dict[str, int]) -> float:
    for rank, key in enumerate(ranked, start=1):
        if relevant.get(key, 0) > 0:
            return 1.0 / rank
    return 0.0


def ndcg_at_k(ranked: list[str], relevant: dict[str, int], k: int) -> float:
    def dcg(grades: list[int]) -> float:
        return sum((2**grade - 1) / math.log2(index + 2) for index, grade in enumerate(grades))

    gains = [relevant.get(key, 0) for key in ranked[:k]]
    ideal = sorted(relevant.values(), reverse=True)[:k]
    ideal_dcg = dcg(ideal)
    return dcg(gains) / ideal_dcg if ideal_dcg > 0 else 0.0
