#!/usr/bin/env python3
"""
generate.py - print-ready AprilTag / ArUco marker PDFs, one marker per page.

Each page has the ID and family at the top, a TOP arrow, a dashed cut line,
a size line and a 100 mm scale bar for checking that the printer didn't scale
the page. The marker bits come from OpenCV's cv2.aruco, and for the AprilTag 3
families (tagStandard41h12 and so on) from docs/apriltag3/ (see
export_apriltag3.py).

The size you give (--size-mm) is the width of the black square, edge to edge:
the number most detectors want as the marker size. AprilTag 3 tags have no
outer black square, so for them it is the whole tag, and the page also gives
the smaller size to enter in the detector config.

Examples
  # AprilTag 36h11, ID 0, 107.5 mm, on A4
  python generate.py --ids 0 --size-mm 107.5

  # AprilTag Standard 41h12, ID 7, 90 mm across the whole tag
  python generate.py --family tagStandard41h12 --ids 7 --size-mm 90

  # ArUco 6x6, IDs 0-9, 50 mm, on Letter: one PDF with 10 pages
  python generate.py --family aruco6x6 --ids 0-9 --size-mm 50 --paper letter

  # A separate PDF for each ID
  python generate.py --ids 0,3,7 --size-mm 80 --split

  # No cut line, size line or TOP arrow
  python generate.py --ids 0 --size-mm 120 --no-cut-line --no-dimension --no-top-arrow

  # Marker in the middle of the page
  python generate.py --ids 0 --size-mm 120 --center

Run with --help for all options. See README.md for sizing and printing tips.
"""
import argparse
import functools
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from reportlab.lib.pagesizes import A0, A1, A2, A3, A4, A5, LEGAL, LETTER
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

# Supported marker families: name used on the command line -> (OpenCV dictionary, label printed on the page).
# The ArUco ones use OpenCV's largest dictionary of each size; DICT_6X6_250 etc. are just its first IDs.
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


# AprilTag 3 families (not in OpenCV): name -> label. Their codes are in
# docs/apriltag3/<name>.json, exported from the AprilTag library by export_apriltag3.py.
APRILTAG3 = {
    "tagStandard41h12": "AprilTag Standard 41h12",
    "tagStandard52h13": "AprilTag Standard 52h13",
    "tagCircle21h7": "AprilTag Circle 21h7",
    "tagCircle49h12": "AprilTag Circle 49h12",
    "tagCustom48h12": "AprilTag Custom 48h12",
}
APRILTAG3_DIR = Path(__file__).parent / "docs" / "apriltag3"


def family_label(family):
    """Human-readable family name, e.g. "AprilTag 36h11"."""
    return APRILTAG3[family] if family in APRILTAG3 else FAMILIES[family][1]


@functools.lru_cache(maxsize=None)
def apriltag3_data(family):
    """The family's layout and codes from docs/apriltag3/ (see export_apriltag3.py)."""
    return json.loads((APRILTAG3_DIR / f"{family}.json").read_text())


def detector_size_mm(family, size_mm):
    """The tag size to enter in the detector config. For AprilTag 3 that is the
    square the detector finds inside the tag (e.g. 5 of 9 cells for 41h12);
    for the other families it is the black square, so the size itself."""
    if family not in APRILTAG3:
        return size_mm
    d = apriltag3_data(family)
    return size_mm * d["border"] / d["total"]


