class MOGEPAEngine:
    def __init__(self, candidates):
        self.candidates = candidates

    def compute_pareto_frontier(self):
        frontier = []
        for p in self.candidates:
            dominated = False
            for q in self.candidates:
                if p == q:
                    continue
                if (q['accuracy'] >= p['accuracy'] and q['cost'] <= p['cost']) and \
                   (q['accuracy'] > p['accuracy'] or q['cost'] < p['cost']):
                    dominated = True
                    break
            if not dominated:
                frontier.append(p)
        return frontier

def main():
    candidates = [
        {"prompt": "Prompt A", "accuracy": 0.85, "cost": 100},
        {"prompt": "Prompt B", "accuracy": 0.90, "cost": 150},
        {"prompt": "Prompt C", "accuracy": 0.82, "cost": 90},
        {"prompt": "Prompt D", "accuracy": 0.88, "cost": 180}
    ]
    engine = MOGEPAEngine(candidates)
    frontier = engine.compute_pareto_frontier()
    print(f"Total candidates: {len(candidates)}")
    print(f"Pareto Optimal Prompts found: {len(frontier)}")
    for f in frontier:
        print(f"- {f['prompt']} (Acc: {f['accuracy']}, Cost: {f['cost']})")

if __name__ == '__main__':
    main()
