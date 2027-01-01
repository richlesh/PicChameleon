![app_icon_256](resources/app_icon_256.png)

# PicChameleon v1.0.0

Batch image resize, convert, compress, metadata stripping, watermarking and OCR for macOS, Windows, and Linux. The image counterpart of RenameCheetah.

*by Richard Lesh*

---

## Features

- **Profiles and pipeline** — Saved profiles; tick the operations to run: Resize, Convert/Compress, Strip Metadata, Watermark (text), Watermark (image), OCR
- **Formats** — In: JPEG, PNG, WebP, AVIF, TIFF, GIF, HEIC/HEIF. Out: JPEG, PNG, WebP, AVIF, TIFF, GIF
- **Resize** — longest side, width, height, width × height (inside/cover/stretch), percent; never enlarges by default
- **Strip metadata** — EXIF, GPS only (JPEG/WebP), XMP/IPTC; keep ICC profile; bake or keep orientation
- **Watermarks** — text or image; 9 positions, margin, opacity, angle, tiling
- **OCR** — sidecar `.txt` and/or searchable `.pdf`
- **Naming** — templates (`{name}`, `{n:3}`, `{width}`, `{date:YYYYMMDD}`…), subfolder / same folder / custom folder, mirrored folder structure
- **Conflicts** — add -1, -2, skip, or overwrite earlier outputs. Originals are never overwritten unless **Replace originals** is ticked, and then each original is first moved to `.picchameleon-backup/`
- **Preview** — before/after dimensions and names; **Estimate sizes** runs the pipeline in memory
- **Licensing** — Watermark (image) and OCR need a license key (License Key… in the app menu); everything else is free
- **Run with progress, Cancel, Undo last run, CSV/JSON report**
- **Drag & drop** files and folders (including the macOS dock icon)

## OCR engine choice

`tesseract` CLI is used when found (Settings path, `PATH`, Homebrew): it is faster and writes searchable PDFs natively. Otherwise the bundled **tesseract.js** is used (needs network once per language to download data into `~/.config/glowingcat/ocr-data`). Choose the engine per profile (Auto / CLI only / built-in).

## HEIC

sharp's prebuilt libvips cannot decode HEVC, so HEIC/HEIF is decoded with the pure-JS `heic-convert` package, then processed like any other image. It is slower on large files.

## Installation

Prerequisites: [Node.js](https://nodejs.org) v22+ and npm.

```bash
npm install
npm start
```

`sharp` installs prebuilt binaries (verified on macOS arm64).

## Tests

```bash
npm test      # node:test suite for lib/ (generated images; OCR/HEIC tests skip when tools are missing)
npm run smoke # launches Electron headless-style, builds the UI, exits (add --no-sandbox where Chromium's sandbox is unavailable)
```

## Building

Same scripts as RenameCheetah (`npm run dist:mac:arm64`, `dist:win:x64`, …); output goes to `dist/`. `sign-mac.sh` signs the macOS apps. `npm run icons` regenerates the **placeholder** icon.

## Project structure

```
PicChameleon/
├── main.js            # Electron main process, IPC, menus
├── index.html         # Main window (ui-schema.js, ui-main.js, ui-run.js)
├── styles.css
├── settings.html / settings.js / config-paths.js
├── about.html / splash.html / license_dialog.html / utilities.js   # license check (license.js + generate_license_key.py are gitignored)
├── lib/               # processing module (no Electron): processor, naming, watermark, ocr, exif, defaults
├── test/              # node:test
├── scripts/make-icon.js
├── resources/         # placeholder icons
├── UserGuide.textbundle
└── PLAN_PicChameleon.md
```

## Known limits (1.0.0)

- Pipeline order is fixed; animated GIF/WebP lose animation when watermark or OCR is on
- GPS-only removal supports JPEG and WebP; other formats lose all EXIF
- Windows/Linux builds not tested

## License

GNU General Public License v3.0, see [LICENSE](LICENSE).

© 2026 Richard Lesh
