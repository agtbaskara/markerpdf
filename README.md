# markerpdf

Print-ready **AprilTag** and **ArUco** marker PDFs, one marker per page, at an exact physical size.

**Web version:** https://agtbaskara.github.io/markerpdf/ (runs in your browser, nothing to install)

Each page has the ID, family and size at the top, a TOP arrow, a dashed cut line, a size line under the marker and a 100 mm scale bar. Each of these labels can be turned off, and the marker can be centered on the page.

## Command line

Needs Python 3.9+.

```bash
pip install -r requirements.txt

python generate.py --ids 0 --size-mm 100                                        # AprilTag 36h11, ID 0, 100 mm, A4
python generate.py --family aruco6x6 --ids 0-9 --size-mm 50 --paper letter      # 10 pages in one PDF
python generate.py --ids 0,3,7 --size-mm 80 --split                             # one PDF per ID
python generate.py --ids 0 --size-mm 120 --center --no-cut-line --no-top-arrow  # centered, fewer labels
```

Run `python generate.py --help` for all options. If the marker doesn't fit on the paper, the error suggests a size or border that does.

| Family (`--family`) | IDs | Cells across |
|---|---|---|
| `tag36h11` (default) | 0-586 | 8 |
| `tag25h9` | 0-34 | 7 |
| `tag16h5` | 0-29 | 6 |
| `aruco4x4`, `aruco5x5`, `aruco6x6`, `aruco7x7` | 0-999 | 6, 7, 8, 9 |
| `aruco_original` | 0-1023 | 7 |

OpenCV's `DICT_6X6_250` and similar are the first IDs of `aruco6x6` (and likewise for the other sizes). AprilTags use the official AprilRobotics orientation, and ArUco markers match OpenCV, so TOP is the marker's real top.

## Sizing and printing

- **Size** (`--size-mm`) is the black square, edge to edge. Use the same number, in metres, as the marker size in your detector config (100 mm = `0.1`).
- **White border:** 1 cell on each side (the default) is the recommended minimum; detectors need white around the marker. For example, a tag36h11 marker is 8 cells across, so a 240 mm marker has 30 mm cells.
- **Largest marker** with the default border and all labels on: 134.4 mm on A4, 224.8 mm on A3 (tag36h11 / ArUco 6x6).
- **Print at 100% / "Actual size"**, with "Fit to page" and borderless printing off. Then measure the scale bar and the black square. If the square is slightly off, put the measured size in your config.

## Web version

The static site in [`docs/`](docs/) builds the same PDF in the browser with [jsPDF](https://github.com/parallax/jsPDF) (bundled, MIT licence). The marker bits come from `docs/markers.json`, which `export_markers.py` exports from OpenCV. Re-run it only if you change the families in `generate.py`.

- **Deploy:** in GitHub, go to Settings → Pages, choose "Deploy from a branch", then your branch and `/docs`.
- **Run locally:** `python -m http.server -d docs`, then open http://localhost:8000. Opening `index.html` directly can't load `markers.json`.

## Credits

Marker dictionaries from [OpenCV](https://opencv.org/) (AprilTag families from [AprilRobotics](https://github.com/AprilRobotics/apriltag)). PDFs made with [ReportLab](https://www.reportlab.com/) and [jsPDF](https://github.com/parallax/jsPDF).

## License

MIT, see [LICENSE](LICENSE). The bundled jsPDF is also MIT-licensed.
