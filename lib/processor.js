// PicChameleon processing module. Pure Node (no Electron) so it can be unit tested.
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const N = require("./naming");
const { buildLayer } = require("./watermark");
const { scrubGps, canScrubGps } = require("./exif");
const { runOcr } = require("./ocr");
const V = require("./vector");
const J = require("./jp2");
const { defaultJob, mergeJob } = require("./defaults");

// Expand dropped files/folders into [{ path, root }]; root is the folder the item was found under.
function expandInputs(paths, { recursive = true, skipDirs = [] } = {}) {
  const out = [], seen = new Set();
  const skip = new Set([N.BACKUP_DIR, ...skipDirs]);
  const add = (p, root) => { if (!seen.has(p)) { seen.add(p); out.push({ path: p, root }); } };
  const walk = (dir, root) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const e of ents) {
      if (e.name.startsWith(".")) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (recursive && !skip.has(e.name)) walk(p, root); }
      else if (e.isFile() && N.isSupportedInput(p)) add(p, root);
    }
  };
  for (const p of paths) {
    let st; try { st = fs.statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, p);
    else if (st.isFile() && N.isSupportedInput(p)) add(p, path.dirname(p));
  }
  return out;
}

function outputFormat(job, inputPath) {
  const c = job.steps.convert;
  return c.enabled && c.format !== "keep" ? c.format : N.formatFromExt(path.extname(inputPath));
}

// OCR is the only ticked step and it produces at least one sidecar: write only the .txt/.pdf, no image.
function isOcrOnly(job) {
  const S = job.steps;
  return S.ocr.enabled && (S.ocr.txt || S.ocr.pdf) && Object.keys(S).every((k) => k === "ocr" || !S[k].enabled);
}
const ocrExts = (o) => [o.txt && ".txt", o.pdf && ".pdf"].filter(Boolean);

// Like N.resolveConflict, but for a set of sidecars sharing one base name (foo.txt + foo.pdf).
function resolveSidecars(dir, name, exts, mode, reserved, selfPath) {
  const clash = (b) => exts.some((e) => { const p = path.join(dir, b + e); return reserved.has(p.toLowerCase()) || p === selfPath || fs.existsSync(p); });
  const inBatch = (b) => exts.some((e) => reserved.has(path.join(dir, b + e).toLowerCase()));
  const self = (b) => exts.some((e) => path.join(dir, b + e) === selfPath);
  let base = name, status = "ok";
  if (clash(name)) {
    if (mode === "overwrite" && !inBatch(name) && !self(name)) status = "overwrite";
    else if (mode === "skip" && !self(name)) status = "skip";
    else { let i = 1; while (clash(`${name}-${i}`)) i++; base = `${name}-${i}`; }
  }
  const outs = exts.map((e) => path.join(dir, base + e));
  if (status !== "skip") for (const o of outs) reserved.add(o.toLowerCase());
  return { outputs: outs, status };
}

async function readDims(file, job) {
  if (J.isJp2(file)) { try { return J.readJp2Dims(file); } catch { return { width: null, height: null, error: true }; } }
  if (N.isHeic(file) || V.needsGhostscript(file)) return { width: null, height: null };
  if (V.isVector(file)) { try { return await V.svgDims(file, job?.input?.dpi); } catch { return { width: null, height: null, error: true }; } }
  try { const m = await sharp(file).metadata(); return { width: m.width, height: m.height, pages: m.pages }; }
  catch { return { width: null, height: null, error: true }; }
}

