import unittest
from src.app import KVCache

class TestKVCache(unittest.TestCase):
    def test_add_and_get(self):
        cache = KVCache(1)
        cache.add("x", [0.2, 0.3])
        self.assertEqual(cache.get("x"), [0.2, 0.3])
        self.assertIsNone(cache.get("y"))

    def test_reuse_hits_gpu(self):
        cache = KVCache(2)
        cache.add("k1", [0.0, 0.0])
        cache.add("k2", [1.0, 1.0])
        # First call loads k1 into GPU set
        cache.reuse([0.0, 0.0])
        result = cache.reuse([0.05, 0.05], threshold=0.1)
        self.assertEqual(result, "k1")

    def test_reuse_loads_new_when_no_close(self):
        cache = KVCache(1)
        cache.add("k1", [0.0, 0.0])
        cache.add("k2", [10.0, 10.0])
        cache.reuse([0.0, 0.0])  # loads k1
        result = cache.reuse([10.0, 10.0])
        self.assertEqual(result, "k2")
        self.assertIn("k2", cache.gpu_set)

if __name__ == "__main__":
    unittest.main()
