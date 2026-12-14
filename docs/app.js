// Print-ready AprilTag / ArUco PDFs in the browser.
// Marker bits come from markers.json (exported from OpenCV by export_markers.py),
// and for the AprilTag 3 families from apriltag3/ (export_apriltag3.py), loaded
// when the family is picked: the large ones are up to 1 MB each.
// The PDF is built with jsPDF (docs/vendor/jspdf.umd.min.js), using millimetres
// with the origin at the top-left corner of the page.
//
// Overview:
//   readOptions()  reads and checks the form
//   geometry()     works out the sizes and the largest marker that fits
//   drawPage()     draws one page, as PDF (pdfPainter) or as the SVG preview (svgPainter)
//   posterLayout() splits a page over smaller sheets (poster mode, drawPosterSheet())
//   buildPdf()     puts the pages together into one PDF
//   update()       runs on every form change: info box, preview, errors

// Paper sizes in mm, portrait (width, height).
const PAPERS = {
  a0: [841, 1189], a1: [594, 841], a2: [420, 594],
  a3: [297, 420], a4: [210, 297], a5: [148, 210],
  letter: [215.9, 279.4], legal: [215.9, 355.6],
};
const PT = 25.4 / 72;  // 1 pt in mm (line widths and dashes are given in pt)
const SPLIT_MAX = 50;  // browsers block or prompt on many downloads at once
const IDS_MAX = 1100;  // most IDs (pages) at once

let MARKERS = null;  // contents of markers.json: { family: { label, n, codes: [hex per ID] } }
let AT3 = {};        // apriltag3/index.json: { family: { label, count, total, border } }
const AT3_CODES = {};   // loaded apriltag3/<family>.json files
const AT3_LOADING = {}; // family -> promise, while its file loads
const $ = (id) => document.getElementById(id);
const fmt = (x) => String(Number(x.toPrecision(6)));  // like Python's :g (107.5 -> "107.5", 100 -> "100")

// ---- Markers and input ------------------------------------------------------

// Family facts that work before an AprilTag 3 family's codes are loaded.
const isAt3 = (f) => f in AT3;
const familyLabel = (f) => (isAt3(f) ? AT3[f].label : MARKERS[f].label);
const familyCount = (f) => (isAt3(f) ? AT3[f].count : MARKERS[f].codes.length);
// Cells across the sized square: the black square, or the whole AprilTag 3 tag.
const familyCells = (f) => (isAt3(f) ? AT3[f].total : MARKERS[f].n + 2);
// The size to enter in the detector config. AprilTag 3 tags have no outer black
// square: the detector finds a smaller square inside (e.g. 5 of 9 cells for 41h12).
const detectorSize = (f, size) => (isAt3(f) ? (size * AT3[f].border) / AT3[f].total : size);
const sizedPart = (f) => (isAt3(f) ? "whole tag" : "black square");

// Starts loading an AprilTag 3 family's codes; null if there is nothing to load.
function loadFamily(f) {
  if (!isAt3(f) || AT3_CODES[f]) return null;
  AT3_LOADING[f] ??= fetch(`apriltag3/${f}.json`)
    .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then((d) => { AT3_CODES[f] = d; })
    .finally(() => { delete AT3_LOADING[f]; });
  return AT3_LOADING[f];
}

// AprilTag 3 marker as a 2D array of 0/1 (1 = white): the whole tag, official
// orientation. The detector's square has a white outline
// (black if not reversed) and a black ring around it; the code bits sit at
// (x, y) from that square's top-left cell. Cells outside the tag are white.
function apriltag3Grid(f, id) {
  const { total, border, reversed, bits, codes } = AT3_CODES[f];
  const grid = Array.from({ length: total }, () => Array(total).fill(1));
  const b = (total - border) >> 1;  // first cell of the detector's square
  const [inner, outer] = reversed ? [1, 0] : [0, 1];
  for (const [lo, hi, v] of [[b, b + border - 1, inner], [b - 1, b + border, outer]]) {
    if (lo < 0 || hi >= total) continue;
    for (let i = lo; i <= hi; i++) grid[lo][i] = grid[hi][i] = grid[i][lo] = grid[i][hi] = v;
  }
  const code = BigInt("0x" + codes[id]);  // up to 52 bits: too many for JS bit operators
  bits.forEach(([x, y], i) => { grid[b + y][b + x] = Number((code >> BigInt(bits.length - 1 - i)) & 1n); });
  return grid;
}

