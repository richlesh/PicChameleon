// JPEG 2000. Input is decoded by the pure-JS `jpeg2000` package (pdf.js's JPX decoder).
// Output is encoded by OpenJPEG compiled to WebAssembly (@cornerstonejs/codec-openjpeg), which
// writes a raw J2K codestream; we wrap it in a minimal JP2 container so viewers recognise it.
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const JP2_EXTS = new Set([".jp2", ".j2k", ".j2c", ".jpf", ".jpx", ".jpc"]);
const isJp2 = (p) => JP2_EXTS.has(path.extname(p).toLowerCase());

// ---------- Decode ----------

// Width/height from the header without decoding (JP2 "ihdr" box or codestream SIZ marker).
function readJp2Dims(file) {
  const fd = fs.openSync(file, "r");
  try {
    const b = Buffer.alloc(4096);
    const n = fs.readSync(fd, b, 0, b.length, 0);
    if (b.readUInt16BE(0) === 0xff4f && b.readUInt16BE(2) === 0xff51) {
      return { width: b.readUInt32BE(8) - b.readUInt32BE(16), height: b.readUInt32BE(12) - b.readUInt32BE(20) };
    }
    const i = b.subarray(0, n).indexOf("ihdr", 0, "latin1");
    if (i >= 0 && i + 12 <= n) return { width: b.readUInt32BE(i + 8), height: b.readUInt32BE(i + 4) };
  } finally { fs.closeSync(fd); }
  return { width: null, height: null };
}

// Decode to a PNG buffer that the rest of the pipeline can read with sharp.
async function decodeJp2(file) {
  const { JpxImage } = require("jpeg2000");
  const jpx = new JpxImage();
  try { jpx.parse(fs.readFileSync(file)); }
  catch (e) { throw new Error("JPEG 2000 decode failed: " + (e.message || e)); }
  const W = jpx.width, H = jpx.height, C = jpx.componentsCount;
  if (!W || !H || !jpx.tiles?.length) throw new Error("JPEG 2000 decode failed: no image data");
  if (![1, 2, 3, 4].includes(C)) throw new Error(`JPEG 2000 with ${C} components is not supported`);
  let px;
  if (jpx.tiles.length === 1 && jpx.tiles[0].width === W && jpx.tiles[0].height === H) px = jpx.tiles[0].items;
  else {
    px = new Uint8ClampedArray(W * H * C);
    for (const t of jpx.tiles) {
      for (let y = 0; y < t.height; y++) {
        const src = y * t.width * C, dst = ((t.top + y) * W + t.left) * C;
        px.set(t.items.subarray(src, src + t.width * C), dst);
      }
    }
  }
  return sharp(Buffer.from(px.buffer, px.byteOffset, px.byteLength), { raw: { width: W, height: H, channels: C } })
    .png({ compressionLevel: 0 }).toBuffer();
}

// ---------- Encode ----------

let codecP;
function codec() {
  if (!codecP) codecP = require("@cornerstonejs/codec-openjpeg/wasmjs")({ print: () => {}, printErr: () => {} });
  return codecP;
}

// Quality 1-100 -> OpenJPEG compression ratio (about JPEG q80 size at 80; ratio 2 at 100).
const qualityToRatio = (q) => 2 + (100 - Math.min(100, Math.max(1, q))) * 1.65;

function box(type, ...parts) {
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + body.length, 0); h.write(type, 4, "latin1");
  return Buffer.concat([h, body]);
}

function wrapJp2(codestream, width, height, channels) {
  const sig = Buffer.from([0, 0, 0, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);
  const ftyp = box("ftyp", Buffer.from("jp2 \0\0\0\0jp2 ", "latin1"));
  const ihdr = Buffer.alloc(14);
  ihdr.writeUInt32BE(height, 0); ihdr.writeUInt32BE(width, 4); ihdr.writeUInt16BE(channels, 8);
  ihdr[10] = 7; ihdr[11] = 7; ihdr[12] = 0; ihdr[13] = 0; // 8-bit unsigned, wavelet, colourspace known, no IPR
  const colr = Buffer.alloc(7);
  colr[0] = 1; colr.writeUInt32BE(channels >= 3 ? 16 : 17, 3); // enumerated: 16 sRGB, 17 greyscale
  const parts = [box("ihdr", ihdr), box("colr", colr)];
  if (channels === 2 || channels === 4) {
    // cdef: mark the last channel as (unassociated) opacity for the whole image.
    const n = channels, d = Buffer.alloc(2 + n * 6);
    d.writeUInt16BE(n, 0);
    for (let i = 0; i < n; i++) {
      const alpha = i === n - 1;
      d.writeUInt16BE(i, 2 + i * 6); d.writeUInt16BE(alpha ? 1 : 0, 4 + i * 6); d.writeUInt16BE(alpha ? 0 : i + 1, 6 + i * 6);
    }
    parts.push(box("cdef", d));
  }
  return Buffer.concat([sig, ftyp, box("jp2h", ...parts), box("jp2c", codestream)]);
}

// Encode a sharp pipeline to JP2. Returns { data, info } like sharp's toBuffer({ resolveWithObject }).
async function encodeJp2(img, { quality = 80, lossless = false } = {}) {
  const { data, info } = await img.raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const m = await codec();
  const enc = new m.J2KEncoder();
  try {
    enc.getDecodedBuffer({ width, height, bitsPerSample: 8, componentCount: channels, isSigned: false }).set(data);
    if (lossless || quality >= 100) enc.setQuality(true, 0);
    else { enc.setQuality(false, 1); enc.setCompressionRatio(0, qualityToRatio(quality)); }
    enc.encode();
    const out = wrapJp2(Buffer.from(enc.getEncodedBuffer()), width, height, channels);
    return { data: out, info: { format: "jp2", width, height, channels, size: out.length } };
  } finally { enc.delete?.(); }
}

module.exports = { isJp2, readJp2Dims, decodeJp2, encodeJp2, JP2_EXTS };
