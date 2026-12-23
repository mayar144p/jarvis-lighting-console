// The title bar: the show, what leaves this computer, undo, the lock; and
// the status bar under the desk.
import { state, on, outputState } from "./store.js";
import { post } from "./api.js";
import { run } from "./actions.js";
import { $, h, menu, modal, confirmBox, promptBox, toast, plain } from "./ui.js";
import { openShowMenu, openSettings, openHelp } from "./dialogs.js";

// how an undo step reads in the top bar (the action's name otherwise)
const UNDO_NAMES = {
  quick_from_programmer: "make button", quick_set: "button edit", run_fx: "effect", set_position: "position",
  set_colour: "colour", set_intensity: "level", attach_heads: "put on rig", venue_update: "venue edit",
  venue_add: "venue add", aim_at: "aim", aim_spot: "aim", record_cue: "record cue", clear_programmer: "clear",
};

// the output's state in a word (the status bar says what it means)
const LABELS = {
  blind: ["Blind", ""],
  armed: ["Ready", "output stopped"],
  live: ["Live", ""],
};

export async function goLive() {
  const s = state.snap || {};
  const host = (s.output && s.output.host) || "the network";
  const ok = await confirmBox("Go live",
    `Send DMX to ${host}?\n\nEvery fixture on the rig will do what the desk says, starting now. BLACKOUT and Stop are one click away.`,
    { ok: "Go live", danger: true });
  if (!ok) return;
  if (s.dry_run) {
    const r = await run("set_dry_run", { state: false, confirm: true });
    if (!r.ok) return;
  }
  const r = await run("set_output", { state: 1, confirm: true });
  if (r.ok) toast("Live - sending to " + host, "ok");
}

// Stopping the output ends the night: the recap is offered as a bar.
async function stopOutput(opts = {}) {
  const r = await run("set_output", { state: 0 }, opts);
  if (r.ok && r.recap) import("./recap.js").then((m) => m.offerRecap(r.recap));
  return r;
}

