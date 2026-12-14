#!/usr/bin/env python3
"""Export the marker dictionaries from OpenCV to docs/markers.json for the web page.

AprilTags are turned to the official AprilRobotics orientation (OpenCV stores
them rotated 180 degrees), so TOP on the page is the marker's real top.

Run after changing FAMILIES:   python export_markers.py   (needs opencv-python-headless)

Output format:
  { "tag36h11": { "label": "AprilTag 36h11", "n": 6, "codes": ["1a2b...", ...] }, ... }
  n is the number of data cells per side (without the black border), and
  codes[id] holds that marker's n x n data bits as hex (see below).
"""
import json
from pathlib import Path

import cv2
import numpy as np

# Family key -> (OpenCV dictionary, label). The ArUco ones use OpenCV's largest
# dictionary of each size; DICT_6X6_250 etc. are just its first IDs.
FAMILIES = {
    "tag36h11": (cv2.aruco.DICT_APRILTAG_36h11, "AprilTag 36h11"),
    "tag25h9": (cv2.aruco.DICT_APRILTAG_25h9, "AprilTag 25h9"),
    "tag16h5": (cv2.aruco.DICT_APRILTAG_16h5, "AprilTag 16h5"),
    "aruco4x4": (cv2.aruco.DICT_4X4_1000, "ArUco 4x4"),
    "aruco5x5": (cv2.aruco.DICT_5X5_1000, "ArUco 5x5"),
    "aruco6x6": (cv2.aruco.DICT_6X6_1000, "ArUco 6x6"),
    "aruco7x7": (cv2.aruco.DICT_7X7_1000, "ArUco 7x7"),
    "aruco_original": (cv2.aruco.DICT_ARUCO_ORIGINAL, "ArUco original (5x5)"),
}


def data_cells(d, family, tag_id):
    """The marker's data cells as a 2D 0/1 array (1 = white), without the black border."""
    cells = d.markerSize + 2  # data cells + 1-cell black border on each side
    # Drawn at exactly 1 pixel per cell (0 = black, 255 = white).
    grid = cv2.aruco.generateImageMarker(d, tag_id, cells) // 255
    if family.startswith("tag"):
        grid = np.rot90(grid, 2)  # official AprilRobotics orientation
    return grid[1:-1, 1:-1]


out = {}
for family, (dict_id, label) in FAMILIES.items():
    d = cv2.aruco.getPredefinedDictionary(dict_id)
    grids = [data_cells(d, family, i) for i in range(len(d.bytesList))]
    n = d.markerSize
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
