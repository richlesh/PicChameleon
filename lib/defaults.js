// Job defaults. No native dependencies, so the renderer can require this directly.
function defaultJob() {
  return {
    steps: {
      resize: { enabled: false, mode: "longest", width: 1920, height: 1080, longest: 1920, percent: 50, fit: "inside", withoutEnlargement: true },
      convert: { enabled: false, format: "jpeg", quality: 80, lossless: false, progressive: true, background: "#ffffff" },
      strip: { enabled: false, exif: true, gps: true, other: true, keepIcc: true, orientation: "bake" },
      watermarkText: { enabled: false, text: "© Your Name", font: "Sans", bold: false, color: "#ffffff", sizePct: 25, opacity: 0.6, position: "southeast", marginPct: 3, tile: false, tileGap: 60, angle: 0 },
      watermarkImage: { enabled: false, path: "", scalePct: 20, opacity: 0.6, position: "southeast", marginPct: 3, tile: false, tileGap: 60, angle: 0 },
      ocr: { enabled: false, lang: "eng", txt: true, pdf: false, engine: "auto" },
    },
    output: { mode: "subfolder", subfolder: "PicChameleon", customDir: "", template: "{name}", conflict: "rename", replaceOriginals: false, mirror: true },
    input: { dpi: 150, page: 1 },
  };
}

function mergeJob(partial) {
  const d = defaultJob();
  const j = partial || {};
  for (const k of Object.keys(d.steps)) d.steps[k] = { ...d.steps[k], ...(j.steps?.[k] || {}) };
  d.input = { ...d.input, ...(j.input || {}) };
  d.output = { ...d.output, ...(j.output || {}) };
  return d;
}

module.exports = { defaultJob, mergeJob };
