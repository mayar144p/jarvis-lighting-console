// The title bar: HAZE, the show, undo, the lock; the output column; and
// the status bar under the desk.
import { cards, nowPic } from "../core/winparts.js";
import { icon } from "../core/icons.js";
import { state, on, outputState } from "../core/store.js";
import { get, post } from "../core/api.js";
import { run } from "../core/actions.js";
import { count, $, h, menu, modal, confirmBox, popup, promptBox, toast, plain } from "../core/ui.js";
import { openShowMenu, openSettings, openHelp } from "./dialogs.js";
import { deskMenuItems } from "./wincontrols.js";

// how an undo step reads in the top bar (the action's name otherwise)
const UNDO_NAMES = {
  quick_from_programmer: "make button", quick_set: "button edit", run_fx: "effect", set_position: "position",
  set_colour: "colour", set_intensity: "level", attach_heads: "put on rig", venue_update: "venue edit", dj_place: "move the DJ",
  venue_add: "venue add", aim_at: "aim", aim_spot: "aim", record_cue: "record cue", clear_programmer: "clear",
};

// the output's state in a word (the status bar says what it means)
const LABELS = {
  blind: ["Blind", "only in the 3D"],
  armed: ["Ready", "not sending"],
  live: ["Live", ""],
};

// Going live: the lights as they will look the moment it is pressed, where
// it goes (the same drawing as Connect -> Output), and the two keys.
// Resolves true (go), false (not now).
async function askLive() {
  const s = state.snap || {}, o = s.output || {}, heads = s.patch || [], n = heads.length;
  const { wire } = await import("../connect/connectpanes.js");
  const usb = /^(usbpro|opendmx)$/.test(o.transport || ""), at = String(o.host || ""), ip = at.replace(/:\d+$/, "");
  const here = !usb && /^(127\.|localhost|::1|\[::1\])/.test(ip);
  const one = (o.target || {}).mode === "node", proto = o.transport === "sacn" ? "sACN" : "Art-Net";
  const lit = Object.values(state.looks || {}).some((l) => l.a > 0.02);
  const path = () => wire(["computer", "This computer", "the desk"], [usb ? "USB" : here ? "" : proto, "", here ? "bad" : "on"],
    here ? ["computer", "This same computer", o.virtual_node ? "the virtual node" : "no lights here"] : usb ? ["usb", "The USB DMX box", ip] : ["node", one ? "The node" : "Every node on the network", ip],
    [here ? "" : "DMX", "", here ? "bad" : "on"], ["bulb", count(n, "light"), here ? "not reached" : "in the room"]);
  const fade = +s.safe_start || 0;
  const says = here ? "It is set to send to this same computer. Choose your lighting network, a node or a USB box, then go live."
    : !n ? "Add your lights first, or go live and add them after."
      : s.blackout ? "They come on when you press BLACKOUT again."
        : `${lit ? "" : "Nothing is lit now, so they start dark. "}${fade ? `They fade up over ${count(fade, "second")}. ` : ""}BLACKOUT is always on the right.`;
  const warn = h("p.gl-warn", { hidden: true }), way = path(), where = h("button.btn", { type: "button", hidden: true }, "Choose where it goes…");
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } close(); };
    const key = (label, cls, fn) => h("button.btn" + cls, { type: "button", onclick: fn }, label);
    const close = modal({
      title: "Go live?",
      body: h("div.gl", nowPic(heads.map((x) => x.head_no)),
        h("h3", here ? "No light will react yet" : n && s.blackout ? `Blackout is on: ${count(n, "light")} ${n === 1 ? "stays" : "stay"} dark` : n ? `${count(n, "light")} ${n === 1 ? "starts" : "start"} doing what you see here` : "There are no lights in this show yet"),
        h("p", says), way, warn),
      foot: [key("Not yet", "", () => finish(false)), h("span.grow"), where,
        ...(here ? [key("Go live anyway", "", () => finish(true)),
          key("Choose where it goes…", ".primary", () => { finish(false); import("./settings.js").then((m) => m.openSettingsAt("output")); })]
          : [key("Go live", ".danger.gl-go", () => finish(true))])],
      onClose: () => { if (!done) { done = true; resolve(false); } },
    });
    // the cable is out, or it leaves by the wrong network: said before, not after
    get("/api/console/network").then((net) => {
      if (here || !net || !net.check || net.check.ok || !net.check.message) return;
      warn.replaceChildren(icon("warn"), net.check.message.charAt(0).toUpperCase() + net.check.message.slice(1));
      way.querySelectorAll(".ow-line").forEach((l) => l.classList.replace("on", "bad"));
      warn.hidden = where.hidden = false;
      where.onclick = () => { finish(false); import("./settings.js").then((m) => m.openSettingsAt("output")); };
    }).catch(() => {});
  });
}