function outputMenu(anchor) {
  const st = outputState();
  menu(anchor, [
    st !== "live" ? { label: "Go live…", run: goLive } : null,
    st === "live" ? { label: "Stop sending", hint: "rig holds its last look", run: () => stopOutput() } : null,
    st !== "blind" ? { label: "Back to blind", hint: "safe", run: async () => {
      await run("set_dry_run", { state: true });
      toast("Blind - nothing leaves this computer");
    } } : null,
    "-",
    { label: "Blackout", run: () => run("blackout", { state: 1 }) },
    "-",
    { label: "The night's recap…", hint: "how long, cues, buttons, what didn't work", run: () => import("./recap.js").then((m) => m.openRecap()) },
  ]);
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
  $("#out-state").title = st === "live" ? "Live: the lights follow the desk. Click for Stop, Blind and Blackout"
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

const LOCKS = {
  design: ["Design", "Design: edit anything"],
  operate: ["Operate", "Operate: the show runs, the show cannot be edited"],
  locked: ["Locked", "Locked: the show runs and the patch is frozen"],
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
}

function lockMenu(anchor) {
  const s = state.snap || {};
  const cur = s.lock || "design";
  const setTo = async (target) => {
    if (cur !== "design" && s.lock_has_password && target === "design") {
      const pw = await promptBox("Unlock", "Password", "", { ok: "Unlock" });
      if (pw === null) return;
      run("unlock", { password: pw }, { toast: true });
      return;
    }
    run("set_lock", { state: target }, { toast: true });
  };
  menu(anchor, [
    { label: (cur === "design" ? "✓ " : "") + "Design", hint: "edit anything", run: () => setTo("design") },
    { label: (cur === "operate" ? "✓ " : "") + "Operate", hint: "play and busk with the programmer - the show can't be edited", run: () => setTo("operate") },
    { label: (cur === "locked" ? "✓ " : "") + "Locked", hint: "playing only: GO, faders, buttons, blackout", run: () => setTo("locked") },
    "-",
    { label: "Lock with a password…", run: async () => {
      const pw = await promptBox("Lock with a password", "Password (needed to unlock)", "", { ok: "Lock" });
      if (pw) run("set_lock", { state: "operate", password: pw }, { toast: true });
    } },
    { label: "Hand over to a guest…", hint: "lock it and print a one-page sheet for tonight's operator", run: handOver },
  ]);
}

// The house show: a guest operator runs tonight.  Lock the desk (playing
// only, or with the programmer to busk), a password if wanted, and print
// the handover sheet: what each cue list and button does, and what to do
// when something goes wrong.
export function handOver() {
  const how = h("select", h("option", { value: "locked" }, "Playing only: GO, faders, buttons, blackout"),
    h("option", { value: "operate" }, "Playing and busking: the programmer too, the show can't be edited"));
  const pw = h("input", { type: "password", placeholder: "optional", autocomplete: "new-password" });
  const sheet = h("input", { type: "checkbox", checked: true });
  const close = modal({
    title: "Hand over to a guest",
    body: h("div.field",
      h("p", "For a guest operator or the house: the show plays, but nothing can be changed by mistake."),
      h("label", "They can ", how),
      h("label", "Password to unlock ", pw),
      h("label.check", sheet, " Print the handover sheet (cue lists, buttons, what to do if something goes wrong)")),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("span.grow"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("set_lock", { state: how.value, ...(pw.value ? { password: pw.value } : {}) }, { toast: true });
        if (!r.ok) return;
        close();
        if (sheet.checked) window.open("/plot.html?only=handover", "_blank");
      } }, "Lock and hand over")],
  });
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
    item(out, sb.error ? "bad" : "warn", `Backup desk, following ${sb.host}` + (sb.error ? `: ${String(sb.error).slice(0, 70)}` : " - output off until it takes over"));
  } else if (sb.took_over && sb.main_back) {
    item(out, "bad", "The main desk is back and this backup desk is sending too: stop one of them");
  }
  // frame timing: a steady beat, or the lights stutter
  const tm = $("#st-timing");
  const t = o.timing;
  tm.classList.toggle("hidden", !t);
  if (t) {
    item(tm, t.state === "steady" ? "ok" : t.state === "uneven" ? "warn" : "bad",
      t.state === "steady" ? "Smooth" : t.state === "uneven" ? "A few late frames" : "Frames stuttering",
      `DMX timing, last ${Math.round(t.window * t.period_ms / 1000)} s: every ${t.period_ms} ms; `
      + `slowest gap ${t.worst_ms} ms, ${t.late} late frame(s)`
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
  $("#st-last").textContent = plain(state.lastAction || "");
  const stale = s.stale_heads || [];
  if (stale.length) {
    $("#st-last").textContent = `Cues point at ${stale.length} unpatched light${stale.length === 1 ? "" : "s"}: ${stale.slice(0, 6).join(", ")}`;
    $("#st-last").className = "st-grow warn";
  } else {
    $("#st-last").className = "st-grow";
  }
}

function renderLink() {
  const el = $("#st-feed");
  item(el, state.connected ? "ok" : "bad", state.connected ? "Connected" : "Reconnecting…");
  const banner = $("#banner");
  if (!state.connected && state.linkError && state.everConnected) {
    banner.className = "banner";
    banner.textContent = "Lost contact with the desk's server - reconnecting. Nothing you do here reaches the rig until it is back.";
  } else if (banner.textContent.startsWith("Lost contact")) {
    banner.className = "banner hidden";
    banner.textContent = "";
  }
}

function syncBlind() {
  const b = (state.lite && state.lite.blind) || (state.snap && state.snap.blind) || {};
  const el = $("#blind-pill");
  if (!el) return;
  el.hidden = !b.on;
  el.textContent = b.cue ? `Preview · cue ${b.cue}` : "Preview";
}

function syncOperator() {
  const o = (state.lite && state.lite.ai_operator) || {};
  const el = $("#op-pill");
  if (!el) return;
  el.hidden = !o.on;
  el.textContent = o.on ? (o.busy ? "AI running · thinking…" : "AI running" + (o.last ? " · " + o.last : "")) : "";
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
  });
}

