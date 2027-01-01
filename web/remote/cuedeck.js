// The Cues page of the phone, and the cues beside the buttons on a big
// tablet: one list in hand.  What is on (the live picture) and its level, one
// big GO with the picture of what it brings and the fade running through it,
// Back and Release beside it, and the cues still to come.  A tap on a cue
// sets it up for this GO - nothing plays until GO is pressed.  The other
// lists are one tap away at the top.
import { rigThumb, showThumbs } from "../app/rig/rigthumb.js";
import { fader } from "./fader.js";

const KEY = "haze.remote.list";
const BOUNCE = 110;                              // ms: a worn or wet screen's second touch, not a second GO

/** `rig`: the live picture's element (it moves in here while this shows);
 *  `get()`: {lists, link}; `press(el, fn)`: act as the finger lands. */
export function cueDeck({ h, act, press, rig, get, tell }) {
  let n = 0, pick = null, kStack = "", kOrder = "", kGo = "", kChips = "", rows = new Map(), last = 0;
  try { n = +sessionStorage.getItem(KEY) || 0; } catch (e) { /* ignore */ }

  const chips = h("nav.rm-lists", { "aria-label": "Cue lists" });
  const flag = h("button.rm-flag", { type: "button", "aria-label": "Fix later: keep this cue on the desk's Checklist" }, "Fix later");
  const says = h("small"), name = h("b"), time = h("em");
  const input = h("input", { type: "range", min: 0, max: 100, value: 100, "aria-label": "Level of this cue list" });
  const out = h("output", "100");
  const level = h("div.rm-fd.up.rm-level", h("i.rm-fd-rail"), h("i.rm-fd-fill"), h("i.rm-fd-cap"), input, out);
  const hero = h("div.rm-hero", h("div.rm-hero-pic", h("div.rm-hero-rig"), h("span.rm-hero-says", says, name, time), flag), level);
  const later = h("div.rm-coming"), scroll = h("div.rm-cue-scroll", hero, later);
  const pic = h("span.rm-go-pic"), goSays = h("small"), goName = h("em"), goNote = h("span.rm-note"), bar = h("i.rm-go-bar");
  const go = h("button.rm-go", { type: "button", "aria-label": "GO" }, bar, pic, h("span.rm-go-txt", h("b", "GO"), goSays, goName, goNote));
  const back = h("button", { type: "button" }, "Back"), rel = h("button", { type: "button" }, "Release");
  const deck = h("div.rm-godeck", h("div.rm-gosmall", back, rel), go);
  const el = h("section.rm-cues", chips, scroll, deck);

  const list = () => { const all = get().lists; return all.find((p) => p.n === n) || all.find((p) => p.active) || all[0]; };
  const title = (p) => p.name || ((p.stack || []).length === 1 && p.stack[0].name) || `Cue list ${p.n}`;
  // (as the desk's GO: a list that isn't running starts at its top, a looping one goes round)
  const nextAt = (p) => (!p.active ? 0 : p.stack[p.index + 1] ? p.index + 1 : p.follow && p.follow.loop ? 0 : -1);
  const label = (c) => c.name || `Cue ${c.n}`;
  const secs = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : `${+(+s).toFixed(1)} s`);

  const lv = fader({ box: level, input, stands: () => true, twice: true, show: (v) => { out.textContent = String(v); },
    send: (x) => { const p = list(); if (p) act("playback_level", { playback: p.n, level: x }).catch(() => {}); } });
  press(go, () => {
    const p = list(), t = performance.now();
    if (!p || t - last < BOUNCE) return;
    last = t;
    act("cue_go", pick ? { playback: p.n, cue: pick.cue } : { playback: p.n }).catch(() => {});
    pick = null;
    if (navigator.vibrate) navigator.vibrate(12);
  });
  press(back, () => { const p = list(); if (p) act("cue_back", { playback: p.n }).catch(() => {}); });
  press(flag, () => { const p = list(); act("fix_later", p && p.active ? { playback: p.n } : {}).then((r) => { if (r && r.summary) tell(r.summary.replace(/^to/, "To")); }).catch(() => {}); if (navigator.vibrate) navigator.vibrate(12); });
  press(rel, () => { const p = list(); if (p) act("playback_release", { playback: p.n }).catch(() => {}); });

  const choose = (k) => {
    n = k; pick = null;
    try { sessionStorage.setItem(KEY, String(k)); } catch (e) { /* this visit only */ }
    delete input.dataset.busy;
    scroll.scrollTop = 0;
    draw();
  };

  function drawChips(lists, p) {
    const k = JSON.stringify(lists.map((x) => [x.n, title(x)]));
    chips.hidden = lists.length < 2;
    if (k !== kChips) {
      kChips = k;
      const two = lists.length > 4;
      chips.classList.toggle("two", two);
      chips.style.setProperty("--n", two ? Math.ceil(lists.length / 2) : lists.length);
      chips.replaceChildren(...lists.map((x) => h("button.rm-list", { type: "button", dataset: { n: x.n }, onclick: () => choose(x.n) }, h("b", title(x)), h("small"))));
    }
    for (const c of chips.children) {
      const x = lists.find((q) => q.n === +c.dataset.n), at = x.active && x.stack[x.index];
      c.classList.toggle("sel", x.n === p.n);
      c.classList.toggle("on", !!x.active);
      c.setAttribute("aria-pressed", String(x.n === p.n));
      say(c.lastChild, at ? `${x.index + 1} of ${x.stack.length}` : x.stack.length === 1 ? "1 cue" : `${x.stack.length} cues`);
    }
  }
  const say = (node, t) => { if (node.textContent !== t) node.textContent = t; };

  function row(p, c) {
    const b = h("button.rm-cue", { type: "button", dataset: { cue: c.n }, onclick: () => {
      const now = list();                         // (as it runs now, not as it was when this row was made)
      if (!now || now.n !== p.n) return;
      pick = pick && pick.cue === c.n ? null : { list: p.n, cue: c.n, index: now.index, active: !!now.active };
      draw();
    } }, rigThumb({ cue: c.n, playback: p.n }), h("i", String(c.n)), h("b", label(c), c.note ? h("span", c.note) : null), h("small", c.fade_s ? secs(c.fade_s) : ""));
    return b;
  }
  /** The cues after the one GO brings, then the ones already played. */
  function drawRows(p, at) {
    const k = JSON.stringify([p.n, p.stack.map((c) => [c.n, c.name, c.fade_s, c.note])]);
    if (k !== kStack) { kStack = k; kOrder = ""; rows = new Map(p.stack.map((c) => [c.n, row(p, c)])); pick = pick && rows.has(pick.cue) ? pick : null; }
    const on = p.active ? p.index : -1, order = JSON.stringify([on, at]);
    if (order !== kOrder) {
      kOrder = order;
      const first = on < 0 ? 0 : on + 1, coming = p.stack.slice(first).map((c) => rows.get(c.n)), gone = p.stack.slice(0, Math.max(0, on)).map((c) => rows.get(c.n));
      // (a row that was off the page gets its picture anew: the picture maker forgets those)
      for (const r of [...coming, ...gone]) if (!r.isConnected) r.firstChild.replaceWith(rigThumb({ cue: +r.dataset.cue, playback: p.n }));
      later.replaceChildren(...(coming.length ? [h("h3", "Coming up"), ...coming] : []), ...(gone.length ? [h("h3", "Played"), ...gone] : []));
      later.hidden = p.stack.length < 2;
      showThumbs(later);
    }
    for (const [c, r] of rows) r.classList.toggle("next", pick ? pick.cue === c : at >= 0 && p.stack[at].n === c);
  }

  function draw() {
    const { lists, blackout } = get();
    if (!lists.length) return;
    const p = list();
    n = p.n;
    // (the list went on, here or on the desk: what was set up here no longer comes next)
    if (pick && (pick.list !== p.n || pick.index !== p.index || pick.active !== !!p.active)) pick = null;
    drawChips(lists, p);
    const cur = p.active && p.index >= 0 ? p.stack[p.index] : null, at = nextAt(p);
    const nxt = pick ? p.stack.find((c) => c.n === pick.cue) : p.stack[at];
    const f = p.active ? p.fading : null, left = f ? Math.max(0, f[1] - f[0]) : 0;
    hero.classList.toggle("on", !!cur);
    say(says, blackout ? "Blackout" : cur ? "Now" : "Not playing");
    say(name, cur ? `${cur.n}  ${label(cur)}` : title(p));
    say(time, f ? `${left.toFixed(1)} s` : "");
    drawRows(p, at);
    const k = JSON.stringify([p.n, nxt && [nxt.n, nxt.name, nxt.fade_s, nxt.note], !!pick]);
    if (k !== kGo) {
      kGo = k;
      go.classList.toggle("end", !nxt);
      go.classList.toggle("picked", !!pick);
      pic.replaceChildren(...(nxt ? [rigThumb({ cue: nxt.n, playback: p.n })] : []));
      showThumbs(pic);
      say(goName, nxt ? `${nxt.n}  ${label(nxt)}` : "That was the last cue");
      say(goNote, (nxt && nxt.note) || "");
      go.setAttribute("aria-label", nxt ? `GO: ${label(nxt)}` : "GO: that was the last cue");
    }
    // (a cue that goes on by itself says in how long, once its fade is done)
    const by = p.active && p.follow && p.follow.in > 0 && !pick && nxt ? ` in ${secs(Math.ceil(p.follow.in))}` : "";
    say(goSays, nxt ? `${pick ? "Your pick" : cur ? "Next" : "Starts with"}${by || (nxt.fade_s ? ` · ${secs(nxt.fade_s)}` : "")}` : "");
    bar.style.transform = `scaleX(${f && f[1] ? Math.min(1, f[0] / f[1]).toFixed(3) : 0})`;
    go.classList.toggle("fading", !!f);
    rel.classList.toggle("quiet", !p.active);
    lv.live(Math.round(p.level ?? 100));
  }
  return { el, draw, takeRig: () => { const box = el.querySelector(".rm-hero-rig"); if (rig.parentNode !== box) box.append(rig); } };
}
