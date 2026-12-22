import unittest
import json
import os
import tempfile
from src.app import AuroRUA

class TestAuroRUA(unittest.TestCase):
    def setUp(self):
        # temporary config
        self.cfg = tempfile.NamedTemporaryFile(delete=False, mode='w', suffix='.json')
        json.dump({"param": "value"}, self.cfg)
        self.cfg.close()
        # temporary dataset
        self.ds = tempfile.NamedTemporaryFile(delete=False, mode='w', suffix='.json')
        json.dump([{"input": "img1", "action": "pick"}], self.ds)
        self.ds.close()

    def tearDown(self):
        os.unlink(self.cfg.name)
        os.unlink(self.ds.name)

    def test_load_config_success(self):
        trainer = AuroRUA(self.cfg.name)
        self.assertEqual(trainer.config["param"], "value")

    def test_load_config_missing(self):
        with self.assertRaises(FileNotFoundError):
            AuroRUA("nonexistent.json")

    def test_run_fine_tuning(self):
        trainer = AuroRUA(self.cfg.name)
        dataset = [{"input": "img1"}, {"input": "img2"}]
        result = trainer.run_fine_tuning(dataset)
        self.assertEqual(result["steps"], 2)
        self.assertAlmostEqual(result["final_loss"], 1/3)

    def test_run_fine_tuning_invalid_dataset(self):
        trainer = AuroRUA(self.cfg.name)
        with self.assertRaises(TypeError):
            trainer.run_fine_tuning("not a list")

if __name__ == "__main__":
    unittest.main()
