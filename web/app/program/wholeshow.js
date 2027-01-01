// One change in the whole show, in windows that show what it would do before
// it is done (engine/whole.py): a light does what another light does, and one
// colour becomes another.  Also the keys that take a part of a look or a cue.

import { patch, state } from "../core/store.js";
import { post } from "../core/api.js";
import { run } from "../core/actions.js";
import { count, h, modal } from "../core/ui.js";
import { keys, line } from "../core/menuparts.js";
import { lightPic } from "../lights/lightpics.js";
import { lookThumb, rigThumb } from "../rig/rigthumb.js";

export const LOOK_PARTS = [["intensity", "Level"], ["colour", "Colour"], ["position", "Position"], ["beam", "Beam"], ["fx", "Effects"]];
const COLOURS = [["#ff1a1a", "Red"], ["#ff5a00", "Orange"], ["#ffb000", "Amber"], ["#ffe600", "Yellow"], ["#30ff30", "Green"], ["#00ffcc", "Turquoise"],
  ["#00d5ff", "Cyan"], ["#1a4dff", "Blue"], ["#7a30ff", "Violet"], ["#ff20c8", "Magenta"], ["#ff70c0", "Pink"], ["#ffd9a8", "Warm white"], ["#ffffff", "White"]];

const RAINBOW = `conic-gradient(from 90deg, ${[0, 2, 3, 4, 6, 7, 9, 0].map((i) => COLOURS[i][0]).join(", ")})`;

const cues = () => ((state.snap && state.snap.playbacks) || []).reduce((n, pb) => n + (pb.stack || []).length, 0);
/** Is there a show for a new light to be left out of? */
export const hasShow = () => cues() > 0 || ((state.snap && state.snap.presets) || []).length > 0;

/** Only a part of something: a row of keys in a menu. */
export const partKeys = (label, take) => keys(LOOK_PARTS.map(([k, name]) => ({ icon: { intensity: "sliders", colour: "colour", position: "aim", beam: "beam", fx: "wave" }[k], label: name, title: `${label}: only its ${name.toLowerCase()}`, run: () => take(k) })), { label });

// what it would do, asked again as the choices change (the last answer counts)
function asker(draw) {
  let seq = 0, t = 0;
  return (action, params) => {
    const my = ++seq;
    clearTimeout(t);
    t = setTimeout(async () => {
      const r = await post("/api/console/whole", { action, params }).catch((e) => ({ ok: false, why: e.message, pics: [] }));
      if (my === seq) draw(r);
    }, 120);
  };
}

// a few of the cues, now and after
const pairs = (r) => (r.pics || []).length ? h("div.wh-pairs", ...r.pics.map((x) => h("figure", h("div", lookThumb(x.before), line("M5 12h14M13 6l6 6-6 6"), lookThumb(x.after)), h("figcaption", x.name || `Cue ${x.cue}`))),
  r.cues > r.pics.length ? h("p.muted.small", `and ${r.cues - r.pics.length} more`) : null) : null;

const places = (c = {}) => [["cues", "cue"], ["looks", "look"], ["palettes", "saved colour or place"], ["buttons", "button"], ["steps", "step effect"], ["songs", "timeline"], ["groups", "group"]]
  .filter(([k]) => c[k]).map(([k, w]) => count(c[k], w).replace("colour or places", "colours or places"));
const listed = (l) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

/** Which light a new one is most likely to do as: the nearest one of the same
 *  model, else of the same kind, that isn't one of them. */
function likely(heads) {
  const all = patch(), mine = new Set(heads), taken = new Set();
  return heads.map((n) => {
    const me = all.find((x) => x.head_no === n);
    if (!me) return null;
    const far = (x) => (x.x - me.x) ** 2 + (x.y - me.y) ** 2 + (x.z - me.z) ** 2;
    const from = (fits) => all.filter((x) => !mine.has(x.head_no) && fits(x)).sort((a, b) => taken.has(a.head_no) - taken.has(b.head_no) || far(a) - far(b))[0];
    const got = from((x) => x.model === me.model && x.manufacturer === me.manufacturer) || from((x) => (x.body || {}).type === (me.body || {}).type);
    if (got) taken.add(got.head_no);
    return got ? got.head_no : null;
  });
}

// (a fogger or a laser has nothing a light could do as)
const isFx = (x) => (x.map || []).some((r) => r.startsWith("laser_") || r.startsWith("fx_") || r === "fog");
const moves = (x) => (x.map || []).includes("pan") && (x.map || []).includes("tilt");
const AIMS = [["spot", "The same spot", "M6 4l6 14M18 4l-6 14M8 20h8", "Both beams land on one place"], ["same", "The same way", "M7 4l-3 14M17 4l-3 14M2 20h6M11 20h6", "Side by side: the beams stay parallel"],
  ["mirror", "As a mirror", "M5 4l4 14M19 4l-4 14M12 3v3M12 9v3M12 15v3", "One swings left as the other swings right"]];

