// Arrange: what its side panel holds (arrangepanel.js) - Add, Draw, Room and
// the settings of whatever is picked - and the floor-plan upload with its
// two-point scale.  Every change is one engine action, so Undo takes it back.
import { VenueEditor } from "/js/stage/editor.js";
import { run, select } from "../core/actions.js";
import { on, state } from "../core/store.js";
import { $, anyModal, h, toast, typingInField } from "../core/ui.js";
import { in3d } from "../view3d/view3d.js";
import { paintAdd, venue } from "./addtab.js";
import { arrangeBack, initArrangePanel, itemPicked, repaint, setPanel } from "./arrangepanel.js";
import { hint, onDrawn, onMeasure, paintDraw } from "./drawtab.js";
import { followed, renderInspector, renderMulti } from "./itemcard.js";
import { openRoomDialog } from "./roomdialog.js";
import { uploadPlan } from "./roomfiles.js";
import { paintRoom, venuePicker } from "./roomtab.js";


export let stage = null;
export let editor = null;
export let arranging = false;

export function setArranging(on) {
  if (!stage) { if (on) in3d("arrange"); return; }         // (no 3D in this window: its own window arranges)
  arranging = !!on;
  document.body.classList.toggle("arranging", arranging);
  $("#arrange-btn").classList.toggle("on", arranging);
  $("#arrange-btn").setAttribute("aria-pressed", String(arranging));
  setPanel(arranging);
  stage.setEditing(arranging, editor);
  if (arranging) {
    const v = venue();
    const empty = !(v.rigging || []).length && !((v.room || {}).outline || []).length && !(v.objects || []).length;
    let seen = false;
    try { seen = !!localStorage.getItem("haze.setupSeen"); localStorage.setItem("haze.setupSeen", "1"); } catch (e) { seen = true; }
    if (empty && !seen) setTimeout(() => openRoomDialog(), 300);
  }
  if (!arranging) { hint(null); renderInspector(null); }
  $("#stage-hint").textContent = arranging
    ? `Arrange: click a light, truss, object or zone to move it · W move · E turn · Del delete · Esc done`
    : "Drag to turn · right-drag to slide · scroll to zoom · click a light to select it";
}


export function initVenuePanel(theStage) {
  const offPick = on("snapshot", () => { offPick(); venuePicker(); });   // the first snapshot only
  stage = theStage;
  editor = new VenueEditor(stage, {
    onSelect: (sel) => renderInspector(sel),
    onMulti: (ids) => renderMulti(ids),
    pickLight: (head, ev) => select([head], { add: ev.shiftKey || ev.ctrlKey || ev.metaKey }),
    selectedHeads: () => (state.snap && state.snap.selected) || [],
    moveLights: (moves, snap) => run("place_many", { moves, rig: snap ? snap.rig : null }, snap ? { toast: true } : {}),
    moveLight: (head, changes) => run("set_place", { head, ...changes }),
    updateItem: (id, changes) => run("venue_update", { id, changes }).then((r) => { askTurned(r); return followed(r); }),
    moveSet: (id, by) => run("venue_set_move", { id, ...by }).then(followed),
    updateStage: (changes) => run("venue_stage", changes),
    updateUnderlay: (changes) => run("venue_underlay", changes),
    onMeasure,
    onDrawn,
    onDrawProgress: (kind, n, len, typed, extra) => {
      if (!kind) { hint(null); return; }
      const live = $("#draw-hint output");
      if (live) live.textContent = [typed ? `${typed}▏m ↵` : len ? `${len.toFixed(2)} m` : "", extra].filter(Boolean).join(" · ");
    },
  });
  window.hazeEditor = editor;
  initArrangePanel({
    paint: (k) => ({ add: paintAdd, draw: paintDraw, room: paintRoom }[k])($("#arr-tab")),
    item: () => !!(editor.sel || editor.multi.length),
    letGo: () => editor.select(null),
  });

  $("#arrange-btn").addEventListener("click", () => setArranging(!arranging));
  $("#vt-move").addEventListener("click", () => { editor.setMode("translate"); modeButtons(); });
  $("#vt-rotate").addEventListener("click", () => { editor.setMode("rotate"); modeButtons(); });
  $("#vt-done").addEventListener("click", () => setArranging(false));
  $("#plan-file").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) uploadPlan(f);
  });
  const modeButtons = () => {
    $("#vt-move").classList.toggle("on", editor.mode === "translate");
    $("#vt-rotate").classList.toggle("on", editor.mode === "rotate");
  };
  modeButtons();

  document.addEventListener("keydown", (ev) => {
    if (!arranging || typingInField(ev) || anyModal()) return;
    if (document.querySelector(".menu")) return;    // Esc closes the open menu first
    if (editor.drawing) return;                      // the editor takes its own keys
    const k = ev.key.toLowerCase();
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (k === "w") { editor.setMode("translate"); modeButtons(); ev.stopImmediatePropagation(); }
    else if (k === "e") { editor.setMode("rotate"); modeButtons(); ev.stopImmediatePropagation(); }
    else if ((ev.key === "Delete" || ev.key === "Backspace") && editor.sel) {
      const s = editor.sel.type === "vertex" ? editor.sel.parent : editor.sel;
      if (s.type === "rig" || s.type === "object" || s.type === "zone") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        const whole = !!s.set;
        run("venue_remove", { id: s.id, whole }).then((r) => { if (r.ok) toast(whole ? "The whole set is gone" : "Deleted", "ok", 7000, { label: "Undo", run: () => run("undo") }); });
        editor.select(null);
      }
    } else if (ev.key === "Escape") {
      if (!arrangeBack(() => editor.select(null))) setArranging(false);
      ev.stopImmediatePropagation();
    }
  }, true);

  // keep the inspector in step with the engine
  let venueSig = "";
  on("snapshot", (snap) => {
    if (!arranging) return;
    if (editor.sel) renderInspector(editor.sel);
    setTimeout(() => itemPicked(false), 300);          // (what was picked may have gone with an undo)
    const sig = JSON.stringify([snap.venue, snap.venues]);
    if (sig === venueSig) return;
    venueSig = sig;
    if (!typingInField({ target: document.activeElement })) repaint();
  });
}

// A truss turned on screen turns its lights - and an aimed look then swings
// the REAL lights round to match.  Right when the real truss was turned too;
// wrong when only the drawing was off, so ask (B1: "rotating a truss
// inverts the lighting in real life").
export function askTurned(r) {
  const turned = r && r.turned;
  const n = turned ? Object.keys(turned).length : 0;
  if (!n) return;
  const box = $("#toasts");
  if (!box) return;
  box.querySelectorAll(".toast.turned").forEach((t) => t.remove());
  const t = h("div.toast.turned",
    h("div", `${n} light${n > 1 ? "s" : ""} turned with the truss. Did the real truss turn too?`),
    h("div.row-btns",
      h("button.btn.small.primary", { onclick: () => t.remove() }, "Yes, it turned"),
      h("button.btn.small", { title: "The real lights keep pointing where they did: only the drawing turns",
        onclick: async () => { t.remove(); await run("keep_facing", { heads: turned }, { toast: true }); } }, "No, only in the app")));
  box.append(t);
  setTimeout(() => t.remove(), 15000);
}
