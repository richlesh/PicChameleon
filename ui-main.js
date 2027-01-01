// Renderer part 2: profiles, pipeline cards, file list and table.

// ---------- Profiles ----------
function presets() {
  const mk = (name, steps) => ({ name, job: mergeJob({ steps }) });
  return [
    mk("Web optimise", { resize: { enabled: true, mode: "longest", longest: 1920 }, convert: { enabled: true, format: "webp", quality: 80 }, strip: { enabled: true } }),
    mk("Strip metadata only", { strip: { enabled: true } }),
    mk("Watermark photos", { watermarkText: { enabled: true } }),
    mk("OCR scans", { ocr: { enabled: true, txt: true, pdf: true } }),
  ];
}
function loadProfiles() {
  const s = load();
  profiles = (s.profiles && s.profiles.length ? s.profiles : presets()).map(p => ({ name: p.name, job: mergeJob(p.job) }));
  selIdx = Math.min(s.selectedProfile || 0, profiles.length - 1);
}
let saveTimer;
function saveProfiles() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { const s = load(); s.profiles = profiles; s.selectedProfile = selIdx; save(s); }, 400);
}
function jobChanged() { estimates.clear(); results.clear(); saveProfiles(); schedulePlan(); }

function renderProfiles() {
  const list = document.getElementById("scripts-list");
  list.innerHTML = "";
  profiles.forEach((p, i) => {
    const d = document.createElement("div");
    d.className = "script-item" + (i === selIdx ? " selected" : "");
    const span = document.createElement("span");
    span.className = "script-name"; span.textContent = p.name;
    d.appendChild(span);
    d.addEventListener("click", () => { selIdx = i; estimates.clear(); results.clear(); saveProfiles(); renderProfiles(); renderSteps(); schedulePlan(); });
    span.addEventListener("dblclick", () => {
      const inp = document.createElement("input");
      inp.className = "script-name-input"; inp.value = p.name;
      d.replaceChild(inp, span); inp.focus(); inp.select();
      inp.addEventListener("blur", () => { p.name = inp.value.trim() || p.name; saveProfiles(); renderProfiles(); });
      inp.addEventListener("keydown", e => { if (e.key === "Enter") inp.blur(); if (e.key === "Escape") { inp.value = p.name; inp.blur(); } });
    });
    list.appendChild(d);
  });
}
document.getElementById("add-profile").onclick = () => { profiles.push({ name: "New Profile", job: defaultJob() }); selIdx = profiles.length - 1; jobChanged(); renderProfiles(); renderSteps(); };
document.getElementById("dup-profile").onclick = () => { profiles.splice(selIdx + 1, 0, { name: profiles[selIdx].name + " copy", job: JSON.parse(JSON.stringify(job())) }); selIdx++; jobChanged(); renderProfiles(); renderSteps(); };
document.getElementById("del-profile").onclick = () => {
  if (profiles.length <= 1) return;
  profiles.splice(selIdx, 1); selIdx = Math.max(0, selIdx - 1); jobChanged(); renderProfiles(); renderSteps();
};

// ---------- Pipeline cards ----------
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) e.append(k);
  return e;
}

