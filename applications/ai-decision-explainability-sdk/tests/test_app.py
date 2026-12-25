import unittest
from src.app import ExplainabilitySDK

class TestExplainabilitySDK(unittest.TestCase):
    def setUp(self):
        self.sdk = ExplainabilitySDK()
        self.features = {"age": 45, "income": 70000, "credit_score": 620, "region": "NA"}
        self.importance = {"credit_score": 0.6, "income": 0.3, "age": 0.1}

    def test_decline_explanation_happy(self):
        explanation = self.sdk.explain(False, self.features, self.importance)
        self.assertIn("declined because of", explanation)
        self.assertIn("credit_score=620", explanation)
        self.assertIn("income=70000", explanation)

    def test_approval_explanation(self):
        explanation = self.sdk.explain(True, self.features, self.importance)
        self.assertEqual(explanation, "The request was approved.")

    def test_missing_overlap_raises(self):
        with self.assertRaises(ValueError):
            self.sdk.explain(False, {"foo": "bar"}, {"baz": 1.0})

if __name__ == "__main__":
    unittest.main()
