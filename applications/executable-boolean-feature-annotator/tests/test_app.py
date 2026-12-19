import unittest
from src.app import TokenMatchNode, AndNode, OrNode, NotNode, BooleanFeatureAnnotator

class TestBooleanFeatureAnnotator(unittest.TestCase):
    def test_token_match_node(self):
        node = TokenMatchNode("test", position=0)
        ctx = {"tokens": ["This", "is", "a", "test"], "target_index": 3}
        self.assertTrue(node.evaluate(ctx))

    def test_and_node(self):
        node = AndNode(TokenMatchNode("hello", position=0), TokenMatchNode("world", position=1))
        ctx_true = {"tokens": ["hello", "world"], "target_index": 0}
        ctx_false = {"tokens": ["hello", "earth"], "target_index": 0}
        self.assertTrue(node.evaluate(ctx_true))
        self.assertFalse(node.evaluate(ctx_false))

    def test_benchmark_metrics(self):
        predicate = TokenMatchNode("target")
        annotator = BooleanFeatureAnnotator(1, predicate)
        dataset = [
            {"tokens": ["target"], "ground_truth_active": True},
            {"tokens": ["other"], "ground_truth_active": False}
        ]
        metrics = annotator.benchmark(dataset)
        self.assertEqual(metrics["true_positives"], 1)
        self.assertEqual(metrics["true_negatives"], 1)
        self.assertEqual(metrics["f1"], 1.0)

if __name__ == "__main__":
    unittest.main()
