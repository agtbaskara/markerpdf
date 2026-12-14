#!/usr/bin/env python3
"""Export the AprilTag 3 families from the AprilTag library's source to docs/apriltag3/.

OpenCV has no AprilTag 3 families (tagStandard41h12 and so on), so their codes
come from the official C library: https://github.com/AprilRobotics/apriltag
(BSD 2-Clause, see LICENSE-apriltag). Download its source, then run

    python export_apriltag3.py path/to/apriltag

One JSON file per family, which the web page loads when the family is picked
(index.json lists them with their sizes):
  { "label": "AprilTag Standard 41h12", "total": 9, "border": 5, "reversed": true,
    "bits": [[x, y], ...], "codes": ["1a2b...", ...] }
  total   cells across the whole tag
  border  cells across the square the detector finds (its tag size)
  bits    cell (column, row) of each code bit, most significant first,
          relative to the top-left cell of that square (can be negative)
  codes   codes[id] as hex, 1 bits are white
"""
import json
import re
import sys
from pathlib import Path

# Family key -> label.
APRILTAG3 = {
    "tagStandard41h12": "AprilTag Standard 41h12",
    "tagStandard52h13": "AprilTag Standard 52h13",
    "tagCircle21h7": "AprilTag Circle 21h7",
    "tagCircle49h12": "AprilTag Circle 49h12",
    "tagCustom48h12": "AprilTag Custom 48h12",
}

if len(sys.argv) != 2:
    sys.exit("usage: python export_apriltag3.py path/to/apriltag")
src_dir = Path(sys.argv[1])

out_dir = Path(__file__).parent / "docs" / "apriltag3"
out_dir.mkdir(parents=True, exist_ok=True)
index = {}
for family, label in APRILTAG3.items():
    src = (src_dir / f"{family}.c").read_text()

    def field(name):
        return re.search(rf"tf->{name} = (\w+);", src).group(1)

    nbits = int(field("nbits"))
    table = re.search(r"codedata\[\d+\] = \{(.*?)\};", src, re.S).group(1)
    codes = [int(h, 16) for h in re.findall(r"0x([0-9a-fA-F]+)", table)]
    bit_x = {int(i): int(v) for i, v in re.findall(r"tf->bit_x\[(\d+)\] = (-?\d+);", src)}
    bit_y = {int(i): int(v) for i, v in re.findall(r"tf->bit_y\[(\d+)\] = (-?\d+);", src)}
    assert len(codes) == int(field("ncodes")) and len(bit_x) == len(bit_y) == nbits, family
    digits = (nbits + 3) // 4
    data = {
        "label": label,
        "total": int(field("total_width")),
        "border": int(field("width_at_border")),
        "reversed": field("reversed_border") == "true",
        "bits": [[bit_x[i], bit_y[i]] for i in range(nbits)],
        "codes": [f"{c:0{digits}x}" for c in codes],
    }
    index[family] = {"label": label, "count": len(codes), "total": data["total"], "border": data["border"]}
    path = out_dir / f"{family}.json"
    path.write_text(json.dumps(data, separators=(",", ":")))
    print(f"wrote {path}  ({len(codes)} markers, {path.stat().st_size // 1024} KB)")

(out_dir / "index.json").write_text(json.dumps(index, separators=(",", ":")))
print(f"wrote {out_dir / 'index.json'}")
