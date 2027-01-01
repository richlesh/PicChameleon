// Output naming, templates and conflict handling. Pure Node, no Electron.
const fs = require("fs");
const path = require("path");

const FORMAT_EXT = { jpeg: "jpg", png: "png", webp: "webp", avif: "avif", tiff: "tiff", gif: "gif", jp2: "jp2" };
const INPUT_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif", ".tif", ".tiff", ".gif", ".heic", ".heif", ".svg", ".pdf", ".ps", ".jp2", ".j2k", ".j2c", ".jpf", ".jpx", ".jpc"]);
const HEIC_EXTS = new Set([".heic", ".heif"]);
const BACKUP_DIR = ".picchameleon-backup";

function isSupportedInput(p) { return INPUT_EXTS.has(path.extname(p).toLowerCase()); }
function isHeic(p) { return HEIC_EXTS.has(path.extname(p).toLowerCase()); }

function formatFromExt(ext) {
  const e = ext.replace(/^\./, "").toLowerCase();
  if (e === "jpg" || e === "jpeg") return "jpeg";
  if (e === "tif" || e === "tiff") return "tiff";
  if (["jp2", "j2k", "j2c", "jpf", "jpx", "jpc"].includes(e)) return "jp2";
  if (e === "svg" || e === "pdf" || e === "ps") return "png"; // rendered, then re-encoded
  if (e === "heic" || e === "heif") return "jpeg"; // HEIC is decoded then re-encoded
  return e;
}

function sanitizeName(s) {
  return String(s).replace(/[\\/:*?"<>|\0]/g, "_").replace(/^\.+/, "_");
}

function pad(n, w) { return String(n).padStart(w, "0"); }

// Tokens: {name} {ext} {format} {n} {n:3} {width} {height} {date} {date:YYYYMMDD}
function renderTemplate(template, ctx) {
  const d = ctx.date || new Date();
  const out = String(template || "{name}").replace(/\{(\w+)(?::([^}]*))?\}/g, (m, key, arg) => {
    switch (key) {
      case "name": return ctx.name;
      case "ext": return ctx.ext;
      case "format": return ctx.format;
      case "n": return pad(ctx.n ?? 1, parseInt(arg, 10) || 1);
      case "width": return ctx.width ?? "";
      case "height": return ctx.height ?? "";
      case "date": {
        const f = arg || "YYYY-MM-DD";
        return f.replace("YYYY", d.getFullYear()).replace("MM", pad(d.getMonth() + 1, 2)).replace("DD", pad(d.getDate(), 2));
      }
      default: return m;
    }
  });
  return sanitizeName(out) || sanitizeName(ctx.name);
}

// Output size after resize, used for {width}/{height} and the preview.
function computeOutputSize(w, h, r) {
  if (!w || !h || !r || !r.enabled) return { width: w, height: h };
  let tw = w, th = h;
  const noEnlarge = r.withoutEnlargement !== false;
  switch (r.mode) {
    case "percent": { const f = (r.percent || 100) / 100; tw = w * f; th = h * f; break; }
    case "width": tw = r.width || w; th = h * (tw / w); break;
    case "height": th = r.height || h; tw = w * (th / h); break;
    case "longest": { const L = r.longest || Math.max(w, h); const f = L / Math.max(w, h); tw = w * f; th = h * f; break; }
    case "exact": tw = r.width || w; th = r.height || h;
      if (r.fit === "inside" || !r.fit) { const f = Math.min(tw / w, th / h); tw = w * f; th = h * f; }
      break;
    default: break;
  }
  if (noEnlarge && r.mode !== "percent" && (tw > w || th > h) && !(r.mode === "exact" && r.fit !== "inside")) {
    const f = Math.min(w / tw, h / th, 1); tw *= f; th *= f;
  }
  return { width: Math.max(1, Math.round(tw)), height: Math.max(1, Math.round(th)) };
}

function exists(p) { try { fs.lstatSync(p); return true; } catch { return false; } }

function uniqueName(dir, base, ext, reserved, selfPath) {
  for (let i = 1; i < 100000; i++) {
    const p = path.join(dir, `${base}-${i}${ext}`);
    if (!reserved.has(p.toLowerCase()) && !exists(p) && p !== selfPath) return p;
  }
  throw new Error("Could not find a free file name");
}

// Resolve a target path against existing files and files already planned in this batch.
// Returns { path, status: "ok" | "skip" | "overwrite" }.
function resolveConflict(target, mode, reserved, selfPath) {
  const key = target.toLowerCase();
  const taken = reserved.has(key);
  const clash = taken || exists(target);
  const isSelf = target === selfPath;
  if (!clash) { reserved.add(key); return { path: target, status: "ok" }; }
  // A clash inside the same batch is never an overwrite: two inputs must not write one file.
  if (mode === "overwrite" && !taken) { reserved.add(key); return { path: target, status: "overwrite" }; }
  if (mode === "skip" && !isSelf) return { path: target, status: "skip" };
  const dir = path.dirname(target), ext = path.extname(target), base = path.basename(target, ext);
  const p = uniqueName(dir, base, ext, reserved, selfPath);
  reserved.add(p.toLowerCase());
  return { path: p, status: "ok" };
}

module.exports = {
  FORMAT_EXT, INPUT_EXTS, BACKUP_DIR, isSupportedInput, isHeic, formatFromExt,
  renderTemplate, computeOutputSize, resolveConflict, sanitizeName,
};