// Marker as a 2D array of 0/1 (1 = white), including the 1-cell black border.
// In markers.json each marker is a hex string holding its n x n data bits, row by row.
function tagGrid(family, id) {
  const count = familyCount(family);
  if (!(Number.isInteger(id) && id >= 0 && id < count))
    throw new Error(`${familyLabel(family)} has IDs 0-${count - 1}; ${id} doesn't exist.`);
  if (isAt3(family)) return apriltag3Grid(family, id);
  const { n, codes } = MARKERS[family];
  // hex -> binary string, then keep the last n*n bits (the hex was left-padded to whole digits)
  const bits = [...codes[id]].map((h) => parseInt(h, 16).toString(2).padStart(4, "0")).join("").slice(-n * n);
  const cells = n + 2;  // data cells + 1-cell black border each side
  return Array.from({ length: cells }, (_, r) => Array.from({ length: cells }, (_, c) =>
    r >= 1 && r <= n && c >= 1 && c <= n ? Number(bits[(r - 1) * n + (c - 1)]) : 0));  // 1 = white
}

// Turn "0", "0-9" or "1,4,10-12" into a list of IDs. Throws a readable error on bad input.
function parseIds(text) {
  const ids = [];
  for (let part of text.split(",")) {
    part = part.trim();
    if (!part) continue;
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);  // a range like "10-12"
    if (m) {
      if (+m[2] < +m[1]) throw new Error(`Range "${part}" goes backwards; write it as ${m[2]}-${m[1]}.`);
      // Check the size before looping, so "0-99999999" can't freeze the page.
      if (+m[2] - +m[1] >= IDS_MAX) throw new Error(`Range "${part}" is too big (max ${IDS_MAX} IDs at once).`);
      for (let i = +m[1]; i <= +m[2]; i++) ids.push(i);
    } else if (/^\d+$/.test(part)) ids.push(+part);  // a single ID
    else throw new Error(`"${part}" is not an ID or range. Use e.g. 0, 0-9 or 1,4,10-12.`);
    if (ids.length > IDS_MAX) throw new Error(`Too many IDs at once (max ${IDS_MAX}).`);
  }
  if (!ids.length) throw new Error("Enter at least one marker ID.");
  return ids;
}

// Read every form field into one options object. Throws a readable error on bad input.
function readOptions() {
  const num = (id) => {
    const v = parseFloat($(id).value);
    if (!Number.isFinite(v)) throw new Error(`${$(id).dataset.name || id} must be a number.`);
    return v;
  };
  const o = {
    family: $("family").value,
    ids: parseIds($("ids").value),
    size: num("size"),                // black square (AprilTag 3: whole tag), mm
    paper: $("paper").value,
    borderCells: num("borderCells"),  // white border, in marker cells
    topMm: num("topMm"),              // cut line distance from the page top (ignored when centered)
    center: $("center").checked,
    split: $("split").checked,
    scaleFromBottomMm: num("scaleFromBottomMm"),
    cutLine: $("cutLine").checked,
    dimension: $("dimension").checked,
    topArrow: $("topArrow").checked,
    scaleBar: $("scaleBar").checked,
    printOn: $("printOn").value || null,  // poster: sheet paper, or null for one page
    printerMargin: num("printerMargin"),  // poster: unprintable sheet edge, mm
    overlap: num("overlap"),              // poster: strip shared by neighbouring sheets, mm
  };
  if (o.size <= 0) throw new Error("Marker size must be more than 0.");
  if (o.borderCells < 0) throw new Error("White border must not be negative.");
  if (o.topMm < 0 || o.scaleFromBottomMm < 0) throw new Error("Page layout distances must not be negative.");
  if (o.printerMargin < 0 || o.overlap < 0) throw new Error("Printer margin and overlap must not be negative.");
  return o;
}

// ---- Layout -----------------------------------------------------------------