function buildField(def, obj, onChange) {
  if (def.hint) return el("div", { className: "hint", textContent: def.hint });
  const row = el("div", { className: "field-row" });
  const label = el("label", { textContent: def.l });
  row.append(label);
  const val = obj[def.k];
  const set = (v, rerender) => { obj[def.k] = v; onChange(rerender); };
  if (def.t === "select") {
    const s = el("select");
    for (const [v, t] of def.o) s.append(el("option", { value: v, textContent: t, selected: v === val }));
    if (def.disabledIf && def.disabledIf(job().output)) s.disabled = true;
    s.onchange = () => set(s.value, true);
    row.append(s);
  } else if (def.t === "number") {
    const i = el("input", { type: "number", value: val, min: def.min, max: def.max });
    i.oninput = () => { const n = parseFloat(i.value); if (!isNaN(n)) set(n, false); };
    row.append(i);
  } else if (def.t === "text") {
    const i = el("input", { type: "text", value: val ?? "", spellcheck: false });
    i.oninput = () => set(i.value, false);
    row.append(i);
  } else if (def.t === "color") {
    const i = el("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(val) ? val : "#ffffff" });
    i.oninput = () => set(i.value, false);
    row.append(i);
  } else if (def.t === "range") {
    const scale = def.scale || 1;
    const shown = Math.round(val / scale);
    const r = el("input", { type: "range", min: def.min, max: def.max, value: shown });
    const lab = el("span", { className: "val", textContent: shown });
    r.oninput = () => { lab.textContent = r.value; set(parseFloat(r.value) * scale, false); };
    row.append(r, lab);
  } else if (def.t === "check") {
    const c = el("input", { type: "checkbox", checked: !!val });
    c.onchange = () => {
      if (def.confirm && c.checked && !window.confirm("Replace the original files? Originals are moved to a .picchameleon-backup folder first so Undo can restore them.")) { c.checked = false; return; }
      set(c.checked, true);
    };
    row.append(el("label", { style: "min-width:0;display:flex;gap:6px;align-items:center;color:#e0e0e0" }, c, def.text || ""));
  } else if (def.t === "file" || def.t === "dir") {
    const i = el("input", { type: "text", value: val ?? "", spellcheck: false });
    i.oninput = () => set(i.value, false);
    const b = el("button", { textContent: "Browse…" });
    b.onclick = async () => {
      const p = await ipcRenderer.invoke(def.t === "file" ? "pick-watermark" : "pick-dir");
      if (p) { i.value = p; set(p, false); }
    };
    row.append(i, b);
  }
  return row;
}

function fillFields(box, defs, obj, onChange) {
  box.innerHTML = "";
  for (const d of defs) if (!d.show || d.show(obj)) box.append(buildField(d, obj, onChange));
}

function renderSteps() {
  const list = document.getElementById("steps-list");
  list.innerHTML = "";
  const j = job();
  for (const st of STEPS) {
    const s = j.steps[st.key];
    const locked = stepLocked(st.key), on = stepOn(j, st.key);
    const isCollapsed = collapsed[st.key] === undefined ? !on : collapsed[st.key];
    const card = el("div", { className: "step-card" + (on ? " enabled" : "") + (isCollapsed ? " collapsed" : "") });
    card.dataset.step = st.key;
    const cb = el("input", { type: "checkbox", checked: on, disabled: locked });
    cb.onclick = e => e.stopPropagation();
    cb.onchange = () => { s.enabled = cb.checked; collapsed[st.key] = !s.enabled; jobChanged(); renderSteps(); };
    const head = el("div", { className: "step-head" }, cb, st.title + (locked ? " 🔒 License key required" : ""), el("span", { className: "twirl", textContent: "▾" }));
    head.onclick = () => { card.classList.toggle("collapsed"); collapsed[st.key] = card.classList.contains("collapsed"); };
    const body = el("div", { className: "step-fields" });
    const rebuild = rerender => { jobChanged(); if (rerender) fillFields(body, st.fields, s, rebuild); };
    fillFields(body, st.fields, s, rebuild);
    if (locked) { body.style.opacity = "0.4"; body.style.pointerEvents = "none"; body.querySelectorAll("input, select, textarea, button").forEach(x => { x.tabIndex = -1; }); }
    card.append(head, body);
    list.append(card);
  }
  // Input card (always on): how vector/page files are rendered
  const inCard = el("div", { className: "step-card enabled", id: "input-card" });
  const inBody = el("div", { className: "step-fields" });
  const inRebuild = rerender => { jobChanged(); if (rerender) fillFields(inBody, INPUT, j.input, inRebuild); };
  fillFields(inBody, INPUT, j.input, inRebuild);
  inCard.append(el("div", { className: "step-head" }, "Input"), inBody);
  list.append(inCard);
  // Output card (always on)
  const o = j.output;
  const card = el("div", { className: "step-card enabled", id: "output-card" });
  const body = el("div", { className: "step-fields" });
  const rebuild = rerender => { jobChanged(); if (rerender) fillFields(body, OUTPUT, o, rebuild); };
  fillFields(body, OUTPUT, o, rebuild);
  card.append(el("div", { className: "step-head" }, "Output"), body);
  list.append(card);
}

// ---------- Files ----------
const fmtBytes = n => n == null ? "" : n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB";
const fmtDims = (w, h) => w && h ? `${w}×${h}` : "";
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function addPaths(paths) {
  const items = await ipcRenderer.invoke("expand-inputs", paths, job());
  const have = new Set(files.map(f => f.path));
  for (const it of items) if (!have.has(it.path)) { files.push(it); have.add(it.path); }
  schedulePlan();
}

let planTimer;
function schedulePlan() { clearTimeout(planTimer); planTimer = setTimeout(doPlan, 120); renderTable(); }
async function doPlan() {
  const seq = ++planSeq;
  if (!files.length) { plan = []; renderTable(); return; }
  const r = await ipcRenderer.invoke("plan-job", files, job());
  if (seq !== planSeq) return;
  plan = r.plan || [];
  renderTable();
  if (r.error) setStatus("Error: " + r.error);
}

function setStatus(t) { document.getElementById("status-text").textContent = t; }

function afterCell(r, est, p) {
  if (p && p.ocrOnly) {
    if (r && r.result === "ok" && r.ocr && !r.ocr.files.length) return { text: "no text found (nothing written)", cls: "skip" };
    if (r && r.result === "ok") return { text: `text only · ${fmtBytes(r.bytesOut)} · ${r.ocr ? r.ocr.chars : 0} chars`, cls: "" };
    if (!r || r.result !== "error" && r.result !== "skipped") return { text: "text only (no image)", cls: "" };
  }
  if (r && r.result === "ok") return { text: `${fmtDims(r.width, r.height)} · ${fmtBytes(r.bytesOut)} <span class="saved">${(100 - 100 * r.bytesOut / r.bytesIn).toFixed(0)}%</span>`, cls: "" };
  if (r && r.result === "error") return { text: esc(r.error), cls: "err" };
  if (r && r.result === "skipped") return { text: "skipped (exists)", cls: "skip" };
  if (est && est.bytesOut != null) return { text: `${fmtDims(est.width, est.height)} · ~${fmtBytes(est.bytesOut)}`, cls: "" };
  if (est && est.error) return { text: esc(est.error), cls: "err" };
  return { text: p ? fmtDims(p.afterWidth, p.afterHeight) : "", cls: "" };
}

function renderTable() {
  const tbody = document.getElementById("file-tbody");
  const settings = load();
  document.getElementById("right-panel").style.setProperty("--panel-hl", settings.fileHighlightColor || config.fileHighlightColor || "#2e7d32");
  const byPath = new Map(plan.map(p => [p.input, p]));
  const rows = files.map(f => ({ f, p: byPath.get(f.path) }));
  rows.sort((a, b) => (sortAsc ? 1 : -1) * path.basename(a.f.path).localeCompare(path.basename(b.f.path), undefined, { numeric: true }));
  tbody.innerHTML = rows.map(({ f, p }, i) => {
    const bg = i % 2 ? config.rowColorOdd || "#1a1a1a" : config.rowColorEven || "#000";
    const a = afterCell(results.get(f.path), estimates.get(f.path), p);
    let cls = a.cls, nn = p ? (p.outputs || [p.output]).map(o => path.basename(o)).join(", ") : "";
    if (p && p.status === "skip") { nn += " (skip: exists)"; cls = cls || "skip"; }
    if (p && p.status === "overwrite") nn += " (overwrites)";
    if (p && p.unreadable) { nn = "unreadable"; cls = "err"; }
    const sel = selected.has(f.path);
    return `<tr data-path="${esc(f.path)}" class="${sel ? "selected" : ""}" style="${sel ? "" : "background:" + bg}">
      <td title="${esc(f.path)}">${esc(path.basename(f.path))}</td>
      <td>${p ? `${fmtDims(p.beforeWidth, p.beforeHeight)} · ${fmtBytes(p.beforeBytes)}` : ""}</td>
      <td class="${p && p.output !== f.path ? "saved" : ""}" title="${p ? esc(p.output) : ""}">${esc(nn)}</td>
      <td class="${cls}">${a.text}</td></tr>`;
  }).join("");
  document.getElementById("run-btn").disabled = running || !files.length;
  document.getElementById("estimate-btn").disabled = running || !files.length;
  if (!running) {
    const tot = plan.reduce((acc, p) => acc + p.beforeBytes, 0);
    setStatus(files.length ? `${files.length} file${files.length > 1 ? "s" : ""} · ${fmtBytes(tot)}` : "Drop images or folders to begin");
  }
  ipcRenderer.invoke("update-selection", selected.size > 0);
}

document.getElementById("col-current").onclick = () => { sortAsc = !sortAsc; document.querySelector("#col-current .sort-arrow").textContent = sortAsc ? "▲" : "▼"; renderTable(); };
let lastClicked = null;
document.getElementById("file-tbody").addEventListener("click", e => {
  const tr = e.target.closest("tr"); if (!tr) return;
  const p = tr.dataset.path;
  if (e.shiftKey && lastClicked) {
    const order = [...document.querySelectorAll("#file-tbody tr")].map(r => r.dataset.path);
    const [a, b] = [order.indexOf(lastClicked), order.indexOf(p)].sort((x, y) => x - y);
    for (let i = a; i <= b; i++) selected.add(order[i]);
  } else if (e.metaKey || e.ctrlKey) { selected.has(p) ? selected.delete(p) : selected.add(p); }
  else { selected = new Set([p]); }
  lastClicked = p; renderTable();
});
document.getElementById("file-tbody").addEventListener("contextmenu", e => {
  const tr = e.target.closest("tr");
  if (tr && !selected.has(tr.dataset.path)) { selected = new Set([tr.dataset.path]); renderTable(); }
});
document.addEventListener("keydown", e => {
  if ((e.key === "Backspace" || e.key === "Delete") && selected.size && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) removeSelected();
});
function removeSelected() { files = files.filter(f => !selected.has(f.path)); selected.clear(); schedulePlan(); }
