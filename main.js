const { app, BrowserWindow, ipcMain, Menu, nativeImage, dialog, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { load, save } = require("./settings");
const { configDir } = require("./config-paths");
const { isValidLicense, gateJob, getTesseractPath, getGhostscriptPath } = require("./utilities.js");
const P = require("./lib/processor");

function openExternal(url) {
  if (process.platform === "linux") {
    const child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
    child.unref();
  } else {
    shell.openExternal(url);
  }
}

const SMOKE = !!process.env.PICCHAMELEON_SMOKE;
const appIcon = nativeImage.createFromPath(path.join(__dirname, "resources", "app_icon.png"));
const VERSION = require("./package.json").version;

app.name = "PicChameleon";

app.setAboutPanelOptions({
  applicationName: "PicChameleon",
  applicationVersion: VERSION,
  credits: `by Richard Lesh\nBuilt with Electron v${process.versions.electron}`,
  website: "https://glowingcat.com/PicChameleon.html", // TODO: confirm final URL
  iconImage: appIcon
});

let mainWin, settingsWin, aboutWin, licenseWin;
let currentJob = null; // { cancelled: bool }

function createWindow() {
  const settings = load();
  const wb = settings.windowBounds || { width: 1200, height: 760 };
  const win = new BrowserWindow({
    width: wb.width, height: wb.height, x: wb.x, y: wb.y,
    icon: appIcon,
    show: !SMOKE,
    webPreferences: { nodeIntegration: true, contextIsolation: false }
  });
  win.on("close", () => {
    if (SMOKE) return;
    const s = load();
    s.windowBounds = win.getBounds();
    save(s);
  });
  win.loadFile("index.html");
  win.webContents.on("will-navigate", (e, url) => {
    e.preventDefault();
    if (url.startsWith("file://")) win.webContents.send("files-dropped", [decodeURIComponent(url.replace("file://", ""))]);
  });
  if (!mainWin) {
    mainWin = win;
    buildMenu();
    win.webContents.once("did-finish-load", () => {
      if (pendingFiles.length > 0) win.webContents.send("files-dropped", pendingFiles.splice(0));
    });
  }
  return win;
}

function centerOnParent(child) {
  if (!mainWin || mainWin.isDestroyed()) return;
  const [px, py] = mainWin.getPosition(), [pw, ph] = mainWin.getSize(), [w, h] = child.getSize();
  child.setPosition(Math.round(px + (pw - w) / 2), Math.round(py + (ph - h) / 2));
}

function showAbout() {
  if (aboutWin && !aboutWin.isDestroyed()) return aboutWin.focus();
  aboutWin = new BrowserWindow({
    width: 320, height: 420, resizable: false, minimizable: false, maximizable: false,
    parent: mainWin, modal: true, icon: appIcon, show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false }
  });
  aboutWin.setMenuBarVisibility(false);
  aboutWin.loadFile("about.html");
  aboutWin.once("ready-to-show", () => { centerOnParent(aboutWin); aboutWin.show(); });
  aboutWin.webContents.once("did-finish-load", () => {
    aboutWin.webContents.send("icon-path", path.join(__dirname, "resources", "app_icon.png"));
    aboutWin.webContents.send("app-version", VERSION);
    const { licenseKey, userName } = load();
    if (isValidLicense(licenseKey, userName)) aboutWin.webContents.send("licensed");
  });
  ipcMain.removeHandler("close-about");
  ipcMain.handleOnce("close-about", () => aboutWin?.close());
  aboutWin.on("closed", () => { aboutWin = null; });
}

function send(channel, ...args) { mainWin?.webContents.send(channel, ...args); }

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    {
      label: app.name,
      submenu: [
        { label: "About PicChameleon", click: showAbout },
        { type: "separator" },
        { label: "Settings…", accelerator: "CmdOrCtrl+,", click: openSettings },
        { label: "License Key…", click: openLicense },
        { type: "separator" },
        ...(isMac ? [{ role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }] : []),
        { role: "quit" }
      ]
    },
    {
      label: "File",
      submenu: [
        { label: "Add Files…", accelerator: "CmdOrCtrl+O", click: () => send("menu-add-files") },
        { label: "Add Folder…", accelerator: "CmdOrCtrl+Shift+O", click: () => send("menu-add-folder") },
        { label: "Remove Selected", id: "remove-file", enabled: false, click: () => send("menu-remove-file") },
        { label: "Clear Files", click: () => send("menu-clear-files") },
        { type: "separator" },
        { label: "Run", accelerator: "CmdOrCtrl+R", click: () => send("menu-run") },
        { label: "Undo Last Run", accelerator: "CmdOrCtrl+Shift+Z", click: () => send("menu-undo") },
        { label: "Save Report…", click: () => send("menu-report") },
        { type: "separator" },
        { role: "close" }
      ]
    },
    { role: "editMenu" },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        ...(isMac ? [{ role: "zoom" }] : []),
        { type: "separator" },
        {
          label: "Toggle Developer Tools",
          accelerator: isMac ? "Cmd+Option+I" : "Ctrl+Shift+I",
          click: () => BrowserWindow.getFocusedWindow()?.webContents.toggleDevTools()
        },
        ...(isMac ? [{ type: "separator" }, { role: "front" }] : []),
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function openLicense() {
  if (licenseWin) return licenseWin.focus();
  licenseWin = new BrowserWindow({
    width: 400, height: 290, resizable: false, parent: mainWin, modal: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false }
  });
  licenseWin.setMenuBarVisibility(false);
  licenseWin.loadFile("license_dialog.html");
  licenseWin.webContents.once("did-finish-load", () => {
    const { licenseKey, userName } = load();
    licenseWin.webContents.send("license-data", { key: licenseKey || "", userName: userName || "" });
  });
  licenseWin.on("closed", () => { licenseWin = null; });
}

