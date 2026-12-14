# markerpdf

Print-ready **AprilTag** and **ArUco** marker PDFs, one marker per page, at an exact physical size.

**Web version:** https://agtbaskara.github.io/markerpdf/ (runs in your browser, nothing to install)

Each page has the ID, family and size at the top, a TOP arrow, a dashed cut line, a size line under the marker and a 100 mm scale bar. Each of these can be turned on or off, and the marker can be centered on the page. By default the page has the header and the scale bar, with the marker centered.

Paper sizes are A0 to A5, Letter and Legal. A big page can also be printed as a poster on smaller sheets and glued together.

## Families

| Family | IDs | Cells across |
|---|---|---|
| AprilTag 36h11 | 0-586 | 8 |
| AprilTag 25h9 | 0-34 | 7 |
| AprilTag 16h5 | 0-29 | 6 |
| AprilTag Standard 41h12 | 0-2114 | 9 (detector 5) |
| AprilTag Standard 52h13 | 0-48713 | 10 (detector 6) |
| AprilTag Circle 21h7 | 0-37 | 9 (detector 5) |
| AprilTag Circle 49h12 | 0-65534 | 11 (detector 5) |
| AprilTag Custom 48h12 | 0-42210 | 10 (detector 6) |
| ArUco 4x4, 5x5, 6x6, 7x7 | 0-999 | 6, 7, 8, 9 |
| ArUco original (5x5) | 0-1023 | 7 |

OpenCV's `DICT_6X6_250` and similar are the first IDs of ArUco 6x6 (and likewise for the other sizes). AprilTags use the official AprilRobotics orientation, and ArUco markers match OpenCV, so TOP is the marker's real top.

The Standard, Circle and Custom families are AprilTag 3. OpenCV can't detect them. Use the [AprilTag library](https://github.com/AprilRobotics/apriltag) 3 or newer (or a wrapper such as pupil-apriltags).

## Sizing and printing

- **Size** is the black square, edge to edge. Use the same number, in metres, as the marker size in your detector config (100 mm = `0.1`).
- **AprilTag 3** tags have no outer black square, so their size is the whole tag. The detector measures a smaller square inside it, so the page prints that **detector size** too. Enter that one in your config. For example a 90 mm AprilTag Standard 41h12 (9 cells, detector 5) has a 50 mm detector size.
- **White border:** 1 cell on each side (the default) is the recommended minimum. Detectors need white around the marker. For example, an AprilTag 36h11 marker is 8 cells across, so a 240 mm marker has 30 mm cells.
- **Largest marker** with the default settings (AprilTag 36h11 / ArUco 6x6): 155.2 mm on A4, 224.8 mm on A3, 323.2 mm on A2, 462.4 mm on A1, 660 mm on A0.
- **Print at 100% / "Actual size"**, with "Fit to page" and borderless printing off. Then measure the scale bar and the black square. If the square is slightly off, put the measured size in your config.

## Poster on smaller sheets

Under "Poster on smaller sheets (advanced)", pick the sheets your printer takes, e.g. an A2 page on A3 sheets. Only the part of the page with print on it is split, so with the default settings the largest marker on A2 fits on 2 A3 sheets (A4: 4 sheets, A0 on A3: 9). The preview outlines and numbers each sheet.

- Neighbouring sheets share a strip (the **overlap**, 10 mm by default). Cut each sheet along its **dashed grey** edge (left and top) and lay it over the sheet before, with the cut edge on that sheet's **solid grey line**. Glue or tape it. Work row by row, left to right.
- Each sheet is labelled "Sheet n of N · row, column" where the label ends up covered, or in the blank space under the scale bar.
- **Printer margin** (5 mm by default) is the edge your printer can't print on. Raise it if a sheet's print is cut off.
- After gluing, measure the scale bar and the black square as usual.

## Running it yourself

The page is a static site in [`docs/`](docs/). It builds the PDF in the browser with [jsPDF](https://github.com/parallax/jsPDF) (bundled, MIT licence).

- **Deploy:** in GitHub, go to Settings → Pages, choose "Deploy from a branch", then your branch and `/docs`.
- **Run locally:** `python -m http.server -d docs`, then open http://localhost:8000. Opening `index.html` directly can't load the marker lists.

The marker bits come from `docs/markers.json` (OpenCV families) and `docs/apriltag3/` (AprilTag 3, one file per family, up to 1 MB, loaded when the family is picked). Two scripts make them. Re-run them only to change the families:

```bash
pip install -r requirements.txt
python export_markers.py                        # docs/markers.json, from OpenCV
python export_apriltag3.py path/to/apriltag     # docs/apriltag3/, from the AprilTag library source
```

## Credits

Marker dictionaries from [OpenCV](https://opencv.org/) (AprilTag families from [AprilRobotics](https://github.com/AprilRobotics/apriltag)). The AprilTag 3 codes come from the [AprilTag library](https://github.com/AprilRobotics/apriltag) 3.4.5, BSD 2-Clause, see [LICENSE-apriltag](LICENSE-apriltag). PDFs made with [jsPDF](https://github.com/parallax/jsPDF).

## License

MIT, see [LICENSE](LICENSE). The bundled jsPDF is also MIT-licensed. The AprilTag 3 code tables in `docs/apriltag3/` are from the AprilTag library, BSD 2-Clause ([LICENSE-apriltag](LICENSE-apriltag)).
