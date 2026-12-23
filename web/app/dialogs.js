// Dialogs: add fixtures, fixture profiles, DMX channels, CSV import, shows
// and help.  Cues, settings and the one-light dialogs live in their own
// files and are re-exported here, so `./dialogs.js` still has them all.
import { get, post, token } from "./api.js";
import { openNewShow, startTour } from "./welcome.js";
import { state, patch, selected } from "./store.js";
import { run } from "./actions.js";
import { h, modal, toast, confirmBox, promptBox, closeTopModal } from "./ui.js";
import { openAddDialog } from "./addlights.js";
import { shortcutsOn } from "./shortcuts.js";

export { openAddDialog };
export { openCueDialog, openCueList } from "./cuedialogs.js";
export { openSettings, openSettingsAt } from "./settings.js";
export { openMotionCalibration, requestFixture, openManualFixture, openFixtureBuilder, openLightTest } from "./lightdialogs.js";

// ========================================================== channels
export async function openChannels(heads) {
  const d = await get("/api/console/channels?heads=" + heads.join(",")).catch((e) => ({ error: e.message }));
  if (d.error) { toast(d.error, "bad"); return; }
  const body = h("div", ...(d.heads || []).map((hd) => h("div", { style: { marginBottom: "18px" } },
    h("h3", `#${hd.head_no} ${hd.name} · U${hd.universe}.${hd.address} · ${hd.mode}`),
    h("table.chan-table",
      h("thead", h("tr", h("th", "Ch"), h("th", "DMX"), h("th", "Label"), h("th", "Role"), h("th", "Value"))),
      h("tbody", ...(hd.channels || []).map((c) => h("tr",
        h("td.mono", c.n), h("td.mono", `${hd.universe}.${c.abs}`), h("td", c.label),
        h("td" + (c.role === "raw" ? ".raw" : ""), c.role), h("td.mono", c.value))))))));
  modal({ title: "DMX channels", body, wide: true, foot: [h("span.muted.small.grow", d.summary || "")] });
}

// =================================================== fixture profile
export async function openProfileEditor(hd) {
  const found = await get("/api/fixtures?q=" + encodeURIComponent(`${hd.manufacturer} ${hd.model}`)).catch(() => ({}));
  const item = (found.results || []).find((r) => r.manufacturer === hd.manufacturer && r.model === hd.model);
  if (!item) { toast("This fixture's profile is not in the library (a generic stand-in)", "bad"); return; }
  const prof = await get("/api/fixtures/profile?id=" + item.id).catch((e) => ({ error: e.message }));
  if (prof.error) { toast(prof.error, "bad"); return; }
  const m = (prof.modes || []).find((x) => x.name === hd.mode) || (prof.modes || [])[0];
  if (!m) return;
  const rows = m.channels.map((label, i) => {
    const role = m.roles[i] || {};
    const input = h("input", { type: "text", value: label, style: { width: "100%" } });
    input.addEventListener("change", async () => {
      const d = await post("/api/fixtures/channel", { mode_id: m.id, channel: i + 1, label: input.value }).catch((e) => ({ error: e.message }));
      if (d.error) toast(d.error, "bad"); else toast(`Channel ${i + 1} is now ${d.role || input.value}`, "ok");
    });
    return h("tr", h("td.mono", i + 1), h("td", input),
      h("td" + (role.controllable ? "" : ".raw"), role.role || ""),
      h("td.mono", role.min ?? ""), h("td.mono", role.max ?? ""));
  });
  modal({
    title: `${prof.manufacturer} ${prof.model} · ${m.name}`, wide: true,
    body: h("div",
      h("p.muted.small", "Rename a channel to give it a control - e.g. call a channel “Zoom” and the programmer can drive it. Roles shown in amber have no control yet."),
      h("table.chan-table", h("thead", h("tr", h("th", "Ch"), h("th", "Label"), h("th", "Role"), h("th", "Min"), h("th", "Max"))), h("tbody", ...rows))),
  });
}

