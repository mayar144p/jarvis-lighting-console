// Dialogs: add fixtures, fixture profiles, DMX channels, CSV import, shows
// and help.  Cues, settings and the one-light dialogs live in their own
// files and are re-exported here, so `./dialogs.js` still has them all.
import { cards, litPic, roomPic, venuePic } from "../core/winparts.js";
import { get, post, token } from "../core/api.js";
import { openNewShow, startTour } from "./welcome.js";
import { state, on, patch, selected } from "../core/store.js";
import { run } from "../core/actions.js";
import { h, menu, modal, plain, toast, confirmBox, promptBox, closeTopModal } from "../core/ui.js";
import { dropZone } from "../core/dropzone.js";
import { icon } from "../core/icons.js";
import { keys, top } from "../core/menuparts.js";
import { openAddDialog } from "../lights/addlights.js";
import { setShortcuts, shortcutsOn } from "../core/shortcuts.js";
import { lightFace, roleWord } from "../lights/lightwin.js";

export { openAddDialog };
export { openCueDialog, openCueList } from "../play/cuedialogs.js";
export { openSettings, openSettingsAt } from "./settings.js";
export { openMotionCalibration, requestFixture, openManualFixture, openFixtureBuilder, openLightTest } from "../lights/lightdialogs.js";

// ========================================================== channels
// What each light is sent, channel by channel, as it is on the wire now: a
// channel the desk has no control for says so (that is why "it won't do it").
const FN = { raw: "Haze can't work this one", unused: "not used", "": "Haze can't work this one" };
const tidy = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
export async function openChannels(heads) {
  const ask = () => get("/api/console/channels?heads=" + heads.join(",")).catch((e) => ({ error: e.message }));
  const d = await ask();
  if (d.error) { toast(d.error, "bad"); return; }
  const live = new Map();                                 // "light:channel" -> its bar and number
  const body = h("div.chs", ...(d.heads || []).map((hd) => {
    const x = patch().find((y) => y.head_no === hd.head_no) || hd, dead = hd.footprint - hd.driven;
    return h("section", lightFace(x, dead ? `${dead} of ${hd.footprint} channels Haze can't work` : `all ${hd.footprint} channels in hand`),
      h("ol.chs-list", { style: { gridTemplateRows: `repeat(${Math.ceil(hd.footprint / 2)}, auto)` } }, ...hd.channels.map((c) => {
        const bar = h("i"), num = h("b.chs-v");
        live.set(`${hd.head_no}:${c.n}`, { bar, num });
        const role = FN[c.role] || (tidy(c.role) === tidy(c.label) ? "" : c.role.replace(/_/g, " "));
        return h("li" + (c.driven ? "" : ".dead"), { title: `DMX address ${hd.universe}.${c.abs}` },
          h("span.chs-n", c.n), h("span.chs-l", c.label.replace(/_/g, " "), role ? h("small", role) : null), h("span.chs-bar", bar), num);
      })));
  }));
  const paint = (rep) => { for (const hd of rep.heads || []) for (const c of hd.channels) {
    const el = live.get(`${hd.head_no}:${c.n}`);
    if (!el) continue;
    el.bar.style.width = `${(c.value || 0) / 2.55}%`;
    el.num.textContent = c.value ?? "-";
    el.num.classList.toggle("on", c.value > 0);
  } };
  paint(d);
  const timer = setInterval(async () => { if (!document.body.contains(body)) { clearInterval(timer); return; } const r = await ask(); if (!r.error) paint(r); }, 400);
  modal({ title: "DMX channels", body, wide: true, onClose: () => clearInterval(timer),
    foot: [h("span.muted.small.grow", "What the desk sends each light now, 0 to 255. Point at a channel for its DMX address.")] });
}

