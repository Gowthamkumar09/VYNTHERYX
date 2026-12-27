import unittest
from src.app import DeletionScanner

class TestDeletionScanner(unittest.TestCase):
    def setUp(self):
        self.scanner = DeletionScanner(max_lines=1000, max_files=10)

    def test_happy_path_allowed(self):
        result = self.scanner.evaluate(500, 5)
        self.assertTrue(result["passed"])
        self.assertFalse(result["exceeds_lines"])
        self.assertFalse(result["exceeds_files"])

    def test_edge_case_exceeds_lines(self):
        result = self.scanner.evaluate(1500, 2)
        self.assertFalse(result["passed"])
        self.assertTrue(result["exceeds_lines"])

    def test_error_negative_values(self):
        with self.assertRaises(ValueError):
            self.scanner.evaluate(-10, 5)

if __name__ == "__main__":
    unittest.main()
