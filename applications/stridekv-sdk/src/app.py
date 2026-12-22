import sys
from typing import List, Dict, Optional

class KVCache:
    """Simple in‑memory KV cache with adaptive reuse simulation."""
    def __init__(self, max_gpu_entries: int):
        self.storage: Dict[str, List[float]] = {}
        self.max_gpu = max_gpu_entries
        self.gpu_set: List[str] = []

    def add(self, key: str, vector: List[float]) -> None:
        self.storage[key] = vector

    def get(self, key: str) -> Optional[List[float]]:
        return self.storage.get(key)

    def _distance(self, v1: List[float], v2: List[float]) -> float:
        return sum((a - b) ** 2 for a, b in zip(v1, v2)) ** 0.5

    def reuse(self, query: List[float], threshold: float = 0.5) -> Optional[str]:
        """Return a cached key that is close enough to the query.
        If none are close, load a new key into the simulated GPU set.
        """
        for key in self.gpu_set:
            vec = self.storage.get(key)
            if vec is not None and self._distance(vec, query) <= threshold:
                return key
        # load a new entry
        for key in self.storage:
            if key not in self.gpu_set:
                if len(self.gpu_set) >= self.max_gpu:
                    self.gpu_set.pop(0)
                self.gpu_set.append(key)
                return key
        return None

def _demo() -> None:
    cache = KVCache(max_gpu_entries=2)
    cache.add("a", [0.0, 0.0])
    cache.add("b", [1.0, 1.0])
    cache.add("c", [0.5, 0.5])
    print("Added entries: a, b, c")
    result = cache.reuse([0.1, 0.1])
    print(f"Reuse result: {result}")

if __name__ == "__main__":
    _demo()
