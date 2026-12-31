// Text and image watermarks, built as sharp composite layers.
const sharp = require("sharp");

function escapeMarkup(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function safeColor(c) { return /^#[0-9a-fA-F]{3,8}$|^[a-zA-Z]+$/.test(c || "") ? c : "#ffffff"; }

async function renderText(wm, canvasW) {
  const family = String(wm.font || "Sans").replace(/[^\w \-]/g, "") || "Sans";
  const markup = `<span foreground="${safeColor(wm.color)}">${escapeMarkup(wm.text)}</span>`;
  // Render large, then scale so the text block is sizePct of the image width.
  const raw = await sharp({ text: { text: markup, font: `${family} ${wm.bold ? "Bold " : ""}96`, rgba: true, dpi: 144 } })
    .png().toBuffer();
  const target = Math.max(8, Math.round((canvasW * (wm.sizePct || 20)) / 100));
  return sharp(raw).resize({ width: target, withoutEnlargement: false }).png().toBuffer();
}

async function renderImage(wm, canvasW) {
  const target = Math.max(8, Math.round((canvasW * (wm.scalePct || 20)) / 100));
  return sharp(wm.path).ensureAlpha().resize({ width: target }).png().toBuffer();
}

async function applyOpacity(buf, opacity) {
  const o = Math.min(1, Math.max(0, opacity ?? 1));
  if (o >= 1) return buf;
  return sharp(buf).ensureAlpha().linear([1, 1, 1, o], [0, 0, 0, 0]).png().toBuffer();
}

// Returns a composite layer for sharp: { input, left, top } or { input, tile: true }.
async function buildLayer(wm, kind, canvasW, canvasH) {
  let mark = kind === "text" ? await renderText(wm, canvasW) : await renderImage(wm, canvasW);
  if (wm.angle) mark = await sharp(mark).rotate(wm.angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  mark = await applyOpacity(mark, wm.opacity);
  if (wm.tile) {
    const gap = Math.max(0, Math.round(((wm.tileGap ?? 40) / 100) * (await sharp(mark).metadata()).width));
    const padded = await sharp(mark).extend({
      top: Math.floor(gap / 2), bottom: Math.ceil(gap / 2), left: Math.floor(gap / 2), right: Math.ceil(gap / 2),
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    }).png().toBuffer();
    return { input: padded, tile: true, gravity: "northwest" };
  }
  let m = await sharp(mark).metadata();
  if (m.width > canvasW || m.height > canvasH) {
    mark = await sharp(mark).resize({ width: canvasW, height: canvasH, fit: "inside" }).png().toBuffer();
    m = await sharp(mark).metadata();
  }
  const margin = Math.round(((wm.marginPct ?? 3) / 100) * canvasW);
  const pos = wm.position || "southeast";
  const left = pos.includes("west") ? margin : pos.includes("east") ? canvasW - m.width - margin : Math.round((canvasW - m.width) / 2);
  const top = pos.includes("north") ? margin : pos.includes("south") ? canvasH - m.height - margin : Math.round((canvasH - m.height) / 2);
  return { input: mark, left: Math.max(0, left), top: Math.max(0, top) };
}

module.exports = { buildLayer };
