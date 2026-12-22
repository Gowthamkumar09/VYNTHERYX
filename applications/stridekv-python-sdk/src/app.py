"""Simple KV cache SDK with reuse decision."""
from __future__ import annotations
import sys
import difflib
from typing import Any, Dict

class KVCache:
    """In‑memory key‑value store for KV cache entries."""
    def __init__(self) -> None:
        self._store: Dict[str, Any] = {}

    def add(self, key: str, value: Any) -> None:
        """Add or replace an entry."""
        self._store[key] = value

    def get(self, key: str) -> Any:
        """Retrieve an entry; raises KeyError if missing."""
        return self._store[key]

def similarity(a: str, b: str) -> float:
    """Return a similarity ratio between 0 and 1 using SequenceMatcher."""
    return difflib.SequenceMatcher(None, a, b).ratio()

def should_reuse(prev_query: str, new_query: str, threshold: float) -> bool:
    """
    Decide whether to reuse KV cache based on similarity.
    Reuse if similarity >= 1 - threshold.
    """
    if not 0 <= threshold <= 1:
        raise ValueError("threshold must be between 0 and 1")
    return similarity(prev_query, new_query) >= 1 - threshold

def _cli() -> None:
    if len(sys.argv) != 4:
        print("Usage: python -m src.app <prev_query> <new_query> <threshold>")
        sys.exit(1)
    prev, new, thr = sys.argv[1], sys.argv[2], float(sys.argv[3])
    reuse = should_reuse(prev, new, thr)
    print(f"Reuse: {reuse}")

if __name__ == "__main__":
    _cli()
