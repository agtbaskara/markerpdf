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
python generate.py --family tagStandard41h12 --ids 7 --size-mm 90               # AprilTag 3, 90 mm whole tag
```

Run `python generate.py --help` for all options. If the marker doesn't fit on the paper, the error suggests a size or border that does.

| Family (`--family`) | IDs | Cells across |
|---|---|---|
| `tag36h11` (default) | 0-586 | 8 |
| `tag25h9` | 0-34 | 7 |
| `tag16h5` | 0-29 | 6 |
| `tagStandard41h12` | 0-2114 | 9 (detector 5) |
| `tagStandard52h13` | 0-48713 | 10 (detector 6) |
| `tagCircle21h7` | 0-37 | 9 (detector 5) |
| `tagCircle49h12` | 0-65534 | 11 (detector 5) |
| `tagCustom48h12` | 0-42210 | 10 (detector 6) |
| `aruco4x4`, `aruco5x5`, `aruco6x6`, `aruco7x7` | 0-999 | 6, 7, 8, 9 |
| `aruco_original` | 0-1023 | 7 |

OpenCV's `DICT_6X6_250` and similar are the first IDs of `aruco6x6` (and likewise for the other sizes). AprilTags use the official AprilRobotics orientation, and ArUco markers match OpenCV, so TOP is the marker's real top.

The `tagStandard`, `tagCircle` and `tagCustom` families are AprilTag 3. OpenCV can't detect them; use the [AprilTag library](https://github.com/AprilRobotics/apriltag) 3 or newer (or a wrapper such as pupil-apriltags).

## Sizing and printing

- **Size** (`--size-mm`) is the black square, edge to edge. Use the same number, in metres, as the marker size in your detector config (100 mm = `0.1`).
- **AprilTag 3** tags have no outer black square, so their size is the whole tag. The detector measures a smaller square inside it, so the page prints that **detector size** too. Enter that one in your config. For example a 90 mm `tagStandard41h12` (9 cells, detector 5) has a 50 mm detector size.
- **White border:** 1 cell on each side (the default) is the recommended minimum; detectors need white around the marker. For example, a tag36h11 marker is 8 cells across, so a 240 mm marker has 30 mm cells.
- **Largest marker** with the default border and all labels on (tag36h11 / ArUco 6x6): 134.4 mm on A4, 224.8 mm on A3, 323.2 mm on A2, 462.4 mm on A1, 660 mm on A0.
- **Print at 100% / "Actual size"**, with "Fit to page" and borderless printing off. Then measure the scale bar and the black square. If the square is slightly off, put the measured size in your config.

## Web version

The static site in [`docs/`](docs/) builds the same PDF in the browser with [jsPDF](https://github.com/parallax/jsPDF) (bundled, MIT licence). The marker bits come from `docs/markers.json`, which `export_markers.py` exports from OpenCV. Re-run it only if you change the families in `generate.py`. The AprilTag 3 codes are in `docs/apriltag3/`, one file per family (up to 1 MB), which the page loads when the family is picked. `export_apriltag3.py` exports them from the AprilTag library's source.

- **Deploy:** in GitHub, go to Settings → Pages, choose "Deploy from a branch", then your branch and `/docs`.
- **Run locally:** `python -m http.server -d docs`, then open http://localhost:8000. Opening `index.html` directly can't load `markers.json`.

## Credits

Marker dictionaries from [OpenCV](https://opencv.org/) (AprilTag families from [AprilRobotics](https://github.com/AprilRobotics/apriltag)). The AprilTag 3 codes come from the [AprilTag library](https://github.com/AprilRobotics/apriltag) 3.4.5, BSD 2-Clause, see [LICENSE-apriltag](LICENSE-apriltag). PDFs made with [ReportLab](https://www.reportlab.com/) and [jsPDF](https://github.com/parallax/jsPDF).

## License

MIT, see [LICENSE](LICENSE). The bundled jsPDF is also MIT-licensed. The AprilTag 3 code tables in `docs/apriltag3/` are from the AprilTag library, BSD 2-Clause ([LICENSE-apriltag](LICENSE-apriltag)).