// Sizes (in mm, y measured down from the top of the page) for drawing, the info box and the fit check.
// maxCut is the largest cut square (marker + white border) that fits with these settings.
function geometry(o) {
  const [pw, ph] = PAPERS[o.paper];
  const cells = familyCells(o.family);    // cells across the black square (or whole tag)
  const cell = o.size / cells;            // one cell, mm
  const quiet = o.borderCells * cell;     // white border, mm
  const cut = o.size + 2 * quiet;         // the dashed cut square
  const scaleY = ph - o.scaleFromBottomMm;
  // The lowest point the cut square + its labels may reach: above the scale bar
  // (and its caption), or near the page edge if there's no scale bar.
  const bottomLimit = o.scaleBar ? scaleY - 14 : ph - 8;
  let cutTop, maxCut;
  if (o.center) {
    // Middle of the page. Keep clear of the header (and TOP arrow) above,
    // and the cut note / dimension line and scale bar below.
    const above = 37 + 4 + (o.topArrow ? 13 : 0);
    const below = o.dimension ? 24 : o.cutLine ? 8 : 0;
    cutTop = (ph - cut) / 2;
    // The cut square is symmetric around the middle, so the tighter side decides the max.
    maxCut = Math.min(pw - 2 * 8, ph - 2 * above, 2 * (bottomLimit - below) - ph);
  } else {
    // Cut line at a fixed distance from the top; 24 mm below it is kept for the labels.
    cutTop = o.topMm;
    maxCut = Math.min(pw - 2 * 8, bottomLimit - cutTop - 24);
  }
  return { pw, ph, cells, cell, quiet, cut, cutTop, scaleY, maxCut };
}

// Round down, ignoring float noise (so 0.88 cells that really fits stays 0.88).
const floorTo = (x, step) => Math.floor(x / step + 1e-9) * step;
// Largest marker size (mm, rounded down to 0.1) that fits with the current white border.
const maxSize = (o, g) => floorTo((g.maxCut / (g.cells + 2 * o.borderCells)) * g.cells, 0.1);
const MIN_ROOM = 1;  // mm; less than this left by the layout settings means no room at all

// Message for when the layout distances leave no space at all (not a marker size problem).
function noRoomError(o) {
  const fix = o.center
    ? '"Scale bar from bottom" (or turn off the scale bar, size line or centering)'
    : '"Cut line from top" or "Scale bar from bottom"';
  return `No room for a marker: the page layout settings use up the whole page. Lower ${fix} under "Page layout (advanced)".`;
}

// null if the marker fits; otherwise a message saying what would make it fit.
function fitError(o, g) {
  if (g.maxCut < MIN_ROOM) return noRoomError(o);
  if (g.cut <= g.maxCut + 1e-9) return null;  // small tolerance so a suggested size that fits exactly is accepted
  const maxBorder = floorTo((g.maxCut - o.size) / 2 / g.cell, 0.01);  // largest border that fits, in cells
  const maxSide = maxSize(o, g);
  const border = maxBorder > 0
    ? `lower the white border to ${fmt(maxBorder)} cells (${fmt(maxBorder * g.cell)} mm), `
    : "";
  return `Doesn't fit. To fix: click "Max size" (${fmt(maxSide)} mm), ${border}` +
    `pick bigger paper, or turn off the scale bar${o.center ? " or centering" : ""}.`;
}

// ---- Drawing ----------------------------------------------------------------
// drawPage() describes a page with a few simple calls (text, line, rect, triangle,
// cells). A "painter" turns those calls into output: pdfPainter() writes them into
// the PDF, svgPainter() into the on-screen preview. One drawing function for both
// means the preview always matches the PDF. Lengths are in mm, y measured down
// from the top of the page; line widths and font sizes are in pt; gray is 0
// (black) to 255 (white).

// E.g. "AprilTag 36h11  ·  100 mm". AprilTag 3 adds the detector's (smaller) tag size.
function headerLine(f, size) {
  const line = `${familyLabel(f)}  ·  ${fmt(size)} mm`;
  return isAt3(f) ? `${line}  ·  detector size ${fmt(Math.round(detectorSize(f, size) * 100) / 100)} mm` : line;
}