/** `heads` do what another light does: in the whole show, or only now. */
export function openLightLike(heads, { fresh = false } = {}) {
  heads = [...heads].sort((a, b) => a - b);
  const all = patch(), mine = heads.map((n) => all.find((x) => x.head_no === n)).filter(Boolean), one = heads.length === 1;
  if (!mine.length) return;
  const guess = likely(heads);
  let like = [...new Set(guess.filter((x) => x !== null))], byPair = guess.every((x) => x !== null) && like.length === heads.length && !one;
  if (!byPair) like = like.slice(0, 1);
  const parts = new Set(LOOK_PARTS.map(([k]) => k));
  let where = "show", aim = "spot";
  const others = all.filter((x) => !heads.includes(x.head_no) && isFx(x) === isFx(mine[0]));
  const kin = (x) => (x.model === mine[0].model ? 0 : (x.body || {}).type === (mine[0].body || {}).type ? 1 : 2);
  const list = h("div.wh-lights", { role: "listbox", "aria-label": "Do as this light", "aria-multiselectable": String(!one) });
  const partRow = h("div.chip-row"), whereRow = h("div.seg"), aimRow = h("div.wh-aims"), aimBox = h("section", h("h3", "They point at"), aimRow), out = h("div.wh-out"), go = h("button.btn.primary", { type: "button" });
  const params = () => ({ heads, like: byPair ? guess : like, where, aim, ...(parts.size < LOOK_PARTS.length ? { parts: [...parts] } : {}) });
  const ask = asker((r) => {
    const got = places(r.changed);
    out.replaceChildren(...(where === "now" ? [r.ok ? null : h("p.muted", r.why)] : r.ok ? [
      h("p.wh-sum", got.length ? `Changes ${listed(got)}.` : "Nothing in the show uses that light yet, so nothing changes."), pairs(r)] : [h("p.muted", r.why)]).filter(Boolean));
    go.disabled = !r.ok || (where === "show" && !got.length);
  });
  const draw = () => {
    list.replaceChildren(...[...others].sort((a, b) => kin(a) - kin(b) || a.head_no - b.head_no).map((x) => {
      const on = like.includes(x.head_no);
      return h("button" + (on ? ".on" : ""), { type: "button", role: "option", "aria-selected": String(on), title: x.name || x.model, onclick: () => {
        // (more than one: the first light as the first of them, and so on)
        byPair = false;
        like = one ? [x.head_no] : on && like.length > 1 ? like.filter((n) => n !== x.head_no) : like.length < heads.length && !on ? [...like, x.head_no] : [x.head_no];
        draw();
      } }, lightPic(x), h("b", String(x.head_no)), h("small", x.model));
    }));
    partRow.replaceChildren(...LOOK_PARTS.map(([k, name]) => h("button.chip" + (parts.has(k) ? ".on" : ""), { type: "button", "aria-pressed": String(parts.has(k)), onclick: () => { if (parts.has(k)) { if (parts.size > 1) parts.delete(k); } else parts.add(k); draw(); } }, name)));
    whereRow.replaceChildren(...[["show", "In the whole show"], ["now", "Only now"]].map(([k, l]) => h("button" + (where === k ? ".on" : ""), { type: "button", "aria-pressed": String(where === k), onclick: () => { where = k; draw(); } }, l)));
    aimBox.hidden = !(parts.has("position") && mine.some(moves) && others.some((x) => like.includes(x.head_no) && moves(x)));
    aimRow.replaceChildren(...AIMS.map(([k, l, d, t]) => h("button" + (aim === k ? ".on" : ""), { type: "button", title: t, "aria-pressed": String(aim === k), onclick: () => { aim = k; draw(); } }, line(d), h("span", l))));
    go.textContent = like.length ? `Do as light ${like.length > 1 ? "s " + like.join(", ") : like[0]}`.replace("light s", "lights") : "Do it";
    go.disabled = !like.length;
    if (like.length) ask("light_like", params());
  };
  go.addEventListener("click", async () => { const r = await run("light_like", params(), { toast: true }); if (r.ok) close(); });
  const who = one ? `light ${heads[0]}` : `the ${heads.length} new lights`;
  const close = modal({ title: fresh ? `Into the show: ${who}` : one ? `Light ${heads[0]} does as another light` : `${heads.length} lights do as other lights`, wide: true,
    body: h("div.lw.wh", h("aside", h("h3", one ? "Do as" : "Do as (one for all, or one each)"), others.length ? list : h("p.muted", "There is no other light yet.")),
      h("div.lw-main", fresh ? h("p.lw-q", one ? "It is in no cue yet. Pick a light and it joins everything that one is in." : "They are in no cue yet. Pick the lights they do as, and they join everything those are in.") : null,
        h("section", h("h3", "Where"), whereRow), h("section", h("h3", "What"), partRow), aimBox, out)),
    foot: [h("button.btn", { type: "button", onclick: () => close() }, fresh ? "Not now" : "Cancel"), go] });
  if (others.length) draw(); else go.disabled = true;
}