// =================================================== fixture profile
export async function openProfileEditor(hd) {
  const found = await get("/api/fixtures?q=" + encodeURIComponent(`${hd.manufacturer} ${hd.model}`)).catch(() => ({}));
  const item = (found.results || []).find((r) => r.manufacturer === hd.manufacturer && r.model === hd.model);
  if (!item) { toast("This light isn't in your library, so its channels can't be named: add its own file with Add lights, then change its type", "bad"); return; }
  const prof = await get("/api/fixtures/profile?id=" + item.id).catch((e) => ({ error: e.message }));
  if (prof.error) { toast(prof.error, "bad"); return; }
  const m = (prof.modes || []).find((x) => x.name === hd.mode) || (prof.modes || [])[0];
  if (!m) return;
  // (a light with several heads has a Pan and a Tilt for each: which one)
  const heads = {}, many = {};
  for (const r of m.roles) if (r && /^(pan|tilt)/.test(r.role || "")) many[r.role] = (many[r.role] || 0) + 1;
  const rows = m.channels.map((label, i) => {
    const role = m.roles[i] || {};
    const nth = many[role.role] > 1 ? `, head ${(heads[role.role] = (heads[role.role] || 0) + 1)}` : "";
    const input = h("input", { type: "text", value: label, style: { width: "100%" } });
    input.addEventListener("change", async () => {
      const d = await post("/api/fixtures/channel", { mode_id: m.id, channel: i + 1, label: input.value }).catch((e) => ({ error: e.message }));
      if (d.error) toast(d.error, "bad"); else toast(`Channel ${i + 1} is now ${d.role || input.value}`, "ok");
    });
    return h("tr", h("td.mono", i + 1), h("td", input),
      h("td" + (role.controllable ? "" : ".raw"), roleWord(role.role) + nth),
      h("td.mono", role.min ?? ""), h("td.mono", role.max ?? ""));
  });
  const close = modal({
    title: `What each channel does: ${prof.model}`, wide: true,
    foot: [h("span.muted.small.grow", "Each name is kept as you type it."), h("button.btn.primary", { onclick: () => close() }, "Done")],
    body: h("div.lw", h("aside", lightFace(hd, m.name === hd.mode ? "" : m.name)),
      h("div.lw-main", h("p.lw-q", "Call a channel what it does, and it gets its control: “Zoom”, “Shutter”, “Colour wheel”."),
        h("p.muted.small", "Where it says “Nothing yet”, Haze has no control for the channel: give it a clearer name. This is for every light of this model."),
        h("table.chan-table", h("thead", h("tr", h("th", "Channel"), h("th", "What it is"), h("th", "What Haze uses it for"), h("th", "From"), h("th", "To"))), h("tbody", ...rows)))),
  });
}