// Draw one full page (header, TOP arrow, cut line, marker, size line, scale bar).
function drawPage(p, o, g, id) {
  const grid = tagGrid(o.family, id);
  const { pw, cell, quiet, cut, cutTop, scaleY } = g;
  const side = o.size;           // black square (AprilTag 3: whole tag)
  const cx = pw / 2;             // everything is centered horizontally
  const sqTop = cutTop + quiet;  // top edge of the black square
  const cutBot = cutTop + cut;   // bottom edge of the cut square
  const x0 = cx - side / 2;      // left edge of the black square

  // Header: ID, family and size, print note
  p.text(`ID ${id}`, cx, 22, { size: 24, bold: true });
  p.text(headerLine(o.family, side), cx, 30, { size: 13 });
  p.text('Print at 100% / "Actual size". Do NOT use "Fit to page".', cx, 37, { size: 9, gray: 89 });

  // TOP label with a small triangle pointing up, just above the cut line
  if (o.topArrow) {
    p.text("TOP", cx, cutTop - 9, { size: 11, bold: true });
    p.triangle(cx - 3, cutTop - 1.6, cx + 3, cutTop - 1.6, cx, cutTop - 1.6 - 2.6);
  }

  // Dashed cut line around marker + white border (3 pt dash, 2 pt gap)
  if (o.cutLine) p.rect(cx - cut / 2, cutTop, cut, cut, { width: 0.4, gray: 153, dash: [3, 2] });

  // The marker: top-left corner of every black cell
  const black = [];
  grid.forEach((row, r) => row.forEach((white, c) => {
    if (!white) black.push([x0 + c * cell, sqTop + r * cell]);
  }));
  p.cells(black, cell);

  // Note under the cut line
  if (o.cutLine)
    p.text("dashed line = minimum cut size (keep this white border)", cx, cutBot + 4.3, { size: 8, gray: 115 });

  // Size line: |<-- black square (or whole tag) = N mm -->| under the marker
  if (o.dimension) {
    const y = cutBot + 14;
    p.line(x0, y, x0 + side, y, { width: 0.6 });                // horizontal line
    p.line(x0, y - 2, x0, y + 2, { width: 0.6 });               // left end tick
    p.line(x0 + side, y - 2, x0 + side, y + 2, { width: 0.6 }); // right end tick
    p.text(`${sizedPart(o.family)} = ${fmt(side)} mm`, cx, y + 6.3, { size: 10, bold: true });
  }

  // 100 mm scale bar, with a tick every 10 mm (taller at 0, 50 and 100)
  if (o.scaleBar) {
    const bx = cx - 50;  // left end, so the bar is centered
    p.line(bx, scaleY, bx + 100, scaleY, { width: 1 });
    for (let i = 0; i <= 10; i++) {
      const h = i % 5 === 0 ? 3 : 1.5;
      p.line(bx + i * 10, scaleY, bx + i * 10, scaleY - h, { width: 1 });
    }
    p.text("Scale check: this bar must measure exactly 100 mm", cx, scaleY + 5, { size: 9 });
  }
}

// Painter that draws into a jsPDF document (page height ph, in mm).
function pdfPainter(doc, ph) {
  return {
    text(s, x, y, { size, bold = false, gray = 0, align = "center" }) {
      doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(gray);
      doc.text(s, x, y, { align });
    },
    line(x1, y1, x2, y2, { width, gray = 0, dash }) {
      doc.setDrawColor(gray).setLineWidth(width * PT);
      if (dash) doc.setLineDashPattern(dash.map((d) => d * PT), 0);
      doc.line(x1, y1, x2, y2);
      if (dash) doc.setLineDashPattern([], 0);
    },
    rect(x, y, w, h, { width, gray = 0, dash }) {
      doc.setDrawColor(gray).setLineWidth(width * PT);
      doc.setLineDashPattern(dash.map((d) => d * PT), 0);
      doc.rect(x, y, w, h, "S");
      doc.setLineDashPattern([], 0);  // back to solid lines
    },
    triangle(x1, y1, x2, y2, x3, y3) {
      doc.setFillColor(0);
      doc.triangle(x1, y1, x2, y2, x3, y3, "F");
    },
    // All black cells go in ONE path, so viewers and printers don't draw hairline
    // gaps between cells. jsPDF has no call for that, so the PDF drawing commands
    // are written directly: "x y w h re" adds a rectangle, "f" fills them all.
    // Raw PDF commands use points with y measured up from the bottom, hence the
    // scale factor k and the "ph - ..." flip.
    cells(list, s) {
      const k = doc.internal.scaleFactor;  // mm -> pt
      const f = (v) => (v * k).toFixed(4);
      doc.setFillColor(0);
      doc.internal.write(list.map(([x, y]) => `${f(x)} ${f(ph - y - s)} ${f(s)} ${f(s)} re`).join("\n") + "\nf");
    },
  };
}

