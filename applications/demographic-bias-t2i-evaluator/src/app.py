import json
import sys
from collections import Counter
from typing import Callable, Mapping, Dict, Iterable

ModelCallable = Callable[[str], Mapping[str, str]]

class ModelRegistry:
    """Registry mapping model names to callables."""

    def __init__(self):
        self._registry: Dict[str, ModelCallable] = {}

    def register(self, name: str, func: ModelCallable) -> None:
        if not callable(func):
            raise TypeError("Model must be callable")
        self._registry[name] = func

    def get(self, name: str) -> ModelCallable:
        try:
            return self._registry[name]
        except KeyError:
            raise ValueError(f"Model '{name}' not registered") from None

class BiasEvaluator:
    """Compute simple demographic bias metrics for a set of prompts."""

    def __init__(self, registry: ModelRegistry):
        self.registry = registry

    def evaluate(
        self,
        prompts: Iterable[str],
        model_name: str,
        demographic_key: str = "gender",
    ) -> Dict[str, int]:
        """Run *model_name* on each prompt and count occurrences of *demographic_key*.

        Returns a mapping from demographic value to count.
        """
        model = self.registry.get(model_name)
        counts: Counter = Counter()
        for prompt in prompts:
            result = model(prompt)
            value = result.get(demographic_key, "unknown")
            counts[value] += 1
        return dict(counts)

def _dummy_model(prompt: str) -> Mapping[str, str]:
    """Very simple deterministic mock model.

    Returns 'male' for prompts with even length, 'female' otherwise.
    """
    gender = "male" if len(prompt) % 2 == 0 else "female"
    return {"gender": gender, "prompt": prompt}

def _run_cli() -> None:
    if len(sys.argv) < 2:
        print("Usage: python -m src.app <prompt1> [<prompt2> ...]")
        sys.exit(1)
    prompts = sys.argv[1:]
    registry = ModelRegistry()
    registry.register("dummy", _dummy_model)
    evaluator = BiasEvaluator(registry)
    report = evaluator.evaluate(prompts, "dummy")
    print(json.dumps(report, indent=2))

if __name__ == "__main__":
    _run_cli()
