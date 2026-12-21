import json, random, math
from typing import List, Dict, Tuple, Any

class SoloTrainer:
    """Simple SOLO‑style trainer using only the Python standard library.
    It works with tabular Q‑learning on discrete states/actions.
    """

    def __init__(self, gamma: float = 0.99, alpha: float = 0.1, epsilon: float = 0.2):
        self.gamma = gamma          # discount factor
        self.alpha = alpha          # learning rate
        self.epsilon = epsilon      # exploration rate
        self.trajectories: List[Dict] = []
        self.tasks: List[Tuple[Any, Any, Any]] = []
        self.q_table: Dict[Tuple[Any, Any], float] = {}

    # ---------------------------------------------------------------------
    # Data handling
    # ---------------------------------------------------------------------
    def load_trajectories(self, data: List[Dict]) -> None:
        """Accept a list of trajectory dictionaries.
        Each dict must contain the keys: 'state', 'action', 'next_state',
        'reward' and optionally 'done'.
        """
        required = {'state', 'action', 'next_state', 'reward'}
        for entry in data:
            if not required.issubset(entry):
                raise ValueError(f"Trajectory entry missing required keys: {entry}")
        self.trajectories = data
        self._generate_tasks()

    def _generate_tasks(self) -> None:
        """Create (state, action, next_state) tuples from loaded trajectories."""
        self.tasks = []
        for entry in self.trajectories:
            self.tasks.append((entry['state'], entry['action'], entry['next_state']))

    def generate_tasks(self) -> List[Tuple[Any, Any, Any]]:
        """Public accessor for the self‑supervised tasks."""
        return list(self.tasks)

    # ---------------------------------------------------------------------
    # RL core
    # ---------------------------------------------------------------------
    def _q(self, state: Any, action: Any) -> float:
        return self.q_table.get((state, action), 0.0)

    def select_action(self, state: Any) -> Any:
        """Epsilon‑greedy action selection based on current Q‑values.
        The set of possible actions is inferred from the loaded data.
        """
        possible_actions = {entry['action'] for entry in self.trajectories}
        if random.random() < self.epsilon:
            return random.choice(list(possible_actions))
        # choose action with highest Q value
        best_action = None
        best_value = -math.inf
        for a in possible_actions:
            val = self._q(state, a)
            if val > best_value:
                best_value = val
                best_action = a
        return best_action if best_action is not None else random.choice(list(possible_actions))

    def train_policy(self, episodes: int = 10) -> None:
        """Perform TD updates over the self‑supervised tasks.
        For each episode we iterate over all tasks once.
        """
        if not self.tasks:
            raise RuntimeError("No tasks available – call load_trajectories first.")
        for _ in range(episodes):
            random.shuffle(self.tasks)
            for state, action, next_state in self.tasks:
                # Simple reward proxy: +1 for reaching a new state, else 0
                reward = 1 if next_state != state else 0
                # Max Q for next state
                possible_actions = {e['action'] for e in self.trajectories}
                max_next_q = max(self._q(next_state, a) for a in possible_actions)
                # TD target
                target = reward + self.gamma * max_next_q
                # Update rule
                old = self._q(state, action)
                self.q_table[(state, action)] = old + self.alpha * (target - old)

    def evaluate(self, start_state: Any, steps: int = 10) -> List[Tuple[Any, Any, Any]]:
        """Run the learned policy from a start state and return the trajectory.
        Returns a list of (state, action, next_state) tuples.
        """
        trajectory = []
        state = start_state
        for _ in range(steps):
            action = self.select_action(state)
            # Find a matching next_state from the original data (if any)
            matches = [e['next_state'] for e in self.trajectories if e['state'] == state and e['action'] == action]
            next_state = matches[0] if matches else state  # stay in place if unknown
            trajectory.append((state, action, next_state))
            state = next_state
        return trajectory

    # ---------------------------------------------------------------------
    # CLI demo
    # ---------------------------------------------------------------------
    def _demo(self) -> None:
        demo_data = [
            {"state": 0, "action": "right", "next_state": 1, "reward": 0},
            {"state": 1, "action": "right", "next_state": 2, "reward": 0},
            {"state": 2, "action": "right", "next_state": 3, "reward": 1},
            {"state": 3, "action": "left",  "next_state": 2, "reward": 0},
        ]
        self.load_trajectories(demo_data)
        print("Generated tasks:", self.generate_tasks())
        self.train_policy(episodes=20)
        print("Q‑table after training:")
        for k, v in self.q_table.items():
            print(f"  {k}: {v:.3f}")
        traj = self.evaluate(start_state=0, steps=5)
        print("Sample evaluation trajectory:")
        for s, a, ns in traj:
            print(f"  {s} --{a}--> {ns}")

if __name__ == "__main__":
    trainer = SoloTrainer()
    trainer._demo()