def apriltag3_bits(family, tag_id):
    """AprilTag 3 marker as a 2D 0/1 array (1 = white), the whole tag, official orientation.

    The detector finds a square `border` cells wide; its outline is white (black
    for non-reversed families) and the ring just outside it black. The code bits
    are placed by (x, y) relative to that square's top-left cell, so some sit
    outside it. Cells that are not part of the tag (circle families' corners)
    are white, like the paper around them.
    """
    d = apriltag3_data(family)
    codes = d["codes"]
    if not 0 <= tag_id < len(codes):
        sys.exit(f"error: {family} has IDs 0-{len(codes) - 1}, not {tag_id}")
    total, border = d["total"], d["border"]
    grid = np.ones((total, total), dtype=int)
    b = (total - border) // 2  # first cell of the detector's square
    inner, outer = (1, 0) if d["reversed"] else (0, 1)
    for lo, hi, value in ((b, b + border - 1, inner), (b - 1, b + border, outer)):
        if lo < 0 or hi >= total:
            continue
        grid[lo, lo:hi + 1] = grid[hi, lo:hi + 1] = value
        grid[lo:hi + 1, lo] = grid[lo:hi + 1, hi] = value
    code, nbits = int(codes[tag_id], 16), len(d["bits"])
    for i, (x, y) in enumerate(d["bits"]):  # most significant bit first; 1 = white
        grid[b + y, b + x] = (code >> (nbits - 1 - i)) & 1
    return grid


# Paper sizes in PDF points (1 pt = 1/72 inch), portrait.
PAPERS = {"a0": A0, "a1": A1, "a2": A2, "a3": A3, "a4": A4, "a5": A5, "letter": LETTER, "legal": LEGAL}


def tag_bits(family, tag_id):
    """Marker as a 2D 0/1 array (1 = white) including the black border."""
    if family in APRILTAG3:
        return apriltag3_bits(family, tag_id)
    d = cv2.aruco.getPredefinedDictionary(FAMILIES[family][0])
    count = len(d.bytesList)  # number of IDs in this family
    if not 0 <= tag_id < count:
        sys.exit(f"error: {family} has IDs 0-{count - 1}, not {tag_id}")
    # Draw the marker at exactly 1 pixel per cell, so each pixel is one cell (0 = black, 255 = white).
    cells = d.markerSize + 2  # data cells + 1-cell black border on each side
    grid = cv2.aruco.generateImageMarker(d, tag_id, cells) // 255
    if family.startswith("tag"):
        # OpenCV stores AprilTags rotated 180 degrees from the official AprilRobotics
        # images; turn them back so the TOP arrow on the page is the marker's real top.
        grid = np.rot90(grid, 2)
    return grid


def parse_ids(text):
    """Turn "0", "0-9" or "1,4,10-12" into a list of ints. Exits with a message on bad input."""
    ids = []
    for part in text.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            if "-" in part:  # a range like "10-12"
                a, b = (int(x) for x in part.split("-", 1))
                if b < a:
                    sys.exit(f'error: --ids range "{part}" goes backwards; write it as {b}-{a}')
                ids.extend(range(a, b + 1))
            else:  # a single ID
                ids.append(int(part))
        except ValueError:  # not a number, or a negative number like "-1"
            sys.exit(f'error: --ids: "{part}" is not an ID or range. Use e.g. 0, 0-9 or 1,4,10-12')
    if not ids:
        sys.exit("error: --ids is empty")
    return ids


def fmt_mm(x):
    """Format a number without trailing zeros: 107.5 -> "107.5", 100.0 -> "100"."""
    return f"{x:g}"


def header_line(family, size_mm):
    """E.g. "AprilTag 36h11  ·  100 mm". AprilTag 3 adds the detector's tag size,
    which is smaller than the printed tag."""
    line = f"{family_label(family)}  ·  {fmt_mm(size_mm)} mm"
    if family in APRILTAG3:
        line += f"  ·  detector size {fmt_mm(round(detector_size_mm(family, size_mm), 2))} mm"
    return line