/** One colour becomes another: in the whole show, or in some cues of a list. */
export async function openSwapColour({ playback = null, cues: some = null } = {}) {
  const only = some ? { playback, cues: some } : {};
  const found = ((await post("/api/console/show_colours", only).catch(() => ({}))).colours) || [];
  const old = new Set(found.length === 1 ? [found[0].hex] : []);
  let to = "";
  const from = h("div.wh-cols"), into = h("div.wh-new"), out = h("div.wh-out"), go = h("button.btn.primary", { type: "button", disabled: true }, "Change it");
  const params = () => ({ old: [...old], new: to, ...only });
  const ask = asker((r) => {
    out.replaceChildren(...(r.ok ? [h("p.wh-sum", `Changes ${listed(places(r.changed))}.`), pairs(r)] : [h("p.muted", r.why)]).filter(Boolean));
    go.disabled = !r.ok;
  });
  const any = h("input", { type: "color", value: "#00ffcc", "aria-label": "Any colour", oninput: () => { to = any.value; draw(); } });
  const draw = () => {
    from.replaceChildren(...found.map((f) => h("button" + (old.has(f.hex) ? ".on" : ""), { type: "button", "aria-pressed": String(old.has(f.hex)), style: { "--c": f.hex }, onclick: () => { if (old.has(f.hex)) old.delete(f.hex); else old.add(f.hex); draw(); } },
      h("i"), h("span", h("b", f.name), h("small", listed(places(f.in)))))));
    into.replaceChildren(...COLOURS.map(([hex, name]) => h("button" + (to === hex ? ".on" : ""), { type: "button", title: name, "aria-label": name, "aria-pressed": String(to === hex), style: { "--c": hex }, onclick: () => { to = hex; draw(); } })),
      h("label" + (to && !COLOURS.some(([x]) => x === to) ? ".on" : ""), { title: "Any colour…", style: { "--c": any.value, background: RAINBOW } }, any));
    if (old.size && to) ask("swap_colour", params());
    else { go.disabled = true; out.replaceChildren(h("p.muted", !old.size ? "Pick the colour to change. Several shades at once is fine." : "Then pick the new colour: you see the cues before and after here.")); }
  };
  go.addEventListener("click", async () => { const r = await run("swap_colour", params(), { toast: true }); if (r.ok) close(); });
  const close = modal({ title: some ? `Change a colour in ${count(some.length, "cue")}` : "Change a colour in the whole show", wide: true,
    body: found.length ? h("div.lw.wh", h("aside", h("h3", "This colour"), from), h("div.lw-main", h("section", h("h3", "Becomes"), into), out))
      : h("div.empty-note", h("b", "No colours yet"), h("p", some ? "These cues have no colour of their own." : "Record a cue or save a look with a colour in it first.")),
    foot: [h("button.btn", { type: "button", onclick: () => close() }, found.length ? "Cancel" : "Close"), found.length ? go : null] });
  if (found.length) draw();
}

/** The line in a light's (or some lights') menu. */
export const likeItem = (heads) => ({ icon: "copy", label: "Do as another light…", hint: heads.length > 1 ? "in the whole show, or only now" : "in every cue, look, button and group, or only now", run: () => openLightLike(heads) });

/** Looks as cues: tap them in the order they are played, one key makes them
 *  all.  `n` is the cue list they go in, after its last cue. */
export function openCuesFromLooks(n) {
  const looks = (state.snap && state.snap.presets) || [], order = [];
  const go = h("button.btn.primary", { type: "button" }), all = h("button.btn.ghost", { type: "button" });
  const fade = h("input", { type: "number", min: 0, max: 600, step: 0.5, value: 2, "aria-label": "Fades in over, seconds" });
  const cards = looks.map((x) => {
    const el = h("button.room-card.starter", { type: "button", dataset: { look: x.n } }, rigThumb({ look: x.n }), h("span.room-card-text", h("b", x.name)), h("span.starter-tick.nr", { "aria-hidden": "true" }));
    el.addEventListener("click", () => { const at = order.indexOf(x.n); if (at < 0) order.push(x.n); else order.splice(at, 1); draw(); });
    return el;
  });
  const draw = () => {
    for (const el of cards) { const at = order.indexOf(+el.dataset.look); el.setAttribute("aria-pressed", String(at >= 0)); el.lastChild.textContent = at < 0 ? "" : at + 1; }
    go.textContent = order.length ? `Make ${count(order.length, "cue")}` : "Make the cues";
    go.disabled = !order.length;
    all.textContent = order.length === looks.length ? "None" : "All";
  };
  all.addEventListener("click", () => { const rest = looks.map((x) => x.n).filter((k) => !order.includes(k)); if (rest.length) order.push(...rest); else order.length = 0; draw(); });
  draw();
  const close = modal({
    title: "Cues from your looks", wide: true,
    body: h("div.rooms", h("p.muted", "Tap the looks in the order you play them: each becomes a cue."), h("div.room-cards.starters", ...cards)),
    foot: [h("label.starter-btns", h("span", "Fades in over"), h("span.rec-unit", fade, h("i", "s"))), h("span.grow"), all, go],
  });
  go.addEventListener("click", async () => {
    go.disabled = true;
    if ((await run("cues_from_looks", { looks: order, playback: n, fade: +fade.value || 0 }, { toast: true })).ok) close(); else draw();
  });
}
