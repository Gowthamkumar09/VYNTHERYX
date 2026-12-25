import json
import sys
from typing import Dict, Any, List, Tuple

class ExplainabilitySDK:
    """Simple SDK to generate human‑readable explanations for AI decisions."""

    def explain(self, decision: bool, features: Dict[str, Any], importance: Dict[str, float]) -> str:
        """
        Generate an explanation.

        Args:
            decision: True for approved, False for declined.
            features: Mapping of feature names to their values used in the model.
            importance: Mapping of feature names to a numeric importance score.

        Returns:
            A string explanation.

        Raises:
            ValueError: If importance does not contain any of the feature keys.
        """
        if decision:
            return "The request was approved."
        if not importance:
            raise ValueError("Importance mapping cannot be empty.")
        # Find features present in both dicts
        common = {k: v for k, v in importance.items() if k in features}
        if not common:
            raise ValueError("No overlapping features between importance and provided features.")
        # Sort by importance descending and take top 3
        top_features: List[Tuple[str, float]] = sorted(common.items(), key=lambda item: item[1], reverse=True)[:3]
        parts = [f"{name}={features[name]}" for name, _ in top_features]
        return f"The request was declined because of: {', '.join(parts)}."

def _cli() -> None:
    """
    Simple command line interface.
    Expects a JSON object on stdin with keys: decision, features, importance.
    Prints the generated explanation.
    """
    try:
        payload = json.load(sys.stdin)
        sdk = ExplainabilitySDK()
        explanation = sdk.explain(
            decision=payload.get("decision"),
            features=payload.get("features", {}),
            importance=payload.get("importance", {})
        )
        print(explanation)
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    _cli()
