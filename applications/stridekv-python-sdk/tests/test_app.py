import unittest
from src.app import KVCache, should_reuse

class TestKVCache(unittest.TestCase):
    def test_add_get(self):
        cache = KVCache()
        cache.add("a", 1)
        self.assertEqual(cache.get("a"), 1)

    def test_reuse_true(self):
        self.assertTrue(should_reuse("hello", "hello!", 0.2))

    def test_reuse_false(self):
        self.assertFalse(should_reuse("foo", "bar", 0.1))

    def test_invalid_threshold(self):
        with self.assertRaises(ValueError):
            should_reuse("x", "y", -0.1)

if __name__ == "__main__":
    unittest.main()
