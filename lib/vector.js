// Vector and page-description input: SVG (rendered by sharp/librsvg), PDF and PostScript (rendered by Ghostscript).
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile, execFileSync } = require("child_process");
const { promisify } = require("util");
const execFileP = promisify(execFile);
const sharp = require("sharp");

const SVG_EXTS = new Set([".svg"]);
const GS_EXTS = new Set([".pdf", ".ps"]);
const VECTOR_EXTS = new Set([...SVG_EXTS, ...GS_EXTS]);
const ext = (p) => path.extname(p).toLowerCase();
const isVector = (p) => VECTOR_EXTS.has(ext(p));
const needsGhostscript = (p) => GS_EXTS.has(ext(p));

function gsSearch() {
  if (process.platform === "win32") {
    const out = [];
    for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean)) {
      try {
        for (const v of fs.readdirSync(path.join(base, "gs")).sort().reverse()) {
          out.push(path.join(base, "gs", v, "bin", "gswin64c.exe"), path.join(base, "gs", v, "bin", "gswin32c.exe"));
        }
      } catch {}
    }
    return out;
  }
  return ["/opt/homebrew/bin/gs", "/usr/local/bin/gs", "/usr/bin/gs"];
}

let gsCache; // undefined = not probed
function findGhostscript(configured) {
  if (configured) return configured;
  if (gsCache !== undefined) return gsCache;
  gsCache = null;
  const names = process.platform === "win32" ? ["gswin64c", "gswin32c", "gs"] : ["gs"];
  for (const n of names) {
    try { execFileSync(n, ["--version"], { stdio: "ignore", timeout: 5000 }); gsCache = n; return gsCache; } catch {}
  }
  for (const p of gsSearch()) if (fs.existsSync(p)) { gsCache = p; break; }
  return gsCache;
}

const clampDpi = (d) => Math.min(1200, Math.max(10, Math.round(Number(d) || 150)));
const clampPage = (p) => Math.max(1, Math.round(Number(p) || 1));

// SVG pixel size at the chosen density (sharp treats 72 dpi as 1 user unit = 1 px).
async function svgDims(file, dpi) {
  const m = await sharp(file, { density: clampDpi(dpi) }).metadata();
  return { width: m.width, height: m.height };
}

// Render one vector file to a PNG buffer.
async function rasterize(file, { dpi, page, gsPath } = {}) {
  dpi = clampDpi(dpi); page = clampPage(page);
  if (SVG_EXTS.has(ext(file))) return sharp(file, { density: dpi, failOn: "none" }).png().toBuffer();

  const gs = findGhostscript(gsPath);
  if (!gs) throw new Error("Ghostscript is needed for PDF and PostScript files. Install it (for example `brew install ghostscript`) or set its path in Settings.");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "picchameleon-gs-"));
  try {
    const out = path.join(dir, "page.png");
    const args = ["-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-sDEVICE=png16m", "-dTextAlphaBits=4", "-dGraphicsAlphaBits=4",
      `-r${dpi}`, `-dFirstPage=${page}`, `-dLastPage=${page}`, `-sOutputFile=${out}`, path.resolve(file)];
    try { await execFileP(gs, args, { timeout: 120000, maxBuffer: 16 * 1024 * 1024 }); }
    catch (e) { throw new Error("Ghostscript failed: " + String(e.stderr || e.message).trim().split("\n")[0]); }
    if (!fs.existsSync(out)) throw new Error(`Page ${page} not found in ${path.basename(file)}`);
    return fs.readFileSync(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { isVector, needsGhostscript, findGhostscript, rasterize, svgDims, VECTOR_EXTS };