// Plan output paths without writing. Returns entries with before/after info for the preview.
async function planJob(inputs, job, opts = {}) {
  job = mergeJob(job);
  const o = job.output, reserved = new Set(), plan = [];
  const startN = opts.startN || 1;
  const ocrOnly = isOcrOnly(job);
  let n = startN;
  for (const item of inputs) {
    const file = item.path;
    const st = fs.statSync(file);
    const dims = await readDims(file, job);
    const fmt = outputFormat(job, file);
    const ext = "." + N.FORMAT_EXT[fmt];
    const after = N.computeOutputSize(dims.width, dims.height, job.steps.resize);
    const base = path.basename(file, path.extname(file));
    const name = N.renderTemplate(o.template, { name: base, ext: path.extname(file).slice(1), format: fmt, n: n++, width: after.width, height: after.height });
    let dir;
    const rel = o.mirror && item.root ? path.relative(item.root, path.dirname(file)) : "";
    if (o.replaceOriginals || o.mode === "same") dir = path.dirname(file);
    else if (o.mode === "custom" && o.customDir) dir = path.join(o.customDir, rel);
    else dir = path.join(path.dirname(file), o.subfolder || "PicChameleon");
    if (ocrOnly) {
      const r = resolveSidecars(dir, name, ocrExts(job.steps.ocr), o.replaceOriginals ? "overwrite" : o.conflict, reserved, o.replaceOriginals ? null : file);
      plan.push({
        input: file, root: item.root, output: r.outputs[0], outputs: r.outputs, status: r.status, format: "ocr", ocrOnly: true,
        beforeBytes: st.size, beforeWidth: dims.width, beforeHeight: dims.height, afterWidth: null, afterHeight: null, unreadable: !!dims.error,
      });
      continue;
    }
    const target = path.join(dir, name + ext);
    let mode = o.conflict;
    // Never overwrite an original unless "Replace originals" is on.
    if (!o.replaceOriginals && target === file) mode = mode === "skip" ? "skip" : "rename";
    const r = N.resolveConflict(target, o.replaceOriginals ? "overwrite" : (mode === "overwrite" && target === file ? "rename" : mode), reserved, o.replaceOriginals ? null : file);
    plan.push({
      input: file, root: item.root, output: r.path, status: r.status, format: fmt,
      beforeBytes: st.size, beforeWidth: dims.width, beforeHeight: dims.height,
      afterWidth: after.width, afterHeight: after.height, unreadable: !!dims.error,
    });
  }
  return plan;
}

// sharp strips all metadata unless told otherwise. Map the Strip step options onto keep* calls.
function applyMetadataPolicy(img, st, bakeOrientation, origOrientation) {
  if (!st.enabled) return { img: img.keepMetadata(), scrubGpsAfter: false };
  let scrubGpsAfter = false;
  if (st.keepIcc) img = img.keepIccProfile();
  if (!st.other) img = img.keepXmp();
  if (!st.exif) { img = img.keepExif(); scrubGpsAfter = !!st.gps; }
  else if (!bakeOrientation && origOrientation) img = img.withExif({ IFD0: { Orientation: String(origOrientation) } });
  return { img, scrubGpsAfter };
}

async function loadInput(file, job, gsPath) {
  if (J.isJp2(file)) return J.decodeJp2(file);
  if (V.isVector(file)) return V.rasterize(file, { dpi: job.input.dpi, page: job.input.page, gsPath });
  if (N.isHeic(file)) {
    const convert = require("heic-convert");
    const out = await convert({ buffer: fs.readFileSync(file), format: "PNG" });
    return Buffer.from(out);
  }
  return file;
}

function resizeOptions(r) {
  const noEnlarge = r.withoutEnlargement !== false;
  switch (r.mode) {
    case "width": return { width: r.width, withoutEnlargement: noEnlarge };
    case "height": return { height: r.height, withoutEnlargement: noEnlarge };
    case "longest": return { width: r.longest, height: r.longest, fit: "inside", withoutEnlargement: noEnlarge };
    case "exact": return { width: r.width, height: r.height, fit: r.fit || "inside", withoutEnlargement: noEnlarge && (r.fit || "inside") === "inside" };
    default: return null; // percent handled by caller
  }
}

// Without the Convert step, re-encode near-losslessly in the input format (no palette PNG, q90 lossy).
const KEEP_QUALITY = { quality: 90, lossless: false, progressive: true, background: "#ffffff" };