export async function goLive() {
  if (!await askLive()) return;
  if ((state.snap || {}).dry_run) {
    const r = await run("set_dry_run", { state: false, confirm: true });
    if (!r.ok) return;
  }
  await run("set_output", { state: 1, confirm: true });       // (the output column and the status bar say Live)
}

// Stopping the output ends the night: the recap is offered as a bar.
async function stopOutput(opts = {}) {
  const r = await run("set_output", { state: 0 }, opts);
  if (r.ok && r.recap) import("../play/recap.js").then((m) => m.offerRecap(r.recap));
  return r;
}

// The three ways the output can stand, each with how far the light gets:
// to the 3D only, no further than the desk, or out to the rig.
const OUT_WAYS = [["blind", "Blind", "only in the 3D, safe to program"], ["armed", "Stopped", "the rig holds its last look"], ["live", "Live", "the lights follow the desk"]];
function outputMenu(anchor) {
  const st = outputState(), host = (((state.snap || {}).output) || {}).host;
  const go = { live: goLive, armed: () => stopOutput(), blind: async () => { await run("set_dry_run", { state: true }); toast("Blind - nothing leaves this computer"); } };
  const says = (k) => (k === st ? (k === "live" && host ? `sending to ${host}` : "now") : k === "live" ? "asks first, then sends" : OUT_WAYS.find((x) => x[0] === k)[2]);
  const el = h("div.lk.ou", h("div.lk-ways", { role: "radiogroup", "aria-label": "Where the light goes" }, ...OUT_WAYS.map(([k, name]) => {
    // (stopped comes from live only: from blind nothing was being sent)
    const off = k === "armed" && st === "blind";
    return h("button.lk-way.ou-way" + (k === st ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(k === st), disabled: off, dataset: { k }, onclick: () => { close(); if (k !== st) go[k](); } },
      h("span", h("b", name), h("small", off ? "nothing is being sent" : says(k))),
      h("i.ou-way-pic", { "aria-hidden": "true" }, icon("computer"), h("i.ou-line"), icon("bulb")));
  })),
  h("button.pop-go", { type: "button", onclick: () => { close(); import("../play/recap.js").then((m) => m.openRecap()); } }, icon("history"),
    h("span", "The night's recap…", h("small", "how long, cues, buttons, what didn't work")), icon("caretr")));
  const close = popup(anchor, "Output", el);
}

/** The last changes, newest first: the pointer on one lights all that would
 *  go with it, and a press takes them back. */
