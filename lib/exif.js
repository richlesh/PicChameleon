// Remove GPS data from a raw EXIF/TIFF block in place. shortcut: only handles JPEG and WebP
// containers; other formats fall back to stripping all EXIF (the privacy-safe direction).
function scrubGpsInTiff(buf, start, end) {
  const le = buf.toString("latin1", start, start + 2) === "II";
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const w16 = (o, v) => (le ? buf.writeUInt16LE(v, o) : buf.writeUInt16BE(v, o));
  if (u16(start + 2) !== 42) return false;
  const ifd0 = start + u32(start + 4);
  if (ifd0 + 2 > end) return false;
  const count = u16(ifd0);
  let found = -1;
  for (let i = 0; i < count; i++) if (u16(ifd0 + 2 + i * 12) === 0x8825) { found = i; break; }
  if (found < 0) return false;
  const gpsOff = start + u32(ifd0 + 2 + found * 12 + 8);
  const sizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
  if (gpsOff + 2 <= end) {
    const gc = u16(gpsOff);
    for (let i = 0; i < gc && gpsOff + 2 + i * 12 + 12 <= end; i++) {
      const e = gpsOff + 2 + i * 12;
      const type = u16(e + 2), n = u32(e + 4);
      const bytes = (sizes[type] || 1) * n;
      if (bytes > 4) { const vo = start + u32(e + 8); if (vo >= start && vo + bytes <= end) buf.fill(0, vo, vo + bytes); }
    }
    buf.fill(0, gpsOff, Math.min(end, gpsOff + 2 + gc * 12 + 4));
  }
  // Drop the GPS pointer entry from IFD0 by shifting the later entries up.
  const first = ifd0 + 2 + found * 12;
  buf.copy(buf, first, first + 12, ifd0 + 2 + count * 12 + 4);
  buf.fill(0, ifd0 + 2 + (count - 1) * 12 + 4, ifd0 + 2 + count * 12 + 4);
  w16(ifd0, count - 1);
  return true;
}

// Returns true when a GPS block was removed.
function scrubGps(buf, format) {
  let changed = false;
  if (format === "jpeg") {
    let o = 2;
    while (o + 4 < buf.length && buf[o] === 0xff) {
      const marker = buf[o + 1];
      if (marker === 0xda || marker === 0xd9) break;
      const len = buf.readUInt16BE(o + 2);
      if (marker === 0xe1 && buf.toString("latin1", o + 4, o + 10) === "Exif\0\0")
        changed = scrubGpsInTiff(buf, o + 10, o + 2 + len) || changed;
      o += 2 + len;
    }
  } else if (format === "webp") {
    let o = 12;
    while (o + 8 <= buf.length) {
      const id = buf.toString("latin1", o, o + 4), size = buf.readUInt32LE(o + 4);
      if (id === "EXIF") {
        let s = o + 8;
        if (buf.toString("latin1", s, s + 6) === "Exif\0\0") s += 6;
        changed = scrubGpsInTiff(buf, s, o + 8 + size) || changed;
      }
      o += 8 + size + (size & 1);
    }
  }
  return changed;
}

module.exports = { scrubGps, canScrubGps: (f) => f === "jpeg" || f === "webp" };