function encode(img, format, c, hasAlphaToFlatten) {
  if (!c.enabled) c = format === "png" ? { ...KEEP_QUALITY, quality: 100 } : KEEP_QUALITY;
  const q = Math.min(100, Math.max(1, Math.round(c.quality ?? 80)));
  if (format === "jpeg" && hasAlphaToFlatten) img = img.flatten({ background: c.background || "#ffffff" });
  switch (format) {
    case "jpeg": return img.jpeg({ quality: q, mozjpeg: true, progressive: c.progressive !== false });
    case "png": return img.png({ compressionLevel: 9, effort: 7, ...(q < 100 ? { palette: true, quality: q } : {}) });
    case "webp": return img.webp({ quality: q, lossless: !!c.lossless });
    case "avif": return img.avif({ quality: q, lossless: !!c.lossless, effort: 4 });
    case "tiff": return img.tiff({ quality: q, compression: "lzw" });
    case "gif": return img.gif({ effort: 7 });
    default: throw new Error("Unsupported output format: " + format);
  }
}

// Encode to { data, info }. JPEG 2000 goes through OpenJPEG (sharp's libvips has no JP2 support).
async function encodeBuf(img, format, c, hasAlphaToFlatten) {
  if (format === "jp2") {
    const k = c.enabled ? c : { ...KEEP_QUALITY };
    return J.encodeJp2(img, { quality: Math.round(k.quality ?? 80), lossless: !!k.lossless });
  }
  return encode(img, format, c, hasAlphaToFlatten).toBuffer({ resolveWithObject: true });
}

// Process one file. entry comes from planJob. ctx.journal collects created/backed-up paths for undo.
async function processFile(entry, job, ctx = {}) {
  job = mergeJob(job);
  const S = job.steps, warnings = [];
  const journal = ctx.journal || { created: [], restored: [] };
  if (entry.status === "skip") return { ...entry, result: "skipped", warnings };

  if (entry.ocrOnly) return processOcrOnly(entry, job, ctx, journal, warnings);

  const wmText = S.watermarkText.enabled && S.watermarkText.text;
  const wmImage = S.watermarkImage.enabled && S.watermarkImage.path;
  const needStage = wmText || wmImage;
  const src = await loadInput(entry.input, job, ctx.gsPath);
  const fmt = entry.format;
  const meta = await sharp(src).metadata();
  const animated = (meta.pages || 1) > 1 && !needStage && !S.ocr.enabled;
  if ((meta.pages || 1) > 1 && !animated) warnings.push("animated image reduced to first frame");
  if (animated && !["gif", "webp"].includes(fmt)) warnings.push("animated image reduced to first frame");

  let img = sharp(src, { animated: animated && ["gif", "webp"].includes(fmt), failOn: "none" });
  const bakeOrientation = !(S.strip.enabled && S.strip.orientation === "tag") || needStage;
  if (bakeOrientation) img = img.rotate();

  if (S.resize.enabled) {
    if (S.resize.mode === "percent") {
      const w = Math.max(1, Math.round(((meta.width || 1) * (S.resize.percent || 100)) / 100));
      img = img.resize({ width: w });
    } else img = img.resize(resizeOptions(S.resize));
  }

  const st = S.strip;
  let scrubGpsAfter = false;
  if (needStage) img = img.keepMetadata(); // stage 1 keeps everything; policy is applied to stage 2
  else ({ img, scrubGpsAfter } = applyMetadataPolicy(img, st, bakeOrientation, meta.orientation));

  let ocrSource = null, outBuf, info;
  const wantOcr = S.ocr.enabled && !ctx.dryRun;
  if (needStage) {
    // Stage 1: lossless intermediate so watermark geometry uses the final size.
    const stage = await img.png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
    const W = stage.info.width, H = stage.info.height;
    const layers = [];
    if (wmText) layers.push(await buildLayer(S.watermarkText, "text", W, H));
    if (wmImage) {
      if (!fs.existsSync(S.watermarkImage.path)) throw new Error("Watermark image not found: " + S.watermarkImage.path);
      layers.push(await buildLayer(S.watermarkImage, "image", W, H));
    }
    let img2 = sharp(stage.data).composite(layers);
    if (wantOcr) ocrSource = await img2.clone().png({ compressionLevel: 1 }).toBuffer();
    ({ img: img2, scrubGpsAfter } = applyMetadataPolicy(img2, st, true, null));
    ({ data: outBuf, info } = await encodeBuf(img2, fmt, S.convert, true));
  } else {
    if (wantOcr) ocrSource = await sharp(src, { failOn: "none" }).rotate().resize(S.resize.enabled && S.resize.mode !== "percent" ? resizeOptions(S.resize) : undefined)
      .png({ compressionLevel: 1 }).toBuffer();
    ({ data: outBuf, info } = await encodeBuf(img, fmt, S.convert, true));
  }

  // JP2 output carries no EXIF/XMP/ICC, so there is nothing to scrub.
  if (fmt === "jp2") {
    scrubGpsAfter = false;
    if (!st.enabled || !st.exif || !st.other) warnings.push("JPEG 2000 output does not keep EXIF, XMP or ICC metadata");
  }
  // GPS-only scrub of the encoded bytes (EXIF kept, GPS removed).
  if (scrubGpsAfter) {
    if (canScrubGps(fmt)) scrubGps(outBuf, fmt);
    else { warnings.push(`GPS-only removal is not supported for ${fmt}; EXIF removed entirely`); outBuf = await rebuildWithoutExif(outBuf, fmt, S.convert, st); }
  }

  if (ctx.dryRun) return { ...entry, result: "estimate", bytesIn: entry.beforeBytes, bytesOut: outBuf.length, width: info.width, height: info.height, warnings };

  fs.mkdirSync(path.dirname(entry.output), { recursive: true });
  backupExisting(entry.output, entry.input, job, journal, ctx.runId);
  fs.writeFileSync(entry.output, outBuf);
  journal.created.push(entry.output);

  const res = { ...entry, result: "ok", bytesIn: entry.beforeBytes, bytesOut: outBuf.length, width: info.width, height: info.height, warnings, ocr: null };
  if (wantOcr) {
    try {
      const o = await runOcr(ocrSource, { ...S.ocr, cliPath: ctx.tesseractPath, cacheDir: ctx.ocrCacheDir });
      const base = entry.output.replace(/\.[^.]+$/, "");
      const outs = [];
      if (o.text != null) { backupExisting(base + ".txt", null, job, journal, ctx.runId); fs.writeFileSync(base + ".txt", o.text); journal.created.push(base + ".txt"); outs.push(base + ".txt"); }
      if (o.pdf) { backupExisting(base + ".pdf", null, job, journal, ctx.runId); fs.writeFileSync(base + ".pdf", o.pdf); journal.created.push(base + ".pdf"); outs.push(base + ".pdf"); }
      if (o.empty) warnings.push("OCR found no text; no .txt/.pdf written");
      res.ocr = { engine: o.engine, files: outs, chars: o.chars };
    } catch (e) { warnings.push("OCR failed: " + e.message); }
  }
  return res;
}