// Painter that builds an SVG image of the page (pw x ph mm) for the preview.
function svgPainter(pw, ph) {
  const out = [];
  const n = (v) => +v.toFixed(3);
  const color = (gray) => `rgb(${gray},${gray},${gray})`;
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return {
    text(s, x, y, { size, bold = false, gray = 0, fill }) {
      out.push(`<text x="${n(x)}" y="${n(y)}" font-size="${n(size * PT)}"${bold ? ' font-weight="bold"' : ""} fill="${fill || color(gray)}">${esc(s)}</text>`);
    },
    line(x1, y1, x2, y2, { width, gray = 0 }) {
      out.push(`<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${color(gray)}" stroke-width="${n(width * PT)}"/>`);
    },
    rect(x, y, w, h, { width, gray = 0, dash, stroke }) {
      out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="none" stroke="${stroke || color(gray)}" ` +
        `stroke-width="${n(width * PT)}" stroke-dasharray="${dash.map((d) => n(d * PT)).join(" ")}"/>`);
    },
    triangle(x1, y1, x2, y2, x3, y3) {
      out.push(`<path d="M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}L${n(x3)} ${n(y3)}Z"/>`);
    },
    // One path for all black cells; crispEdges avoids faint seams between cells on screen.
    cells(list, s) {
      out.push(`<path shape-rendering="crispEdges" d="${list.map(([x, y]) => `M${n(x)} ${n(y)}h${n(s)}v${n(s)}h${n(-s)}z`).join("")}"/>`);
    },
    svg() {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pw} ${ph}" font-family="Helvetica, Arial, sans-serif" text-anchor="middle">` +
        `<rect width="${pw}" height="${ph}" fill="#fff"/>${out.join("")}</svg>`;
    },
  };
}

// ---- Poster -------------------------------------------------------------------
// The poster page is split over smaller sheets that overlap and are glued together.
const POSTER_PAD = 2;          // mm around the poster's print
const POSTER_LABEL_BAND = 5;   // mm below it, for the bottom sheets' labels
let measureDoc = null;         // a jsPDF document, only for text widths
const textWidth = (s, size, bold) => (measureDoc ??= new jspdf.jsPDF({ unit: "mm" }))
  .setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).getTextWidth(s);

// Painter that draws nothing and records the box with print on it: [left, top, right, bottom].
function boxPainter() {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x, y) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
  return {
    text(s, x, y, { size, bold = false }) {
      const w = textWidth(s, size, bold);
      add(x - w / 2, y - 0.75 * size * PT);  // cap height above the baseline
      add(x + w / 2, y + 2.5 * PT);          // a little room for descenders
    },
    line(x1, y1, x2, y2) { add(x1, y1); add(x2, y2); },
    rect(x, y, w, h) { add(x, y); add(x + w, y + h); },
    triangle(x1, y1, x2, y2, x3, y3) { add(x1, y1); add(x2, y2); add(x3, y3); },
    cells(list, s) { list.forEach(([x, y]) => { add(x, y); add(x + s, y + s); }); },
    box: () => b,
  };
}

// Painter that shifts everything by (dx, dy), for drawing the poster page onto a sheet.
function offsetPainter(p, dx, dy) {
  return {
    text: (s, x, y, opt) => p.text(s, x + dx, y + dy, opt),
    line: (x1, y1, x2, y2, opt) => p.line(x1 + dx, y1 + dy, x2 + dx, y2 + dy, opt),
    rect: (x, y, w, h, opt) => p.rect(x + dx, y + dy, w, h, opt),
    triangle: (x1, y1, x2, y2, x3, y3) => p.triangle(x1 + dx, y1 + dy, x2 + dx, y2 + dy, x3 + dx, y3 + dy),
    cells: (list, s) => p.cells(list.map(([x, y]) => [x + dx, y + dy]), s),
  };
}

