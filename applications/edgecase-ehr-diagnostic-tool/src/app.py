import sys
from typing import List, Set, Tuple

class EdgeCaseEHRApp:
    """Simple rule‑based diagnostic tool using a hard‑coded rare‑case knowledge base."""

    def __init__(self) -> None:
        # Each entry maps a frozenset of symptoms to a diagnosis string.
        self._knowledge_base: List[Tuple[Set[str], str]] = [
            ({"fever", "rash", "mucosal lesions"}, "Stevens-Johnson Syndrome"),
            ({"progressive weakness", "ptosis", "diplopia"}, "Myasthenia Gravis"),
            ({"abdominal pain", "bloody diarrhea", "fever"}, "Ulcerative Colitis Flare"),
        ]

    def predict(self, symptoms: List[str]) -> str:
        """Return a diagnosis whose symptom set is a subset of the provided symptoms.

        Args:
            symptoms: List of symptom strings supplied by the user.
        Returns:
            Diagnosis string.
        Raises:
            ValueError: If no matching case is found.
        """
        normalized = {s.strip().lower() for s in symptoms if s.strip()}
        for case_symptoms, diagnosis in self._knowledge_base:
            case_norm = {s.lower() for s in case_symptoms}
            if case_norm.issubset(normalized):
                return diagnosis
        raise ValueError("No matching diagnosis found for the given symptoms.")

    def available_cases(self) -> List[Tuple[Set[str], str]]:
        """Expose the internal knowledge base for inspection or testing."""
        return self._knowledge_base


def _parse_cli_args(args: List[str]) -> List[str]:
    if not args:
        raise ValueError("Please provide a comma‑separated list of symptoms.")
    # Join all args to allow spaces without quoting each symptom.
    joined = " ".join(args)
    return [sym.strip() for sym in joined.split(",") if sym.strip()]


def main() -> None:
    try:
        symptoms = _parse_cli_args(sys.argv[1:])
        app = EdgeCaseEHRApp()
        diagnosis = app.predict(symptoms)
        print(f"Predicted diagnosis: {diagnosis}")
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    main()