// ================================================================ CSV
// The first line names the columns; the table under the box shows what the
// rows would patch before anything changes.
const CSV_COLS = [["head", "No."], ["name", "Name"], ["manufacturer", "Maker"], ["model", "Model"], ["mode", "Mode"], ["universe", "Universe"], ["address", "Address"]];
function csvRows(text) {
  const rows = String(text).split(/\r?\n/).filter((l) => l.trim()).map((line) => {
    const out = []; let cell = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
      else if (c === '"') q = true; else if (c === ",") { out.push(cell); cell = ""; } else cell += c;
    }
    return [...out, cell].map((x) => x.trim());
  });
  const head = (rows.shift() || []).map((x) => x.toLowerCase());
  return { missing: ["manufacturer", "model", "universe", "address"].filter((k) => !head.includes(k)), rows: rows.map((r) => Object.fromEntries(head.map((k, i) => [k, r[i] || ""]))) };
}
export function openCsvImport() {
  const ta = h("textarea", { rows: 5, placeholder: "Or paste the rows here:\nhead,name,manufacturer,model,mode,universe,address\n1,Spot 1,Chauvet,Rogue R2 Spot,16ch,1,1", spellcheck: "false" });
  const file = dropZone({ accept: ".csv,.txt", title: "Drop the patch sheet here", hint: "a .csv file, as the desk exports it", onFile: async (f) => { ta.value = await f.text(); show(); return ""; } });
  const out = h("div.csv-out"), go = h("button.btn.primary", { disabled: true }, "Import");
  const now = ((state.snap && state.snap.patch) || []).length;
  function show() {
    const { rows, missing } = ta.value.trim() ? csvRows(ta.value) : { rows: [], missing: [] };
    const bad = ta.value.trim() && missing.length;
    go.disabled = !rows.length || !!bad;
    go.textContent = rows.length && !bad ? `Import ${rows.length} light${rows.length === 1 ? "" : "s"}` : "Import";
    const cols = CSV_COLS.filter(([k]) => rows.some((r) => r[k]));
    out.replaceChildren(bad ? h("p.out-bad", `The first line has to name the columns. Missing: ${missing.join(", ")}.`)
      : rows.length ? h("table.chan-table", h("thead", h("tr", ...cols.map(([, l]) => h("th", l)))),
        h("tbody", ...rows.slice(0, 200).map((r) => h("tr", ...cols.map(([k]) => h("td", r[k]))))))
        : h("div.empty-note", h("b", "What it will patch"), h("p", "Shows here before anything changes.")));
  }
  ta.addEventListener("input", show);
  go.addEventListener("click", async () => {
    const d = await post("/api/console/patch", { action: "from_csv", csv: ta.value }).catch((e) => ({ error: e.message }));
    const r = d.result || {};
    if (d.error || !r.ok) toast(d.error || r.error || "Nothing could be imported", "bad");
    else { toast(r.summary || "Patch imported", "ok"); close(); }
  });
  const close = modal({
    title: "Import patch from CSV", wide: true, body: h("div.csv", file, ta, out),
    foot: [h("span.muted.small.grow", now ? `Takes the place of the ${now} light${now === 1 ? "" : "s"} in the show now. Undo brings them back.` : ""), h("button.btn", { onclick: () => close() }, "Cancel"), go],
  });
  show();
}


// ================================================================ shows
export async function openShowMenu(anchor) {
  const n = ((state.snap && state.snap.shows) || []).length, s = state.snap || {};
  const current = s.show_file || "";
  const cues = (s.playbacks || []).reduce((a, p) => a + (p.stack || []).length, 0), says = [count((s.patch || patch()).length, "light"), count(cues, "cue"), count(((s.quick || {}).buttons || []).length, "button")].filter(Boolean).join(" · ") || "Empty";
  menu(anchor, [
    current ? top({ pic: "folder", name: current, small: says, rename: async (typed) => { const nn = showName(typed); if (nn && nn !== current) run("show_rename", { name: current, new: nn }, { toast: true }); } })
      : top({ pic: "folder", name: "Untitled show", small: `${says} · not saved yet` }),
    keys([{ icon: "save", label: "Save", run: () => saveShow(current) }, { icon: "copy", label: "Save as…", run: () => saveShow("") },
      { icon: "folder", label: "Open a show…", title: n ? count(n, "saved show") : "None saved yet", disabled: !n, run: openShowFiles }, { icon: "plus", label: "New show…", title: "Club, wedding, band, theatre, corporate or empty", run: openNewShow }]),
    "-",
    current ? { icon: "history", label: "Earlier versions…", hint: "every save is kept", run: async () => { const r = await run("show_files", {}, { silentError: true }); openVersions((r.shows || []).find((x) => x.name === current) || { name: current }); } } : null,
    { icon: "print", label: "Paperwork…", hint: "light plot, patch sheet, rigging, to print", run: () => window.open("/plot.html", "_blank") },
    { icon: "upload", label: "Bring in, send out", hint: "another computer, a QLC+ show", sub: [
      { head: "Send out" },
      { icon: "down", label: "Save everything to a file…", hint: "the show, its fixtures, each light's settings and its files", run: saveEverything },
      current ? { icon: "file", label: "Export (download)", hint: "the show alone", run: () => exportShow(current) } : null,
      { head: "Bring in" },
      { icon: "upload", label: "Open everything from a file…", hint: "a .haze file (or an older .jarvis one)", run: openEverything },
      { icon: "cues", label: "Open a QLC+ show…", hint: "a .qxw file: its lights, scenes and chasers come in as cue lists", run: importQlc },
    ] },
    { icon: "usb", label: "Show backups…", hint: "a copy of every save on a USB stick or in a cloud folder, and back from it", run: () => import("./settings.js").then((m) => m.openSettingsAt("backup")) },
  ]);
}

