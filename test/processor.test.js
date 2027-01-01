const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const { execFileSync } = require("child_process");
const P = require("../lib/processor");
const N = require("../lib/naming");
const { findTesseractCli } = require("../lib/ocr");
const { tmpDir, makeImage, jpegHasGps, jpegIfd0Tags } = require("./helpers");

const run = (files, job) => P.runJob(P.expandInputs(files), job);

test("expandInputs: recurses folders, filters unsupported and hidden, skips output dirs", async () => {
  const d = tmpDir();
  fs.mkdirSync(path.join(d, "sub")); fs.mkdirSync(path.join(d, "PicChameleon"));
  await makeImage(path.join(d, "a.jpg")); await makeImage(path.join(d, "sub", "b.png"), { format: "png" });
  await makeImage(path.join(d, "PicChameleon", "old.jpg"));
  fs.writeFileSync(path.join(d, "notes.txt"), "x"); fs.writeFileSync(path.join(d, ".hidden.jpg"), "x");
  const got = P.expandInputs([d], { skipDirs: ["PicChameleon"] }).map((i) => path.relative(d, i.path));
  assert.deepEqual(got, ["a.jpg", path.join("sub", "b.png")]);
  assert.equal(P.expandInputs([d], { recursive: false }).length, 1);
});

test("renderTemplate tokens and sanitising", () => {
  const ctx = { name: "pic", ext: "jpg", format: "webp", n: 7, width: 100, height: 50, date: new Date(2026, 0, 5) };
  assert.equal(N.renderTemplate("{name}_{n:3}_{width}x{height}", ctx), "pic_007_100x50");
  assert.equal(N.renderTemplate("{date:YYYYMMDD}-{name}", ctx), "20260105-pic");
  assert.equal(N.renderTemplate("a/b:{name}", ctx), "a_b_pic");
});

test("computeOutputSize", () => {
  const r = (o) => N.computeOutputSize(1000, 500, { enabled: true, withoutEnlargement: true, ...o });
  assert.deepEqual(r({ mode: "longest", longest: 250 }), { width: 250, height: 125 });
  assert.deepEqual(r({ mode: "percent", percent: 10 }), { width: 100, height: 50 });
  assert.deepEqual(r({ mode: "longest", longest: 4000 }), { width: 1000, height: 500 });
  assert.deepEqual(r({ mode: "exact", width: 100, height: 100, fit: "inside" }), { width: 100, height: 50 });
});

test("format matrix: every input format converts to every output format", async () => {
  const d = tmpDir();
  const inputs = { jpeg: "a.jpg", png: "a.png", webp: "a.webp", avif: "a.avif", tiff: "a.tiff", gif: "a.gif" };
  for (const [f, n] of Object.entries(inputs)) await makeImage(path.join(d, n), { format: f, width: 120, height: 80 });
  for (const out of Object.keys(inputs)) {
    const rep = await run([d], { steps: { convert: { enabled: true, format: out, quality: 70 } }, output: { subfolder: "to_" + out, conflict: "rename" } });
    assert.equal(rep.summary.errors, 0, JSON.stringify(rep.items.filter((i) => i.error)));
    for (const it of rep.items) assert.equal((await sharp(it.output).metadata()).format, out === "jpeg" ? "jpeg" : out === "avif" ? "heif" : out);
  }
});

test("resize + compress reduces size; originals untouched and never overwritten", async () => {
  const d = tmpDir(); const f = path.join(d, "big.jpg"); await makeImage(f, { width: 1600, height: 1200 });
  const before = fs.readFileSync(f);
  const rep = await run([f], { steps: { resize: { enabled: true, mode: "longest", longest: 400 }, convert: { enabled: true, format: "jpeg", quality: 50 } } });
  const it = rep.items[0];
  assert.equal(it.width, 400); assert.equal(it.height, 300);
  assert.ok(it.bytesOut < it.bytesIn / 4);
  assert.deepEqual(fs.readFileSync(f), before);
  // "Same folder" with an unchanged name must pick a new name, not the original.
  const rep2 = await run([f], { steps: {}, output: { mode: "same", conflict: "overwrite" } });
  assert.notEqual(rep2.items[0].output, f); assert.deepEqual(fs.readFileSync(f), before);
});

