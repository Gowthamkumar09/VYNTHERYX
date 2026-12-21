import unittest
import tempfile
import json
from pathlib import Path
from src.app import OfflineTrajectoryDataset

class TestOfflineTrajectoryDataset(unittest.TestCase):
    def setUp(self):
        # create a temporary trajectory file
        self.tmp = tempfile.NamedTemporaryFile(delete=False, mode='w', encoding='utf-8')
        steps = [
            {"state": "s0", "action": "a0"},
            {"state": "s1", "action": "a1"},
            {"state": "s2", "action": "a2"},
        ]
        for step in steps:
            self.tmp.write(json.dumps(step) + "\n")
        self.tmp.close()
        self.path = Path(self.tmp.name)

    def tearDown(self):
        self.path.unlink()

    def test_load_success(self):
        ds = OfflineTrajectoryDataset(self.path)
        self.assertEqual(len(ds), 3)

    def test_missing_keys(self):
        bad = tempfile.NamedTemporaryFile(delete=False, mode='w', encoding='utf-8')
        bad.write('{"state":"s"}\n')
        bad.close()
        with self.assertRaises(ValueError):
            OfflineTrajectoryDataset(bad.name)
        Path(bad.name).unlink()

    def test_invalid_json(self):
        bad = tempfile.NamedTemporaryFile(delete=False, mode='w', encoding='utf-8')
        bad.write('not a json\n')
        bad.close()
        with self.assertRaises(ValueError):
            OfflineTrajectoryDataset(bad.name)
        Path(bad.name).unlink()

    def test_sample_task(self):
        ds = OfflineTrajectoryDataset(self.path)
        state, action = ds.sample_task()
        self.assertIn(state, ["s0", "s1"])
        self.assertIn(action, ["a1", "a2"])

    def test_not_enough_steps(self):
        single = tempfile.NamedTemporaryFile(delete=False, mode='w', encoding='utf-8')
        single.write(json.dumps({"state":"s","action":"a"})+"\n")
        single.close()
        ds = OfflineTrajectoryDataset(single.name)
        with self.assertRaises(RuntimeError):
            ds.sample_task()
        Path(single.name).unlink()

if __name__ == "__main__":
    unittest.main()
