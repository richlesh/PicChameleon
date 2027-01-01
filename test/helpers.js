const fs = require("fs");
const os = require("os");
const path = require("path");
const sharp = require("sharp");

function tmpDir(prefix = "pp-test-") {
  // Honour KIROCREW_SCRATCH when set, else the OS temp dir.
  return fs.mkdtempSync(path.join(process.env.KIROCREW_SCRATCH || os.tmpdir(), prefix));
}

// A noisy gradient so compression has something to do.
async function makeImage(file, { width = 400, height = 300, format = "jpeg", exif = false, alpha = false } = {}) {
  const px = Buffer.alloc(width * height * 3);
  for (let i = 0; i < px.length; i++) px[i] = (i * 7 + ((i / 3) | 0) % 251) & 255;
  let img = sharp(px, { raw: { width, height, channels: 3 } });
  if (alpha) img = img.ensureAlpha(0.5);
  if (exif) img = img.withExif({ IFD0: { Make: "PicChameleonTest", Orientation: "6" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "37/1 25/1 19/1", GPSLongitudeRef: "W", GPSLongitude: "122/1 5/1 2/1" } });
  if (exif) img = img.withMetadata({ orientation: 6 });
  await img.toFormat(format, format === "jpeg" ? { quality: 95 } : {}).toFile(file);
  return file;
}

module.exports = { tmpDir, makeImage };

// Does the EXIF block of an encoded JPEG still contain an IFD0 GPS pointer (tag 0x8825)?
function jpegHasGps(buf) {
  const i = buf.indexOf("Exif\0\0", 0, "latin1");
  if (i < 0) return false;
  const t = i + 6, le = buf.toString("latin1", t, t + 2) === "II";
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const ifd = t + u32(t + 4), n = u16(ifd);
  for (let k = 0; k < n; k++) if (u16(ifd + 2 + k * 12) === 0x8825) return true;
  return false;
}
function jpegIfd0Tags(buf) {
  const i = buf.indexOf("Exif\0\0", 0, "latin1");
  if (i < 0) return [];
  const t = i + 6, le = buf.toString("latin1", t, t + 2) === "II";
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const ifd = t + u32(t + 4), n = u16(ifd), out = [];
  for (let k = 0; k < n; k++) out.push(u16(ifd + 2 + k * 12));
  return out;
}
module.exports.jpegHasGps = jpegHasGps;
module.exports.jpegIfd0Tags = jpegIfd0Tags;
