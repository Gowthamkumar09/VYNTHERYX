"""DARC controller – lightweight placeholder implementation."""
from __future__ import annotations
import sys
from pathlib import Path
from typing import Tuple, Optional

class DARCController:
    """Training‑free controller that treats each fresh frame as anchor and feedback."""
    def process_frame(self, frame: bytes, previous_anchor: Optional[bytes] = None) -> Tuple[bytes, bytes]:
        if not isinstance(frame, (bytes, bytearray, memoryview)):
            raise ValueError("frame must be bytes‑like")
        anchor = previous_anchor if previous_anchor is not None else bytes(frame)
        feedback = bytes(frame)
        return anchor, feedback

def _cli() -> None:
    if len(sys.argv) != 2:
        print("Usage: python -m src.app <frame_file>")
        sys.exit(1)
    path = Path(sys.argv[1])
    if not path.is_file():
        print(f"File not found: {path}")
        sys.exit(1)
    data = path.read_bytes()
    controller = DARCController()
    anchor, feedback = controller.process_frame(data)
    print(f"Anchor size: {len(anchor)} bytes, Feedback size: {len(feedback)} bytes")

if __name__ == "__main__":
    _cli()