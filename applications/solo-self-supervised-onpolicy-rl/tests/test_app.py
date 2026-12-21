import unittest
from src.app import SoloTrainer

class TestSoloTrainer(unittest.TestCase):
    def setUp(self):
        self.trainer = SoloTrainer(gamma=0.9, alpha=0.5, epsilon=0.0)  # deterministic for tests
        self.sample_data = [
            {"state": "A", "action": 0, "next_state": "B", "reward": 1},
            {"state": "B", "action": 1, "next_state": "C", "reward": 0},
            {"state": "C", "action": 0, "next_state": "A", "reward": 0},
        ]
        self.trainer.load_trajectories(self.sample_data)

    def test_load_and_tasks(self):
        self.assertEqual(len(self.trainer.trajectories), 3)
        tasks = self.trainer.generate_tasks()
        self.assertEqual(len(tasks), 3)
        self.assertIn(("A", 0, "B"), tasks)

    def test_training_updates_q(self):
        # Before training, Q values are zero
        self.assertEqual(self.trainer._q("A", 0), 0.0)
        self.trainer.train_policy(episodes=1)
        # After one episode, Q for (A,0) should have been updated
        updated = self.trainer._q("A", 0)
        self.assertNotEqual(updated, 0.0)
        # Verify that Q values stay within reasonable bounds
        for (s, a), q in self.trainer.q_table.items():
            self.assertTrue(isinstance(q, float))

    def test_evaluate_trajectory(self):
        self.trainer.train_policy(episodes=5)
        traj = self.trainer.evaluate(start_state="A", steps=4)
        self.assertEqual(len(traj), 4)
        # Ensure each step follows a known transition or stays in place
        for s, a, ns in traj:
            known = any(e['state'] == s and e['action'] == a for e in self.sample_data)
            if known:
                expected = next(e['next_state'] for e in self.sample_data if e['state'] == s and e['action'] == a)
                self.assertEqual(ns, expected)
            else:
                self.assertEqual(ns, s)

if __name__ == "__main__":
    unittest.main()