test("conflict handling: rename, skip, overwrite, and batch-internal collisions", async () => {
  const d = tmpDir(); fs.mkdirSync(path.join(d, "x")); fs.mkdirSync(path.join(d, "y"));
  await makeImage(path.join(d, "x", "p.jpg")); await makeImage(path.join(d, "y", "p.jpg"));
  const job = { output: { mode: "custom", customDir: path.join(d, "out"), mirror: false, conflict: "overwrite" } };
  const inputs = P.expandInputs([path.join(d, "x"), path.join(d, "y")]);
  const plan = await P.planJob(inputs, job);
  assert.notEqual(plan[0].output, plan[1].output); // same batch: never two writers on one file
  await P.runJob(inputs, job);
  const again = await P.planJob(inputs, job);
  assert.equal(again[0].status, "overwrite");
  const skip = await P.planJob(inputs, { output: { ...job.output, conflict: "skip" } });
  assert.equal(skip[0].status, "skip");
  const ren = await P.planJob(inputs, { output: { ...job.output, conflict: "rename" } });
  assert.match(path.basename(ren[0].output), /^p-\d+\.jpg$/);
});

test("strip all removes EXIF; strip GPS only keeps EXIF; disabled keeps everything", async () => {
  const d = tmpDir(); const f = path.join(d, "a.jpg"); await makeImage(f, { exif: true });
  assert.ok(jpegHasGps(fs.readFileSync(f)));
  const mk = (strip, sub) => run([f], { steps: { strip }, output: { subfolder: sub } }).then((r) => fs.readFileSync(r.items[0].output));
  const all = await mk({ enabled: true, exif: true, gps: true, other: true, keepIcc: true, orientation: "bake" }, "all");
  assert.deepEqual(jpegIfd0Tags(all), []);
  const gps = await mk({ enabled: true, exif: false, gps: true, other: true, keepIcc: true, orientation: "bake" }, "gps");
  assert.ok(!jpegHasGps(gps)); assert.ok(jpegIfd0Tags(gps).includes(271)); // Make survives
  const keep = await mk({ enabled: false }, "keep");
  assert.ok(jpegHasGps(keep));
});

test("strip with orientation 'bake' rotates pixels; 'tag' keeps the Orientation tag", async () => {
  const d = tmpDir(); const f = path.join(d, "a.jpg"); await makeImage(f, { exif: true, width: 200, height: 100 });
  const bake = await run([f], { steps: { strip: { enabled: true, exif: true, gps: true, other: true, keepIcc: true, orientation: "bake" } }, output: { subfolder: "b" } });
  assert.equal(bake.items[0].width, 100); assert.equal(bake.items[0].height, 200); // orientation 6 rotates 90°
  const tag = await run([f], { steps: { strip: { enabled: true, exif: true, gps: true, other: true, keepIcc: true, orientation: "tag" } }, output: { subfolder: "t" } });
  assert.equal(tag.items[0].width, 200);
  assert.ok(jpegIfd0Tags(fs.readFileSync(tag.items[0].output)).includes(274));
});

test("text watermark changes pixels in the chosen corner only; tiling covers more", async () => {
  const d = tmpDir(); const f = path.join(d, "flat.png");
  await sharp({ create: { width: 600, height: 400, channels: 3, background: "#000" } }).png().toFile(f);
  const wm = { enabled: true, text: "HELLO", color: "#ffffff", sizePct: 30, opacity: 1, position: "southeast" };
  const one = await run([f], { steps: { watermarkText: wm }, output: { subfolder: "one" } });
  const tiled = await run([f], { steps: { watermarkText: { ...wm, tile: true, tileGap: 40, sizePct: 15 } }, output: { subfolder: "tile" } });
  const lum = async (file, region) => (await sharp(await sharp(file).extract(region).toBuffer()).stats()).channels[0].mean;
  assert.ok(await lum(one.items[0].output, { left: 300, top: 200, width: 300, height: 200 }) > 1);
  assert.equal(await lum(one.items[0].output, { left: 0, top: 0, width: 200, height: 100 }), 0);
  assert.ok(await lum(tiled.items[0].output, { left: 0, top: 0, width: 200, height: 100 }) > 0);
});

