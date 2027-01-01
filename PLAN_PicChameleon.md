# PLAN: PicChameleon (codename) v1.0.0

## Goal / exact requirements
Batch image resize, convert and compress, plus metadata stripping, OCR and watermarking. Image counterpart of `$GC/RenameCheetah` (Electron). Replicate its interface with selectable functions: a list of files/folders dropped in, a checklist/pipeline of operations you can toggle and configure, a preview of before/after sizes/names, run with progress, undo/report where RenameCheetah has it. Electron stack. `sharp` for resize/convert/compress/strip/watermark (confirm prebuilt darwin-arm64 works); tesseract.js (or tesseract CLI if present) for OCR (sidecar .txt and/or searchable PDF; document the choice). Formats in: JPEG, PNG, WebP, AVIF, TIFF, GIF; HEIC if feasible. Watermark text and image with position/opacity/tiling. Metadata stripping with options (EXIF/GPS/all, keep orientation/ICC). Output naming templates and conflict handling; never overwrite originals unless explicitly selected. Placeholder icon. License gate as stub/TODO only (no key-generation secrets). README, UserGuide placeholder per `$GC/UserGuide_Template.textbundle`, a few node:test unit tests of the processing module. Version 0.1.0. Verify `npm install` and the pipeline with generated images; GUI launched headlessly or syntax-checked, not left running.
Hard rules (scratch_brief_common.md): no push, no remote, local commits only, small commits, this PLAN is the first commit, scratch in $KIROCREW_SCRATCH.

## Current state
New project, empty dir at `$GC/PicChameleon`, `git init -b main`, no remote. Commit directly on main (no worktree).

