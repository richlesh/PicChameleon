// Generates the PLACEHOLDER app icon (scaled "chameleon" tile). Replace resources/ with real art later.
// Usage: npm run icons   (needs macOS `iconutil` for the .icns; the other files are written everywhere)
const fs = require("fs");
const os = require("os");
const path = require("path");
const sharp = require("sharp");
const { execFileSync } = require("child_process");

const out = path.join(__dirname, "..", "resources");
const scales = [];
for (let row = 0; row < 7; row++)
  for (let col = 0; col < 6; col++) {
    const x = 150 + col * 130 + (row % 2) * 65, y = 330 + row * 78;
    scales.push(`<path d="M${x} ${y} q58 0 58 62 q-58 -2 -58 -62z" fill="hsl(${28 + row * 3},45%,${38 + col * 2}%)" stroke="#2b1c10" stroke-width="5"/>`);
  }
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2e7d32"/><stop offset="1" stop-color="#0b3d2e"/></linearGradient>
  <clipPath id="body"><path d="M120 640 Q120 300 520 290 Q900 300 900 640 Q900 760 760 760 L260 760 Q120 760 120 640z"/></clipPath></defs>
  <rect width="1024" height="1024" rx="220" fill="url(#bg)"/>
  <g clip-path="url(#body)"><rect x="100" y="270" width="820" height="520" fill="#8a5a2b"/>${scales.join("")}</g>
  <path d="M120 640 Q120 300 520 290 Q900 300 900 640 Q900 760 760 760 L260 760 Q120 760 120 640z" fill="none" stroke="#2b1c10" stroke-width="10"/>
  <circle cx="860" cy="560" r="12" fill="#fff"/>
  <rect x="330" y="140" width="360" height="110" rx="18" fill="#fff" opacity=".92"/><path d="M360 235 l70 -70 l50 50 l40 -40 l90 60z" fill="#2e7d32"/><circle cx="400" cy="185" r="14" fill="#2e7d32"/>
</svg>`;

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const big = await sharp(Buffer.from(svg)).png().toBuffer();
  fs.writeFileSync(path.join(out, "app_icon.png"), big);
  await sharp(big).resize(256, 256).png().toFile(path.join(out, "app_icon_256.png"));
  // .ico: a single embedded 256px PNG (valid for Windows Vista+)
  const png256 = fs.readFileSync(path.join(out, "app_icon_256.png"));
  const hdr = Buffer.alloc(22);
  hdr.writeUInt16LE(0, 0); hdr.writeUInt16LE(1, 2); hdr.writeUInt16LE(1, 4);
  hdr[6] = 0; hdr[7] = 0; hdr.writeUInt16LE(1, 10); hdr.writeUInt16LE(32, 12);
  hdr.writeUInt32LE(png256.length, 14); hdr.writeUInt32LE(22, 18);
  fs.writeFileSync(path.join(out, "app_icon.ico"), Buffer.concat([hdr, png256]));
  if (process.platform === "darwin") {
    const set = fs.mkdtempSync(path.join(os.tmpdir(), "pp-icon-")) + "/app.iconset";
    fs.mkdirSync(set);
    for (const s of [16, 32, 128, 256, 512]) {
      await sharp(big).resize(s, s).png().toFile(`${set}/icon_${s}x${s}.png`);
      await sharp(big).resize(s * 2, s * 2).png().toFile(`${set}/icon_${s}x${s}@2x.png`);
    }
    execFileSync("iconutil", ["-c", "icns", set, "-o", path.join(out, "app_icon.icns")]);
    fs.rmSync(path.dirname(set), { recursive: true, force: true });
  }
  console.log("icons written to", out);
})();