ipcMain.handle("license-save", (_e, { key, userName }) => {
  if (!isValidLicense(key, userName)) return;
  const settings = load();
  settings.licenseKey = key.toUpperCase();
  settings.userName = userName;
  save(settings);
  licenseWin?.close();
  send("settings-updated");
});

ipcMain.handle("license-cancel", () => licenseWin?.close());

function openSettings() {
  if (settingsWin) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 420, height: 430, resizable: false, parent: mainWin, modal: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false }
  });
  settingsWin.setMenuBarVisibility(false);
  settingsWin.loadFile("settings.html");
  settingsWin.on("closed", () => { settingsWin = null; });
}

ipcMain.handle("settings-get-data", () => ({
  settings: load(),
  config: JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8")),
  detectedTesseract: getTesseractPath(""),
  detectedGhostscript: getGhostscriptPath(""),
}));
ipcMain.handle("settings-save", (_e, newSettings) => {
  save({ ...load(), ...newSettings });
  settingsWin?.close();
  send("settings-updated");
});
ipcMain.handle("settings-cancel", () => settingsWin?.close());
ipcMain.handle("browse-file", async () => {
  const r = await dialog.showOpenDialog(settingsWin, { properties: ["openFile"] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("open-external", (_e, url) => openExternal(url));
ipcMain.handle("focus-window", () => { if (mainWin) { mainWin.show(); mainWin.focus(); } });

ipcMain.handle("pick-files", async () => {
  const r = await dialog.showOpenDialog(mainWin, {
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp", "avif", "tif", "tiff", "gif", "heic", "heif", "svg", "pdf", "ps", "jp2", "j2k", "j2c", "jpf", "jpx", "jpc"] }]
  });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle("pick-folder", async () => {
  const r = await dialog.showOpenDialog(mainWin, { properties: ["openDirectory", "multiSelections"] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle("pick-dir", async () => {
  const r = await dialog.showOpenDialog(mainWin, { properties: ["openDirectory", "createDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("pick-watermark", async () => {
  const r = await dialog.showOpenDialog(mainWin, { properties: ["openFile"], filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "svg", "gif", "tif", "tiff"] }] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle("show-file-context-menu", (_e, hasFile) => {
  Menu.buildFromTemplate([
    { label: "Remove Selected", enabled: hasFile, click: () => send("menu-remove-file") },
    { type: "separator" },
    { label: "Add Files…", click: () => send("menu-add-files") },
    { label: "Add Folder…", click: () => send("menu-add-folder") },
    { label: "Clear Files", click: () => send("menu-clear-files") },
  ]).popup({ window: mainWin });
});
ipcMain.handle("update-selection", (_e, has) => {
  const item = Menu.getApplicationMenu()?.getMenuItemById("remove-file");
  if (item) item.enabled = has;
});

// ---- Processing ----

function licensed() { const { licenseKey, userName } = load(); return isValidLicense(licenseKey, userName); }

ipcMain.handle("expand-inputs", (_e, paths, job) =>
  P.expandInputs(paths, { recursive: true, skipDirs: [job?.output?.subfolder || "PicChameleon"] }));

ipcMain.handle("plan-job", async (_e, inputs, job) => {
  try { return { plan: await P.planJob(inputs, gateJob(job, licensed())) }; } catch (e) { return { error: e.message }; }
});

ipcMain.handle("estimate", async (_e, entry, job) => {
  try { const r = await P.estimateFile(entry, gateJob(job, licensed()), { gsPath: load().ghostscriptPath || undefined }); return { bytesOut: r.bytesOut, width: r.width, height: r.height, warnings: r.warnings }; }
  catch (e) { return { error: e.message }; }
});

const lastRunFile = () => path.join(configDir(), "picchameleon-lastrun.json");

ipcMain.handle("run-job", async (_e, inputs, rawJob) => {
  const job = gateJob(rawJob, licensed());
  if (currentJob) return { error: "A job is already running" };
  if (job?.output?.replaceOriginals) {
    const r = await dialog.showMessageBox(mainWin, {
      type: "warning", buttons: ["Cancel", "Replace Originals"], defaultId: 0, cancelId: 0,
      message: "Replace the original files?",
      detail: "Each original is moved to a .picchameleon-backup folder next to it first, so Undo Last Run can restore it."
    });
    if (r.response !== 1) return { cancelled: true };
  }
  currentJob = { cancelled: false };
  const cur = currentJob;
  try {
    const report = await P.runJob(inputs, job, {
      shouldCancel: () => cur.cancelled,
      tesseractPath: load().tesseractPath || undefined,
      gsPath: load().ghostscriptPath || undefined,
      ocrCacheDir: path.join(configDir(), "ocr-data"),
      onProgress: (p) => send("job-progress", { done: p.done, total: p.total, current: p.current, result: p.result }),
    });
    try { fs.writeFileSync(lastRunFile(), JSON.stringify(report)); } catch {}
    return { report };
  } catch (e) {
    return { error: e.message };
  } finally { currentJob = null; }
});

ipcMain.handle("cancel-job", () => { if (currentJob) currentJob.cancelled = true; });

function readLastRun() { try { return JSON.parse(fs.readFileSync(lastRunFile(), "utf8")); } catch { return null; } }

ipcMain.handle("has-last-run", () => { const r = readLastRun(); return r ? { runId: r.runId, summary: r.summary, undone: !!r.undone } : null; });

ipcMain.handle("undo-last", async () => {
  const report = readLastRun();
  if (!report || report.undone) return { error: "Nothing to undo" };
  const r = await dialog.showMessageBox(mainWin, {
    type: "question", buttons: ["Cancel", "Undo"], defaultId: 0, cancelId: 0,
    message: "Undo the last run?",
    detail: `Deletes ${report.journal.created.length} file(s) created by that run and restores ${report.journal.restored.length} file(s) it replaced.`
  });
  if (r.response !== 1) return { cancelled: true };
  const res = P.undoRun(report);
  report.undone = true;
  try { fs.writeFileSync(lastRunFile(), JSON.stringify(report)); } catch {}
  return res;
});

ipcMain.handle("save-report", async () => {
  const report = readLastRun();
  if (!report) return { error: "No run to report on" };
  const r = await dialog.showSaveDialog(mainWin, { defaultPath: "PicChameleon-report.csv", filters: [{ name: "CSV", extensions: ["csv"] }, { name: "JSON", extensions: ["json"] }] });
  if (r.canceled) return { cancelled: true };
  fs.writeFileSync(r.filePath, r.filePath.endsWith(".json") ? JSON.stringify(report, null, 2) : P.reportToCsv(report));
  return { path: r.filePath };
});

// macOS: files dropped on the dock icon or opened via Finder
const pendingFiles = [];
app.on("open-file", (event, filePath) => {
  event.preventDefault();
  if (mainWin) mainWin.webContents.send("files-dropped", [filePath]);
  else pendingFiles.push(filePath);
});

function showSplash() {
  // License nag splash (RenameCheetah pattern). Only shown when unlicensed.
  const splash = new BrowserWindow({
    width: 320, height: 340, resizable: false, minimizable: false, maximizable: false, frame: false, icon: appIcon,
    webPreferences: { nodeIntegration: true, contextIsolation: false }
  });
  splash.loadFile("splash.html");
  splash.webContents.once("did-finish-load", () => {
    splash.webContents.send("icon-path", path.join(__dirname, "resources", "app_icon.png"));
    splash.webContents.send("app-version", VERSION);
  });
  const handler = () => { if (!splash.isDestroyed()) splash.close(); createWindow(); };
  ipcMain.once("splash-close", handler);
}

// Headless smoke test: load the window, check the UI built, run one pipeline over IPC, print JSON, quit.
async function smoke() {
  const win = createWindow();
  const t = setTimeout(() => { console.log(JSON.stringify({ smoke: "timeout" })); app.exit(2); }, 60000);
  win.webContents.on("console-message", (_e, _l, msg) => { if (msg.startsWith("SMOKE")) console.log(msg); });
  win.webContents.once("did-finish-load", async () => {
    try {
      const out = await win.webContents.executeJavaScript(`window.__smoke ? window.__smoke() : "no __smoke"`);
      console.log("SMOKE_RESULT " + JSON.stringify(out));
      clearTimeout(t);
      app.exit(out && out.ok ? 0 : 1);
    } catch (e) { console.log("SMOKE_ERROR " + e.message); app.exit(1); }
  });
}

app.whenReady().then(() => {
  if (SMOKE) return smoke();
  const { licenseKey, userName } = load();
  if (isValidLicense(licenseKey, userName)) createWindow();
  else showSplash();
});

app.on("window-all-closed", () => app.quit());