function undoMenu(anchor) {
  const steps = ((state.snap && state.snap.undo) || {}).steps || [];
  const ago = (s) => (s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`);
  const foot = h("small.un-foot"), say = (i) => { rows.forEach((r, k) => r.classList.toggle("on", k <= i)); foot.textContent = i < 0 ? "Press one to go back to before it" : i ? `Takes back these ${i + 1} changes` : "Takes back this change"; };
  const rows = steps.map((s, i) => h("button", { type: "button", onpointerenter: () => say(i), onfocus: () => say(i),
    onclick: async () => { close(); for (let k = 0; k <= i; k++) await run("undo", {}, { toast: k === i ? `Undid ${i + 1} change${i ? "s" : ""} - Redo brings ${i ? "them" : "it"} back` : "" }); } },
  h("i"), h("span", s.label), h("small", ago(s.ago))));
  const el = h("div.un", h("div.pop-head", h("b", "Go back")), h("div.un-list", { onpointerleave: () => say(-1) }, ...rows), foot);
  say(-1);
  const close = popup(anchor, "The last changes", el);
}

function renderOutput() {
  const s = state.snap;
  if (!s) return;
  const st = outputState();
  const box = $("#output");
  box.dataset.state = st;
  const [label, sub] = LABELS[st];
  $("#out-label").textContent = label;
  $("#out-sub").textContent = st === "live" ? `to ${(s.output && s.output.host) || "the lights"}` : sub;
  $("#out-state").title = st === "live" ? "Live: the lights follow the desk. Click to stop, or go back to blind"
    : st === "blind" ? "Blind: nothing leaves this computer - safe to program. Click to go live" : "Ready: the output is stopped. Click to go live or back to blind";
  // the 3D's own window (and full screen) has no output column: the same there
  const vis = $("#vis-out");
  if (vis) {
    vis.dataset.state = st;
    vis.querySelector("b").textContent = label;
    vis.title = $("#out-state").title;
  }
  const arm = $("#out-arm");
  arm.textContent = st === "live" ? "Hold to stop" : "Go live…";
  arm.title = st === "live" ? "Hold to stop sending DMX: the lights hold their last look, every effect goes off (spark heaters, sprays, fog, lasers) - a tap can't stop a show" : "Start sending DMX to the rig";
}

function renderUndo() {
  const u = (state.snap && state.snap.undo) || {};
  const b = $("#undo-btn");
  b.disabled = !u.can_undo;
  const what = UNDO_NAMES[u.undo] || String(u.undo || "").replace(/_/g, " ");
  // what it would undo is one hover away (and in the list beside it)
  b.title = u.can_undo ? `Undo ${what}` : "Nothing to undo";
  b.setAttribute("aria-label", u.can_undo ? `Undo ${what}` : "Undo");
  $("#redo-btn").disabled = !u.can_redo;
  const more = $("#undo-more");
  if (more) more.disabled = !(u.steps || []).length;
  $("#redo-btn").title = u.can_redo ? `Redo ${String(u.redo || "").replace(/_/g, " ")}` : "Nothing to redo";
}

// each lock: its word by the padlock, what it means, and the strip over the
// pages where something can't be done now (the keys that would are dimmed
// by shell.css; pressed all the same, the strip answers)
const LOCKS = {
  design: ["Design", "Design: edit anything"],
  operate: ["Operate", "Operate: play it, and use the programmer. The show can't be edited", "Operate: the show can't be edited.", "Playing it and the programmer work."],
  locked: ["Locked", "Locked: only playing works", "Locked: only playing works.", "GO, faders, buttons and Blackout."],
};

function renderLock() {
  const s = state.snap;
  if (!s) return;
  const lk = s.lock || "design";
  const b = $("#lock-btn");
  b.dataset.state = lk;
  document.body.dataset.lock = lk;              // the panels show it (app.css)
  $("#lock-label").textContent = (LOCKS[lk] || LOCKS.design)[0];
  b.title = (LOCKS[lk] || LOCKS.design)[1];
  const strip = $("#lock-strip"), page = document.body.dataset.page;
  if (!strip) return;
  strip.hidden = lk === "design" || page === "play" || (lk === "operate" && page === "program");
  if (strip.dataset.lock === lk || lk === "design") return;
  strip.dataset.lock = lk;
  strip.replaceChildren(icon("lock"), h("span", h("b", LOCKS[lk][2]), " ", LOCKS[lk][3]),
    h("button.btn.small", { type: "button", onclick: () => setLock("design") }, "Unlock…"));
}

// (the padlock's word and the strip say it: no toast, no line in the status bar)
async function setLock(target) {
  const s = state.snap || {};
  const loose = ["design", "operate", "locked"];
  if (s.lock_has_password && loose.indexOf(target) < loose.indexOf(s.lock || "design")) {
    const pw = await promptBox("Unlock the desk", "", "", { ok: "Unlock", pic: "lock", secret: true, placeholder: "The password it was locked with" });
    if (pw !== null) run("unlock", { password: pw, to: target }, { quiet: true });
    return;
  }
  run("set_lock", { state: target }, { quiet: true });
}

// A key the lock has dimmed, pressed: nothing happens but the answer why
function lockedPress(e) {
  if ((document.body.dataset.lock || "design") === "design" || !(e.target instanceof Element)) return;
  const el = e.target.closest("button, input, select, #programmer, #fixtures-panel");
  if (!el || getComputedStyle(el).cursor !== "not-allowed") return;
  e.preventDefault();
  e.stopPropagation();
  if (e.type !== "click") return;
  const strip = $("#lock-strip");
  if (strip.hidden) { toast(`${LOCKS[document.body.dataset.lock][2]} The lock, top right, opens it.`); return; }
  strip.classList.remove("ask");
  void strip.offsetWidth;                  // (again from the start)
  strip.classList.add("ask");
}

// The padlock: the three ways the desk can stand, each with what works in it.
// (Whether going live offers the lock is in Settings, Safety.)
const WORKS = [["play", "Play"], ["sliders", "Program"], ["pen", "Edit"]];
function lockMenu(anchor) {
  const s = state.snap || {}, cur = s.lock || "design", order = Object.keys(LOCKS);
  const says = { design: "everything works", operate: "play, and make looks", locked: "GO, faders, buttons and Blackout only" };
  const el = h("div.lk", h("div.lk-ways", { role: "radiogroup", "aria-label": "What works on this desk" }, ...order.map((k, i) => {
    const asks = s.lock_has_password && i < order.indexOf(cur);
    return h("button.lk-way" + (k === cur ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(k === cur), dataset: { k }, onclick: () => { close(); if (k !== cur) setLock(k); } },
      h("span", h("b", LOCKS[k][0]), h("small", asks ? "asks for the password" : says[k])),
      ...WORKS.map(([ic, name], j) => h("i" + (j < 3 - i ? ".yes" : ""), icon(ic), h("em", name))));
  })),
  h("button.pop-go", { type: "button", onclick: () => { close(); handOver(); } }, icon("print"),
    h("span", "Hand over to a guest…", h("small", "a password to unlock, and a one-page sheet for them")), icon("caretr")));
  const close = popup(anchor, "Lock", el);
}

// The house show: a guest operator runs tonight.  Lock the desk (playing
// only, or with the programmer to busk), a password if wanted, and print
// the handover sheet: what each cue list and button does, and what to do
// when something goes wrong.
export function handOver() {
  let how = "locked";
  const pw = h("input", { type: "password", autocomplete: "new-password" });
  const sheet = h("input", { type: "checkbox", checked: true });
  const close = modal({
    title: "Hand over to a guest",
    body: h("div.small-win",
      h("p", "The show plays, and nothing in it can be changed by mistake."),
      cards("What the guest can do", [["locked", "play", "Play only", "GO, faders, buttons and Blackout"],
        ["operate", "sliders", "Play and make looks", "Program too; the show itself stays as it is"]], how, (k) => { how = k; }),
      h("label.field", h("span", "Password to unlock (you can leave it empty)"), pw),
      h("label.check", sheet, h("span", "Print a sheet for them: the cue lists, the buttons, and what to do when something goes wrong"))),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("span.grow"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("set_lock", { state: how, ...(pw.value ? { password: pw.value } : {}) }, { quiet: true });
        if (!r.ok) return;
        close();
        if (sheet.checked) window.open("/plot.html?only=handover", "_blank");
      } }, "Lock and hand over")],
  });
}

// HAZE, top left: what belongs to the desk and not to the show.  In the
// desktop app its windows and this computer's own things are here too.
async function hazeMenu(anchor) {
  const desk = await deskMenuItems();
  menu(anchor, [
    { id: "phone-btn", icon: "phone", label: "Phones and other computers…", hint: "play from a phone, or work from a second computer", run: () => import("../connect/remotepanel.js").then((m) => m.openOthers()) },
    desk.length ? { icon: "computer", label: "Screens…", hint: "what each monitor shows, the 3D in front", run: () => import("./screens.js").then((m) => m.openScreens()) } : null,
    { id: "settings-btn", icon: "setup", label: "Settings…", hint: "how it looks, the screen, safety, backups, the AI", run: () => openSettings() },
    { id: "help-btn", icon: "help", label: "Help…", hint: "getting started, the tour, what's this, report a bug", run: openHelp },
    ...(desk.length ? ["-", ...desk.filter((x) => x.id === "quit").map((x) => ({ ...x, icon: "quit" }))] : []),
  ]);
}

function renderShow() {
  const s = state.snap;
  $("#show-name").textContent = (s && s.show_file) || "Untitled show";
}

// ------------------------------------------------------------ status bar
// One thing to know each: a lamp (green: as it should be, amber: worth
// knowing, red: wrong) and plain words.  The numbers are one hover away.
const LAMP = { ok: ".go", warn: ".blind", bad: ".live" };
function item(el, tone, text, title = "") {
  el.className = "st-item" + (tone ? " " + tone : "");
  el.replaceChildren(h("i.lamp" + (LAMP[tone] || "")), text);
  el.title = title;
}

function renderStatus() {
  const s = state.snap;
  if (!s) return;
  const o = s.output || {};
  const st = outputState();
  const out = $("#st-out");
  // the error count is for the whole run; only a recent one is news
  const failing = o.errors && o.recent_error !== false;
  // (the title bar already says Blind or Live: this says what that means)
  item(out, st === "live" ? (failing ? "bad" : "ok") : "warn",
    st === "live"
      ? (failing ? `${o.errors} send error${o.errors === 1 ? "" : "s"}` + (o.last_error ? `: ${String(o.last_error).slice(0, 90)}` : "") : "The lights follow the desk")
      : st === "blind" ? "Safe to program: nothing reaches the lights" : "Output stopped",
    st === "live" ? `${o.frames_sent || 0} frames sent · ${o.hz || 0} Hz`
      : st === "blind" ? `${o.simulated_frames || 0} frames simulated` : "");
  // blackout on: said first (in Set up there is no BLACKOUT key to show it)
  if (s.blackout) item(out, "bad", "Blackout is on - nothing lights until BLACKOUT, on the right, brings the lights back", "Blackout");
  // the freeze watchdog: the lights stopped getting frames (and why was saved)
  const stall = o.stall || (o.last_stall && Date.now() / 1000 - (o.last_stall.at || 0) < 600 ? o.last_stall : null);
  if (stall) {
    item(out, "bad", o.stall ? `The desk is held up (${stall.seconds} s) - the lights are holding their last look. A report is saved: data/freeze_reports/${stall.report}`
      : `The desk was held up for ${stall.seconds} s a moment ago - send data/freeze_reports/${stall.report} so it can be fixed`,
      "The desk's output was held up. The report says what held it.");
  }
  // a backup desk standing by: its output is off on purpose
  const sb = s.standby || {};
  if (sb.following) {
    item(out, sb.error ? "bad" : "warn", `Spare desk, following ${sb.host}` + (sb.error ? `: ${String(sb.error).slice(0, 70)}` : " - output off until it takes over"));
  } else if (sb.took_over && sb.main_back) {
    item(out, "bad", "The main desk is sending too: stop its output, only one of them may send");
  }
  // frame timing: a steady beat, or the lights stutter
  const tm = $("#st-timing");
  const t = o.timing;
  tm.classList.toggle("hidden", !t);
  if (t) {
    item(tm, t.state === "steady" ? "ok" : t.state === "uneven" ? "warn" : "bad",
      t.state === "steady" ? "Smooth" : t.state === "uneven" ? "A few late frames" : "Frames stuttering",
      `DMX timing, last ${Math.round(t.window * t.period_ms / 1000)} s: every ${t.period_ms} ms; `
      + `slowest gap ${t.worst_ms} ms, ${count(t.late, "late frame")}`
      + (t.state === "steady" ? "" : ". Close other screens or heavy programs on this computer."));
  }
  // how it goes out (Art-Net, its universes, how many frames a second -
  // where to in the tooltip), then the rig: lights and channels used
  const net = $("#st-net");
  const proto = (o.transport || "artnet") === "artnet" ? "Art-Net" : String(o.transport).toUpperCase();
  const heads = s.patch || [];
  const unis = [...new Set(heads.map((x) => x.universe || 1))].sort((a, b) => a - b);
  const hz = Math.round(o.hz || 0);
  net.textContent = [proto, unis.length > 1 ? `${unis.length} universes` : `universe ${unis[0] || 1}`, hz ? `${hz} frames a second` : ""].filter(Boolean).join(", ");
  net.title = `${proto} to ${o.host || "?"}`;
  const used = heads.reduce((n, x) => n + (x.channels || (x.map || []).length || 1), 0);
  $("#st-rig").textContent = heads.length ? `${heads.length} light${heads.length === 1 ? "" : "s"}, ${used} of ${Math.max(1, unis.length) * 512} channels` : "No lights yet";
  const last = $("#st-last"), stale = s.stale_heads || [], fresh = performance.now() - (state.lastAt || -1e9) < 4000;
  const warn = stale.length && !fresh;
  const says = warn ? `Cues point at ${stale.length} unpatched light${stale.length === 1 ? "" : "s"}: ${stale.slice(0, 6).join(", ")}` : plain(state.lastAction || "");
  if (last.textContent !== says) last.textContent = says;
  last.title = says;
  last.className = "st-grow" + (warn ? " warn" : fresh ? " new" : "");
}

function renderLink() {
  const el = $("#st-feed");
  item(el, state.connected ? "ok" : "bad", state.connected ? "Connected" : "Reconnecting…");
  const banner = $("#banner");
  if (!state.connected && state.linkError && state.everConnected) {
    banner.classList.remove("hidden");
  } else banner.classList.add("hidden");
}

function syncBlind() {
  const b = (state.lite && state.lite.blind) || (state.snap && state.snap.blind) || {};
  const el = $("#blind-pill");
  if (!el) return;
  el.hidden = !b.on;
  el.textContent = b.cue ? `Preview · cue ${b.cue}` : "Preview";
}

// Fold the bar a stage at a time (undo's words, then the Copilot / Design
// words, then the rest, then the mode switch's padding) only while it doesn't fit the window.
let fitQueued = false;
function fitTopbar() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    const tb = $(".topbar");
    const stage = (n) => { if (tb.dataset.fit !== String(n)) tb.dataset.fit = String(n); };
    stage(0);
    for (let n = 1; n <= 5 && tb.scrollWidth > tb.clientWidth + 1; n++) stage(n);
    // (what stands over the box to ask in - no contact, a DJ's wish - lies exactly on it)
    const box = $(".cmd-group"), r = box && box.getBoundingClientRect(), root = document.documentElement.style;
    if (r && r.width) { root.setProperty("--ask-x", `${Math.round(r.left + r.width / 2)}px`); root.setProperty("--ask-w", `${Math.round(r.width)}px`); }
  });
}

// A newer Haze is out (the installed app; app/system/updates.py): a quiet pill by
// the name - Download opens its page in the browser; Not now hides it for
// that version.  Never during a show's live work: it's only shown, not pushed.
async function showUpdate() {
  let u = (state.status && state.status.update) || {};
  if (!u.installed) return;
  if (!u.available && !u.off) {
    // the first look of the day starts the check in the background: ask again in a while
    await new Promise((ok) => setTimeout(ok, 20000));
    try { u = (await post("/api/update", {})) || {}; } catch (e) { return; }
  }
  if (!u.available || u.dismissed) return;
  const brand = document.querySelector(".topbar .brand");
  if (!brand || document.querySelector(".update-pill")) return;
  const pill = h("button.update-pill", { type: "button", title: `You have Haze ${u.version}. ${u.notes ? u.notes.slice(0, 200) : ""}`,
    onclick: (e) => menu(e.currentTarget, [
      { icon: "down", label: `Download Haze ${u.latest}`, hint: "opens its page - install it when there's no show on", run: () => window.open(u.url || u.page, "_blank", "noopener") },
      u.page && u.page !== u.url ? { icon: "book", label: "What's new", run: () => window.open(u.page, "_blank", "noopener") } : null,
      { icon: "clear", label: "Not now", hint: "not for this version", run: async () => { await post("/api/update", { dismiss: true }).catch(() => {}); pill.remove(); } },
    ].filter(Boolean)) }, `Haze ${u.latest} is out`);
  brand.after(pill);
}

export function initTopbar() {
  showUpdate().catch(() => {});
  addEventListener("resize", fitTopbar);
  new MutationObserver(fitTopbar).observe($(".topbar"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  fitTopbar();
  on("snapshot", syncBlind);
  on("lite", syncBlind);
  $("#blind-pill").addEventListener("click", (e) => {
    const b = (state.snap && state.snap.blind) || {};
    menu(e.currentTarget, [
      b.cue ? { icon: "save", label: `Save into cue ${b.cue}`, hint: `cue list ${b.playback}`, run: () => run("record_cue", { playback: b.playback, cue: b.cue, mode: "replace" }, { toast: true }) } : null,
      { icon: "clear", label: b.cue ? "Leave without saving" : "Leave preview", run: () => run("blind", { state: false }, { toast: true }) },
    ].filter(Boolean));
  });
  // Live, the same button stops sending - so it takes a 0.6 s hold (it
  // fills while held), never one stray tap.  From the keyboard it asks.
  const arm = $("#out-arm");
  let holdTimer = 0, held = false, byPointer = false;
  const cancel = () => { clearTimeout(holdTimer); arm.classList.remove("holding"); };
  arm.addEventListener("pointerdown", (e) => {
    byPointer = true;
    if (outputState() !== "live" || e.button !== 0) return;
    held = false;
    arm.classList.add("holding");
    holdTimer = setTimeout(() => { held = true; arm.classList.remove("holding"); stopOutput({ toast: true }); }, 600);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) arm.addEventListener(ev, cancel);
  arm.addEventListener("click", async () => {
    const pointer = byPointer;
    byPointer = false;
    if (outputState() !== "live") { if (!held) goLive(); held = false; return; }
    if (held) { held = false; return; }
    if (pointer) { toast("Hold to stop sending to the lights"); return; }
    if (await confirmBox("Stop sending to the lights?", "They hold the look they have now.", { ok: "Stop", danger: true, pic: "stop" })) stopOutput({ toast: true });
  });
  for (const b of [$("#out-state"), $("#vis-out")]) if (b) b.addEventListener("click", (e) => outputMenu(e.currentTarget));
  $("#undo-btn").addEventListener("click", () => run("undo", {}, { toast: true }));
  // the last changes in words: undo back to any of them (one at a time,
  // newest first, so each comes back with a Ctrl+Shift+Z)
  const more = $("#undo-more");
  if (more) more.addEventListener("click", (e) => undoMenu(e.currentTarget));
  $("#redo-btn").addEventListener("click", () => run("redo", {}, { toast: true }));
  $("#lock-btn").addEventListener("click", (e) => lockMenu(e.currentTarget));
  for (const ev of ["pointerdown", "mousedown", "click"]) $(".workspace").addEventListener(ev, lockedPress, true);
  on("page", renderLock);
  $("#show-btn").addEventListener("click", (e) => openShowMenu(e.currentTarget));
  $("#haze-btn").addEventListener("click", (e) => hazeMenu(e.currentTarget));
  $("#view3d-btn").addEventListener("click", () => import("../view3d/view3d.js").then((m) => m.open3d()));
  on("snapshot", () => { renderOutput(); renderUndo(); renderLock(); renderShow(); renderStatus(); });
  on("lite", () => { renderOutput(); renderUndo(); renderLock(); renderStatus(); });
  on("action", renderStatus);
  on("link", renderLink);
  void h;
}