test("image watermark honours opacity", async () => {
  const d = tmpDir(); const f = path.join(d, "flat.png"), w = path.join(d, "mark.png");
  await sharp({ create: { width: 400, height: 400, channels: 3, background: "#000" } }).png().toFile(f);
  await sharp({ create: { width: 100, height: 100, channels: 3, background: "#fff" } }).png().toFile(w);
  const mean = async (op) => {
    const r = await run([f], { steps: { watermarkImage: { enabled: true, path: w, scalePct: 50, opacity: op, position: "center" } }, output: { subfolder: "o" + op, conflict: "overwrite" } });
    return (await sharp(await sharp(r.items[0].output).extract({ left: 150, top: 150, width: 100, height: 100 }).toBuffer()).stats()).channels[0].mean;
  };
  const full = await mean(1), half = await mean(0.5);
  assert.ok(full > 240); assert.ok(half > 100 && half < 150, "half=" + half);
});

test("undo removes created files and restores overwritten ones", async () => {
  const d = tmpDir(); const f = path.join(d, "a.jpg"); await makeImage(f);
  const job = { steps: { convert: { enabled: true, format: "jpeg", quality: 30 } }, output: { conflict: "overwrite" } };
  const r1 = await run([f], job); const out = r1.items[0].output; const v1 = fs.readFileSync(out);
  const r2 = await run([f], { ...job, steps: { convert: { enabled: true, format: "jpeg", quality: 90 } } });
  assert.notDeepEqual(fs.readFileSync(out), v1);
  P.undoRun(r2); assert.deepEqual(fs.readFileSync(out), v1);
  P.undoRun(r1); assert.ok(!fs.existsSync(out));
});

test("replace originals backs the original up first; undo restores it", async () => {
  const d = tmpDir(); const f = path.join(d, "a.jpg"); await makeImage(f, { width: 800, height: 600 });
  const orig = fs.readFileSync(f);
  const r = await run([f], { steps: { resize: { enabled: true, mode: "longest", longest: 100 } }, output: { replaceOriginals: true } });
  assert.equal(r.items[0].output, f); assert.equal((await sharp(f).metadata()).width, 100);
  P.undoRun(r); assert.deepEqual(fs.readFileSync(f), orig);
});

test("unreadable file is reported as an error, the batch continues", async () => {
  const d = tmpDir(); await makeImage(path.join(d, "ok.jpg")); fs.writeFileSync(path.join(d, "bad.jpg"), "not an image");
  const r = await run([d], {});
  assert.equal(r.summary.errors, 1); assert.equal(r.summary.processed, 1);
  assert.match(P.reportToCsv(r), /bad\.jpg/);
});

const cli = findTesseractCli();
test("OCR via tesseract CLI writes sidecar .txt and searchable .pdf", { skip: !cli && "tesseract CLI not installed" }, async () => {
  const d = tmpDir(); const f = path.join(d, "text.png");
  const txt = await sharp({ text: { text: '<span foreground="black" size="60000">Chameleon OCR test</span>', rgba: true, dpi: 150 } }).flatten({ background: "#fff" }).extend({ top: 40, bottom: 40, left: 40, right: 40, background: "#fff" }).png().toBuffer();
  fs.writeFileSync(f, txt);
  const r = await run([f], { steps: { ocr: { enabled: true, lang: "eng", txt: true, pdf: true, engine: "cli" } } });
  const it = r.items[0]; assert.equal(it.ocr.engine, "tesseract-cli");
  assert.match(fs.readFileSync(it.output.replace(/\.\w+$/, ".txt"), "utf8"), /Chameleon/i);
  assert.equal(fs.readFileSync(it.output.replace(/\.\w+$/, ".pdf")).subarray(0, 4).toString(), "%PDF");
  // OCR was the only step, so no image is written next to the sidecars.
  assert.deepEqual(fs.readdirSync(path.dirname(it.output)).sort(), ["text.pdf", "text.txt"]);
  assert.equal(it.bytesOut, fs.statSync(it.output).size + fs.statSync(it.output.replace(/\.txt$/, ".pdf")).size);
});