// A newer Haze is out (the installed app; app/updates.py): a quiet pill by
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
      { label: `Download Haze ${u.latest}`, hint: "opens its page - install it when there's no show on", run: () => window.open(u.url || u.page, "_blank", "noopener") },
      u.page && u.page !== u.url ? { label: "What's new", run: () => window.open(u.page, "_blank", "noopener") } : null,
      { label: "Not now", hint: "not for this version", run: async () => { await post("/api/update", { dismiss: true }).catch(() => {}); pill.remove(); } },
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
  on("lite", syncOperator);
  $("#op-pill").addEventListener("click", (e) => menu(e.currentTarget, [
    { label: "I've got it", hint: "stop the AI - the lights stay as they are", run: async () => { await post("/api/console/assistant", { operator: "stop" }); toast("You have the lights", "ok"); } },
    { label: "What it's doing…", run: () => import("./aioperator.js").then((m) => m.openOperator()) },
  ]));
  $("#blind-pill").addEventListener("click", (e) => {
    const b = (state.snap && state.snap.blind) || {};
    menu(e.currentTarget, [
      b.cue ? { label: `Record into cue ${b.cue}, cue list ${b.playback}`, hint: "replace it with the programmer", run: () => run("record_cue", { playback: b.playback, cue: b.cue, mode: "replace" }, { toast: true }) } : null,
      { label: "Leave preview", hint: "drops what wasn't recorded", run: () => run("blind", { state: false }, { toast: true }) },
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
    if (await confirmBox("Stop sending", "Stop sending DMX? The rig holds its last look.", { ok: "Stop", danger: true })) stopOutput({ toast: true });
  });
  for (const b of [$("#out-state"), $("#vis-out")]) if (b) b.addEventListener("click", (e) => outputMenu(e.currentTarget));
  $("#undo-btn").addEventListener("click", () => run("undo", {}, { toast: true }));
  // the last changes in words: undo back to any of them (one at a time,
  // newest first, so each comes back with a Ctrl+Shift+Z)
  const more = $("#undo-more");
  if (more) more.addEventListener("click", (e) => {
    const steps = ((state.snap && state.snap.undo) || {}).steps || [];
    const ago = (s) => (s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`);
    menu(e.currentTarget, steps.map((s, i) => ({
      label: (i === 0 ? "Undo: " : `Undo ${i + 1} changes, back to before: `) + s.label,
      hint: ago(s.ago),
      run: async () => { for (let k = 0; k <= i; k++) await run("undo", {}); toast(`Undid ${i + 1} change${i ? "s" : ""} - Redo brings them back`, "ok"); },
    })));
  });
  $("#redo-btn").addEventListener("click", () => run("redo", {}, { toast: true }));
  $("#lock-btn").addEventListener("click", (e) => lockMenu(e.currentTarget));
  $("#show-btn").addEventListener("click", (e) => openShowMenu(e.currentTarget, menu));
  $("#settings-btn").addEventListener("click", () => openSettings());
  $("#view3d-btn").addEventListener("click", () => import("./view3d.js").then((m) => m.open3d()));
  $("#phone-btn").addEventListener("click", () => import("./remotepanel.js").then((m) => m.openPhoneQr()));
  // (the desktop app's Desk -> Other computers, phones and tablets -> Show the QR code)
  if (window.hazeDesk && window.hazeDesk.onDo) window.hazeDesk.onDo((what) => { if (what === "phoneqr") import("./remotepanel.js").then((m) => m.openPhoneQr()); });
  $("#help-btn").addEventListener("click", openHelp);
  on("snapshot", () => { renderOutput(); renderUndo(); renderLock(); renderShow(); renderStatus(); });
  on("lite", () => { renderOutput(); renderUndo(); renderLock(); renderStatus(); });
  on("action", renderStatus);
  on("link", renderLink);
  void h;
}
