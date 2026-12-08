#!/usr/bin/env python3
"""Export the marker dictionaries from OpenCV to docs/markers.json for the web version.

Uses generate.py's tag_bits(), so the web page draws exactly the same markers
(AprilTags already turned to the official AprilRobotics orientation).

Run after changing FAMILIES in generate.py:   python export_markers.py

Output format:
  { "tag36h11": { "label": "AprilTag 36h11", "n": 6, "codes": ["1a2b...", ...] }, ... }
  n is the number of data cells per side (without the black border), and
  codes[id] holds that marker's n x n data bits as hex (see below).
"""
import json
from pathlib import Path

import cv2

from generate import FAMILIES, tag_bits

out = {}
for family, (dict_id, label) in FAMILIES.items():
    count = len(cv2.aruco.getPredefinedDictionary(dict_id).bytesList)  # number of IDs in this family
    # Every marker as a grid of 0/1, without the 1-cell black border (it's always black,
    # so the web page adds it back itself).
    grids = [tag_bits(family, i)[1:-1, 1:-1] for i in range(count)]  # data cells only
    n = grids[0].shape[0]
    # Each marker: its bits row by row (1 = white) read as one binary number, written
    # as hex and left-padded with zeros to a whole number of hex digits.
    # E.g. a 6x6 marker is 36 bits -> 9 hex digits. This keeps markers.json small.
    codes = [f"{int(''.join(map(str, g.flatten())), 2):0{(n * n + 3) // 4}x}" for g in grids]
    out[family] = {"label": label, "n": n, "codes": codes}

# Written next to the web page, without spaces to keep the file small.
path = Path(__file__).parent / "docs" / "markers.json"
path.parent.mkdir(exist_ok=True)
path.write_text(json.dumps(out, separators=(",", ":")))
print(f"wrote {path}  ({sum(len(f['codes']) for f in out.values())} markers)")
