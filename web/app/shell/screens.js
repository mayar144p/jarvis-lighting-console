// HAZE -> Screens (the desktop app): the computer's monitors, drawn as they
// stand, and which part of the desk each one shows.  Nothing moves until
// "Use these screens" (desktop/main.js places the windows).
import { h, modal, toast } from "../core/ui.js";
import { state } from "../core/store.js";
import { cards, nowPic } from "../core/winparts.js";

const app = () => (window.hazeDesk && window.hazeDesk.screens) || null;
const PARTS = [
  ["main", "computer", "The whole desk", "every page, in one window"],
  ["desk", "sliders", "Programming", "the lights and their looks"],
  ["playbacks", "button", "Playing", "buttons, cues and faders: good on a touch screen"],
  ["stage", "cube", "3D view", "only the room"],
  ["none", "none", "Nothing", "free for other programs"],
];
const NAME = Object.fromEntries(PARTS.map(([k, , n]) => [k, n]));
const CONTROLS = ["main", "desk", "playbacks"];
const bars = (cls, n) => h("div." + cls, ...Array.from({ length: n }, () => h("i")));

/** What a monitor shows, in small. */
function partPic(part) {
  const now = () => nowPic(Object.keys(state.looks));
  if (part === "stage") return h("div.scr-in.p3d", now());
  if (part === "playbacks") return h("div.scr-in.play", bars("scr-tiles", 24), bars("scr-out", 3));
  if (part === "desk") return h("div.scr-in.prog", bars("scr-list", 7), h("div.scr-mid", bars("scr-line", 1), bars("scr-tiles", 12)), bars("scr-out", 3));
  if (part === "main") return h("div.scr-in.all", bars("scr-nav", 7), bars("scr-list", 7), h("div.scr-mid", now(), bars("scr-tiles", 8)), bars("scr-out", 3));
  return h("div.scr-in.free");
}

