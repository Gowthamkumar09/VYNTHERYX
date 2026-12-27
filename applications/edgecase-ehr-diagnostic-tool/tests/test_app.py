import unittest
from src.app import EdgeCaseEHRApp

class TestEdgeCaseEHRApp(unittest.TestCase):
    def setUp(self):
        self.app = EdgeCaseEHRApp()

    def test_predict_happy_path(self):
        symptoms = ["fever", "rash", "mucosal lesions"]
        diagnosis = self.app.predict(symptoms)
        self.assertEqual(diagnosis, "Stevens-Johnson Syndrome")

    def test_predict_partial_match(self):
        # Providing extra symptoms should still match.
        symptoms = ["fever", "rash", "mucosal lesions", "headache"]
        diagnosis = self.app.predict(symptoms)
        self.assertEqual(diagnosis, "Stevens-Johnson Syndrome")

    def test_predict_no_match_raises(self):
        symptoms = ["cough", "sore throat"]
        with self.assertRaises(ValueError) as cm:
            self.app.predict(symptoms)
        self.assertIn("No matching diagnosis", str(cm.exception))

if __name__ == "__main__":
    unittest.main()
