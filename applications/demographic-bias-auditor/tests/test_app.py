import unittest
from src.app import compute_bias

class TestComputeBias(unittest.TestCase):
    def test_happy_path(self):
        data = {"doctor": {"male": 80, "female": 20}, "nurse": {"male": 10, "female": 90}}
        scores = compute_bias(data)
        self.assertAlmostEqual(scores["doctor"], 0.6)
        self.assertAlmostEqual(scores["nurse"], 0.8)

    def test_empty_counts(self):
        data = {"engineer": {"male": 0, "female": 0}}
        scores = compute_bias(data)
        self.assertEqual(scores["engineer"], 0.0)

    def test_invalid_input(self):
        with self.assertRaises(TypeError):
            compute_bias(None)

if __name__ == "__main__":
    unittest.main()