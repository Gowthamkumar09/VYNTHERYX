'''
solo.app
Core utilities for loading offline trajectories and generating self‑supervised tasks.
'''

import json
import random
from pathlib import Path
from typing import List, Dict, Any, Tuple


class OfflineTrajectoryDataset:
    """Load a trajectory log file where each line is a JSON object
    representing a step with at least ``state`` and ``action`` keys.
    """

    def __init__(self, path: str | Path):
        self.path = Path(path)
        self._steps: List[Dict[str, Any]] = []
        self._load()

    def _load(self) -> None:
        if not self.path.is_file():
            raise FileNotFoundError(f"Trajectory file not found: {self.path}")
        with self.path.open("r", encoding="utf-8") as f:
            for line_no, line in enumerate(f, 1):
                line = line.strip()
                if not line:
                    continue
                try:
                    step = json.loads(line)
                except json.JSONDecodeError as exc:
                    raise ValueError(f"Invalid JSON on line {line_no}: {exc}") from exc
                if "state" not in step or "action" not in step:
                    raise ValueError(f"Missing required keys on line {line_no}")
                self._steps.append(step)

    def __len__(self) -> int:
        return len(self._steps)

    def sample_task(self) -> Tuple[Any, Any]:
        """Return a (state, next_action) pair that can be used as a
        self‑supervised prediction task.
        """
        if len(self._steps) < 2:
            raise RuntimeError("Not enough steps to create a task")
        idx = random.randint(0, len(self._steps) - 2)
        state = self._steps[idx]["state"]
        next_action = self._steps[idx + 1]["action"]
        return state, next_action


def main() -> None:
    import argparse
    parser = argparse.ArgumentParser(description="Inspect an offline trajectory log.")
    parser.add_argument("path", help="Path to a trajectory log file (JSON lines).")
    args = parser.parse_args()
    try:
        ds = OfflineTrajectoryDataset(args.path)
        print(f"Loaded {len(ds)} steps from {args.path}")
        state, action = ds.sample_task()
        print("Sample task:")
        print(f"  State : {state!r}")
        print(f"  Next action (target) : {action!r}")
    except Exception as exc:
        print(f"Error: {exc}")


if __name__ == "__main__":
    main()
