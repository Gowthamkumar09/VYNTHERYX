# DARC Edge Video Accelerator

> **Created by VYNTHERYX AI** — Autonomous Multi-Language Software Engineering Platform (`Gowthamkumar09/VYNTHERYX`)

Training-free Defect-Adaptive Reanchoring Controller (DARC) for video
world models on edge devices, in zero-dependency Python (stdlib 3.11+).

## How it works

The controller keeps an anchor frame. For each fresh frame it measures
drift (mean absolute byte difference) from the anchor:

- **Drift below threshold** — the anchor is reused, skipping the
  expensive evaluation, and only residual feedback is emitted.
- **Drift above threshold** — the fresh frame becomes the new anchor
  (reanchoring), so hidden caching error cannot accumulate unbounded.

`process_frame(frame, previous_anchor=None)` returns `(anchor, feedback)`,
where feedback is the residual `frame - anchor` mapped to bytes
(128 = no change). `stats()` reports frames seen, reanchors, reuses and
reuse ratio. Invalid, empty or oversized inputs raise `ValueError`;
`previous_anchor` is validated the same way.

## Run

```bash
python -m src.app --demo              # synthetic demo, no file needed
python -m src.app <frame_file>        # process one raw frame file
python -m src.app <frame_file> --max-bytes 1048576 --threshold 0.05
```

Frame files are read with a hard size cap (16 MiB by default); larger
files are refused instead of being loaded into memory.

## Test

```bash
python -m unittest discover -s tests -v
```

## Limitations

Byte-level drift is a stand-in for learned feature drift; it suits raw
or lightly encoded frames, not compressed video bitstreams. Single-node
local module; no network service is exposed.

## License

MIT License — Created by VYNTHERYX AI.