// ================================================================ CSV
export function openCsvImport() {
  const ta = h("textarea", { rows: 10, placeholder: "head,name,manufacturer,model,mode,universe,address\n1,Spot 1,Chauvet,Rogue R2 Spot,16ch,1,1", spellcheck: "false" });
  const file = h("input", { type: "file", accept: ".csv,text/csv" });
  file.addEventListener("change", async () => { if (file.files[0]) ta.value = await file.files[0].text(); });
  const close = modal({
    title: "Import patch from CSV", wide: true,
    body: h("div", h("p.muted.small", "Replaces the patch with the rows below (Undo takes it back). Columns follow the exported patch sheet."), file, h("div", { style: { height: "8px" } }), ta),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("button.btn.primary", {
      onclick: async () => {
        const d = await post("/api/console/patch", { action: "from_csv", csv: ta.value }).catch((e) => ({ error: e.message }));
        const r = d.result || {};
        if (d.error || !r.ok) toast(d.error || r.error || "import failed", "bad");
        else { toast(r.summary || "Patch imported", "ok"); close(); }
      },
    }, "Import")],
  });
}


// ================================================================ shows
export async function openShowMenu(anchor, menuFn) {
  const shows = (state.snap && state.snap.shows) || [];
  const current = (state.snap && state.snap.show_file) || "";
  menuFn(anchor, [
    { label: "New show…", hint: "a template (club, wedding, band, theatre, corporate) or empty", run: openNewShow },
    { label: "Save", run: () => saveShow(current) },
    { label: "Save as…", run: () => saveShow("") },
    { label: "Save everything to a file…", hint: "to move it to another computer: the show, its fixtures, per-light settings and files", run: saveEverything },
    { label: "Open everything from a file…", hint: "a .haze file (or an older .jarvis one) from another computer", run: openEverything },
    { label: "Paperwork…", hint: "light plot, patch sheet, rigging - print / PDF", run: () => window.open("/plot.html", "_blank") },
    { label: "Import MVR plot…", hint: "Vectorworks, Capture, grandMA3: lights patched and placed", run: importMvr },
    { label: "Export as MVR", hint: "the patch and the rigging, for other programs", run: exportMvr },
    { label: "Open a QLC+ show…", hint: "a .qxw file: its lights, scenes and chasers come in as cue lists", run: importQlc },
    "-",
    ...shows.slice(0, 8).map((name) => ({
      label: "Open " + name + (name === current ? "  (open)" : ""),
      run: () => openShowFile(name),
    })),
    shows.length ? { label: `All shows… (${shows.length})`, hint: "find, open, rename, copy, delete", run: openShowFiles }
      : { label: "No saved shows yet", disabled: true, run() {} },
    "-",
    { label: "Check the show…", hint: "before doors", run: openShowCheck },
    current ? { label: "Earlier versions…", run: () => openVersions(current) } : null,
    current ? { label: "Export (download)", run: () => exportShow(current) } : null,
    "-",
    { label: "Restore from backup…", hint: "a show from the USB stick / cloud folder", run: openBackupRestore },
    { label: "Backup settings…", hint: "where every saved show is copied", run: () => import("./settings.js").then((m) => m.openSettingsAt("backup")) },
  ]);
}

