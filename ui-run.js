// Renderer part 3: menu events, drag and drop, run/estimate/undo/report, dividers, init, smoke hook.

ipcRenderer.on("menu-add-files", async () => addPaths(await ipcRenderer.invoke("pick-files")));
ipcRenderer.on("menu-add-folder", async () => addPaths(await ipcRenderer.invoke("pick-folder")));
ipcRenderer.on("menu-clear-files", () => { files = []; selected.clear(); estimates.clear(); results.clear(); schedulePlan(); });
ipcRenderer.on("menu-remove-file", removeSelected);
ipcRenderer.on("files-dropped", (_e, paths) => addPaths(paths));
ipcRenderer.on("settings-updated", () => { renderTable(); renderSteps(); schedulePlan(); });
ipcRenderer.on("menu-run", () => runNow());
ipcRenderer.on("menu-undo", () => undoNow());
ipcRenderer.on("menu-report", () => reportNow());

// Drag and drop (files and folders)
const dropZone = document.getElementById("file-drop-zone");
const overlay = document.getElementById("drop-overlay");
document.addEventListener("dragover", e => e.preventDefault());
document.addEventListener("drop", e => e.preventDefault());
dropZone.addEventListener("dragover", e => { e.preventDefault(); if (e.dataTransfer.types.includes("Files")) overlay.classList.add("visible"); });
dropZone.addEventListener("dragleave", e => { if (!dropZone.contains(e.relatedTarget)) overlay.classList.remove("visible"); });
dropZone.addEventListener("drop", e => {
  e.preventDefault(); e.stopPropagation(); overlay.classList.remove("visible");
  const paths = [...(e.dataTransfer?.files || [])].map(f => webUtils.getPathForFile(f)).filter(Boolean);
  if (!paths.length) return;
  const clearOnDrop = !!load().clearOnDrop;
  if (e.shiftKey ? !clearOnDrop : clearOnDrop) { files = []; selected.clear(); }
  addPaths(paths);
  ipcRenderer.invoke("focus-window");
});
dropZone.addEventListener("contextmenu", e => { e.preventDefault(); ipcRenderer.invoke("show-file-context-menu", selected.size > 0); });

// ---------- Run / estimate / undo / report ----------
const progress = document.getElementById("progress");
function setRunning(on) {
  running = on;
  progress.classList.toggle("visible", on);
  document.getElementById("cancel-btn").style.display = on ? "" : "none";
  document.getElementById("run-btn").style.display = on ? "none" : "";
  renderTable();
}
async function refreshUndo() {
  const r = await ipcRenderer.invoke("has-last-run");
  document.getElementById("undo-btn").disabled = !r || r.undone;
  document.getElementById("report-btn").disabled = !r;
}
function startable() {
  const j = job();
  if (!Object.keys(j.steps).some(k => stepOn(j, k))) { setStatus("Tick at least one operation in the pipeline"); return false; }
  if (stepOn(j, "watermarkImage") && !j.steps.watermarkImage.path) { setStatus("Choose a watermark image"); return false; }
  return true;
}
async function runNow() {
  if (running || !files.length || !startable()) return;
  setRunning(true); results.clear(); progress.value = 0;
  const r = await ipcRenderer.invoke("run-job", files, job());
  setRunning(false);
  if (r.cancelled) return;
  if (r.error) return setStatus("Error: " + r.error);
  const s = r.report.summary;
  for (const it of r.report.items) results.set(it.input, it);
  renderTable();
  setStatus(`${r.report.cancelled ? "Cancelled: " : "Done: "}${s.processed} processed, ${s.skipped} skipped, ${s.errors} errors · ${fmtBytes(s.bytesIn)} → ${fmtBytes(s.bytesOut)}`);
  refreshUndo();
}
ipcRenderer.on("job-progress", (_e, p) => {
  progress.max = p.total; progress.value = p.done;
  results.set(p.current, p.result);
  setStatus(`${p.done} / ${p.total} · ${path.basename(p.current)}`);
  if (p.done % 5 === 0 || p.done === p.total) renderTable();
});
document.getElementById("run-btn").onclick = runNow;
document.getElementById("cancel-btn").onclick = () => ipcRenderer.invoke("cancel-job");
document.getElementById("estimate-btn").onclick = async () => {
  if (running || !plan.length) return;
  running = true; progress.classList.add("visible"); progress.max = plan.length; progress.value = 0;
  estimates.clear();
  for (let i = 0; i < plan.length; i++) {
    estimates.set(plan[i].input, await ipcRenderer.invoke("estimate", plan[i], job()));
    progress.value = i + 1; setStatus(`Estimating ${i + 1} / ${plan.length}`);
    if (i % 5 === 0) renderTable();
  }
  running = false; progress.classList.remove("visible");
  const tot = plan.reduce((a, p) => a + p.beforeBytes, 0), out = [...estimates.values()].reduce((a, e) => a + (e.bytesOut || 0), 0);
  renderTable();
  setStatus(`Estimated ${fmtBytes(tot)} → ${fmtBytes(out)}`);
};
async function undoNow() {
  const r = await ipcRenderer.invoke("undo-last");
  if (r.cancelled) return;
  if (r.error) return setStatus(r.error);
  results.clear(); renderTable();
  setStatus(`Undone: ${r.removed} removed, ${r.restored} restored${r.errors.length ? ", " + r.errors.length + " errors" : ""}`);
  refreshUndo();
}
async function reportNow() {
  const r = await ipcRenderer.invoke("save-report");
  if (r.path) setStatus("Report saved: " + r.path); else if (r.error) setStatus(r.error);
}
document.getElementById("undo-btn").onclick = undoNow;
document.getElementById("report-btn").onclick = reportNow;

