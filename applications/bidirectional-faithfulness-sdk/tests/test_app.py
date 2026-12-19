import unittest
from src.app import FaithfulnessVerifier

class TestFaithfulnessVerifier(unittest.TestCase):
    def setUp(self):
        self.verifier = FaithfulnessVerifier(threshold=0.5)

    def test_faithful_claim(self):
        source = "Apple released the new M3 MacBook Pro featuring advanced graphical capabilities in late 2023."
        claim = "The M3 MacBook Pro was released by Apple in late 2023."
        result = self.verifier.verify(claim, source)
        self.assertTrue(result["faithful"])
        self.assertGreaterEqual(result["bidirectional_score"], 0.5)

    def test_unfaithful_claim(self):
        source = "Photosynthesis in plants converts solar energy into chemical energy."
        claim = "Quantum computers utilize qubits for complex cryptography."
        result = self.verifier.verify(claim, source)
        self.assertFalse(result["faithful"])
        self.assertLess(result["bidirectional_score"], 0.5)

    def test_empty_inputs(self):
        result = self.verifier.verify("", "Some source text")
        self.assertFalse(result["faithful"])
        self.assertEqual(result["bidirectional_score"], 0.0)

if __name__ == "__main__":
    unittest.main()