def draw_page(c, args, tag_id):
    """Draw one full page (header, TOP arrow, cut line, marker, size line, scale bar) on canvas c.

    All lengths are in PDF points; `mm` converts millimetres to points.
    """
    # --- Sizes -------------------------------------------------------------
    pw, ph = c._pagesize                # page width and height
    grid = tag_bits(args.family, tag_id)
    cells = len(grid)                   # data cells + 1-cell black border each side
    side = args.size_mm * mm            # black square (AprilTag 3: whole tag)
    cell = side / cells                 # one cell of the marker
    quiet = args.border_cells * cell    # white border inside the dashed line
    cut = side + 2 * quiet              # the dashed cut square: marker + white border
    cx = pw / 2                         # everything is centered horizontally

    # --- Vertical layout ---------------------------------------------------
    # y positions are measured down from the top of the page, then flipped,
    # because PDF coordinates start at the bottom-left corner.
    top = lambda y: ph - y
    title_y = 22 * mm   # "ID 0"
    type_y = 30 * mm    # "AprilTag 36h11  ·  100 mm"
    sub_y = 37 * mm     # "Print at 100% ..." note
    scale_y = ph - args.scale_from_bottom_mm * mm   # scale bar baseline (from top)
    # The lowest point the cut square + its labels may reach: above the scale bar
    # (and its caption), or near the page edge if there's no scale bar.
    bottom_limit = scale_y - 14 * mm if args.scale_bar else ph - 8 * mm
    if args.center:
        # Middle of the page. Keep clear of the header (and TOP arrow) above,
        # and the cut note / dimension line and scale bar below.
        above = sub_y + 4 * mm + (13 * mm if args.top_arrow else 0)
        below = 24 * mm if args.dimension else 8 * mm if args.cut_line else 0
        cut_top = (ph - cut) / 2
        # The cut square is symmetric around the middle, so the tighter side decides the max.
        max_cut = min(pw - 2 * 8 * mm, ph - 2 * above, 2 * (bottom_limit - below) - ph)
    else:
        # Cut line at a fixed distance from the top; 24 mm below it is kept for the labels.
        cut_top = args.top_mm * mm
        max_cut = min(pw - 2 * 8 * mm, bottom_limit - cut_top - 24 * mm)
    sq_top = cut_top + quiet    # top edge of the black square
    cut_bot = cut_top + cut     # bottom edge of the cut square

    # --- Does it fit? ------------------------------------------------------
    max_side = max_cut * cells / (cells + 2 * args.border_cells)   # biggest tag with this border
    if max_cut < 1 * mm:
        # Not a size problem: the layout distances leave (almost) no space at all.
        fix = ("--scale-from-bottom-mm, or use --no-scale-bar, --no-dimension or no --center" if args.center
               else "--top-mm or --scale-from-bottom-mm")
        sys.exit(f"error: no room for a marker on {args.paper.upper()}: the page layout settings "
                 f"use up the whole page. Lower {fix}.")
    if cut > max_cut + 1e-6:  # small tolerance so a suggested size that fits exactly is accepted
        # Too big: suggest the largest size, the largest border, or other ways to make room.
        # Values are rounded down (the 1e-9 stops float noise rounding 0.88 down to 0.87).
        max_border = int((max_cut - side) / 2 / cell * 100 + 1e-9) / 100   # round down to 0.01
        fixes = [f"--size-mm {fmt_mm(int(max_side / mm * 10 + 1e-9) / 10)} (the largest with this border)"]
        if max_border > 0:
            fixes.append(f"--border-cells {max_border:g} ({fmt_mm(max_border * cell / mm)} mm white border)")
        fixes.append("a bigger --paper, or --no-scale-bar" + (" or no --center" if args.center else ""))
        sys.exit(
            f"error: a {fmt_mm(args.size_mm)} mm tag with a {fmt_mm(quiet / mm)} mm white border "
            f"({fmt_mm(cut / mm)} mm cut square) does not fit on {args.paper.upper()}: "
            f"max {fmt_mm(round(max_cut / mm, 1))} mm. Use " + ", or ".join(fixes) + "."
        )

    # --- Header: ID, family and size, print note ---------------------------
    c.setFillGray(0)
    c.setFont("Helvetica-Bold", 24)
    c.drawCentredString(cx, top(title_y), f"ID {tag_id}")
    c.setFont("Helvetica", 13)
    c.drawCentredString(cx, top(type_y), header_line(args.family, args.size_mm))
    c.setFillGray(0.35)
    c.setFont("Helvetica", 9)
    c.drawCentredString(cx, top(sub_y), 'Print at 100% / "Actual size". Do NOT use "Fit to page".')
    c.setFillGray(0)

    # --- TOP label with a small triangle pointing up, just above the cut line ---
    if args.top_arrow:
        c.setFont("Helvetica-Bold", 11)
        c.drawCentredString(cx, top(cut_top - 9 * mm), "TOP")
        tri_base, tri_h = 3 * mm, 2.6 * mm   # half-width and height of the triangle
        p = c.beginPath()
        p.moveTo(cx - tri_base, top(cut_top - 1.6 * mm))
        p.lineTo(cx + tri_base, top(cut_top - 1.6 * mm))
        p.lineTo(cx, top(cut_top - 1.6 * mm - tri_h))
        p.close()
        c.drawPath(p, fill=1, stroke=0)

    # --- Dashed cut line around marker + white border ------------------------
    if args.cut_line:
        c.setStrokeGray(0.6)
        c.setLineWidth(0.4)
        c.setDash(3, 2)   # 3 pt dash, 2 pt gap
        c.rect(cx - cut / 2, top(cut_bot), cut, cut, stroke=1, fill=0)
        c.setDash()       # back to solid lines

    # --- The marker ----------------------------------------------------------
    # Every black cell goes in ONE path, so viewers and printers
    # don't draw hairline gaps between cells.
    x0 = cx - side / 2   # left edge of the black square
    y0 = top(sq_top)     # top edge of the black square
    p = c.beginPath()
    for r, col in zip(*np.nonzero(grid == 0)):   # row, column of each black cell
        p.rect(x0 + col * cell, y0 - (r + 1) * cell, cell, cell)
    c.setFillGray(0)
    c.drawPath(p, fill=1, stroke=0)

    # --- Note under the cut line ---------------------------------------------
    if args.cut_line:
        c.setFillGray(0.45)
        c.setFont("Helvetica", 8)
        c.drawCentredString(cx, top(cut_bot + 4.3 * mm), "dashed line = minimum cut size (keep this white border)")

    # --- Size line: |<-- black square (or whole tag) = N mm -->| under the marker
    if args.dimension:
        c.setFillGray(0)
        c.setStrokeGray(0)
        c.setLineWidth(0.6)
        dim_y = top(cut_bot + 14 * mm)
        c.line(x0, dim_y, x0 + side, dim_y)                           # horizontal line
        c.line(x0, dim_y - 2 * mm, x0, dim_y + 2 * mm)                # left end tick
        c.line(x0 + side, dim_y - 2 * mm, x0 + side, dim_y + 2 * mm)  # right end tick
        c.setFont("Helvetica-Bold", 10)
        what = "whole tag" if args.family in APRILTAG3 else "black square"
        c.drawCentredString(cx, dim_y - 6.3 * mm, f"{what} = {fmt_mm(args.size_mm)} mm")

    # --- 100 mm scale bar, with a tick every 10 mm (taller at 0, 50, 100) ---
    if args.scale_bar:
        c.setFillGray(0)
        c.setStrokeGray(0)   # set explicitly: the cut line may have left the stroke grey
        c.setLineWidth(1)
        by = top(scale_y)
        bx = cx - 50 * mm    # left end, so the bar is centered
        c.line(bx, by, bx + 100 * mm, by)
        for k in range(11):
            h = 3 * mm if k in (0, 5, 10) else 1.5 * mm
            c.line(bx + k * 10 * mm, by, bx + k * 10 * mm, by + h)
        c.setFont("Helvetica", 9)
        c.drawCentredString(cx, by - 5 * mm, "Scale check: this bar must measure exactly 100 mm")


