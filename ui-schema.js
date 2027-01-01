// Renderer part 1: shared modules, state, and the field schema that drives the pipeline cards.
const { ipcRenderer, webUtils } = require("electron");
const path = require("path");
const fs = require("fs");
const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
const { load, save } = require("./settings");
const { defaultJob, mergeJob } = require("./lib/defaults");
const { isValidLicense, LOCKED_STEPS } = require("./utilities");
const isLicensed = () => { const s = load(); return isValidLicense(s.licenseKey, s.userName); };
// A locked step counts as off for unlicensed users (the saved profile is left untouched).
const stepLocked = key => LOCKED_STEPS.includes(key) && !isLicensed();
const stepOn = (j, key) => j.steps[key].enabled && !stepLocked(key);

// ---------- State ----------
let profiles = [];          // [{ name, job }]
let selIdx = 0;
let files = [];             // [{ path, root }]
let plan = [];              // from planJob
let selected = new Set();   // paths
let estimates = new Map();  // path -> { bytesOut, width, height } (cleared when the job changes)
let results = new Map();    // path -> item from the last run
let sortAsc = true;
let running = false;
let collapsed = {};         // step key -> bool
let planSeq = 0;

const job = () => profiles[selIdx].job;

// ---------- Field schema ----------
const POS = [
  ["northwest", "Top Left"], ["north", "Top"], ["northeast", "Top Right"],
  ["west", "Left"], ["center", "Center"], ["east", "Right"],
  ["southwest", "Bottom Left"], ["south", "Bottom"], ["southeast", "Bottom Right"],
];
const WM_COMMON = [
  { k: "position", l: "Position", t: "select", o: POS, show: s => !s.tile },
  { k: "marginPct", l: "Margin %", t: "number", min: 0, max: 30, show: s => !s.tile },
  { k: "opacity", l: "Opacity", t: "range", min: 0, max: 100, scale: 0.01 },
  { k: "angle", l: "Angle °", t: "number", min: -180, max: 180 },
  { k: "tile", l: "Tile", t: "check", text: "Repeat across the image" },
  { k: "tileGap", l: "Tile gap %", t: "number", min: 0, max: 300, show: s => s.tile },
];
const STEPS = [
  { key: "resize", title: "Resize", fields: [
    { k: "mode", l: "Mode", t: "select", o: [["longest", "Longest side"], ["width", "Width"], ["height", "Height"], ["exact", "Width × Height"], ["percent", "Percent"]] },
    { k: "longest", l: "Pixels", t: "number", min: 1, max: 20000, show: s => s.mode === "longest" },
    { k: "width", l: "Width px", t: "number", min: 1, max: 20000, show: s => s.mode === "width" || s.mode === "exact" },
    { k: "height", l: "Height px", t: "number", min: 1, max: 20000, show: s => s.mode === "height" || s.mode === "exact" },
    { k: "percent", l: "Percent", t: "number", min: 1, max: 400, show: s => s.mode === "percent" },
    { k: "fit", l: "Fit", t: "select", o: [["inside", "Inside (keep aspect)"], ["cover", "Cover (crop)"], ["fill", "Stretch"]], show: s => s.mode === "exact" },
    { k: "withoutEnlargement", l: "Enlarge", t: "check", text: "Never enlarge small images" },
  ] },
  { key: "convert", title: "Convert / Compress", fields: [
    { k: "format", l: "Format", t: "select", o: [["keep", "Keep original"], ["jpeg", "JPEG"], ["png", "PNG"], ["webp", "WebP"], ["avif", "AVIF"], ["tiff", "TIFF"], ["gif", "GIF"], ["jp2", "JPEG 2000"]] },
    { k: "quality", l: "Quality", t: "range", min: 1, max: 100, show: s => s.format !== "gif" && s.format !== "keep" },
    { k: "lossless", l: "Lossless", t: "check", text: "Lossless (WebP/AVIF/JPEG 2000)", show: s => ["webp", "avif", "jp2"].includes(s.format) },
    { k: "progressive", l: "Progressive", t: "check", text: "Progressive JPEG", show: s => s.format === "jpeg" },
    { k: "background", l: "Background", t: "color", show: s => s.format === "jpeg" },
    { hint: "PNG quality below 100 uses a smaller 256-colour palette.", show: s => s.format === "png" },
    { hint: "Keep original re-encodes in the same format at quality 90 (PNG lossless).", show: s => s.format === "keep" },
  ] },
  { key: "strip", title: "Strip Metadata", fields: [
    { k: "exif", l: "EXIF", t: "check", text: "Remove EXIF (camera, dates)" },
    { k: "gps", l: "GPS", t: "check", text: "Remove GPS location", show: s => !s.exif },
    { k: "other", l: "XMP/IPTC", t: "check", text: "Remove XMP/IPTC" },
    { k: "keepIcc", l: "Colour", t: "check", text: "Keep ICC colour profile" },
    { k: "orientation", l: "Orientation", t: "select", o: [["bake", "Rotate pixels, drop tag"], ["tag", "Keep orientation tag"]] },
    { hint: "GPS-only removal works for JPEG and WebP; other formats lose all EXIF.", show: s => !s.exif && s.gps },
  ] },
  { key: "watermarkText", title: "Watermark: Text", fields: [
    { k: "text", l: "Text", t: "text" },
    { k: "font", l: "Font", t: "text" },
    { k: "bold", l: "Bold", t: "check", text: "Bold" },
    { k: "color", l: "Colour", t: "color" },
    { k: "sizePct", l: "Size %", t: "number", min: 1, max: 100 },
    ...WM_COMMON,
  ] },
  { key: "watermarkImage", title: "Watermark: Image", fields: [
    { k: "path", l: "Image", t: "file" },
    { k: "scalePct", l: "Size %", t: "number", min: 1, max: 100 },
    ...WM_COMMON,
  ] },
  { key: "ocr", title: "OCR (text recognition)", fields: [
    { k: "lang", l: "Language", t: "text" },
    { k: "txt", l: "Sidecar", t: "check", text: "Write .txt next to the image" },
    { k: "pdf", l: "PDF", t: "check", text: "Write searchable .pdf" },
    { k: "engine", l: "Engine", t: "select", o: [["auto", "Auto (tesseract CLI, else built-in)"], ["cli", "tesseract CLI only"], ["js", "Built-in tesseract.js"]] },
    { hint: "Language codes: eng, deu, fra, or eng+deu. The built-in engine downloads language data on first use." },
  ] },
];
const INPUT = [
  { k: "dpi", l: "PDF/SVG DPI", t: "number", min: 10, max: 1200 },
  { k: "page", l: "PDF/PS page", t: "number", min: 1, max: 9999 },
  { hint: "Applies to SVG, PDF and PostScript files. PDF and PostScript need Ghostscript." },
];
const OUTPUT = [
  { k: "mode", l: "Save to", t: "select", o: [["subfolder", "Subfolder next to originals"], ["same", "Same folder"], ["custom", "Custom folder"]], disabledIf: o => o.replaceOriginals },
  { k: "subfolder", l: "Subfolder", t: "text", show: o => o.mode === "subfolder" && !o.replaceOriginals },
  { k: "customDir", l: "Folder", t: "dir", show: o => o.mode === "custom" && !o.replaceOriginals },
  { k: "mirror", l: "Structure", t: "check", text: "Mirror dropped folder structure", show: o => o.mode !== "same" && !o.replaceOriginals },
  { k: "template", l: "Name", t: "text" },
  { hint: "Tokens: {name} {ext} {format} {n} {n:3} {width} {height} {date} {date:YYYYMMDD}" },
  { k: "conflict", l: "If exists", t: "select", o: [["rename", "Add -1, -2…"], ["skip", "Skip"], ["overwrite", "Overwrite (earlier outputs only)"]], show: o => !o.replaceOriginals },
  { k: "replaceOriginals", l: "Originals", t: "check", text: "Replace originals (backed up for Undo)", confirm: true },
];