// Split the poster's printed box over sheets: each sheet holds a region inside
// its printer margin, and neighbouring regions share an overlap strip. Tries the
// sheet both ways round and keeps the one needing fewer sheets.
// Returns { sw, sh, cols, rows, regions: [{ r, c, x, y, w, h }] } (row by row, mm on the poster).
function posterLayout(o, g, id) {
  const bp = boxPainter();
  drawPage(bp, o, g, id);
  const [bx0, by0, bx1, by1] = bp.box();
  const x0 = bx0 - POSTER_PAD, y0 = by0 - POSTER_PAD;
  const bw = bx1 + POSTER_PAD - x0, bh = by1 + POSTER_LABEL_BAND - y0;
  const ov = o.overlap, m = o.printerMargin;
  const count = (len, room) => (len <= room ? 1 : Math.ceil((len - ov) / (room - ov)));
  let best = null;
  const [a, b] = PAPERS[o.printOn];
  for (const [sw, sh] of [[a, b], [b, a]]) {
    const aw = sw - 2 * m, ah = sh - 2 * m;  // printable part of the sheet
    if (Math.min(aw, ah) <= ov) continue;
    const cols = count(bw, aw), rows = count(bh, ah);
    if (!best || cols * rows < best.cols * best.rows) best = { sw, sh, cols, rows };
  }
  if (!best) throw new Error("The printer margin and overlap leave no room on the poster sheets. Lower them.");
  const w = (bw + (best.cols - 1) * ov) / best.cols, h = (bh + (best.rows - 1) * ov) / best.rows;
  best.regions = [];
  for (let r = 0; r < best.rows; r++)
    for (let c = 0; c < best.cols; c++)
      best.regions.push({ r, c, x: x0 + c * (w - ov), y: y0 + r * (h - ov), w, h });
  return best;
}

// One poster sheet as a PDF page: its region of the poster page, centred on the
// sheet, a dashed grey cut line on the edges that go over the sheet before (left,
// top), a solid grey line where the next sheet's edge goes (right, bottom) and a label.
// Every line lies wholly on paper that is cut off or covered, touching the seam:
// a line left showing on the poster could pass for a marker edge.
function drawPosterSheet(doc, o, g, id, L, reg, number) {
  const { sw, sh, cols, rows } = L;
  const sx = (sw - reg.w) / 2, sy = (sh - reg.h) / 2;  // region's top-left on the sheet
  const p = pdfPainter(doc, sh);
  doc.saveGraphicsState();
  doc.rect(sx, sy, reg.w, reg.h, null);  // clip to the region
  doc.clip();
  doc.discardPath();
  drawPage(offsetPainter(p, sx - reg.x, sy - reg.y), o, g, id);
  doc.restoreGraphicsState();

  const lw = 0.5 * PT, ov = o.overlap;
  if (reg.c < cols - 1) {  // the next sheet's left edge goes here (covered by it)
    const x = sx + reg.w - ov + lw / 2;
    p.line(x, sy, x, sy + reg.h, { width: 0.5, gray: 115 });
  }
  if (reg.r < rows - 1) {  // the sheet below's top edge goes here (covered by it)
    const y = sy + reg.h - ov + lw / 2;
    p.line(sx, y, sx + reg.w, y, { width: 0.5, gray: 115 });
  }
  if (reg.c > 0) p.line(sx - lw / 2, sy, sx - lw / 2, sy + reg.h, { width: 0.5, gray: 153, dash: [3, 2] });  // cut, lay over the left sheet
  if (reg.r > 0) p.line(sx, sy - lw / 2, sx + reg.w, sy - lw / 2, { width: 0.5, gray: 153, dash: [3, 2] });  // cut, lay over the sheet above
  // The label goes in the bottom strip, which the sheet below covers, or for
  // the bottom row in the blank band under the poster's print.
  const labelY = reg.r < rows - 1 ? sy + reg.h - ov / 2 + 1 : sy + reg.h - 1.5;
  const right = sx + reg.w - 2 - (reg.c < cols - 1 ? ov : 0);
  p.text(`Sheet ${number} of ${L.regions.length}  ·  row ${reg.r + 1}, column ${reg.c + 1}`, right, labelY,
    { size: 7, gray: 89, align: "right" });
}

// "A3 landscape, 2 rows × 1 column"
const posterSummary = (o, L) =>
  `${L.regions.length} ${paperName(o.printOn)} ${L.sw > L.sh ? "landscape" : "portrait"} sheet${L.regions.length > 1 ? "s" : ""}` +
  `, ${L.rows} row${L.rows > 1 ? "s" : ""} × ${L.cols} column${L.cols > 1 ? "s" : ""}`;