def main():
    # --- Command-line options ------------------------------------------------
    ap = argparse.ArgumentParser(description="Make print-ready AprilTag / ArUco PDFs (one tag per page).")
    ap.add_argument("--family", default="tag36h11", choices=sorted([*FAMILIES, *APRILTAG3]))
    ap.add_argument("--ids", default="0", help='IDs, e.g. "0", "0-9" or "1,4,10-12"')
    ap.add_argument("--size-mm", type=float, required=True,
                    help="black square width in mm (AprilTag 3: the whole tag)")
    ap.add_argument("--paper", default="a4", choices=sorted(PAPERS))
    ap.add_argument("--border-cells", type=float, default=1.0,
                    help="white border inside the cut line, in tag cells (default 1)")
    ap.add_argument("--top-mm", type=float, default=56.0, help="distance from page top to the cut line")
    ap.add_argument("--center", action="store_true",
                    help="put the marker in the middle of the page (ignores --top-mm)")
    ap.add_argument("--scale-from-bottom-mm", type=float, default=35.0,
                    help="distance from page bottom to the scale bar")
    ap.add_argument("--no-scale-bar", dest="scale_bar", action="store_false")
    ap.add_argument("--no-cut-line", dest="cut_line", action="store_false",
                    help="hide the dashed cut line and its note")
    ap.add_argument("--no-dimension", dest="dimension", action="store_false",
                    help='hide the "black square = N mm" (or "whole tag") dimension line')
    ap.add_argument("--no-top-arrow", dest="top_arrow", action="store_false",
                    help="hide the TOP label and arrow above the tag")
    ap.add_argument("--split", action="store_true", help="one PDF file per ID")
    ap.add_argument("-o", "--out", default="",
                    help="output file (with --split: a pattern that can use {id}, {family}, {size}, {paper})")
    args = ap.parse_args()

    # --- Check the input before writing anything -----------------------------
    if args.size_mm <= 0:
        ap.error("--size-mm must be more than 0")
    if args.border_cells < 0:
        ap.error("--border-cells must not be negative")
    if args.top_mm < 0 or args.scale_from_bottom_mm < 0:
        ap.error("--top-mm and --scale-from-bottom-mm must not be negative")

    ids = parse_ids(args.ids)
    for tag_id in ids:  # check every ID before writing anything
        tag_bits(args.family, tag_id)
    if args.split and len(ids) > 1 and args.out and "{id}" not in args.out:
        ap.error("with --split, -o must contain {id}, or every ID overwrites the same file")
    pagesize = PAPERS[args.paper]
    size_s = fmt_mm(args.size_mm)
    paper_s = args.paper.upper() if args.paper.startswith("a") else args.paper.capitalize()  # "A4", "Letter"

    def name_for(tag_id=None):
        """Output file name: -o if given, else e.g. tag36h11_id0_100mm_A4.pdf or ..._ids0-9_...pdf."""
        if args.out:
            return args.out.format(id=tag_id, family=args.family, size=size_s, paper=paper_s)
        if tag_id is not None:
            return f"{args.family}_id{tag_id}_{size_s}mm_{paper_s}.pdf"
        span = f"id{ids[0]}" if len(ids) == 1 else f"ids{ids[0]}-{ids[-1]}"
        return f"{args.family}_{span}_{size_s}mm_{paper_s}.pdf"

    # --- Write the PDFs ------------------------------------------------------
    # One group per output file: every ID in one file, or one file per ID with --split.
    groups = [[i] for i in ids] if args.split else [ids]
    for group in groups:
        path = name_for(group[0] if args.split else None)
        c = canvas.Canvas(path, pagesize=pagesize)
        c.setTitle(f"{family_label(args.family)} ID {', '.join(map(str, group))} - {size_s} mm")
        for tag_id in group:
            draw_page(c, args, tag_id)
            c.showPage()   # finish this page and start the next
        c.save()
        print(f"wrote {path}  ({len(group)} page{'s' if len(group) > 1 else ''})")


if __name__ == "__main__":
    main()