// Shows copied off this computer (Settings -> Backup): pick one to bring back.
export async function openBackupRestore() {
  const r = await run("backup_shows", {}, { silentError: true });
  if (!r.ok) return;
  if (!r.on) {
    if (await confirmBox("No backup folder yet", "Choose where every saved show is copied - a OneDrive or Dropbox folder, or a USB stick - in Settings -> Backup.", { ok: "Open Settings" })) {
      import("./settings.js").then((m) => m.openSettingsAt("backup"));
    }
    return;
  }
  const when = (x) => (x.saved ? new Date(x.saved).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");
  let close = null;
  const body = h("div",
    h("p.muted.small", `From ${r.where}. Restoring opens the show; a show of the same name on this computer is kept as an earlier version first.`),
    r.shows.length ? h("div.show-files", ...r.shows.map((x) => h("div.show-file",
      h("div.sf-name", h("b", x.name), h("small.muted", `${when(x)}${x.versions ? ` · ${x.versions} earlier version${x.versions > 1 ? "s" : ""}` : ""}`)),
      h("div.sf-acts", h("button.btn.small.primary", { onclick: async () => {
        if (!(await confirmBox("Restore show", `Restore “${x.name}” from the backup and open it?`, { ok: "Restore" }))) return;
        const res = await run("backup_restore", { name: x.name }, { toast: true });
        if (res.ok && close) close();
      } }, "Restore")))))
      : h("p.muted", "The backup folder has no shows yet - they appear after the next save."));
  close = modal({ title: "Restore from backup", wide: true, body });
}

async function openShowFile(name) {
  if (!(await confirmBox("Open show", `Open “${name}”? The current patch, cues and palettes are replaced (the autosave keeps what you had until the next change).`, { ok: "Open" }))) return false;
  const d = await post("/api/console/load", { name }).catch((e) => ({ error: e.message }));
  const r = d.result || {};
  if (d.error || !r.ok) { toast(d.error || r.error, "bad"); return false; }
  toast(r.summary || "Opened", "ok");
  return true;
}

// Every saved show (the menu shows the latest 8): find, open, rename, copy,
// delete.  Deleting keeps the file in the shows folder's .bin.
export async function openShowFiles() {
  const search = h("input", { type: "search", placeholder: "Find a show…", "aria-label": "Find a show", style: { width: "100%" } });
  const list = h("div.show-files");
  let rows = [];
  const when = (t) => new Date(t * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const kb = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
  async function load() {
    const r = await run("show_files", {}, { silentError: true });
    rows = r.shows || [];
    paint();
  }
  function paint() {
    const q = search.value.trim().toLowerCase();
    const shown = rows.filter((x) => !q || x.name.toLowerCase().includes(q));
    list.replaceChildren(...(shown.length ? shown.map((x) => h("div.show-file" + (x.open ? ".open" : ""),
      h("div.sf-name", h("b", x.name), x.open ? h("span.chip.on", "open") : null,
        h("small.muted", `${when(x.saved)} · ${kb(x.bytes)}${x.versions ? ` · ${x.versions} earlier version${x.versions > 1 ? "s" : ""}` : ""}`)),
      h("div.sf-acts",
        h("button.btn.small.primary", { disabled: x.open, onclick: async () => { if (await openShowFile(x.name)) close(); } }, "Open"),
        h("button.btn.small", { onclick: async () => {
          const nn = await promptBox("Rename show", "New name", x.name, { ok: "Rename" });
          if (nn && nn !== x.name) { const r = await run("show_rename", { name: x.name, new: nn }, { toast: true }); if (r.ok) load(); }
        } }, "Rename"),
        h("button.btn.small", { onclick: async () => {
          const nn = await promptBox("Copy show", "Name of the copy", `${x.name} copy`.slice(0, 40), { ok: "Copy" });
          if (nn) { const r = await run("show_copy", { name: x.name, new: nn }, { toast: true }); if (r.ok) load(); }
        } }, "Copy"),
        h("button.btn.small.danger", { disabled: x.open, title: x.open ? "Open another show first" : "Moves it to the shows folder's .bin", onclick: async () => {
          if (await confirmBox("Delete show", `Delete “${x.name}”? It goes to the shows folder's .bin, where it can still be found.`, { ok: "Delete", danger: true })) {
            const r = await run("show_delete", { name: x.name }, { toast: true }); if (r.ok) load();
          }
        } }, "Delete"))))
      : [h("p.muted", rows.length ? "No show matches." : "No saved shows yet - Save as… keeps the one you're working on.")]));
  }
  search.addEventListener("input", paint);
  const close = modal({ title: "Shows", wide: true, body: h("div", search, list),
    foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Close")] });
  load();
}

// Before doors: what would bite during the show, each with what to press.
// Check the show: one place before doors.  Before doors: what to put right
// first (the output, a show never saved, no lights, clashing addresses, no
// cue to play...).  In the show: what is wrong inside it (cues pointing at
// lights no longer there, profiles that were guessed, lights piled in one
// spot, output that can't reach the rig).  Each with the button that puts it
// right.  The Show menu, Set up, the command line and the Copilot's Check
// the show tab all show it; `done` closes whatever it sits in.
const CHECK_ICON = { ok: "✓", info: "i", warn: "!", bad: "✕" };
const DOCTOR_LEVEL = { ok: "ok", info: "info", warn: "warn", error: "bad" };
export async function renderShowCheck(box, done = () => {}) {
  box.classList.add("ready");
  box.replaceChildren(h("p.muted", "Checking…"));
  const [r, d] = await Promise.all([run("ready_check", {}), get("/api/console/doctor").catch(() => null)]);
  if (!r.ok) { box.replaceChildren(h("p.muted", r.error || "The desk didn't answer.")); return; }
  const again = () => renderShowCheck(box, done);
  // each fix as a button that goes straight there
  const head = (n) => (state.snap && state.snap.patch || []).find((x) => x.head_no === n);
  const DO = {
    add: ["Add lights…", () => openAddDialog()],
    dmx_map: ["Show the clashes", () => import("./fixtures.js").then((m) => m.openDmxMap())],
    profile: ["Edit the profile…", (i) => head(i.head) && openProfileEditor(head(i.head))],
    cue_list: ["Open the cue list", () => import("./cuedialogs.js").then((m) => m.openCueList(1))],
    record: ["Record a cue…", () => import("./cuedialogs.js").then((m) => m.openCueDialog())],
    change_type: ["The light's menu…", (i) => import("./fixtures.js").then((m) => m.rowMenu({ getBoundingClientRect: () => ({ left: innerWidth / 2 - 120, top: innerHeight / 3, bottom: innerHeight / 3 }) }, i.head))],
    light_test: ["Test the light…", (i) => head(i.head) && import("./lightdialogs.js").then((m) => m.openLightTest(head(i.head)))],
    floor_safe: ["Turn it on", () => run("floor_safe", { movement: true }, { toast: true })],
    output: ["Output settings…", () => import("./settings.js").then((m) => m.openSettingsAt("output"))],
    save: ["Save the show…", () => saveShow()],
  };
  const fixBtn = (i) => {
    // a one-tap fix the desk worked out (take the button off, disarm...)
    if (i.act) return h("button.btn.small", { title: "Put it right", onclick: async () => {
      const res = await run(i.act.action, i.act.params || {}, { toast: true });
      if (res.ok) again();
    } }, "Fix");
    const fix = i.do && DO[i.do];
    if (!fix) return i.fix ? h("small.muted", "→ " + i.fix) : null;
    return h("button.btn.small", { title: i.fix, onclick: () => { if (i.do !== "floor_safe") done(); fix[1](i); } }, fix[0]);
  };
  const row = (level, text, detail, btn) => h("div.ready-row." + level, h("span.ready-ic", CHECK_ICON[level] || "·"),
    h("div.ready-text", h("div", text), detail ? h("p.ready-detail", detail) : null, btn));
  // (what Before doors already says - no lights, no cues, blind... - isn't said twice)
  const said = new Set((r.items || []).map((i) => i.do).filter(Boolean));
  const found = ((d && d.findings) || []).filter((f) => !(f.also && said.has(f.also)));
  const worst = [r.worst, ...found.map((f) => DOCTOR_LEVEL[f.level])].includes("bad") ? "bad"
    : [r.worst, ...found.map((f) => DOCTOR_LEVEL[f.level])].includes("warn") ? "warn" : r.worst;
  const ready = worst !== "bad" && worst !== "warn";
  box.replaceChildren(
    h("p.ready-head." + worst, ready ? "Ready for doors." : worst === "bad" ? "Fix these before the show." : "Worth a look before the show."),
    h("h3.check-h", "Before doors"),
    ...r.items.map((i) => row(i.level, i.text, "", fixBtn(i))),
    h("h3.check-h", "In the show"),
    ...(!d ? [h("p.muted.small", "The deeper check didn't answer - Check again.")]
      : found.length ? found.map((f) => row(DOCTOR_LEVEL[f.level] || "info", h("b", f.title), f.detail,
        f.fix ? h("button.btn.small", { onclick: () => run(f.fix.action, f.fix.params || {}, { toast: true }).then(again) }, f.fix.label || "Fix it") : null))
        : [h("p.muted.small", "Nothing else: the addresses, the cues and the output line up.")]));
}

export async function openShowCheck() {
  const box = h("div.ready");
  const close = modal({ title: "Check the show", body: box, foot: [h("span.grow"), h("button.btn", { onclick: () => renderShowCheck(box, () => close()) }, "Check again")] });
  await renderShowCheck(box, () => close());
}
// (its old name: Ready?)
export const openReadyCheck = openShowCheck;

async function openVersions(name) {
  const r = await run("show_versions", { name });
  if (!r.ok) return;
  let close = null;
  const when = (v) => (v.saved ? new Date(v.saved).toLocaleString() : v.id);
  const body = h("div",
    h("p.muted.small", "Every save that changed the show keeps the one before (the last 20). Opening one keeps the current show as a version too."),
    r.versions.length ? h("div.ver-list", ...r.versions.map((v) => h("div.ver-row",
      h("span", when(v)), h("small.muted", `${Math.max(1, Math.round(v.bytes / 1024))} KB`),
      h("button.btn.small", { onclick: async () => {
        if (!(await confirmBox("Open this version", `Open the version saved ${when(v)}? The show as it is now is kept as a version.`, { ok: "Open" }))) return;
        const res = await run("restore_version", { name, id: v.id }, { toast: true });
        if (res.ok && close) close();
      } }, "Open"))))
      : h("p.muted", "No earlier versions yet: they appear after the next save that changes something."));
  close = modal({ title: `Versions of “${name}”`, body });
}

// MVR: a plot from Vectorworks, Capture, grandMA3, Depence... comes in
// with every light patched (its own GDTF, mode and address) and placed;
// lights hung in a row get a truss.  One Undo takes it all back.
export function importMvr() {
  const pick = h("input", { type: "file", accept: ".mvr", hidden: true });
  document.body.append(pick);
  pick.addEventListener("change", async () => {
    const file = pick.files && pick.files[0];
    pick.remove();
    if (!file) return;
    const patched = ((state.snap && state.snap.patch) || []).length;
    let replace = false;
    if (patched) {
      const choice = await new Promise((done) => {
        const close = modal({
          title: `Import ${file.name}`,
          body: h("p", `There are ${patched} light(s) in this show already. Add the plot to them, or start over from the plot (the lights and the trusses go, the room is sized to the plot)? One Undo takes either back.`),
          foot: [h("button.btn", { onclick: () => { close(); done(null); } }, "Cancel"), h("span.grow"),
            h("button.btn", { onclick: () => { close(); done("add"); } }, "Add to this show"),
            h("button.btn.primary", { onclick: () => { close(); done("new"); } }, "Start from the plot")],
        });
      });
      if (!choice) return;
      replace = choice === "new";
    }
    toast(`Reading ${file.name}…`, "", 2000);
    const t = token();
    const r = await fetch(`/api/mvr/import${replace ? "?replace=1" : ""}`, {
      method: "POST", body: file,
      headers: { "Content-Type": "application/x-haze-upload", ...(t ? { "X-Haze-Token": t } : {}) },
    });
    const d = await r.json().catch(() => ({ error: `import failed (${r.status})` }));
    if (!d.ok) { toast(d.error || "Nothing could be imported", "bad"); if (!(d.problems || []).length) return; }
    const list = (title, items) => (items && items.length ? h("div", h("b", title), h("ul.small", ...items.map((x) => h("li", x)))) : null);
    modal({
      title: d.ok ? "MVR imported" : "MVR not imported",
      body: h("div",
        h("p", d.summary || d.error || ""),
        d.ok ? h("p.muted.small", "Each light has its own GDTF (with its 3D body when the file has one), its mode and its address from the plot. Undo takes the whole import back.") : null,
        list("Changed on the way", d.notes), list("Not imported", d.problems)),
    });
  });
  pick.click();
}

// A QLC+ show (.qxw): the lights, every scene as a cue, each chaser as its
// own cue list that steps by itself.  The engine does the reading.
export function importQlc() {
  const pick = h("input", { type: "file", accept: ".qxw,.xml", hidden: true });
  document.body.append(pick);
  pick.addEventListener("change", async () => {
    const file = pick.files && pick.files[0];
    pick.remove();
    if (!file) return;
    const patched = ((state.snap && state.snap.patch) || []).length;
    let replace = false;
    if (patched) {
      const choice = await new Promise((done) => {
        const close = modal({
          title: `Open ${file.name}`,
          body: h("div",
            h("p", `There are ${patched} light(s) in this show already.`),
            h("p.muted.small", "Add to this show: the QLC+ lights join yours (a QLC+ light at the same address as one of yours is taken to be that light) and its cue lists go on free faders. Start over: your lights and cue lists go, the QLC+ show takes their place. One Undo takes either back.")),
          foot: [h("button.btn", { onclick: () => { close(); done(null); } }, "Cancel"), h("span.grow"),
            h("button.btn", { onclick: () => { close(); done("add"); } }, "Add to this show"),
            h("button.btn.primary", { onclick: () => { close(); done("new"); } }, "Start over")],
        });
      });
      if (!choice) return;
      replace = choice === "new";
    }
    const xml = await file.text();
    const r = await run("import_qlc", { xml, replace });
    if (!r.ok) return;
    const lists = r.lists || [];
    const notes = r.notes || [];
    modal({
      title: "QLC+ show opened",
      body: h("div",
        h("p", (r.summary || "").replace(/^from QLC\+: /, "From QLC+: ") + "."),
        lists.length ? h("div", h("b", "Cue lists"), h("ul.small", ...lists.map((x) => h("li", `${x.playback}: ${x.name} (${x.cues} cue${x.cues === 1 ? "" : "s"})`)))) : null,
        notes.length ? h("div", h("b", "Good to know"), h("ul.small", ...notes.map((x) => h("li", x)))) : null,
        h("p.muted.small", "QLC+ keeps no positions, so the lights stand in a row on a truss: drag them where they hang in Set up. Chasers step by themselves, with the QLC+ step times. Undo takes the whole import back.")),
    });
  });
  pick.click();
}

async function exportMvr() {
  const t = token();
  const r = await fetch("/api/mvr/export", { headers: t ? { "X-Haze-Token": t } : {} });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    toast(d.error || `export failed (${r.status})`, "bad");
    return;
  }
  const name = (/filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "") || [0, "show.mvr"])[1];
  const url = URL.createObjectURL(await r.blob());
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportShow(name) {
  const r = await run("show_export", { name });
  if (!r.ok) return;
  const url = URL.createObjectURL(new Blob([r.text], { type: "application/json" }));
  const a = h("a", { href: url, download: r.filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function saveShow(name) {
  let n = name;
  if (!n) n = await promptBox("Save show", "Show name (letters, digits, dash, underscore)", "", { ok: "Save" });
  if (!n) return null;
  const d = await post("/api/console/save", { name: n }).catch((e) => ({ error: e.message }));
  const r = d.result || {};
  if (d.error || !r.ok) { toast(d.error || r.error, "bad"); return null; }
  toast(r.summary || "Saved", "ok");
  return r.file || n;
}

// Show menu -> Save everything to a file: the show saved, then it with its
// fixtures, per-light settings and files as one .haze file, where the
// operator picks (the desktop app asks; a browser that can, asks too)
async function saveEverything() {
  const name = await saveShow((state.snap && state.snap.show_file) || "");
  if (!name) return;
  const t = token();
  const r = await fetch("/api/console/pack?show=" + encodeURIComponent(name), { headers: t ? { "X-Haze-Token": t } : {} });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    toast(d.error || `could not make the file (${r.status})`, "bad");
    return;
  }
  const file = (/filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "") || [0, `${name}.haze`])[1];
  const bytes = new Uint8Array(await r.arrayBuffer());
  try {
    if (window.hazeDesk && window.hazeDesk.saveAs) {
      const where = await window.hazeDesk.saveAs(file, bytes);
      if (where) toast(`Saved everything to ${where}`, "ok", 8000);
      return;
    }
    if (window.showSaveFilePicker) {
      const fh = await window.showSaveFilePicker({ suggestedName: file,
        types: [{ description: "Haze show (everything)", accept: { "application/zip": [".haze"] } }] });
      const w = await fh.createWritable();
      await w.write(bytes);
      await w.close();
      toast(`Saved everything to ${fh.name}`, "ok", 8000);
      return;
    }
  } catch (e) {
    if (e && e.name === "AbortError") return;             // the Save box was cancelled
    if (window.hazeDesk && window.hazeDesk.saveAs) { toast(`Not saved: ${e.message || e}`, "bad"); return; }
    // the browser wouldn't show its Save box (too long after the click, a
    // policy...): into Downloads instead, below
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const a = h("a", { href: url, download: file });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`${file} is in your Downloads`, "ok", 8000);
}

// Show menu -> Open everything from a file: a .haze file from another
// computer - its fixtures, settings and files come in, the show opens
async function openEverything() {
  const pick = h("input", { type: "file", accept: ".haze,.jarvis,.zip", style: { display: "none" } });
  document.body.append(pick);
  pick.addEventListener("change", async () => {
    const file = pick.files && pick.files[0];
    pick.remove();
    if (!file) return;
    const ok = await confirmBox("Open everything from a file",
      `Open ${file.name}? Its show replaces the one on the desk now (save that first if you want to keep it). `
      + "Its fixtures and per-light settings are added to this computer.", { ok: "Open it" });
    if (!ok) return;
    toast(`Reading ${file.name}…`, "", 2000);
    const t = token();
    const r = await fetch("/api/console/unpack", {
      method: "POST", body: file,
      headers: { "Content-Type": "application/x-haze-upload", ...(t ? { "X-Haze-Token": t } : {}) },
    });
    const d = await r.json().catch(() => ({ error: `could not open it (${r.status})` }));
    if (!d.ok) { toast(d.error || "could not open it", "bad", 8000); return; }
    toast(d.summary || "Opened", "ok", 8000);
  });
  pick.click();
}

// ================================================================== help
// Help: three tabs - getting started, the keys (grouped), the command line
const KEY_GROUPS = [
  ["Playing the show", [["Space", "GO on the focused playback"], ["B", "back one cue"], ["X", "blackout"], ["Shift+X", "lights back after a blackout"],
    ["T", "tap the tempo"], ["Shift+T", "this is beat 1"], ["Your keys", "a playback's own GO key (⋯ → Keys and MIDI)"]]],
  ["Program", [["R", "record a cue"], ["Shift+click Record here", "record at once, no questions"], ["O", "update the cue that is on (merge)"], ["Shift+O", "replace the cue that is on"],
    ["I / D", "insert a cue after / delete the current one"], ["C", "clear the programmer"], ["L", "locate (open white, centred)"], ["↑ ↓", "intensity ±5 (Shift: ±1)"]]],
  ["Selecting", [["A / Shift+A", "select all / none"], ["G", "make a group of the selection"], ["H / Shift+H", "highlight / solo the selection"],
    ["[ / ]", "previous / next light, one at a time"], ["{ or }", "all of them again"], ["F", "frame the selection in the 3D"], ["0 … 9", "start a command: 1 THRU 4 @ 70 (Enter runs it)"]]],
  ["The desk", [["/ or Ctrl+K", "the command bar"], ["Ctrl+Z / Ctrl+Shift+Z", "undo / redo"], ["Ctrl+S", "save the show"],
    ["F1 / F2 / F3", "Set up / Program / Live"], ["Esc", "close"], ["?", "this help"], ["Shift+F1", "What's this? (click anything)"]]],
];
const KEYS = KEY_GROUPS.flatMap(([, rows]) => rows);
const SYNTAX = [
  ["1-4 red", "select 1 to 4, colour red"], ["1.3.5 dimmer 70", "select 1, 3 and 5, dimmer 70"], ["1 thru 8 @ 50", "select 1 to 8 at 50 %"],
  ["all warm white", "every light warm white"], ["1-4 pan 90", "pan 90° (each light's own range)"], ["group 2 zoom 200", "a group, a raw value"],
  ["cue 3 go", "go to cue 3"], ["3 go", "the same"], ["record", "record a cue"], ["master 60", "grand master at 60 %"], ["blackout on", "blackout"],
];
let helpTab = "start";

export function openHelp() {
  const rows = (list) => h("div.help-rows", ...list.map(([k, v]) => h("div.help-row", h("kbd", k), h("span", v))));
  const steps = [
    ["Set up", "Add your lights (Set up → Add lights), make the room (pick one by its picture, give the sizes, or point a light at its corners), put each light where it hangs, then Line up with the real lights so the beams land where the 3D shows."],
    ["Mark the room", "Teach the room by pointing: the dance floor, the bar, and Not here on walls and the DJ - no beam goes there."],
    ["Program", "Select lights, set level, colour, position, beam; save palettes; Save… records them as a cue, a look or a button."],
    ["Play", "GO on the cue lists, the buttons for hits, tap the tempo. Lock the desk (top bar) so nothing gets changed by mistake."],
    ["Go live", "Everything so far is BLIND - nothing reaches the lights. When the rig is connected: Go live. Hold to stop."],
  ];
  const panes = {
    start: () => h("ol.help-steps", ...steps.map(([t, d]) => h("li", h("b", t), h("span", d)))),
    keys: () => h("div.help-groups", ...KEY_GROUPS.map(([title, list]) => h("section.help-card", h("h4", title), rows(list)))),
    cmd: () => h("div", h("p.small", "Type in the command bar (Ask, or type a command… in the title bar): console syntax runs straight away."),
      h("section.help-card", rows(SYNTAX)),
      h("p.muted.small", "Anything that is not console syntax - “slow blue wash on the movers” - goes to the copilot, which shows you the plan before it touches the rig.")),
  };
  const tabs = h("div.seg.help-tabs");
  const pane = h("div.help-pane");
  const show = (k) => {
    helpTab = k;
    for (const b of tabs.children) b.classList.toggle("on", b.dataset.k === k);
    pane.replaceChildren(panes[k]());
  };
  // (the Keys tab only while the keyboard shortcuts are on - shortcuts.js)
  const keysOn = shortcutsOn();
  for (const [k, l] of [["start", "Getting started"], ...(keysOn ? [["keys", "Keys"]] : []), ["cmd", "Command line"]]) tabs.append(h("button", { dataset: { k }, onclick: () => show(k) }, l));
  show(helpTab === "keys" && !keysOn ? "start" : helpTab);
  modal({
    title: "Help", wide: true,
    body: h("div.help", tabs, pane),
    foot: [h("span.muted.small", "A light doing the wrong thing? Right-click it → Report a problem with this light."),
      h("button.btn", { title: "Then click anything on the screen to see what it is", onclick: () => { closeTopModal(); import("./helpmode.js").then((m) => m.whatsThis()); } }, "What's this?"),
      h("button.btn", { title: "What the screen you're on is for, and how to use it", onclick: () => { closeTopModal(); import("./helpmode.js").then((m) => m.explainScreen()); } }, "Explain this screen"),
      h("button.btn", { title: "A minute round what is on the screen", onclick: () => { closeTopModal(); startTour(); } },
        `Take the tour (${{ setup: "Set up", live: "Play" }[document.body.dataset.mode] || "Build"})`),
      h("button.btn", { onclick: () => import("./bugreport.js").then((m) => m.openBugReport()) }, "Report a bug…")],
  });
}

export { patch, selected };
