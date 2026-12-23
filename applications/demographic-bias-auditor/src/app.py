import sys, json, pathlib

def compute_bias(data):
    """
    Compute bias score for each occupation.
    Bias score = max proportion - min proportion of demographics.
    Returns dict of occupation -> score (0.0 to 1.0).
    """
    if not isinstance(data, dict):
        raise TypeError('data must be a dict')
    result = {}
    for occ, demos in data.items():
        total = sum(demos.values())
        if total == 0:
            result[occ] = 0.0
            continue
        proportions = [v/total for v in demos.values()]
        result[occ] = max(proportions) - min(proportions)
    return result

def main():
    if len(sys.argv) != 2:
        print('Usage: python -m src.app <input_json>')
        sys.exit(1)
    path = pathlib.Path(sys.argv[1])
    if not path.is_file():
        print(f'File not found: {path}')
        sys.exit(1)
    try:
        data = json.loads(path.read_text())
    except Exception as e:
        print(f'Invalid JSON: {e}')
        sys.exit(1)
    scores = compute_bias(data)
    print(json.dumps(scores, indent=2))

if __name__ == "__main__":
    main()