const paperName = (p) => (p.startsWith("a") ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1));

// Download file name, e.g. tag36h11_id0_100mm_A4.pdf or tag36h11_ids0-9_100mm_A4.pdf.
function fileName(o, id) {
  const paper = paperName(o.paper) + (o.printOn ? `_on_${paperName(o.printOn)}` : "");
  const ids = o.ids;
  const span = id !== undefined ? `id${id}` : ids.length === 1 ? `id${ids[0]}` : `ids${ids[0]}-${ids[ids.length - 1]}`;
  return `${o.family}_${span}_${fmt(o.size)}mm_${paper}.pdf`;
}

// One PDF with a page per ID. Throws if the marker doesn't fit or an ID is invalid.
function buildPdf(o, ids) {
  const g = geometry(o);
  const err = fitError(o, g);
  if (err) throw new Error(err);
  ids.forEach((id) => tagGrid(o.family, id));  // validate all IDs first
  let doc = null;
  // The first page comes with the document; later ones are added.
  const page = (w, h) => {
    const orientation = w > h ? "landscape" : "portrait";
    if (!doc) doc = new jspdf.jsPDF({ unit: "mm", format: [w, h], orientation });
    else doc.addPage([w, h], orientation);
  };
  ids.forEach((id) => {
    if (!o.printOn) {
      page(g.pw, g.ph);
      drawPage(pdfPainter(doc, g.ph), o, g, id);
      return;
    }
    const L = posterLayout(o, g, id);
    L.regions.forEach((reg, i) => {
      page(L.sw, L.sh);
      drawPosterSheet(doc, o, g, id, L, reg, i + 1);
    });
  });
  doc.setProperties({ title: `${familyLabel(o.family)} ID ${ids.join(", ")} - ${fmt(o.size)} mm` });
  return doc;
}

// ---- UI ---------------------------------------------------------------------

// Fill the grey info box under the form: cell size, border, cut square, and whether it fits.
function showInfo(o, g) {
  const fits = g.cut <= g.maxCut + 1e-9;
  const paper = $("paper").selectedOptions[0].text.split(" (")[0];  // "A4 (210 × 297 mm)" -> "A4"
  if (g.maxCut < MIN_ROOM) {
    $("info").innerHTML = `No room for a marker on ${paper} with these page layout settings.`;
    return;
  }
  const part = sizedPart(o.family);
  $("info").innerHTML =
    `${part[0].toUpperCase() + part.slice(1)} <b>${fmt(o.size)} mm</b>: ${g.cells} × ${g.cells} cells of ${fmt(g.cell)} mm.<br>` +
    (isAt3(o.family)
      ? `Detector size <b>${fmt(Math.round(detectorSize(o.family, o.size) * 100) / 100)} mm</b>, enter this in your detector config.<br>`
      : "") +
    `White border ${fmt(g.quiet)} mm, so the cut square is <b>${fmt(g.cut)} mm</b>.<br>` +
    (fits
      ? `<span class="ok">✓ Fits on ${paper}</span> (largest with this border: ${fmt(maxSize(o, g))} mm).`
      : `Too big for ${paper}: largest with this border is ${fmt(maxSize(o, g))} mm.`);
}