// OCR-only run: recognise the (orientation-corrected) source and write just the sidecars.
async function processOcrOnly(entry, job, ctx, journal, warnings) {
  const S = job.steps;
  const src = await loadInput(entry.input, job, ctx.gsPath);
  const meta = await sharp(src, { failOn: "none" }).metadata();
  if ((meta.pages || 1) > 1) warnings.push("OCR uses the first frame only");
  const base = { ...entry, bytesIn: entry.beforeBytes, width: null, height: null, warnings };
  if (ctx.dryRun) return { ...base, result: "estimate", bytesOut: null };
  const ocrSource = await sharp(src, { failOn: "none" }).rotate().png({ compressionLevel: 1 }).toBuffer();
  const o = await runOcr(ocrSource, { ...S.ocr, cliPath: ctx.tesseractPath, cacheDir: ctx.ocrCacheDir });
  const files = [];
  if (o.empty) warnings.push("OCR found no text; nothing written");
  for (const out of entry.outputs) {
    if (o.empty) break;
    const data = out.endsWith(".txt") ? o.text : o.pdf;
    if (data == null) { warnings.push(`OCR engine produced no ${path.extname(out)} output`); continue; }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    backupExisting(out, entry.input, job, journal, ctx.runId);
    fs.writeFileSync(out, data);
    journal.created.push(out);
    files.push(out);
  }
  if (!files.length && !o.empty) throw new Error("OCR produced no output");
  const bytesOut = files.reduce((a, f) => a + fs.statSync(f).size, 0);
  return { ...base, result: "ok", bytesOut, ocr: { engine: o.engine, files, chars: o.chars } };
}

