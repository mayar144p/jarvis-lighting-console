// "Match the real room" on a phone: the desk's step (app/matchroom.js), with
// the arrows in your hand while you stand at the cross on the floor.
import { gather, markWords, matchPad, matchPlan, offWords } from "../app/room/matchplan.js";

/** `h` and `act` are the remote's own; `get()` gives {m, snap}. */
export function matchView(h, act, get) {
  let marks = null, sig = "", want = [0, 0];
  const ask = (step, more = {}) => act("match_room", { step, ...more }).catch(() => ({}));
  const move = gather((right, away) => ask("move", { right: +right.toFixed(3), away: +away.toFixed(3) }));
  const spot = gather(() => ask("check", { x: +want[0].toFixed(2), z: +want[1].toFixed(2) }));
  const plan = matchPlan({
    onMark: (i, x, z, done) => {
      if (done) { if (marks) ask("marks", { marks: marks.map((p) => [p.x, p.z]) }).then(() => { marks = null; }); return; }
      marks = marks || get().m.marks.map((p) => ({ ...p }));
      const p = marks[i];
      p.side_m = Math.max(0, p.side_m + (p.side === "right wall" ? p.x - x : x - p.x)); p.deep_m += z - p.z;
      p.x = x; p.z = z;
      draw();
    },
    onDrag: move,
    onSpot: (x, z) => { want = [x, z]; spot(1, 1); },
  });
  const buzz = () => { if (navigator.vibrate) navigator.vibrate(15); };
  const go = (label, fn) => h("button.rm-mr-go", { type: "button", onclick: () => { buzz(); fn(); } }, label);
  const small = (label, fn) => h("button.rm-mr-btn", { type: "button", onclick: fn }, label);
  const top = h("div.rm-mr-top"), low = h("div.rm-mr-low");
  const el = h("div.rm-mr", top, h("div.rm-mr-plan", plan.el), low);

  const parts = {
    marks: (m) => [
      [h("b", `Put ${m.marks.length} crosses on the floor`), h("small", "Tape each one down where it says. Drag it on the plan if something stands there.")],
      [h("div.rm-mr-pick", ...m.marks.map((_p, i) => h("button" + (i === plan.picked ? ".on" : ""), { type: "button", "aria-label": `Cross ${i + 1}`, onclick: () => { plan.pick(i); draw(); } }, h("i", String(i + 1))))),
        h("p.rm-mr-where", markWords(m.marks[plan.picked] || m.marks[0])),
        go("The crosses are down", () => ask("go"))]],
    aim: (m) => {
      const k = m.heads.findIndex((x) => x.n === m.head), me = m.heads[k] || {};
      return [
        [h("small", `Light ${k + 1} of ${m.heads.length}: ${me.name || ""}`), h("b", "Put its beam on cross ", h("i", String(m.mark + 1))),
          m.again && m.first ? h("small.rm-mr-warn", "Its crosses didn't agree with each other. Once more, from the start.") : null, dark()],
        [matchPad(move), go("It's on the cross", () => act("match_here").catch(() => {})),
          h("div.rm-mr-row", small("Back", () => ask("back")), small("Try another way round", () => ask("other")), small("Can't reach it", () => ask("skip")))]];
    },
    check: (m) => [
      [h("b", "Do they all meet?"), h("small", "Tap anywhere on the plan and every light goes there."), dark()],
      [h("div.rm-mr-marks", ...m.heads.map((x) => h("button.rm-mr-mark", { type: "button", onclick: () => ask("go", { head: x.n }) }, h("i", String(x.n)), h("span", x.name), h("em", offWords(x.off) || "not yet")))),
        go("Done", () => ask("stop"))]],
  };
  const dark = () => {
    const { snap, lite } = get();
    return (lite.blackout ?? snap.blackout) ? h("small.rm-mr-warn", "Blackout is on, so the light is dark.")
      : (lite.master ?? snap.master ?? 100) < 15 ? h("small.rm-mr-warn", "The master is almost at zero, so the light is dark.")
        : !(lite.live ?? snap.live) ? h("small.rm-mr-warn", "The desk isn't live yet: press Go live on the desk.") : null;
  };
  const draw = () => {
    const { m: now, snap, lite } = get();
    if (!now) return;
    const m = marks && now.step === "marks" ? { ...now, marks } : now;
    if (now.step !== "marks") marks = null;
    plan.draw({ venue: snap.venue, patch: snap.patch || [], m });
    const s = JSON.stringify([m.step, m.head, m.mark, m.again, m.heads, m.marks, plan.picked, lite.blackout, (lite.master ?? 100) < 15, lite.live]);
    if (s === sig) return;
    sig = s;
    el.dataset.step = m.step;
    const [a, b] = parts[m.step](m);
    top.replaceChildren(...a.filter(Boolean));
    low.replaceChildren(...b);
  };
  return { el, draw };
}
