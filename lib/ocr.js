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
    if (txt) args.push("txt");
    await execFileP(cli, args, { timeout: 300000 });
    return {
      text: txt ? fs.readFileSync(base + ".txt", "utf8") : null,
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
      text: txt ? data.text : null,
      pdf: pdf && data.pdf ? Buffer.from(data.pdf) : null,
      engine: "tesseract.js",
    };
  } finally { await worker.terminate(); }
}

// imgBuf: PNG/JPEG buffer. Returns { text, pdf, engine }.
async function runOcr(imgBuf, o = {}) {
  const want = { lang: o.lang || "eng", txt: o.txt !== false, pdf: !!o.pdf, cacheDir: o.cacheDir };
  const engine = o.engine || "auto";
  if (engine !== "js") {
    const cli = findTesseractCli(o.cliPath);
    if (cli) return viaCli(cli, imgBuf, want);
    if (engine === "cli") throw new Error("tesseract CLI not found");
  }
  return viaJs(imgBuf, want);
}

module.exports = { runOcr, findTesseractCli };