// Re-encode without EXIF when GPS-only removal is unsupported for the container.
async function rebuildWithoutExif(buf, fmt, c, st) {
  let s = sharp(buf);
  if (st.keepIcc) s = s.keepIccProfile();
  return (await encodeBuf(s, fmt, c, false)).data;
}

// Move an existing file at `target` into a backup folder so the run can be undone.
function backupExisting(target, selfInput, job, journal, runId) {
  if (!fs.existsSync(target)) return;
  const dir = path.join(path.dirname(target), N.BACKUP_DIR, runId || "run");
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, path.basename(target));
  fs.renameSync(target, dest);
  journal.restored.push({ from: dest, to: target });
}

// Run a whole job. onProgress({done,total,current,result}); shouldCancel() -> bool.
async function runJob(inputs, job, { onProgress, shouldCancel, tesseractPath, ocrCacheDir, gsPath } = {}) {
  job = mergeJob(job);
  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const plan = await planJob(inputs, job);
  const journal = { created: [], restored: [] };
  const items = [];
  let done = 0;
  for (const entry of plan) {
    if (shouldCancel && shouldCancel()) break;
    let r;
    try { r = await processFile(entry, job, { journal, runId, tesseractPath, ocrCacheDir, gsPath }); }
    catch (e) { r = { ...entry, result: "error", error: e.message, warnings: [] }; }
    items.push(r);
    done++;
    if (onProgress) onProgress({ done, total: plan.length, current: entry.input, result: r });
  }
  const ok = items.filter((i) => i.result === "ok");
  return {
    runId, finishedAt: new Date().toISOString(), cancelled: done < plan.length, job,
    summary: {
      total: plan.length, processed: ok.length, skipped: items.filter((i) => i.result === "skipped").length,
      errors: items.filter((i) => i.result === "error").length,
      bytesIn: ok.reduce((a, i) => a + i.bytesIn, 0), bytesOut: ok.reduce((a, i) => a + i.bytesOut, 0),
    },
    items, journal,
  };
}

// Undo a run: delete files it created and restore anything it moved aside.
function undoRun(report) {
  const j = report.journal, res = { removed: 0, restored: 0, errors: [] };
  for (const p of j.created) { try { fs.unlinkSync(p); res.removed++; } catch (e) { if (e.code !== "ENOENT") res.errors.push(e.message); } }
  for (const r of j.restored) {
    try { fs.renameSync(r.from, r.to); res.restored++; } catch (e) { res.errors.push(e.message); }
    try { fs.rmdirSync(path.dirname(r.from)); fs.rmdirSync(path.dirname(path.dirname(r.from))); } catch {}
  }
  return res;
}

function csvEscape(v) { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

function reportToCsv(report) {
  const head = ["input", "output", "result", "bytes_in", "bytes_out", "saved_pct", "width", "height", "ocr_chars", "warnings", "error"];
  const rows = report.items.map((i) => [
    i.input, i.output, i.result, i.bytesIn ?? i.beforeBytes, i.bytesOut ?? "",
    i.bytesOut != null && !i.ocrOnly ? (100 - (100 * i.bytesOut) / i.bytesIn).toFixed(1) : "",
    i.width ?? "", i.height ?? "", i.ocr?.chars ?? "", (i.warnings || []).join("; "), i.error || "",
  ]);
  return [head, ...rows].map((r) => r.map(csvEscape).join(",")).join("\n") + "\n";
}

// Run the pipeline in memory (no files written, no OCR) to preview the output size.
function estimateFile(entry, job, ctx = {}) { return processFile({ ...entry, status: entry.status === "skip" ? "ok" : entry.status }, job, { ...ctx, dryRun: true }); }

module.exports = { isOcrOnly, estimateFile, defaultJob, mergeJob, expandInputs, planJob, processFile, runJob, undoRun, reportToCsv, outputFormat };