// when it was saved, as you would say it
function whenSaid(ms) {
  const d = new Date(ms), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(new Date()) - day(d)) / 864e5), time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return ago <= 0 ? `today, ${time}` : ago === 1 ? `yesterday, ${time}` : ago < 7 ? `${d.toLocaleDateString([], { weekday: "long" })}, ${time}`
    : d.toLocaleDateString([], { day: "numeric", month: "long", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
}
const count = (n, one, more = `${one}s`) => (n ? `${n} ${n === 1 ? one : more}` : "");

// Shows copied off this computer (Settings -> Show backups): pick one to bring back.
export async function openBackupRestore() {
  const r = await run("backup_shows", {}, { silentError: true });
  if (!r.ok) return;
  if (!r.on) {
    if (await confirmBox("No backup folder yet", "Pick one first: OneDrive, Dropbox or a USB stick. Every show you save is copied there.", { ok: "Choose a folder…", pic: "folder" })) {
      import("./settings.js").then((m) => m.openSettingsAt("backup"));
    }
    return;
  }
  let close = null;
  const body = h("div",
    r.shows.length ? h("div.show-files", ...r.shows.map((x) => h("div.show-file",
      h("div.sf-name", h("b", x.name), h("small", [x.saved ? `Saved ${whenSaid(x.saved)}` : "", count(x.versions, "earlier version")].filter(Boolean).join(" · "))),
      h("button.btn", { onclick: async () => {
        if (!(await confirmBox(`Bring “${x.name}” back from the backup?`, "It opens on the desk, in place of the show there now.", { ok: "Bring it back", pic: "folder" }))) return;
        const res = await run("backup_restore", { name: x.name }, { toast: true });
        if (res.ok && close) close();
      } }, "Restore"))))
      : h("div.empty-note", h("b", "Nothing in the backup yet"), h("p", "Every show you save from now on is copied there.")),
    h("p.muted.small", `From ${r.where}. A show of the same name on this computer is kept as an earlier version first.`));
  close = modal({ title: "Restore from backup", wide: true, body });
}

/** A saved show's picture: its room from above, its lights in it. */
const showPic = (x) => venuePic({ plan: x && x.plan });

async function openShowFile(x) {
  const name = x.name, now = state.snap && state.snap.show_file;
  if (!(await confirmBox(`Open “${name}”?`, `It takes the place of ${now ? `“${now}”. Save that first if you want your last changes` : "the show on the desk, which has no name yet: save it first if you want to keep it"}.`, { ok: "Open", pic: showPic(x) }))) return false;
  const d = await post("/api/console/load", { name }).catch((e) => ({ error: e.message }));
  const r = d.result || {};
  if (d.error || !r.ok) { toast(d.error || r.error, "bad"); return false; }
  toast(r.summary || "Opened", "ok");
  return true;
}

// (a name that is there already: said while it is typed)
const taken = (rows, v) => { const n = showName(v).toLowerCase(); return n && rows.some((x) => x.name.toLowerCase() === n) ? { text: "There is a show with that name already.", bad: true } : null; };

// Every saved show: find, open, rename, copy,
// delete.  Deleting keeps the file in the shows folder's .bin.
export async function openShowFiles() {
  const search = h("input", { type: "search", placeholder: "Find a show…", "aria-label": "Find a show" });
  const list = h("div.show-files");
  let rows = [];
  async function load() {
    const r = await run("show_files", {}, { silentError: true });
    rows = r.shows || [];
    paint();
  }
  function paint() {
    const q = search.value.trim().toLowerCase();
    const shown = rows.filter((x) => !q || x.name.toLowerCase().includes(q));
    list.replaceChildren(...(shown.length ? shown.map((x) => h("div.show-file" + (x.open ? ".open" : ""),
      h("button.sf-name", { type: "button", disabled: x.open, title: x.open ? "Open now" : `Open ${x.name}`, onclick: async () => { if (await openShowFile(x)) close(); } }, showPic(x),
        h("b", x.name), h("small", [count(x.lights, "light"), count(x.cues, "cue"), count(x.buttons, "button"), count(x.versions, "earlier version")].filter(Boolean).join(" · ") || "Empty")),
      h("small.sf-when", x.open ? h("span.sf-now", "Open now") : null, `Saved ${whenSaid(x.saved * 1000)}`),
      h("button.btn.ghost.icon", { type: "button", "aria-label": `${x.name}: more`, title: "Its name, a copy, earlier versions, delete", onclick: (e) => menu(e.currentTarget, [
        top({ pic: showPic(x), name: x.name, small: `Saved ${whenSaid(x.saved * 1000)}`, rename: async (typed) => {
          const nn = showName(typed);
          if (nn && nn !== x.name) { const r = await run("show_rename", { name: x.name, new: nn }, { toast: true }); if (r.ok) load(); }
        } }),
        { icon: "copy", label: "Copy…", hint: "the same show under a new name", run: async () => {
          const nn = showName(await promptBox(`Copy “${x.name}” as`, "", `${x.name} copy`.slice(0, 40), { ok: "Copy", pic: showPic(x), say: (v) => taken(rows, v) }));
          if (nn) { const r = await run("show_copy", { name: x.name, new: nn }, { toast: true }); if (r.ok) load(); }
        } },
        x.versions ? { icon: "history", label: "Earlier versions…", run: () => openVersions(x) } : null,
        "-",
        { icon: "bin", label: "Delete…", danger: true, disabled: x.open, hint: x.open ? "open another show first" : "a copy stays in the bin folder", run: async () => {
          if (await confirmBox(`Delete “${x.name}”?`, "A copy stays in the bin folder beside your shows.", { ok: "Delete", danger: true, pic: showPic(x) })) {
            const r = await run("show_delete", { name: x.name }, { toast: true }); if (r.ok) load();
          }
        } },
      ].filter(Boolean)) }, "⋯")))
      : [h("div.empty-note", h("b", rows.length ? "No show has that in its name" : "No saved shows yet"), rows.length ? null : h("p", "Save as… keeps the one you are working on."))]));
  }
  search.addEventListener("input", paint);
  const close = modal({ title: "Shows", wide: true, body: h("div.shows", search, list),
    foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Close")] });
  load();
}

async function openVersions(x) {
  const name = x.name;
  const r = await run("show_versions", { name });
  if (!r.ok) return;
  let close = null;
  const when = (v) => (v.saved ? whenSaid(v.saved) : v.id);
  // what it has that the last save hasn't, or the other way round
  const than = (v) => { const d = [["lights", "light"], ["cues", "cue"], ["buttons", "button"]].filter(([k]) => v[k] !== undefined && v[k] !== x[k]).map(([k, w]) => `${v[k] || "no"} ${w}${v[k] === 1 ? "" : "s"} (now ${x[k] || 0})`); return d.length ? d.join(" · ") : v.lights === undefined ? "" : "as many lights, cues and buttons as now"; };
  const body = h("div",
    r.versions.length ? h("ol.vers", ...r.versions.map((v, i) => h("li",
      showPic(v), h("span", h("b", when(v).replace(/^./, (c) => c.toUpperCase())), h("small", [i ? "" : "the one before the last save", than(v)].filter(Boolean).join(" · "))),
      h("button.btn.small", { onclick: async () => {
        if (!(await confirmBox(`Open “${name}” as it was ${when(v)}?`, "The show as it is now is kept as a version too.", { ok: "Open", pic: showPic(v) }))) return;
        const res = await run("restore_version", { name, id: v.id }, { toast: true });
        if (res.ok && close) close();
      } }, "Open"))))
      : h("div.empty-note", h("b", "No earlier versions yet"), h("p", "They appear after the next save that changes something.")),
    h("p.muted.small", "Every save that changed the show keeps the one before, the last 20 of them. Opening one keeps the show as it is now too."));
  close = modal({ title: `Earlier versions of “${name}”`, wide: true, body });
}

// a file with lights in it, opened over a show that has some already
export function addOrStart(file, lights, add, fresh) {
  return new Promise((done) => {
    let how = "add";
    const close = modal({
      title: `Open ${file}`,
      body: h("div.small-win", h("p", `This show has ${lights === 1 ? "one light" : `${lights} lights`} already.`),
        cards("What to do with them", [["add", "plus", "Add to this show", add], ["new", "update", "Start again from the file", fresh]], how, (k) => { how = k; }),
        h("p.quiet", "One Undo takes it all back.")),
      foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("button.btn.primary", { onclick: () => { done(how); close(); } }, "Open")],
      onClose: () => done(null),
    });
  });
}

/** What came in from another program: the room it made, what to know. */
function cameIn(title, summary, parts, note) {
  const pic = h("div", roomPic());
  const off = on("snapshot", () => { if (pic.isConnected) pic.replaceChildren(roomPic()); });
  const close = modal({
    title, onClose: () => off(),
    body: h("div.small-win.came-in", pic, h("p.big", plain(summary)),
      ...parts.filter(([, list]) => (list || []).length).map(([t, list]) => h("section", h("h3", t), h("ul", ...list.map((x) => h("li", plain(x)))))),
      note ? h("p.quiet", note) : null),
    foot: [h("button.btn", { onclick: async () => { const r = await run("undo", {}, { toast: true }); if (r.ok) close(); } }, icon("undo"), "Take it all back"),
      h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
  });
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
      const choice = await addOrStart(file.name, patched, "Its lights join yours", "Your lights and trusses go; the room is sized to the plot");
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
    if (!d.ok) {
      const close = modal({ title: `${file.name} couldn't be opened`, pic: "warn",
        body: [h("p.ask-main", d.error || "Nothing in it could be imported."), ...(d.problems || []).slice(0, 6).map((x) => h("p", x))],
        foot: h("button.btn.primary", { onclick: () => close() }, "OK") });
      return;
    }
    cameIn("The plot is in", d.summary || "", [["Changed on the way", d.notes], ["Not imported", d.problems]], (d.notes || []).length || (d.problems || []).length ? "" : "Every light came with its own file, mode and address from the plot.");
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
      const choice = await addOrStart(file.name, patched, "Its lights join yours and its cue lists go on free faders. A light at the same address counts as the one you have", "Your lights and cue lists go; the QLC+ show takes their place");
      if (!choice) return;
      replace = choice === "new";
    }
    const xml = await file.text();
    const r = await run("import_qlc", { xml, replace });
    if (!r.ok) return;
    const lists = r.lists || [];
    const notes = r.notes || [];
    const said = (r.summary || "").replace(/^from QLC\+: /, "");
    cameIn("The QLC+ show is in", said.charAt(0).toUpperCase() + said.slice(1),
      [["Cue lists", lists.map((x) => `${x.playback}: ${x.name}, ${x.cues} cue${x.cues === 1 ? "" : "s"}`)], ["Good to know", notes]],
      "QLC+ doesn't keep where lights hang, so they are in a row on a truss: drag them to their places on Room.");
  });
  pick.click();
}