### What RenameCheetah looks like (studied)
- Plain CommonJS Electron, `nodeIntegration:true, contextIsolation:false`; files: main.js, index.html (3 panels: Scripts | Steps | Files table + status bar with a run button), styles.css (dark, #1e1e1e), settings.html/settings.js, config-paths.js (`~/.config/glowingcat/<name>-settings.json`, mode 0600), about.html, license_dialog.html + utilities.js (HMAC license) + license.js (salt; gitignored) + generate_license_key.py (gitignored), splash.html (nag), afterPack.js (xattr -cr), sign-mac.sh, config.json (colours, autosave), resources/app_icon.{png,icns,ico,_256.png}.
- package.json: electron ^41, electron-builder ^26, appId com.richardlesh.<name>, mac dmg w/ Developer ID + notarize, nsis, deb/rpm, `dist:*` scripts, artifactName.
- No undo or report in RenameCheetah (plain renameSync). PicChameleon adds a run report (CSV/JSON) and an undo of the last run (only for non-overwriting outputs: delete created files; overwrite mode keeps a trash backup).

## Design decisions
- Pipeline = fixed ordered list of toggleable steps (not user-reorderable in 0.1): Resize -> Convert/Compress (output format+quality) -> Strip metadata -> Watermark text -> Watermark image -> OCR. Order is fixed so results are predictable (watermark after resize; OCR on the final-pre-compress pixels).
- Presets ("Profiles", like RenameCheetah "Scripts"): left panel lists profiles (saved in settings), middle panel is the step checklist with a config form per step, right panel is the file table. Same 3 divider layout.
- Processing module `processor.js` is pure Node (no Electron) so it is unit-testable: `planJob`, `processFile`, `expandInputs`, `renderTemplate`, `resolveConflict`, `ocr.js`.
- Input: drop files or folders (folders recursive optional). Supported by extension + sharp metadata: jpg/jpeg/png/webp/avif/tif/tiff/gif. HEIC/HEIF: sharp prebuilt libvips has no HEVC decoder, so use the `heic-convert` (pure JS) dependency to decode to PNG buffer first. Alternative (macOS `sips`) rejected as not cross-platform.
- Output formats: jpeg, png, webp, avif, tiff, gif (sharp gif output needs libvips with cgif; checked at install time), or "keep original".
- Preview: "Before" size/dimensions/name, "After" estimated name always; estimated size is computed by actually running the pipeline in memory for the selected row (button "Estimate sizes" for all files, lazy, to avoid cost on drop). Name preview is instant.
- Naming template tokens: `{name}` `{ext}` `{n}` (sequence, padded `{n:3}`) `{width}` `{height}` `{date}` `{format}`; default `{name}`; default output folder = "Output subfolder `PicChameleon` next to originals"; options: same folder, custom folder, mirror structure for folders.
- Conflict handling: `skip` | `rename` (append -1, -2; default) | `overwrite` (only the output; originals are never replaced unless the user ticks "Replace originals" which requires a confirmation and moves the original to a `.picchameleon-backup` folder first for undo).
- OCR: `tesseract` CLI preferred if found (config path / PATH / homebrew), since it has the best speed, language packs and native searchable-PDF output (`tesseract in out pdf`). Fallback `tesseract.js` (bundled dependency; downloads language data on first use to cache dir, needs network once) producing txt and (pdf: true). Documented in README. Outputs: sidecar `.txt` and/or searchable `.pdf` next to the output image.
- Watermark: text via SVG composite (font family, size as % of width, colour, opacity, rotation); image via composite (scale %, opacity); position 9-grid + margin, or tiling (spacing, angle). Opacity for image watermark via ensureAlpha + `linear` alpha multiply.
- Metadata: sharp drops metadata by default; `keepMetadata` modes: strip all (default); strip GPS only (EXIF kept minus GPS using `withExifMerge`/`withExif` rewrite); strip EXIF but keep ICC; keep orientation (auto-rotate pixels then set orientation 1, or retain tag). Options: [ ] Strip EXIF, [ ] Strip GPS, [ ] Strip all other (XMP/IPTC), [x] Keep ICC profile, [x] Keep orientation (applied by rotating pixels).
- Electron: copy RenameCheetah's pattern (nodeIntegration, ipcMain handlers, menus, settings, about, license, splash, config-paths in `~/.config/glowingcat/picchameleon-settings.json`). Processing runs in main process via IPC `run-job`, with `progress` events to the renderer and a cancel flag. sharp concurrency left to libvips.
- License gate: STUB. `license.js` is gitignored in RenameCheetah because it holds the salt. Here `utilities.js` exposes `isValidLicense()` that always returns true with a `TODO(license)` and `license.example.js` with a placeholder salt; the splash/license dialog files are copied with the visuals but the real salt/`generate_license_key.py` are NOT copied. Fill in before release.
- Icon: placeholder generated by a script (`scripts/make-icon.js`, sharp + SVG; chameleon-ish scale pattern) -> app_icon.png, _256.png, .icns via `iconutil`, .ico via a small PNG-in-ICO writer.
- Build config: copy package.json build section with appId `com.richardlesh.picchameleon`; signing identity/notarize left as in RenameCheetah (same developer account), `sign-mac.sh` copied with names changed. sharp native modules must be unpacked from asar (`asarUnpack`), added.
- Tests: node:test in `test/`, generate images with sharp at test time.

## Task checklist
- [x] Write PLAN, commit first
- [x] Scaffold package.json, .gitignore, `npm install` (electron, sharp, tesseract.js, heic-convert, electron-builder); confirm sharp darwin-arm64 prebuilt works
- [x] processor.js core: input expansion, template/conflict, resize, convert/compress, strip
- [x] watermark.js (text, image, tiling)
- [x] ocr.js (CLI + tesseract.js)
- [x] HEIC input
- [x] Unit tests (node:test) + generated image verification
- [x] Electron main.js, config-paths, settings, license stub, about, splash
- [x] index.html + styles.css (profiles | pipeline | files, preview, progress, report, undo)
- [x] Placeholder icons, sign/build scripts, afterPack
- [x] README, UserGuide.textbundle placeholder
- [x] Version 0.1.0 grep pass (own commit)
- [x] Headless launch check, syntax check
- [x] Final PLAN update

## Status (final, 2026-12-31)
All boxes done. Version 0.1.0 is the single value in package.json (about/splash read it at runtime); README, UserGuide and package-lock already say 0.1.0, so no separate bump commit was needed.
Verified: `npm install` (sharp 0.35.6 prebuilt darwin-arm64 incl. AVIF/GIF encode, tesseract.js 7, heic-convert); `npm test` 15/15 pass (formats matrix, resize/compress, conflicts, strip EXIF/GPS/orientation, text/image/tiled watermark, undo, replace originals + backup, OCR via CLI, HEIC via sips-made sample); tesseract.js engine checked by a manual script (txt + PDF); Electron smoke run (`--no-sandbox --disable-gpu`, PICCHAMELEON_SMOKE=1) built the UI (7 cards), planned 3 files and ran the pipeline over IPC with 0 errors; all inline/html scripts syntax-checked.
Not verified: GUI interaction by hand (drag/drop, dialogs, menus), electron-builder packaging/signing, Windows/Linux, AVIF/TIFF GPS-only scrub (falls back to full EXIF strip), tesseract.js inside the packaged app, large-batch performance.
UI note: renderer code is split into ui-schema.js / ui-main.js / ui-run.js (classic scripts sharing one scope) instead of one 1800-line index.html.

## Verification
`npm install`; `npm test` (node:test with generated JPEG/PNG/WebP/AVIF/TIFF/GIF images incl. EXIF/GPS); manual script run of the full pipeline on generated images; `node --check` on all js and the inline scripts in html; launch Electron with a smoke flag (`PICCHAMELEON_SMOKE=1`) that loads the window, exercises one IPC, quits.

## Risks
- sharp GIF output / AVIF encode availability per prebuilt binary; HEIC via pure JS is slow on big files.
- tesseract.js language data download requires network; CLI absent on user machines.
- electron-builder packaging with native sharp not verified (not building DMG, needs signing identity).
- License gate is a stub: must be implemented before shipping.

## Restart notes
- Path: `/Users/rich/Development/Glowing Cat Projects/PicChameleon`, branch `main`, no remote.
- Run: `npm install && npm start`; tests: `npm test`.
