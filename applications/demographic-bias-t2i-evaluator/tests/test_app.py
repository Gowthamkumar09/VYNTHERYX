import unittest
from src.app import ModelRegistry, BiasEvaluator

class TestBiasEvaluator(unittest.TestCase):
    def setUp(self):
        self.registry = ModelRegistry()
        def model(prompt):
            return {"gender": "male" if prompt.startswith("M") else "female"}
        self.registry.register("test", model)
        self.evaluator = BiasEvaluator(self.registry)

    def test_evaluate_counts(self):
        prompts = ["Mike works", "Anna cooks", "Mike paints", "Bob drives"]
        result = self.evaluator.evaluate(prompts, "test")
        self.assertEqual(result, {"male": 2, "female": 2})

    def test_unknown_key(self):
        prompts = ["any"]
        result = self.evaluator.evaluate(prompts, "test", demographic_key="age")
        self.assertEqual(result, {"unknown": 1})

    def test_unregistered_model_raises(self):
        with self.assertRaises(ValueError):
            self.evaluator.evaluate(["test"], "nonexistent")

if __name__ == "__main__":
    unittest.main()
