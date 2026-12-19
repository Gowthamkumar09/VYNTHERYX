import math
import re
from typing import Dict, List, Any

class FaithfulnessVerifier:
    def __init__(self, threshold: float = 0.65):
        self.threshold = threshold

    def _tokenize(self, text: str) -> List[str]:
        return re.findall(r'\b\w+\b', text.lower())

    def _compute_ngram_overlap(self, tokens_a: List[str], tokens_b: List[str], n: int = 2) -> float:
        if len(tokens_a) < n or len(tokens_b) < n:
            set_a, set_b = set(tokens_a), set(tokens_b)
            if not set_a or not set_b:
                return 0.0
            return len(set_a.intersection(set_b)) / float(len(set_a.union(set_b)))
        
        ngrams_a = set(tuple(tokens_a[i:i+n]) for i in range(len(tokens_a) - n + 1))
        ngrams_b = set(tuple(tokens_b[i:i+n]) for i in range(len(tokens_b) - n + 1))
        
        if not ngrams_a or not ngrams_b:
            return 0.0
        intersection = len(ngrams_a.intersection(ngrams_b))
        union = len(ngrams_a.union(ngrams_b))
        return intersection / float(union) if union > 0 else 0.0

    def _directional_score(self, premise: str, hypothesis: str) -> float:
        premise_tokens = self._tokenize(premise)
        hypo_tokens = self._tokenize(hypothesis)
        
        if not hypo_tokens:
            return 0.0
            
        # Unigram and Bigram overlap modeling directional entailment
        unigram_score = len(set(hypo_tokens).intersection(set(premise_tokens))) / float(len(set(hypo_tokens)))
        bigram_score = self._compute_ngram_overlap(premise_tokens, hypo_tokens, 2)
        
        # Length penalty for unsupported information hallucination
        coverage = len(set(hypo_tokens).intersection(set(premise_tokens))) / float(len(set(hypo_tokens)))
        
        return (unigram_score * 0.4) + (bigram_score * 0.4) + (coverage * 0.2)

    def verify(self, claim: str, source_text: str) -> Dict[str, Any]:
        if not claim or not source_text:
            return {
                "claim": claim,
                "source_text": source_text,
                "forward_score": 0.0,
                "backward_score": 0.0,
                "bidirectional_score": 0.0,
                "faithful": False,
                "reason": "Empty claim or source text"
            }

        # Forward score: Source -> Claim (Does source entail claim?)
        forward = self._directional_score(source_text, claim)
        
        # Backward score: Claim -> Source (Is claim grounded in source?)
        backward = self._directional_score(claim, source_text)
        
        # Bidirectional cross-encoder pseudo-fusion harmonic mean
        if forward + backward == 0:
            bidirectional = 0.0
        else:
            bidirectional = 2 * (forward * backward) / (forward + backward)

        is_faithful = bidirectional >= self.threshold

        return {
            "claim": claim,
            "source_text": source_text,
            "forward_score": round(forward, 4),
            "backward_score": round(backward, 4),
            "bidirectional_score": round(bidirectional, 4),
            "faithful": is_faithful,
            "threshold": self.threshold
        }

if __name__ == "__main__":
    verifier = FaithfulnessVerifier()
    sample_source = "The James Webb Space Telescope discovered distant galaxies formed shortly after the Big Bang."
    sample_claim = "Distant galaxies were observed by the James Webb Space Telescope after the Big Bang."
    result = verifier.verify(sample_claim, sample_source)
    print("Faithfulness Verification Result:")
    for k, v in result.items():
        print(f"{k}: {v}")