test("OCR finds no text: no empty .txt/.pdf is written", { skip: !cli && "tesseract CLI not installed" }, async () => {
  const d = tmpDir(), f = path.join(d, "blank.png");
  await sharp({ create: { width: 300, height: 200, channels: 3, background: "#ffffff" } }).png().toFile(f);
  const only = await run([f], { steps: { ocr: { enabled: true, txt: true, pdf: true, engine: "cli" } } });
  assert.equal(only.items[0].result, "ok");
  assert.deepEqual(only.items[0].ocr.files, []);
  assert.ok(!fs.existsSync(path.join(d, "PicChameleon")) || fs.readdirSync(path.join(d, "PicChameleon")).length === 0);
  // With another step on, the image is still written but the empty sidecars are not.
  const withImg = await run([f], { steps: { strip: { enabled: true }, ocr: { enabled: true, txt: true, pdf: true, engine: "cli" } }, output: { subfolder: "img" } });
  assert.deepEqual(fs.readdirSync(path.join(d, "img")), ["blank.png"]);
  assert.ok(withImg.items[0].warnings.some((w) => /no text/.test(w)));
});

test("OCR-only plan: sidecar names only, shared base on conflict, PDF input never overwritten", async () => {
  const d = tmpDir(), f = path.join(d, "scan.png");
  await makeImage(f, { format: "png" });
  const out = path.join(d, "PicChameleon");
  fs.mkdirSync(out); fs.writeFileSync(path.join(out, "scan.pdf"), "old");
  const job = { steps: { ocr: { enabled: true, txt: true, pdf: true } } };
  assert.equal(P.isOcrOnly(P.mergeJob(job)), true);
  assert.equal(P.isOcrOnly(P.mergeJob({ steps: { ocr: { enabled: true }, resize: { enabled: true } } })), false);
  let [e] = await P.planJob(P.expandInputs([f]), job);
  assert.equal(e.ocrOnly, true);
  assert.deepEqual(e.outputs.map((o) => path.basename(o)), ["scan-1.txt", "scan-1.pdf"]);
  [e] = await P.planJob(P.expandInputs([f]), { ...job, steps: { ocr: { enabled: true, txt: true, pdf: false } } });
  assert.deepEqual(e.outputs.map((o) => path.basename(o)), ["scan.txt"]);
  [e] = await P.planJob(P.expandInputs([f]), { ...job, output: { conflict: "skip" } });
  assert.equal(e.status, "skip");
  // A PDF input written as a searchable PDF into the same folder must not replace itself.
  const pdfIn = path.join(d, "doc.pdf"); fs.writeFileSync(pdfIn, "%PDF-1.4");
  [e] = await P.planJob([{ path: pdfIn, root: d }], { ...job, output: { mode: "same", conflict: "overwrite" } });
  assert.deepEqual(e.outputs.map((o) => path.basename(o)), ["doc-1.txt", "doc-1.pdf"]);
  // Estimate does not run OCR or write anything.
  const est = await P.estimateFile((await P.planJob(P.expandInputs([f]), job))[0], job);
  assert.equal(est.bytesOut, null);
  assert.deepEqual(fs.readdirSync(out), ["scan.pdf"]);
});

test("HEIC input is decoded", { skip: process.platform !== "darwin" && "sips (macOS) needed to make a HEIC sample" }, async () => {
  const d = tmpDir(); const j = path.join(d, "s.jpg"), h = path.join(d, "s.heic");
  await makeImage(j, { width: 160, height: 120 });
  execFileSync("sips", ["-s", "format", "heic", j, "--out", h], { stdio: "ignore" });
  const r = await run([h], { steps: { convert: { enabled: true, format: "webp", quality: 70 } } });
  assert.equal(r.summary.errors, 0, JSON.stringify(r.items[0].error));
  assert.equal((await sharp(r.items[0].output).metadata()).width, 160);
});

// ---- SVG / PDF / PostScript input ----
const { findGhostscript } = require("../lib/vector");
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#3366cc"/></svg>';
const PS = "%!PS\n<< /PageSize [144 72] >> setpagedevice\n0 0 1 setrgbcolor 0 0 144 72 rectfill showpage\n0 1 0 setrgbcolor 0 0 144 72 rectfill showpage\n";

