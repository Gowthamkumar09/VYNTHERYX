import unittest
from src.app import DARC

class TestDARC(unittest.TestCase):
    def test_reanchor_returns_duplicate(self):
        darc = DARC()
        def eval_fn(x):
            return x * 2
        a, b = darc.reanchor(3, eval_fn)
        self.assertEqual(a, 6)
        self.assertEqual(b, 6)
        self.assertIs(a, b)
    def test_reanchor_with_string(self):
        darc = DARC()
        def eval_fn(s):
            return s.upper()
        a, b = darc.reanchor('test', eval_fn)
        self.assertEqual(a, 'TEST')
        self.assertEqual(b, 'TEST')

if __name__ == '__main__':
    unittest.main()
