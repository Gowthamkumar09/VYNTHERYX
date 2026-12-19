import unittest
from src.app import score

class TestScore(unittest.TestCase):
    def test_score_range(self):
        s=score("What is AI?","Artificial intelligence is ...")
        self.assertIsInstance(s,float)
        self.assertGreaterEqual(s,0.0)
        self.assertLessEqual(s,1.0)
    def test_empty(self):
        self.assertEqual(score("",""),0.0)
        self.assertEqual(score("question",""),0.0)
        self.assertEqual(score("","evidence"),0.0)

if __name__=="__main__":
    unittest.main()
