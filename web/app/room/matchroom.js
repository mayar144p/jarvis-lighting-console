// Match the real room: every real light put on a few crosses on the floor,
// and the desk knows how it really hangs (app/engine/match.py).  From then on
// a light put somewhere in the 3D, a cue made at home, an effect - all land
// at that same place in the real room.
//
// Three steps in one window: the crosses, light by light onto them, and all
// of them at one spot to see that they meet.  The desk holds the session, so
// a phone on the floor shows the same step and can do the moving.
import { h, modal, toast } from "../core/ui.js";
import { run } from "../core/actions.js";
import { state, patch, selected, on } from "../core/store.js";
import { gather, markWords, matchPad, matchPlan, offWords } from "./matchplan.js";

const now = () => (state.lite && state.lite.matching) || null;
const isMover = (x) => (x.map || []).includes("pan") && (x.map || []).includes("tilt");
let paint = () => {};
// (the answer brings the step it led to: the window needn't wait for the desk's next word)
const took = (r) => { if (r && r.ok && "matching" in r) { state.lite = { ...(state.lite || {}), matching: r.matching }; paint(); } return r; };
const ask = async (step, more = {}) => took(await run("match_room", { step, ...more }, { silentError: true, quiet: true }));

let open = false;

/** `heads`: only these lights (else the ones selected, else every moving light). */
export async function openMatchRoom(heads = null) {
  if (open) return;
  const pick = (nums) => (nums || []).filter((n) => patch().some((x) => x.head_no === n && isMover(x)));
  if (!patch().some(isMover)) { toast("Add a moving light first: this matches lights that pan and tilt"); return; }
  if (!now()) {
    const mine = pick(heads).length ? pick(heads) : pick(selected()).length > 1 ? pick(selected()) : [];
    const r = await ask("start", mine.length ? { heads: mine } : {});
    if (!r.ok) { toast(r.error || "That didn't start"); return; }
  }
  open = true;
  let marks = null;                                 // the crosses while one is dragged
  let sig = "", gone = false;
  const seen = () => { const m = now(); return m && marks && m.step === "marks" ? { ...m, marks } : m; };

  const move = gather((right, away) => ask("move", { right: +right.toFixed(3), away: +away.toFixed(3) }));
  const spot = gather(() => ask("check", { x: +want[0].toFixed(2), z: +want[1].toFixed(2) }));
  let want = [0, 0];
  const plan = matchPlan({
    onMark: (i, x, z, done) => {
      if (done) { if (marks) ask("marks", { marks: marks.map((p) => [p.x, p.z]) }).then(() => { marks = null; paint(); }); return; }
      const m = now();
      if (!m) return;
      marks = marks || m.marks.map((p) => ({ ...p }));
      const p = marks[i];
      p.side_m = Math.max(0, p.side_m + (p.side === "right wall" ? p.x - x : x - p.x)); p.deep_m += z - p.z;
      p.x = x; p.z = z;
      paint();
    },
    onDrag: move,
    onSpot: (x, z) => { want = [x, z]; spot(1, 1); },
  });
  const side = h("div.mr-side");
  const steps = h("ol.mr-steps", { "aria-label": "Steps" });

  const here = async () => {
    const r = took(await run("match_here", {}, { silentError: true, quiet: true }));
    if (!r.ok) toast(r.error || "The desk didn't answer");
  };
  const other = () => ask("other");

  // what would keep the real light dark or still
  const trouble = () => {
    const s = state.snap || {}, l = state.lite || {};
    if (l.blackout ?? s.blackout) return ["Blackout is on, so the light is dark.", "Blackout off", () => run("blackout", { state: 0 })];
    if ((l.master ?? s.master ?? 100) < 15) return ["The master is almost at zero, so the light is dark.", "Master to full", () => run("master", { level: 100 })];
    if (!s.live) return ["The desk isn't live, so the real light doesn't move.", "Go live…", () => import("../shell/topbar.js").then((m) => m.goLive())];
    return null;
  };
  const note = () => {
    const t = trouble();
    return t ? h("div.mr-note", h("span", t[0]), h("button.btn.small", { type: "button", onclick: t[2] }, t[1])) : null;
  };
  const rows = (m) => h("div.mr-lights", { role: "list" }, ...m.heads.map((x) => {
    const at = m.step === "aim" && x.n === m.head, bad = x.off !== null && x.off !== undefined && x.off > 0.4;
    return h("button.mr-light" + (at ? ".on" : ""), { type: "button", role: "listitem", title: x.off === null || x.off === undefined ? "Go to this light" : "Match this light again", onclick: () => ask("go", { head: x.n }) },
      h("span.mr-no", String(x.n)), h("span.mr-name", x.name),
      at ? h("span.mr-dots", ...m.marks.map((_p, i) => h("i" + (x.got.includes(i) ? ".got" : i === m.mark ? ".on" : "")))) : null,
      h("span.mr-off" + (bad ? ".bad" : x.off !== null && x.off !== undefined ? ".good" : ""), at ? "" : offWords(x.off) || "not yet"));
  }));

  const sides = {
    marks: (m) => [
      h("h3", `Put ${m.marks.length} crosses on the floor`),
      h("p.mr-say", "Tape them down where the plan shows. Measure from the wall and from the ", m.marks[0].deep, ". If something stands there, drag the cross somewhere free."),
      h("div.mr-marks", ...m.marks.map((p, i) => h("button.mr-mark" + (i === plan.picked ? ".on" : ""), { type: "button", onclick: () => { plan.pick(i); sig = ""; paint(); } },
        h("b", String(i + 1)), h("span", markWords(p))))),
      h("p.mr-tip", "They stay with the room. The next time, you only need the tape."),
      h("span.grow"),
      h("button.btn.primary.mr-go", { type: "button", dataset: { first: "1" }, onclick: () => ask("go").then((r) => { if (!r.ok) toast(r.error); }) }, "The crosses are down")],
    aim: (m) => {
      const me = m.heads.find((x) => x.n === m.head) || {}, k = m.heads.indexOf(me);
      return [
        h("div.mr-count", `Light ${k + 1} of ${m.heads.length}`),
        h("h3", me.name || ""),
        h("p.mr-big", "Put its beam on cross ", h("b", String(m.mark + 1))),
        m.again && m.first ? h("div.mr-note", "Its crosses didn't agree with each other. Once more, from the start.") : null,
        note(),
        matchPad(move),
        h("button.btn.primary.mr-go", { type: "button", dataset: { first: "1" }, onclick: here }, "It's on the cross"),
        h("div.mr-way", h("span", "Nowhere near it, or the arrows send it the wrong way?"),
          h("button.btn.small", { type: "button", title: "The light may hang back to front, or run backwards. Each press tries the next way.", onclick: other }, "Try another way round")),
        h("div.mr-row", h("button.btn.small.ghost", { type: "button", onclick: () => ask("back").then((r) => { if (!r.ok) toast(r.error); }) }, "Back"),
          h("button.btn.small.ghost", { type: "button", title: "This light can't reach this cross", onclick: () => ask("skip") }, "It can't reach this one")),
        rows(m)];
    },
    check: (m) => [
      h("h3", "Do they all meet?"),
      h("p.mr-say", "Click anywhere on the plan and every light goes there. If one lands beside the others, click it below to match it again."),
      note(),
      ...(m.news || []).map((t) => h("p.mr-news", t)),
      rows(m),
      h("div.mr-row", h("span.grow"), h("button.btn.small.ghost", { type: "button", title: "These lights go back to how they are drawn (Undo brings the matches back)",
        onclick: () => run("match_forget", { heads: m.heads.map((x) => x.n) }, { toast: true }).then((r) => { if (r.ok) close(); }) }, "Forget the matches")),
      h("p.mr-tip", "From now on, where you put a light in the 3D is where it lands in the room. Your saved cues and buttons follow too."),
      h("button.btn.primary.mr-go", { type: "button", dataset: { first: "1" }, onclick: () => close() }, "Done")],
  };
  paint = () => {
    const m = seen();
    if (!m) { if (!gone) { gone = true; close(); } return; }                   // (stopped on the phone)
    plan.draw({ venue: (state.snap || {}).venue, patch: patch(), m });
    const s = JSON.stringify([m.step, m.head, m.mark, m.again, m.heads, m.news, m.marks, plan.picked, (trouble() || [])[0]]);
    if (s === sig) return;
    sig = s;
    const at = { marks: 0, aim: 1, check: 2 }[m.step];
    steps.replaceChildren(...["Crosses", "Lights", "Check"].map((t, i) => h("li" + (i === at ? ".on" : i < at ? ".done" : ""), { "aria-current": i === at ? "step" : null },
      h("button", { type: "button", disabled: i > at && !m.heads.some((x) => x.off !== null && x.off !== undefined) || i === at,
        onclick: () => ask(["marks", "go", "check"][i]) }, t))));
    const list = side.querySelector(".mr-lights"), top = list ? list.scrollTop : 0;
    side.dataset.step = m.step;
    side.replaceChildren(...sides[m.step](m).filter(Boolean));
    const l2 = side.querySelector(".mr-lights"), cur = l2 && l2.querySelector(".on");
    if (l2) { l2.scrollTop = top; if (cur) cur.scrollIntoView({ block: "nearest" }); }
  };
  const offs = [on("lite", () => paint()), on("snapshot", () => paint())];
  const keys = (e) => {
    const m = now();
    if (!m || m.step !== "aim" || e.target.closest("input, select, textarea")) return;
    const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const by = e.shiftKey ? 0.02 : e.repeat ? 0.15 : 0.05;
    move(d[0] * by, d[1] * by);
  };
  document.addEventListener("keydown", keys, true);
  const close = modal({
    title: "Match the real room",
    body: h("div.mr", h("div.mr-left", plan.el), side),
    onClose: () => {
      open = false; gone = true; paint = () => {};
      document.removeEventListener("keydown", keys, true);
      offs.forEach((f) => typeof f === "function" && f());
      if (now()) ask("stop");
    },
  });
  const head = side.closest(".modal").querySelector(".modal-head");
  head.querySelector("h2").after(steps, h("button.btn.small", { type: "button", title: "The phone shows the same step, and its arrows move the light", onclick: () => import("../connect/remotepanel.js").then((r) => r.openOthers()) }, "Do it from a phone…"));
  paint();
}
