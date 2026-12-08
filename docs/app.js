// Print-ready AprilTag / ArUco PDFs in the browser. Same page layout as generate.py.
// Marker bits come from markers.json (exported from OpenCV by export_markers.py).
// The PDF is built with jsPDF (docs/vendor/jspdf.umd.min.js), using millimetres
// with the origin at the top-left corner of the page.
//
// Overview:
//   readOptions()  reads and checks the form
//   geometry()     works out the sizes and the largest marker that fits
//   drawPage()     draws one page; buildPdf() puts the pages together
//   update()       runs on every form change: info box, preview, errors

// Paper sizes in mm, portrait (width, height).
const PAPERS = {
  a3: [297, 420], a4: [210, 297], a5: [148, 210],
  letter: [215.9, 279.4], legal: [215.9, 355.6],
};
const PT = 25.4 / 72;  // 1 pt in mm (line widths and dashes are given in pt, like in generate.py)
const SPLIT_MAX = 50;  // browsers block or prompt on many downloads at once
const IDS_MAX = 1100;  // more than any family has

let MARKERS = null;  // contents of markers.json: { family: { label, n, codes: [hex per ID] } }
const $ = (id) => document.getElementById(id);
const fmt = (x) => String(Number(x.toPrecision(6)));  // like Python's :g (107.5 -> "107.5", 100 -> "100")

// ---- Markers and input ------------------------------------------------------

// Marker as a 2D array of 0/1 (1 = white), including the 1-cell black border.
// In markers.json each marker is a hex string holding its n x n data bits, row by row.
function tagGrid(family, id) {
  const { n, codes } = MARKERS[family];
  if (!(Number.isInteger(id) && id >= 0 && id < codes.length))
    throw new Error(`${MARKERS[family].label} has IDs 0-${codes.length - 1}; ${id} doesn't exist.`);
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
    size: num("size"),                // black square, mm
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
  };
  if (o.size <= 0) throw new Error("Marker size must be more than 0.");
  if (o.borderCells < 0) throw new Error("White border must not be negative.");
  if (o.topMm < 0 || o.scaleFromBottomMm < 0) throw new Error("Page layout distances must not be negative.");
  return o;
}

// ---- Layout -----------------------------------------------------------------

