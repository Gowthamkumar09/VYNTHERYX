"""DARC controller: defect-adaptive reanchoring for edge video frames.

Training-free, zero-dependency controller. It keeps an anchor frame and,
for each fresh frame, measures drift from that anchor. While drift stays
below ``drift_threshold`` the anchor is reused (the expensive evaluation
is skipped) and only the residual feedback is emitted. When drift exceeds
the threshold the fresh frame becomes the new anchor (reanchoring), so
hidden caching error cannot accumulate without bound.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Optional, Tuple

MAX_FRAME_BYTES = 16 * 1024 * 1024  # 16 MiB hard cap for CLI file reads


def _as_bytes(value: object, name: str) -> bytes:
    if not isinstance(value, (bytes, bytearray, memoryview)):
        raise ValueError(f"{name} must be bytes-like")
    data = bytes(value)
    if not data:
        raise ValueError(f"{name} must not be empty")
    if len(data) > MAX_FRAME_BYTES:
        raise ValueError(f"{name} exceeds {MAX_FRAME_BYTES} bytes")
    return data


def drift_score(frame: bytes, anchor: bytes) -> float:
    """Mean absolute byte difference in [0, 1]; length mismatch counts fully."""
    n = max(len(frame), len(anchor))
    total = sum(abs(a - b) for a, b in zip(frame, anchor))
    total += 255 * abs(len(frame) - len(anchor))
    return total / (255 * n)


class DARCController:
    """Reuse an anchor while drift is low; reanchor when it is not."""

    def __init__(self, drift_threshold: float = 0.08) -> None:
        if not 0.0 <= drift_threshold <= 1.0:
            raise ValueError("drift_threshold must be between 0 and 1")
        self.drift_threshold = drift_threshold
        self._anchor: Optional[bytes] = None
        self.frames_seen = 0
        self.reanchors = 0
        self.reuses = 0

    @property
    def anchor(self) -> Optional[bytes]:
        return self._anchor

    def process_frame(
        self, frame: bytes, previous_anchor: Optional[bytes] = None
    ) -> Tuple[bytes, bytes]:
        """Return (anchor, feedback) for ``frame``.

        Feedback is the residual ``frame - anchor`` mapped to bytes
        (128 = no change), so a decoder can reconstruct the frame from
        anchor + feedback. ``previous_anchor`` seeds the anchor on the
        first call and is validated like any frame.
        """
        data = _as_bytes(frame, "frame")
        if previous_anchor is not None:
            self._anchor = _as_bytes(previous_anchor, "previous_anchor")
        self.frames_seen += 1

        if self._anchor is None or drift_score(data, self._anchor) > self.drift_threshold:
            self._anchor = data
            self.reanchors += 1
        else:
            self.reuses += 1

        anchor = self._anchor
        feedback = bytes(
            max(0, min(255, 128 + (f - a)))
            for f, a in zip(data, anchor.ljust(len(data), b"\x80"))
        )
        return anchor, feedback

    def stats(self) -> dict:
        return {
            "frames_seen": self.frames_seen,
            "reanchors": self.reanchors,
            "reuses": self.reuses,
            "reuse_ratio": (self.reuses / self.frames_seen) if self.frames_seen else 0.0,
        }


def read_frame_file(path: Path, max_bytes: int = MAX_FRAME_BYTES) -> bytes:
    """Read at most ``max_bytes``; refuse larger files instead of loading them."""
    if max_bytes <= 0:
        raise ValueError("max_bytes must be positive")
    size = path.stat().st_size
    if size > max_bytes:
        raise ValueError(f"frame file is {size} bytes, limit is {max_bytes}")
    with path.open("rb") as fh:
        data = fh.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError(f"frame file exceeds {max_bytes} bytes")
    return data


def _cli(argv: Optional[list] = None) -> int:
    parser = argparse.ArgumentParser(prog="src.app", description=__doc__)
    parser.add_argument("frame_file", nargs="?", help="raw frame file to process")
    parser.add_argument("--demo", action="store_true", help="run a synthetic demo")
    parser.add_argument("--max-bytes", type=int, default=MAX_FRAME_BYTES)
    parser.add_argument("--threshold", type=float, default=0.08)
    args = parser.parse_args(argv)

    controller = DARCController(drift_threshold=args.threshold)
    if args.demo:
        base = bytes([120]) * 4096
        frames = [base, bytes([121]) * 4096, bytes([122]) * 4096, bytes([240]) * 4096]
        for i, frame in enumerate(frames):
            anchor, feedback = controller.process_frame(frame)
            print(f"frame {i}: anchor={len(anchor)}B feedback={len(feedback)}B")
        print(controller.stats())
        return 0
    if not args.frame_file:
        parser.print_usage(sys.stderr)
        print("error: frame_file is required (or use --demo)", file=sys.stderr)
        return 2
    path = Path(args.frame_file)
    if not path.is_file():
        print(f"File not found: {path}", file=sys.stderr)
        return 1
    try:
        data = read_frame_file(path, max_bytes=args.max_bytes)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    anchor, feedback = controller.process_frame(data)
    print(f"Anchor size: {len(anchor)} bytes, Feedback size: {len(feedback)} bytes")
    print(controller.stats())
    return 0


if __name__ == "__main__":
    raise SystemExit(_cli())