export async function exportMvr() {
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

/** A name as typed, as a file can carry it: "Friday / Café!" is "Friday - Cafe". */
const showName = (typed) => (typed || "").replace(/ß/g, "ss").normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").replace(/&/g, " and ").replace(/[^A-Za-z0-9 _-]+/g, " - ").replace(/( - )+/g, " - ").replace(/ +/g, " ").replace(/^[ -]+|[ -]+$/g, "").slice(0, 40).trim();

export async function saveShow(name) {
  let n = name;
  if (!n) {
    const rows = (await run("show_files", {}, { silentError: true })).shows || [], all = ((state.snap && state.snap.patch) || []).map((x) => x.head_no);
    const typed = await promptBox("Save the show as", "", "", { ok: "Save", placeholder: "e.g. Friday at the Club", pic: all.length ? litPic(all) : "save",
      say: (v) => (taken(rows, v) ? { text: "There is a show with that name: it is kept as an earlier version." } : null) });
    if (typed === null) return null;
    n = showName(typed);
    if (!n) { toast("The show needs a name", "bad"); return null; }
  }
  if (!n) return null;
  const d = await post("/api/console/save", { name: n }).catch((e) => ({ error: e.message }));
  const r = d.result || {};
  if (d.error || !r.ok) { toast(d.error || r.error, "bad"); return null; }
  toast(r.summary || "Saved", "ok");
  return r.file || n;
}

// The show's name -> Bring in, send out -> Save everything to a file: the show saved, then it with its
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

// The show's name -> Bring in, send out -> Open everything from a file: a .haze file from another
// computer - its fixtures, settings and files come in, the show opens
async function openEverything() {
  const pick = h("input", { type: "file", accept: ".haze,.jarvis,.zip", style: { display: "none" } });
  document.body.append(pick);
  pick.addEventListener("change", async () => {
    const file = pick.files && pick.files[0];
    pick.remove();
    if (!file) return;
    const ok = await confirmBox(`Open ${file.name}?`,
      "Its show, fixtures and files come in, and the show takes the place of the one on the desk. Save that first if you want it.", { ok: "Open it", pic: "folder" });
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
  ["Always", [["Ctrl+Z / Ctrl+Y", "undo / redo"], ["Ctrl+S", "save the show"], ["Ctrl+A", "select all the lights, or all the cues on Cues"], ["Ctrl+C / Ctrl+V", "copy and paste the picked cues, or lights on a plan"],
    ["Ctrl+D", "one more of what is picked"], ["Delete", "what is picked: cues, a clip, a thing in the room"], ["/ or Ctrl+K", "the box on top: ask, find or type a command"], ["Esc", "close"], ["?", "this help"], ["Shift+F1", "What's this? (click anything)"]]],
  ["Playing the show", [["Space", "GO on the picked cue list"], ["B", "back one cue"], ["X", "blackout"], ["Shift+X", "lights back after a blackout"],
    ["T", "tap the tempo"], ["Shift+T", "this is beat 1"], ["F1 / F2 / F3", "Set up / Build / Play"], ["Your keys", "a cue list's own GO key (⋯ → Keys and MIDI)"]]],
  ["Program", [["R", "record a cue"], ["Shift+click Record here", "record at once, no questions"], ["O", "update the cue that is on (merge)"], ["Shift+O", "replace the cue that is on"],
    ["I / D", "insert a cue after / delete the current one"], ["C", "clear the programmer"], ["L", "locate (open white, centred)"], ["↑ ↓", "intensity ±5 (Shift: ±1)"]]],
  ["Selecting", [["A / Shift+A", "select all / none"], ["G", "make a group of the selection"], ["H / Shift+H", "highlight / solo the selection"],
    ["[ / ]", "previous / next light, one at a time"], ["{ or }", "all of them again"], ["F", "frame the selection in the 3D"], ["0 … 9", "start a command: 1 THRU 4 @ 70 (Enter runs it)"]]],
];
const SYNTAX = [
  ["1-4 red", "select 1 to 4, colour red"], ["1.3.5 dimmer 70", "select 1, 3 and 5, dimmer 70"], ["1 thru 8 @ 50", "select 1 to 8 at 50 %"],
  ["all warm white", "every light warm white"], ["1-4 pan 90", "pan 90° (each light's own range)"], ["group 2 zoom 200", "a group, at an exact number (0 to 255)"],
  ["cue 3 go", "go to cue 3"], ["3 go", "the same"], ["record", "record a cue"], ["master 60", "grand master at 60 %"], ["blackout on", "blackout"],
];
let helpTab = "start";

export function openHelp() {
  const rows = (list) => h("div.help-rows", ...list.map(([k, v]) => h("div.help-row", h("kbd", k), h("span", v))));
  const go = (page) => () => { closeTopModal(); import("./workspaces.js").then((m) => m.usePage(page)); };
  const steps = [
    ["Set up", "Add the lights, make the room, hang each light where it hangs, then match the real room so the beams land where the 3D shows.", "setup", [["Lights", go("lights")], ["Room", go("room")]]],
    ["Program", "Select lights; set their level, colour, position and beam. Save… keeps it as a cue, a look or a button.", "sliders", [["Program", go("program")]]],
    ["Play", "GO on the cue lists, the buttons for hits, tap the tempo. The lock in the title bar stops changes by mistake.", "play", [["Play", go("play")]]],
    ["Go live", "Until then everything is Blind: it shows in the 3D and nothing reaches the lights. Go live… is top right on every page; hold it to stop.", "bulb", [["Connect", go("connect")]]],
  ];
  const doing = [
    ["eye", "What's this?", "press it, then anything on the screen", () => { closeTopModal(); import("./helpmode.js").then((m) => m.whatsThis()); }],
    ["book", "Explain this screen", "what the page you are on is for", () => { closeTopModal(); import("./helpmode.js").then((m) => m.explainScreen()); }],
    ["play", "Take the tour", `a minute round ${{ setup: "Set up", live: "Play" }[document.body.dataset.mode] || "Build"}`, () => { closeTopModal(); startTour(); }],
    ["warn", "Report a bug…", "or right-click a light to report that one", () => import("./bugreport.js").then((m) => m.openBugReport())],
  ];
  const panes = {
    start: () => h("div", h("div.help-do", ...doing.map(([ic, name, says, fn]) => h("button", { type: "button", onclick: fn }, icon(ic), h("b", name), h("small", says)))),
      h("ol.help-steps", ...steps.map(([t, d, ic, links]) => h("li", icon(ic), h("div", h("b", t), h("span", d)), h("div.row-btns", ...links.map(([l, fn]) => h("button.btn.small", { type: "button", onclick: fn }, l))))))),
    keys: () => {
      const group = ([title, list]) => h("section.help-card", h("h4", title), rows(list));
      if (shortcutsOn()) return h("div.help-groups", ...KEY_GROUPS.map(group));
      return h("div", h("div.help-groups", group(KEY_GROUPS[0])), h("p.muted", "The keys that play the show (Space for GO, X for Blackout and the rest) are off, so a stray key can't fire the rig."),
        h("button.btn", { type: "button", onclick: () => { setShortcuts(true); show("keys"); } }, "Turn them on for this computer"));
    },
    cmd: () => h("div", h("p.small", "Type it in the box at the top: a command runs straight away."),
      h("section.help-card", rows(SYNTAX)),
      h("p.muted.small", "Anything else, such as “slow blue wash on the movers”, goes to the Copilot. You see what it does in the 3D before it touches a light.")),
  };
  const tabs = h("div.seg.help-tabs");
  const pane = h("div.help-pane");
  const show = (k) => {
    helpTab = k;
    for (const b of tabs.children) b.classList.toggle("on", b.dataset.k === k);
    pane.replaceChildren(panes[k]());
  };
  for (const [k, l] of [["start", "Getting started"], ["keys", "Keys"], ["cmd", "Command line"]]) tabs.append(h("button", { dataset: { k }, onclick: () => show(k) }, l));
  show(helpTab);
  modal({
    title: "Help", wide: true,
    body: h("div.help", tabs, pane),
  });
}

export { patch, selected };
