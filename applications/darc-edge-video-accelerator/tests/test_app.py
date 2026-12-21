import tempfile
import unittest
from pathlib import Path

from src.app import DARCController, drift_score, read_frame_file, _cli


class TestDARCController(unittest.TestCase):
    def test_first_frame_becomes_anchor(self):
        anchor, feedback = DARCController().process_frame(b"frame_data")
        self.assertEqual(anchor, b"frame_data")
        self.assertEqual(feedback, bytes([128]) * len(b"frame_data"))

    def test_low_drift_reuses_anchor(self):
        ctrl = DARCController(drift_threshold=0.08)
        base = bytes([120]) * 1000
        ctrl.process_frame(base)
        anchor, _ = ctrl.process_frame(bytes([121]) * 1000)
        self.assertEqual(anchor, base)
        self.assertEqual(ctrl.stats()["reuses"], 1)

    def test_high_drift_reanchors(self):
        ctrl = DARCController(drift_threshold=0.08)
        ctrl.process_frame(bytes([10]) * 1000)
        fresh = bytes([240]) * 1000
        anchor, _ = ctrl.process_frame(fresh)
        self.assertEqual(anchor, fresh)
        self.assertEqual(ctrl.stats()["reanchors"], 2)

    def test_previous_anchor_seeds_and_is_validated(self):
        ctrl = DARCController()
        anchor, _ = ctrl.process_frame(bytes([121]) * 100, bytes([120]) * 100)
        self.assertEqual(anchor, bytes([120]) * 100)
        with self.assertRaises(ValueError):
            ctrl.process_frame(b"x", "not_bytes")
        with self.assertRaises(ValueError):
            ctrl.process_frame(b"x", b"")

    def test_invalid_inputs_raise(self):
        ctrl = DARCController()
        with self.assertRaises(ValueError):
            ctrl.process_frame("not_bytes")
        with self.assertRaises(ValueError):
            ctrl.process_frame(b"")
        with self.assertRaises(ValueError):
            DARCController(drift_threshold=2)

    def test_drift_score_bounds(self):
        self.assertEqual(drift_score(b"\x00" * 10, b"\x00" * 10), 0.0)
        self.assertEqual(drift_score(b"\xff" * 10, b"\x00" * 10), 1.0)
        self.assertGreater(drift_score(b"\x00" * 20, b"\x00" * 10), 0.4)

    def test_read_frame_file_is_bounded(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "frame.bin"
            p.write_bytes(b"x" * 100)
            self.assertEqual(read_frame_file(p, max_bytes=100), b"x" * 100)
            with self.assertRaises(ValueError):
                read_frame_file(p, max_bytes=10)

    def test_cli_demo_and_missing_arg(self):
        self.assertEqual(_cli(["--demo"]), 0)
        self.assertEqual(_cli([]), 2)
        self.assertEqual(_cli(["/no/such/file.bin"]), 1)


if __name__ == "__main__":
    unittest.main()
