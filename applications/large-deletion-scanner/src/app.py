import sys
import argparse

class DeletionScanner:
    def __init__(self, max_lines: int = 10000, max_files: int = 100):
        self.max_lines = max_lines
        self.max_files = max_files

    def evaluate(self, deleted_lines: int, deleted_files: int) -> dict:
        if deleted_lines < 0 or deleted_files < 0:
            raise ValueError("Metrics cannot be negative.")
        
        exceeds_lines = deleted_lines > self.max_lines
        exceeds_files = deleted_files > self.max_files
        passed = not (exceeds_lines or exceeds_files)
        
        return {
            "passed": passed,
            "exceeds_lines": exceeds_lines,
            "exceeds_files": exceeds_files,
            "deleted_lines": deleted_lines,
            "deleted_files": deleted_files
        }

def main():
    parser = argparse.ArgumentParser(description="Scan pull request deletions.")
    parser.add_argument("--deleted-lines", type=int, default=0)
    parser.add_argument("--deleted-files", type=int, default=0)
    parser.add_argument("--max-lines", type=int, default=10000)
    parser.add_argument("--max-files", type=int, default=100)
    args = parser.parse_args()

    scanner = DeletionScanner(max_lines=args.max_lines, max_files=args.max_files)
    try:
        res = scanner.evaluate(args.deleted_lines, args.deleted_files)
        if res["passed"]:
            print("SUCCESS: PR deletion metrics are within safety limits.")
            sys.exit(0)
        else:
            print(f"ALERT: Unusually large deletion detected! Lines: {args.deleted_lines}, Files: {args.deleted_files}")
            sys.exit(1)
    except ValueError as e:
        print(f"ERROR: {e}")
        sys.exit(2)

if __name__ == "__main__":
    main()