// Runs after every change in the form: refresh the info box, the preview, the
// download button and the status/error line.
function update() {
  const status = $("status");
  const family = $("family").value;
  $("idRange").textContent = `This family has IDs 0-${familyCount(family) - 1}.`;
  let o;
  $("info").innerHTML = "";  // hidden unless filled in below, so it never shows stale numbers
  // An AprilTag 3 family's codes load on first use; update again once they're in.
  const loading = loadFamily(family);
  if (loading) {
    status.textContent = `Loading the ${familyLabel(family)} codes…`;
    status.className = "";
    $("download").disabled = true;
    loading.then(update, (e) => {
      status.textContent = `Could not load the ${familyLabel(family)} codes (${e.message}). Check the connection and pick the family again.`;
      status.className = "error";
    });
    return;
  }
  try {
    o = readOptions();
    const g = geometry(o);
    showInfo(o, g);
    o.ids.forEach((id) => tagGrid(o.family, id));  // flag bad IDs now, not on download
    if (o.split && o.ids.length > SPLIT_MAX)
      throw new Error(`"One file per ID" is limited to ${SPLIT_MAX} files; turn it off to get all ${o.ids.length} pages in one PDF.`);
    const err = fitError(o, g);
    if (err) throw new Error(err);
    // Preview: the first page, drawn as SVG by the same drawPage() as the PDF
    const p = svgPainter(g.pw, g.ph);
    drawPage(p, o, g, o.ids[0]);
    if (o.printOn) {
      // Poster: outline and number each sheet's region on the preview.
      const L = posterLayout(o, g, o.ids[0]);
      L.regions.forEach((reg, i) => {
        p.rect(reg.x, reg.y, reg.w, reg.h, { width: 1.2, dash: [6, 3], stroke: "#2a6fdb" });
        p.text(String(i + 1), reg.x + 8, reg.y + 12, { size: 28, bold: true, fill: "#2a6fdb" });
      });
      $("info").innerHTML += `<br>Poster: ${posterSummary(o, L)} per ID. Cut each sheet along its dashed edge and lay it over the sheet before, up to the solid grey line.`;
    }
    $("preview").innerHTML = p.svg();
    $("preview").classList.remove("stale");
    const n = o.ids.length;
    $("download").textContent = o.split && n > 1 ? `Download ${n} PDFs` : n > 1 ? `Download PDF (${n} pages)` : "Download PDF";
    status.textContent = n > 1 ? `Preview shows the first page (ID ${o.ids[0]}).` : "";
    status.className = "";
    $("download").disabled = false;
  } catch (e) {
    status.textContent = e.message;
    status.className = "error";
    $("download").disabled = true;
    $("preview").classList.add("stale");  // keep the last good preview, dimmed
  }
}

// "Max size" button: fill in the largest marker that fits with the current settings.
function setMaxSize() {
  try {
    const o = readOptions();
    const g = geometry(o);
    if (g.maxCut < MIN_ROOM) throw new Error(noRoomError(o));
    $("size").value = fmt(maxSize(o, g));
    update();
  } catch (e) {
    $("status").textContent = e.message;
    $("status").className = "error";
  }
}

// "Download" button: one PDF with all IDs, or one PDF per ID.
function download() {
  try {
    const o = readOptions();
    if (o.split) o.ids.forEach((id) => buildPdf(o, [id]).save(fileName(o, id)));
    else buildPdf(o, o.ids).save(fileName(o));
  } catch (e) {
    $("status").textContent = e.message;
    $("status").className = "error";
  }
}

// Load the markers, fill the family list, hook up the form, and draw the first preview.
async function init() {
  try {
    MARKERS = await (await fetch("markers.json")).json();
    AT3 = await (await fetch("apriltag3/index.json")).json();
  } catch (e) {
    $("status").textContent = "Could not load the marker lists. Serve this folder over http (e.g. GitHub Pages or python -m http.server).";
    $("status").className = "error";
    return;
  }
  // Family list, grouped into AprilTag, AprilTag 3 and ArUco
  const opts = (families) => families
    .map((k) => `<option value="${k}">${familyLabel(k)} (${familyCount(k)} IDs)</option>`).join("");
  const opencv = (pre) => Object.keys(MARKERS).filter((k) => k.startsWith(pre));
  $("family").innerHTML = `<optgroup label="AprilTag">${opts(opencv("tag"))}</optgroup>` +
    `<optgroup label="AprilTag 3">${opts(Object.keys(AT3))}</optgroup>` +
    `<optgroup label="ArUco">${opts(opencv("aruco"))}</optgroup>`;
  $("splitMax").textContent = SPLIT_MAX;
  $("maxSize").addEventListener("click", setMaxSize);
  // Update 250 ms after the last change, so typing doesn't rebuild the PDF on every key
  let timer;
  document.querySelectorAll("input, select").forEach((el) =>
    el.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(update, 250); }));
  $("download").addEventListener("click", download);
  // "Cut line from top" doesn't apply when the marker is centered, so grey it out
  const syncCenter = () => { $("topMm").disabled = $("center").checked; };
  $("center").addEventListener("change", syncCenter);
  syncCenter();
  update();
}

init();