// Sizes (in mm, y measured down from the top of the page) for drawing, the info box and the fit check.
// maxCut is the largest cut square (marker + white border) that fits with these settings.
function geometry(o) {
  const [pw, ph] = PAPERS[o.paper];
  const cells = MARKERS[o.family].n + 2;  // cells across the black square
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

// Draw one full page (header, TOP arrow, cut line, marker, size line, scale bar).
function drawPage(doc, o, g, id) {
  const grid = tagGrid(o.family, id);
  const { pw, ph, cell, quiet, cut, cutTop, scaleY } = g;
  const side = o.size;           // black square
  const cx = pw / 2;             // everything is centered horizontally
  const sqTop = cutTop + quiet;  // top edge of the black square
  const cutBot = cutTop + cut;   // bottom edge of the cut square
  const label = MARKERS[o.family].label;

  // Header: ID, family and size, print note
  doc.setTextColor(0);
  doc.setFont("helvetica", "bold").setFontSize(24);
  doc.text(`ID ${id}`, cx, 22, { align: "center" });
  doc.setFont("helvetica", "normal").setFontSize(13);
  doc.text(`${label}  ·  ${fmt(side)} mm`, cx, 30, { align: "center" });
  doc.setTextColor(89).setFontSize(9);
  doc.text('Print at 100% / "Actual size". Do NOT use "Fit to page".', cx, 37, { align: "center" });
  doc.setTextColor(0);

  // TOP label with a small triangle pointing up, just above the cut line
  if (o.topArrow) {
    doc.setFont("helvetica", "bold").setFontSize(11);
    doc.text("TOP", cx, cutTop - 9, { align: "center" });
    doc.setFillColor(0);
    doc.triangle(cx - 3, cutTop - 1.6, cx + 3, cutTop - 1.6, cx, cutTop - 1.6 - 2.6, "F");  // points up
  }

  // Dashed cut line around marker + white border (3 pt dash, 2 pt gap)
  if (o.cutLine) {
    doc.setDrawColor(153).setLineWidth(0.4 * PT);
    doc.setLineDashPattern([3 * PT, 2 * PT], 0);
    doc.rect(cx - cut / 2, cutTop, cut, cut, "S");
    doc.setLineDashPattern([], 0);  // back to solid lines
  }

  // The marker. Every black cell goes in ONE path, so viewers and printers
  // don't draw hairline gaps between cells. jsPDF has no call for that, so the
  // PDF drawing commands are written directly: "x y w h re" adds a rectangle,
  // "f" fills them all. Raw PDF commands use points with y measured up from
  // the bottom, hence the scale factor k and the "ph - ..." flip.
  const x0 = cx - side / 2;  // left edge of the black square
  const k = doc.internal.scaleFactor;  // mm -> pt
  const f = (v) => (v * k).toFixed(4);
  const ops = [];
  grid.forEach((row, r) => row.forEach((white, c) => {
    if (!white) ops.push(`${f(x0 + c * cell)} ${f(ph - sqTop - (r + 1) * cell)} ${f(cell)} ${f(cell)} re`);
  }));
  doc.setFillColor(0);
  doc.internal.write(ops.join("\n") + "\nf");

  // Note under the cut line
  if (o.cutLine) {
    doc.setTextColor(115).setFont("helvetica", "normal").setFontSize(8);
    doc.text("dashed line = minimum cut size (keep this white border)", cx, cutBot + 4.3, { align: "center" });
    doc.setTextColor(0);
  }

  // Size line: |<-- black square = N mm -->| under the marker
  if (o.dimension) {
    doc.setDrawColor(0).setLineWidth(0.6 * PT);
    const y = cutBot + 14;
    doc.line(x0, y, x0 + side, y);                 // horizontal line
    doc.line(x0, y - 2, x0, y + 2);                // left end tick
    doc.line(x0 + side, y - 2, x0 + side, y + 2);  // right end tick
    doc.setFont("helvetica", "bold").setFontSize(10);
    doc.text(`black square = ${fmt(side)} mm`, cx, y + 6.3, { align: "center" });
  }

  // 100 mm scale bar, with a tick every 10 mm (taller at 0, 50 and 100)
  if (o.scaleBar) {
    doc.setDrawColor(0).setLineWidth(1 * PT);
    const bx = cx - 50;  // left end, so the bar is centered
    doc.line(bx, scaleY, bx + 100, scaleY);
    for (let i = 0; i <= 10; i++) {
      const h = i % 5 === 0 ? 3 : 1.5;
      doc.line(bx + i * 10, scaleY, bx + i * 10, scaleY - h);
    }
    doc.setFont("helvetica", "normal").setFontSize(9);
    doc.text("Scale check: this bar must measure exactly 100 mm", cx, scaleY + 5, { align: "center" });
  }
}

// Download file name, same as generate.py: e.g. tag36h11_id0_100mm_A4.pdf or tag36h11_ids0-9_100mm_A4.pdf.
function fileName(o, id) {
  const paper = o.paper.startsWith("a") ? o.paper.toUpperCase() : o.paper[0].toUpperCase() + o.paper.slice(1);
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
  const doc = new jspdf.jsPDF({ unit: "mm", format: [g.pw, g.ph], orientation: "portrait" });
  doc.setProperties({ title: `${MARKERS[o.family].label} ID ${ids.join(", ")} - ${fmt(o.size)} mm` });
  ids.forEach((id, i) => {
    if (i) doc.addPage([g.pw, g.ph], "portrait");  // the first page already exists
    drawPage(doc, o, g, id);
  });
  return doc;
}

// ---- UI ---------------------------------------------------------------------

let previewUrl = null;  // blob URL of the current preview PDF (freed when replaced)

// Fill the grey info box under the form: cell size, border, cut square, and whether it fits.
function showInfo(o, g) {
  const fits = g.cut <= g.maxCut + 1e-9;
  const paper = $("paper").selectedOptions[0].text.split(" (")[0];  // "A4 (210 × 297 mm)" -> "A4"
  if (g.maxCut < MIN_ROOM) {
    $("info").innerHTML = `No room for a marker on ${paper} with these page layout settings.`;
    return;
  }
  $("info").innerHTML =
    `Black square <b>${fmt(o.size)} mm</b>: ${g.cells} × ${g.cells} cells of ${fmt(g.cell)} mm.<br>` +
    `White border ${fmt(g.quiet)} mm, so the cut square is <b>${fmt(g.cut)} mm</b>.<br>` +
    (fits
      ? `<span class="ok">✓ Fits on ${paper}</span> (largest with this border: ${fmt(maxSize(o, g))} mm).`
      : `Too big for ${paper}: largest with this border is ${fmt(maxSize(o, g))} mm.`);
}

// Runs after every change in the form: refresh the info box, the preview, the
// download button and the status/error line.
function update() {
  const status = $("status");
  const fam = MARKERS[$("family").value];
  $("idRange").textContent = `This family has IDs 0-${fam.codes.length - 1}.`;
  let o;
  $("info").innerHTML = "";  // hidden unless filled in below, so it never shows stale numbers
  try {
    o = readOptions();
    const g = geometry(o);
    showInfo(o, g);
    o.ids.forEach((id) => tagGrid(o.family, id));  // flag bad IDs now, not on download
    if (o.split && o.ids.length > SPLIT_MAX)
      throw new Error(`"One file per ID" is limited to ${SPLIT_MAX} files; turn it off to get all ${o.ids.length} pages in one PDF.`);
    const doc = buildPdf(o, o.ids.slice(0, 1));  // preview: first ID only
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(doc.output("blob"));
    $("preview").src = previewUrl + "#toolbar=0&navpanes=0&view=Fit";  // hide the PDF viewer's toolbar
    const n = o.ids.length;
    $("download").textContent = o.split && n > 1 ? `Download ${n} PDFs` : n > 1 ? `Download PDF (${n} pages)` : "Download PDF";
    status.textContent = n > 1 ? `Preview shows the first page (ID ${o.ids[0]}).` : "";
    status.className = "";
    $("download").disabled = false;
  } catch (e) {
    status.textContent = e.message;
    status.className = "error";
    $("download").disabled = true;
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
  } catch (e) {
    $("status").textContent = "Could not load markers.json. Serve this folder over http (e.g. GitHub Pages or python -m http.server).";
    $("status").className = "error";
    return;
  }
  // Family list, grouped into AprilTag and ArUco
  const opts = (pre) => Object.entries(MARKERS).filter(([k]) => k.startsWith(pre))
    .map(([k, v]) => `<option value="${k}">${v.label} (${v.codes.length} IDs)</option>`).join("");
  $("family").innerHTML = `<optgroup label="AprilTag">${opts("tag")}</optgroup><optgroup label="ArUco">${opts("aruco")}</optgroup>`;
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
