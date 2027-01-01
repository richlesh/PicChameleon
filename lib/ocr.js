// OCR. Engine "auto" prefers the tesseract CLI (fast, native searchable PDF) and falls back to
// tesseract.js (bundled; downloads language data into the cache dir on first use).
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile, execFileSync } = require("child_process");
const { promisify } = require("util");
const execFileP = promisify(execFile);

const CLI_SEARCH = process.platform === "win32"
  ? ["C:\\Program Files\\Tesseract-OCR\\tesseract.exe"]
  : ["/opt/homebrew/bin/tesseract", "/usr/local/bin/tesseract", "/usr/bin/tesseract"];

let cliCache; // undefined = not probed
function findTesseractCli(configured) {
  if (configured) return configured;
  if (cliCache !== undefined) return cliCache;
  cliCache = null;
  try { execFileSync("tesseract", ["--version"], { stdio: "ignore", timeout: 5000 }); cliCache = "tesseract"; return cliCache; } catch {}
  for (const p of CLI_SEARCH) if (fs.existsSync(p)) { cliCache = p; break; }
  return cliCache;
}

function safeLang(lang) { return /^[A-Za-z_0-9+]+$/.test(lang || "") ? lang : "eng"; }

async function viaCli(cli, imgBuf, { lang, txt, pdf }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "picchameleon-ocr-"));
  try {
    const input = path.join(dir, "in.png"), base = path.join(dir, "out");
    fs.writeFileSync(input, imgBuf);
    const args = [input, base, "-l", safeLang(lang)];
    if (pdf) args.push("pdf");
    args.push("txt"); // always, so callers can tell when nothing was recognised
    await execFileP(cli, args, { timeout: 300000 });
    return {
      recognized: fs.readFileSync(base + ".txt", "utf8"),
      pdf: pdf ? fs.readFileSync(base + ".pdf") : null,
      engine: "tesseract-cli",
    };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

async function viaJs(imgBuf, { lang, txt, pdf, cacheDir }) {
  const { createWorker } = require("tesseract.js");
  const opts = cacheDir ? { cachePath: cacheDir } : {};
  const worker = await createWorker(safeLang(lang).split("+"), 1, opts);
  try {
    const { data } = await worker.recognize(imgBuf, {}, { text: true, pdf: !!pdf });
    return {
      recognized: data.text || "",
      pdf: pdf && data.pdf ? Buffer.from(data.pdf) : null,
      engine: "tesseract.js",
    };
  } finally { await worker.terminate(); }
}

// imgBuf: PNG/JPEG buffer. Returns { text, pdf, engine, empty }.
// When nothing is recognised (blank or whitespace-only text), text and pdf are both null and empty is true.
async function runOcr(imgBuf, o = {}) {
  const want = { lang: o.lang || "eng", txt: o.txt !== false, pdf: !!o.pdf, cacheDir: o.cacheDir };
  const engine = o.engine || "auto";
  let r;
  if (engine !== "js") {
    const cli = findTesseractCli(o.cliPath);
    if (cli) r = await viaCli(cli, imgBuf, want);
    else if (engine === "cli") throw new Error("tesseract CLI not found");
  }
  if (!r) r = await viaJs(imgBuf, want);
  const empty = !String(r.recognized || "").trim();
  return { text: want.txt && !empty ? r.recognized : null, pdf: empty ? null : r.pdf, engine: r.engine, empty, chars: String(r.recognized || "").trim().length };
}

module.exports = { runOcr, findTesseractCli };
