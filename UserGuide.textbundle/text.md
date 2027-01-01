<div style="float: left;margin-right:10pt;">

![](assets/app_icon_256.png){width=256}

</div>

# PicChameleon User Guide

**Version 1.1.0**

PicChameleon is a batch image tool for Linux, macOS, and Windows. Drop in images or folders, tick the operations you want (resize, convert, compress, strip metadata, watermark, OCR), preview the result, and run.

*(Placeholder: this guide is an outline for 1.1.0. Sections marked TODO need text and screenshots.)*

---

<div style="clear: left;">

## Table of Contents

- [Getting Started](#getting-started)
- [The Main Window](#the-main-window)
- [Menus](#menus)
- [Features](#features)
- [File Locations](#file-locations)
- [Platform Support](#platform-support)
- [Troubleshooting](#troubleshooting)
- [License Key](#license-key)
- [License](#license)

---

## Getting Started

1. Drag image files or folders onto the **Files** panel (or use **File → Add Files…** / **Add Folder…**).
2. Pick a **Profile** on the left, then tick the operations in the **Pipeline** (middle).
3. Check the **New Name** and **After** columns. Click **Estimate sizes** to see real output sizes without writing files.
4. Click ▶ (Cmd/Ctrl+R). Originals are never overwritten unless you turn on **Replace originals**.
5. **Undo** removes the files the last run created and restores anything it moved aside. **Report…** saves a CSV or JSON summary.

---

## The Main Window

- **Profiles** (left): saved pipeline settings. Double-click to rename; +, −, ⧉ add, delete, duplicate.
- **Pipeline** (middle): six toggleable operations plus the always-on **Input** and **Output** cards. Operations run in a fixed order: Resize, Convert/Compress, Strip Metadata, Watermark Text, Watermark Image, OCR.
- **Files** (right): Current Name, Before (size and dimensions), New Name, After. Drag the dividers to resize panels.

TODO: screenshot.

---

## Menus

On macOS the application menu is named **PicChameleon**; on Windows and Linux the same items appear under the leftmost menu: About, Settings, License Key, Quit. The **File** menu has Add Files, Add Folder, Remove Selected, Clear Files, Run, Undo Last Run, and Save Report.

---

## Features

### Input
Sets how vector and page files are turned into pixels. **PDF/SVG DPI** (default 150) is the render resolution for SVG, PDF and PostScript; higher values give larger images. **PDF/PS page** (default 1) picks the page to convert; each file produces one image. Other image formats ignore this card. PDF and PostScript need [Ghostscript](https://ghostscript.com) installed; PicChameleon finds it on your `PATH` or in the usual install folders, or you can set its path in **Settings**.

### Resize
Longest side, width, height, width × height (inside, cover, or stretch), or percent. Small images are not enlarged unless you turn that off.

### Convert / Compress
Input: JPEG, PNG, WebP, AVIF, TIFF, GIF, HEIC/HEIF, JPEG 2000 (`.jp2`, `.j2k`, `.j2c`, `.jpf`, `.jpx`, `.jpc`), SVG, PDF, and PostScript (`.ps`). SVG, PDF and PostScript are rendered using the **Input** card settings and come out as PNG unless Convert picks another format. Output: JPEG, PNG, WebP, AVIF, TIFF, GIF, JPEG 2000 (`.jp2`, no metadata), or keep the original format. Quality slider; lossless option for WebP, AVIF and JPEG 2000; PNG quality below 100 writes a smaller palette PNG. Animated GIF/WebP stay animated only when no watermark or OCR is used.

### Strip Metadata
Remove EXIF, GPS only, and/or XMP/IPTC. Keep the ICC colour profile. Orientation is either applied to the pixels (default) or kept as a tag. GPS-only removal works for JPEG and WebP output; other formats drop all EXIF instead.

### Watermark
Text (font, colour, size, opacity, angle) or image (PNG with transparency works best). Nine positions with a margin, or tile across the image with a gap.

### OCR
Writes a sidecar `.txt` and/or a searchable `.pdf` next to each output image. When OCR is the only ticked operation, no image is written: each input produces just the `.txt` and/or `.pdf`, named by the Output template. If no text is found in an image, no `.txt` or `.pdf` is created for it. Uses the `tesseract` command line tool when present (Settings can point to it), otherwise the built-in tesseract.js, which downloads language data on first use. TODO: language list.

### Output naming
Template tokens: `{name}` `{ext}` `{format}` `{n}` `{n:3}` `{width}` `{height}` `{date}` `{date:YYYYMMDD}`. If a file exists: add -1, -2 (default), skip, or overwrite files made earlier.

---

## File Locations

| File | Location | Purpose |
|------|----------|---------|
| Settings and profiles | `~/.config/glowingcat/picchameleon-settings.json` | Profiles, colours, window layout |
| Last run record | `~/.config/glowingcat/picchameleon-lastrun.json` | Used by Undo and Report |
| OCR language data | `~/.config/glowingcat/ocr-data/` | tesseract.js downloads |
| Backups | `.picchameleon-backup/` next to a replaced file | Restored by Undo |

---

## Platform Support

| Platform | Status |
|----------|--------|
| macOS (Apple Silicon, Intel) | Built and tested on Apple Silicon |
| Windows, Linux | Configured in the build, untested in 1.1.0 |

PicChameleon is built with Electron and sharp.

---

## Troubleshooting

- **"Ghostscript is needed for PDF and PostScript files"**: install Ghostscript (macOS: `brew install ghostscript`; Windows: the installer from ghostscript.com; Linux: your package manager), or set its path in **Settings**.
- **"Page N not found"**: the PDF or PostScript file has fewer pages than the **PDF/PS page** value in the Input card.
- **OCR wrote nothing for an image**: no text was found, so no empty `.txt` or `.pdf` is created. The file list shows "no text found (nothing written)".
- **A JPEG 2000 output lost its EXIF data**: JPEG 2000 output carries no EXIF, XMP or ICC metadata.

### Feature Requests and Bug Reporting

Use the [GitHub issue tracker](https://github.com/richlesh/PicChameleon/issues).

---

## License Key

Enter your email address and license key under **License Key…** in the application menu. Without a valid key the app shows a start-up reminder screen before opening; you can continue past it. **Watermark (image)** and **OCR** are unlocked only with a valid key; their cards show a lock and cannot be enabled or run without one.

---

## License

PicChameleon is © 2026 Glowing Cat Software, released under the GNU General Public License v3.0.