// ---------- Dividers (same as RenameCheetah) ----------
function saveDividerPositions() {
  const s = load();
  s.panelWidths = { left: document.getElementById("left-panel").getBoundingClientRect().width, middle: document.getElementById("middle-panel").getBoundingClientRect().width };
  save(s);
}
function initDivider(id, panel) {
  const d = document.getElementById(id);
  d.addEventListener("mousedown", e => {
    e.preventDefault();
    const x0 = e.clientX, w0 = panel.getBoundingClientRect().width;
    d.classList.add("active");
    const move = ev => { panel.style.width = Math.max(120, w0 + ev.clientX - x0) + "px"; };
    const up = () => { d.classList.remove("active"); document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); saveDividerPositions(); };
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  });
}
initDivider("divider-left", document.getElementById("left-panel"));
initDivider("divider-right", document.getElementById("middle-panel"));

// ---------- Init ----------
(function init() {
  const s = load();
  if (s.panelWidths) {
    document.getElementById("left-panel").style.width = s.panelWidths.left + "px";
    document.getElementById("middle-panel").style.width = s.panelWidths.middle + "px";
  }
  document.getElementById("left-panel").style.setProperty("--panel-hl", s.profileHighlightColor || config.profileHighlightColor || "#2e7d32");
  document.getElementById("middle-panel").style.setProperty("--panel-hl", s.stepHighlightColor || config.stepHighlightColor || "#2e7d32");
  loadProfiles(); renderProfiles(); renderSteps(); renderTable(); refreshUndo();
})();

// Headless smoke test hook (used only when main.js runs with PICCHAMELEON_SMOKE=1)
window.__smoke = async () => {
  const out = { ok: false, profiles: profiles.length, cards: document.querySelectorAll(".step-card").length }; // 6 steps + input + output
  const dir = process.env.PICCHAMELEON_SMOKE_DIR;
  if (dir) {
    job().steps.resize.enabled = true; job().steps.resize.longest = 200;
    job().steps.convert.enabled = true; job().steps.convert.format = "webp";
    job().output.subfolder = "smoke-out";
    await addPaths([dir]); await new Promise(r => setTimeout(r, 600));
    out.rows = document.querySelectorAll("#file-tbody tr").length;
    const r = await ipcRenderer.invoke("run-job", files, job());
    out.summary = r.report && r.report.summary;
    out.ok = out.cards === 8 && out.rows > 0 && !!out.summary && out.summary.errors === 0 && out.summary.processed === out.rows;
  } else out.ok = out.cards === 8;
  return out;
};
