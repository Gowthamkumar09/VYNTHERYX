import unittest
from src.app import DARCController

class TestDARCController(unittest.TestCase):
    def setUp(self):
        self.ctrl = DARCController()
        self.sample = b'frame_data'

    def test_process_frame_returns_anchor_and_feedback(self):
        anchor, feedback = self.ctrl.process_frame(self.sample)
        self.assertEqual(anchor, self.sample)
        self.assertEqual(feedback, self.sample)

    def test_process_frame_with_previous_anchor(self):
        prev = b'prev_anchor'
        anchor, feedback = self.ctrl.process_frame(self.sample, prev)
        self.assertEqual(anchor, prev)
        self.assertEqual(feedback, self.sample)

    def test_invalid_input_raises(self):
        with self.assertRaises(ValueError):
            self.ctrl.process_frame("not_bytes")

if __name__ == "__main__":
    unittest.main()