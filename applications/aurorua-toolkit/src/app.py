"""AuroRUA Toolkit core module."""

import json
import os
import sys
from typing import List, Dict, Any

class AuroRUA:
    """Modular harness for reflective fine‑tuning of VLMs for robot use."""

    def __init__(self, config_path: str):
        if not os.path.isfile(config_path):
            raise FileNotFoundError(f"Config file not found: {config_path}")
        self.config = self._load_config(config_path)

    def _load_config(self, path: str) -> Dict[str, Any]:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)

    def run_fine_tuning(self, dataset: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Simulate a reflective fine‑tuning loop.

        Returns a summary dict with number of steps and a mock loss.
        """
        if not isinstance(dataset, list):
            raise TypeError("Dataset must be a list of examples.")
        steps = len(dataset)
        loss = 1.0 / (steps + 1) if steps else 0.0
        return {"steps": steps, "final_loss": loss}

def _cli():
    if len(sys.argv) != 3:
        print("Usage: python -m src.app <config.json> <data.json>")
        sys.exit(1)
    config_path, data_path = sys.argv[1], sys.argv[2]
    with open(data_path, "r", encoding="utf-8") as f:
        dataset = json.load(f)
    trainer = AuroRUA(config_path)
    result = trainer.run_fine_tuning(dataset)
    print(f"Fine‑tuning completed: {result}")

if __name__ == "__main__":
    _cli()