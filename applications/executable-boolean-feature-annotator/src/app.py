import json
import re

class BooleanPredicateNode:
    def evaluate(self, context: dict) -> bool:
        raise NotImplementedError

class TokenMatchNode(BooleanPredicateNode):
    def __init__(self, token_pattern: str, position: int = 0):
        self.token_pattern = token_pattern
        self.position = position

    def evaluate(self, context: dict) -> bool:
        tokens = context.get("tokens", [])
        idx = context.get("target_index", 0) + self.position
        if 0 <= idx < len(tokens):
            return bool(re.search(self.token_pattern, str(tokens[idx]), re.IGNORECASE))
        return False

class AndNode(BooleanPredicateNode):
    def __init__(self, left: BooleanPredicateNode, right: BooleanPredicateNode):
        self.left = left
        self.right = right

    def evaluate(self, context: dict) -> bool:
        return self.left.evaluate(context) and self.right.evaluate(context)

class OrNode(BooleanPredicateNode):
    def __init__(self, left: BooleanPredicateNode, right: BooleanPredicateNode):
        self.left = left
        self.right = right

    def evaluate(self, context: dict) -> bool:
        return self.left.evaluate(context) or self.right.evaluate(context)

class NotNode(BooleanPredicateNode):
    def __init__(self, child: BooleanPredicateNode):
        self.child = child

    def evaluate(self, context: dict) -> bool:
        return not self.child.evaluate(context)

class BooleanFeatureAnnotator:
    def __init__(self, feature_id: int, predicate: BooleanPredicateNode):
        self.feature_id = feature_id
        self.predicate = predicate

    def evaluate_context(self, context: dict) -> bool:
        return self.predicate.evaluate(context)

    def benchmark(self, dataset: list) -> dict:
        true_positives = 0
        false_positives = 0
        true_negatives = 0
        false_negatives = 0

        for sample in dataset:
            pred = self.evaluate_context(sample)
            actual = bool(sample.get("ground_truth_active", False))

            if pred and actual:
                true_positives += 1
            elif pred and not actual:
                false_positives += 1
            elif not pred and not actual:
                true_negatives += 1
            elif not pred and actual:
                false_negatives += 1

        precision = true_positives / (true_positives + false_positives) if (true_positives + false_positives) > 0 else 0.0
        recall = true_positives / (true_positives + false_negatives) if (true_positives + false_negatives) > 0 else (1.0 if true_positives == 0 and false_negatives == 0 else 0.0)
        f1 = (2 * precision * recall) / (precision + recall) if (precision + recall) > 0 else 0.0

        return {
            "feature_id": self.feature_id,
            "true_positives": true_positives,
            "false_positives": false_positives,
            "true_negatives": true_negatives,
            "false_negatives": false_negatives,
            "precision": precision,
            "recall": recall,
            "f1": f1
        }

def main():
    print("Initializing Executable Boolean Feature Annotator...")
    predicate = AndNode(
        TokenMatchNode("apple|banana|fruit", position=0),
        NotNode(TokenMatchNode("rotten", position=-1))
    )
    annotator = BooleanFeatureAnnotator(feature_id=42, predicate=predicate)
    dataset = [
        {"tokens": ["fresh", "apple"], "target_index": 1, "ground_truth_active": True},
        {"tokens": ["rotten", "apple"], "target_index": 1, "ground_truth_active": False},
        {"tokens": ["red", "banana"], "target_index": 1, "ground_truth_active": True}
    ]
    metrics = annotator.benchmark(dataset)
    print(json.dumps(metrics, indent=2))

if __name__ == "__main__":
    main()
