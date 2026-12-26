import unittest
from src.app import MOGEPAEngine

class TestMOGEPAEngine(unittest.TestCase):
    def test_pareto_frontier_basic(self):
        candidates = [
            {"prompt": "P1", "accuracy": 0.9, "cost": 100},
            {"prompt": "P2", "accuracy": 0.8, "cost": 200},
            {"prompt": "P3", "accuracy": 0.95, "cost": 90}
        ]
        engine = MOGEPAEngine(candidates)
        frontier = engine.compute_pareto_frontier()
        self.assertEqual(len(frontier), 1)
        self.assertEqual(frontier[0]['prompt'], "P3")

    def test_pareto_frontier_multiple(self):
        candidates = [
            {"prompt": "P1", "accuracy": 0.9, "cost": 100},
            {"prompt": "P2", "accuracy": 0.95, "cost": 150}
        ]
        engine = MOGEPAEngine(candidates)
        frontier = engine.compute_pareto_frontier()
        self.assertEqual(len(frontier), 2)

    def test_empty_candidates(self):
        engine = MOGEPAEngine([])
        frontier = engine.compute_pareto_frontier()
        self.assertEqual(len(frontier), 0)

if __name__ == '__main__':
    unittest.main()