let openNow = null;
export async function openScreens() {
  if (!app()) return;
  if (openNow) openNow();
  let was = await app().get(), want = copy(was), pick = (was.screens.find((s) => !s.part) || was.screens[was.screens.length - 1]).id, timer = 0;
  if (was.screens.length === 1) pick = was.screens[0].id;
  function copy(s) { return { fill: s.fill, float: s.float, screens: Object.fromEntries(s.screens.map((x) => [x.id, x.part || "none"])) }; }
  const key = (s) => s.screens.map((x) => [x.id, x.x, x.y, x.w, x.h].join()).join("|");
  const body = h("div.scr");
  const use = h("button.btn.primary", { type: "button", onclick: async () => {
    use.disabled = true;
    const w = { ...want, screens: Object.fromEntries(Object.entries(want.screens).map(([id, q]) => [id, q === "none" ? null : q])) };
    close();
    const ok = await app().set(w).catch(() => false);
    if (!ok) toast("The screens weren't changed: one of them has to keep the controls", "bad");
  } }, "Use these screens");
  const close = modal({ title: "Screens", wide: true, body, onClose: () => { openNow = null; clearInterval(timer); },
    foot: [h("button.btn", { type: "button", onclick: () => close() }, "Cancel"), use] });
  openNow = close;

  // a part is on one screen: picked for another, the two change places
  function give(id, part) {
    const had = want.screens[id], other = Object.keys(want.screens).find((k) => k !== String(id) && want.screens[k] === part);
    if (other && part !== "none") want.screens[other] = had;
    want.screens[id] = part;
    if (Object.values(want.screens).includes("stage")) want.float = false;
    paint();
  }
  const only = (id) => CONTROLS.includes(want.screens[id]) && Object.values(want.screens).filter((q) => CONTROLS.includes(q)).length === 1;
  function spread() {
    const [first, ...rest] = [...was.screens].sort((a, b) => b.primary - a.primary);
    want.screens = Object.fromEntries(was.screens.map((s) => [s.id, "none"]));
    want.screens[first.id] = "main";
    // (a touch screen is for playing; the biggest of the others is for the 3D)
    const touch = rest.find((s) => s.touch), others = rest.filter((s) => s !== touch).sort((a, b) => b.w * b.h - a.w * a.h);
    if (touch) want.screens[touch.id] = "playbacks";
    if (others[0]) want.screens[others[0].id] = "stage";
    else if (!touch && rest[0]) want.screens[rest[0].id] = "stage";
    if (others[1] && !touch) want.screens[others[1].id] = "playbacks";
    want.float = false;
    paint();
  }

  function paint() {
    const list = was.screens, many = list.length > 1;
    const x0 = Math.min(...list.map((s) => s.x)), y0 = Math.min(...list.map((s) => s.y));
    const W = Math.max(...list.map((s) => s.x + s.w)) - x0, H = Math.max(...list.map((s) => s.y + s.h)) - y0;
    const at = list.find((s) => s.id === pick) || list[0], now = want.screens[at.id], stay = only(at.id);
    const size = (s) => `${Math.round(s.w * (s.scale || 1))} × ${Math.round(s.h * (s.scale || 1))}`;
    const name = (s) => (many ? `Screen ${s.n}` : "This screen");
    const map = h("div.scr-map", { style: { "--ratio": W / H } }, ...list.map((s) => h("button.scr-mon" + (many && s.id === at.id ? ".on" : ""), {
      type: "button", "aria-pressed": String(s.id === at.id), "aria-label": `${name(s)}: ${NAME[want.screens[s.id]]}`,
      style: { left: `${(s.x - x0) / W * 100}%`, top: `${(s.y - y0) / H * 100}%`, width: `${s.w / W * 100}%`, height: `${s.h / H * 100}%` },
      onclick: () => { pick = s.id; paint(); } },
      partPic(want.screens[s.id]), want.float && (!many || CONTROLS.includes(want.screens[s.id])) && s === (list.find((q) => q.primary && CONTROLS.includes(want.screens[q.id])) || list.find((q) => CONTROLS.includes(want.screens[q.id]))) ? h("div.scr-float", nowPic(Object.keys(state.looks))) : null,
      many ? h("b.scr-n", String(s.n)) : null, h("span.scr-what", NAME[want.screens[s.id]]))));
    const sw = (label, says, on, set) => h("label.scr-row", h("span", h("b", label), h("small", says)), h("input", { type: "checkbox", checked: on, onchange: (e) => { set(e.target.checked); paint(); } }));
    body.replaceChildren(
      many ? h("div.scr-top", h("p.ow-word", "Press a screen, then choose what it shows."), h("span.grow"),
        h("button.btn.small", { type: "button", onclick: () => app().number() }, "Which is which?"),
        h("button.btn.small", { type: "button", title: "The desk here, and the 3D and the buttons on the others", onclick: spread }, "Spread it out for me")) : null,
      map,
      h("h3", `${name(at)} shows`, h("small", [size(at), at.primary && many ? "the main one" : "", at.touch ? "touch" : ""].filter(Boolean).join(", "))),
      cards(`${name(at)} shows`, PARTS.map(([k, ic, n, says]) => [k, ic, n, says, stay && !CONTROLS.includes(k)]), now, (k) => give(at.id, k)),
      stay ? h("p.ow-word", many ? "This is the only screen with the controls, so it keeps some of them." : "Plug in a second screen and it shows up here, for the 3D or the buttons.") : null,
      h("div.scr-rows",
        Object.values(want.screens).includes("stage") ? null : sw("3D view in front of the desk", "a small window of its own that always stays in front", want.float, (v) => { want.float = v; }),
        sw("Fill the whole screen", "hides the taskbar", want.fill, (v) => { want.fill = v; })));
    use.disabled = JSON.stringify(want) === JSON.stringify(copy(was));
  }
  paint();
  // a screen plugged in or pulled out while this is open
  timer = setInterval(async () => {
    const s = await app().get().catch(() => null);
    if (!s || key(s) === key(was)) return;
    const keep = want.screens;
    was = s; want = copy(s);
    for (const x of s.screens) if (keep[x.id]) want.screens[x.id] = keep[x.id];
    if (!Object.values(want.screens).some((q) => CONTROLS.includes(q))) want = copy(s);
    if (!s.screens.some((x) => x.id === pick)) pick = s.screens[0].id;
    paint();
  }, 1500);
}

/** Settings -> Screen & 3D: Windows' own touch swipes, one choice (null: not
 *  the desktop app on Windows). */
export async function swipesRow() {
  const sw = window.hazeDesk && window.hazeDesk.swipes, how = sw ? await sw.get().catch(() => null) : null;
  if (!how) return null;
  const el = h("section");
  const draw = (v) => el.replaceChildren(h("h3", "Windows' touch swipes"),
    cards("Windows' touch swipes", [
      ["windows", "hand", "Leave them on", "a swipe from the edge can cover the desk"],
      ["full", "full", "Off while Haze fills the screen", "back to normal when it doesn't"],
      ["never", "lock", "Always off", "in every program; Windows asks you once"]], v, async (k) => { await sw.set(k); draw(await sw.get()); }));
  draw(how);
  return el;
}