test("SVG input renders at the chosen DPI and converts", async () => {
  const d = tmpDir(), f = path.join(d, "logo.svg");
  fs.writeFileSync(f, SVG);
  const job = { steps: { convert: { enabled: true, format: "webp", quality: 80 } }, input: { dpi: 144 } };
  const plan = await P.planJob(P.expandInputs([f]), job);
  assert.equal(plan[0].beforeWidth, 400);
  const rep = await run([f], job);
  assert.equal(rep.summary.processed, 1);
  const m = await sharp(rep.items[0].output).metadata();
  assert.equal(m.format, "webp"); assert.equal(m.width, 400);
});

test("SVG with Convert off is written as PNG", async () => {
  const d = tmpDir(), f = path.join(d, "a.svg");
  fs.writeFileSync(f, SVG);
  const rep = await run([f], { steps: { strip: { enabled: true } } });
  assert.match(rep.items[0].output, /a\.png$/);
});

test("PS and PDF input: page selection (needs Ghostscript)", { skip: !findGhostscript() && "Ghostscript not installed" }, async () => {
  const d = tmpDir(), ps = path.join(d, "two.ps"), pdf = path.join(d, "two.pdf");
  fs.writeFileSync(ps, PS);
  execFileSync(findGhostscript(), ["-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-sDEVICE=pdfwrite", "-sOutputFile=" + pdf, ps]);
  for (const f of [ps, pdf]) {
    const rep = await run([f], { steps: { convert: { enabled: true, format: "png", quality: 100 } }, input: { dpi: 72, page: 2 } });
    assert.equal(rep.summary.processed, 1, rep.items[0].error);
    const { data, info } = await sharp(rep.items[0].output).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, 144);
    assert.ok(data[1] > 200 && data[0] < 50, "page 2 should be green");
    const bad = await run([f], { steps: { convert: { enabled: true, format: "png" } }, input: { dpi: 72, page: 9 }, output: { conflict: "overwrite" } });
    assert.equal(bad.summary.errors, 1);
  }
});

// ---- JPEG 2000 ----
test("JPEG 2000: lossless round trip, lossy size, alpha, and .j2k input", async () => {
  const d = tmpDir(), src = path.join(d, "a.png");
  await makeImage(src, { width: 160, height: 120, format: "png" });
  const lossless = await run([src], { steps: { convert: { enabled: true, format: "jp2", lossless: true } }, output: { subfolder: "ll" } });
  const out = lossless.items[0].output;
  assert.equal(lossless.summary.processed, 1, lossless.items[0].error);
  assert.match(out, /a\.jp2$/);
  const head = fs.readFileSync(out);
  assert.equal(head.toString("latin1", 4, 8), "jP  ");
  assert.deepEqual(require("../lib/jp2").readJp2Dims(out), { width: 160, height: 120 });

  // Decode it back (JP2 input) and compare pixels with the source.
  const back = await run([out], { steps: { convert: { enabled: true, format: "png", quality: 100 } }, output: { subfolder: "back" } });
  assert.equal(back.summary.processed, 1, back.items[0].error);
  const a = await sharp(src).raw().toBuffer(), b = await sharp(back.items[0].output).removeAlpha().raw().toBuffer();
  assert.ok(a.equals(b), "lossless JP2 should reproduce the source pixels");

  const lossy = await run([src], { steps: { convert: { enabled: true, format: "jp2", quality: 50 } }, output: { subfolder: "lossy" } });
  assert.ok(lossy.items[0].bytesOut < lossless.items[0].bytesOut / 3);

  // Alpha survives (cdef box) and a bare .j2k codestream is accepted as input.
  const al = path.join(d, "al.png");
  await makeImage(al, { width: 64, height: 64, format: "png", alpha: true });
  const ra = await run([al], { steps: { convert: { enabled: true, format: "jp2", lossless: true } }, output: { subfolder: "alpha" } });
  const jp2 = fs.readFileSync(ra.items[0].output);
  assert.ok(jp2.includes("cdef", 0, "latin1"));
  const j2k = path.join(d, "raw.j2k");
  fs.writeFileSync(j2k, jp2.subarray(jp2.indexOf("jp2c", 0, "latin1") + 4));
  const rk = await run([j2k], { steps: { convert: { enabled: true, format: "png", quality: 100 } }, output: { subfolder: "k" } });
  assert.equal(rk.summary.processed, 1, rk.items[0].error);
  const m = await sharp(rk.items[0].output).metadata();
  assert.equal(m.width, 64); assert.equal(m.channels, 4);
});
