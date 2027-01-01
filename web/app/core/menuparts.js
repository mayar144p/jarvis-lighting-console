// The parts a menu is made of, beside its plain lines (ui.js menu): what it
// is about on top (its picture, its name to type over), the everyday things
// as keys, switches, a choice as pictures, a number typed in place.  Every
// one is an item for menu(): `menu(anchor, [top({...}), keys([...]), "-", ...])`.
import { h } from "./ui.js";
import { icon } from "./icons.js";

const drawn = (x) => (x instanceof Node ? x : typeof x === "string" ? icon(x) : null);

/** What the menu is about.  `rename(name)`: its name is typed over right
 *  there (Enter or a press elsewhere keeps it, Esc doesn't). */
export function top({ pic = null, name = "", small = "", rename = null, placeholder = "", max = 40 }) {
  let title;
  if (rename) {
    title = h("input.mt-name", { type: "text", value: name, maxlength: max, placeholder: placeholder || "Its name", spellcheck: "false", "aria-label": "Its name", title: "Its name: click to change it",
      onfocus: () => title.select(),
      onletgo: () => { title.value = name; }, onkeydown: (e) => { if (e.key === "Enter") title.blur(); },
      onblur: () => { const v = title.value.trim(); if (v && v !== name) { name = v; rename(v); } else title.value = name; } });
  } else title = h("b", name);
  return { el: h("div.mt" + (rename ? ".typed" : ""), pic ? h("span.mt-pic" + (typeof pic === "string" ? ".sign" : ""), { "aria-hidden": "true" }, drawn(pic)) : null,
    h("div.mt-text", rename ? h("label", title, icon("pen")) : title, small ? h("small", small) : null)) };
}

/** Things to do, as keys side by side: {icon, label, title, on, danger, disabled, keep, run}. */
export function keys(list, { cols = 0, label = "" } = {}) {
  const l = list.filter(Boolean);
  return { el: (close) => h("div.mk", { style: { "--n": String(cols || l.length) }, ...(label ? { role: "group", "aria-label": label } : {}) }, ...l.map((k) => {
    const b = h("button" + (k.danger ? ".danger" : "") + (k.on ? ".on" : ""), { type: "button", role: k.on === undefined ? "menuitem" : "menuitemcheckbox", ...(k.on === undefined ? {} : { "aria-checked": String(!!k.on) }), title: k.title || null, disabled: !!k.disabled,
      onclick: () => { if (!k.keep) close(); k.run(b); } }, drawn(k.icon), h("span.mi-label", k.label));
    return b;
  })) };
}

/** On or off: it turns there and the menu stays. */
export function sw(label, hint, on, flip, { disabled = false, icon: ic = "" } = {}) {
  const b = h("button.mi-switch", { type: "button", role: "menuitemcheckbox", "aria-checked": String(!!on), disabled, onclick: () => { on = !on; b.setAttribute("aria-checked", String(on)); flip(on); } },
    drawn(ic || null), h("span.mi", h("span.mi-label", label), hint ? h("small.mi-desc", hint) : null), h("i"));
  return { el: b };
}

/** One of a few, seen side by side: [key, name, picture (or a sign's name), title]. */
export function choice(label, list, now, pick, { cols = 0, keep = true, head = true } = {}) {
  return { el: (close) => {
    const row = h("div.mk.mx", { role: "radiogroup", "aria-label": label, style: { "--n": String(cols || list.length) } }, ...list.map(([k, name, pic, title]) =>
      h("button", { type: "button", role: "menuitemradio", title: title || null, onclick: () => { light(k); if (!keep) close(); pick(k); } }, drawn(pic), h("span.mi-label", name))));
    const light = (v) => [...row.children].forEach((b, i) => { b.classList.toggle("on", list[i][0] === v); b.setAttribute("aria-checked", String(list[i][0] === v)); });
    light(now);
    return head ? h("div.mx-box", h("h3", label), row) : row;
  } };
}

/** A number with its unit, typed there (or its arrows): 0 or empty is "none". */
export function num(label, hint, value, unit, set, { min = 0, max = null, step = 0.5, empty = null, icon: ic = "" } = {}) {
  const was = value === null || value === undefined ? "" : String(+(+value).toFixed(2));
  const f = h("input.num", { type: "number", min, max, step, value: was, placeholder: empty === null ? "0" : empty, "aria-label": `${label}, ${unit}`, onfocus: () => f.select(),
    onletgo: () => { f.value = was; }, onkeydown: (e) => { if (e.key === "Enter") f.blur(); },
    onchange: () => { const v = f.value.trim(); if (v === "" && empty !== null) { set(null); return; } let n = Math.max(min, +v || 0); if (max !== null) n = Math.min(max, n); f.value = String(n); set(n); } });
  return { el: h("label.mn", drawn(ic || null), h("span.mi", h("span.mi-label", label), hint ? h("small.mi-desc", hint) : null), h("span", f, h("i", unit))) };
}

/** Bigger choices, each with its picture and what it does, two across. */
export function cards(list, { cols = 2 } = {}) {
  return { el: (close) => h("div.mc", { style: { "--n": String(cols) } }, ...list.filter(Boolean).map((c) =>
    h("button" + (c.danger ? ".danger" : "") + (c.on ? ".on" : ""), { type: "button", role: "menuitem", disabled: !!c.disabled, ...(c.id ? { id: c.id } : {}), onclick: () => { close(); c.run(); } },
      drawn(c.icon), h("span.mi", h("span.mi-label", c.label), c.hint ? h("small.mi-desc", c.hint) : null)))) };
}

/** A small line drawing (24 x 24) for a key. */
export const line = (d, cls = "") => h("span.lib-ic" + (cls ? "." + cls : ""), { "aria-hidden": "true", html: `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>` });

/** Words typed in place (an address): `set(value)` false: not taken, the old ones stay. */
export function typed(label, hint, value, set, { max = 20, icon: ic = "" } = {}) {
  let was = String(value ?? "");
  const f = h("input", { type: "text", value: was, maxlength: max, spellcheck: "false", "aria-label": label, onfocus: () => f.select(), onletgo: () => { f.value = was; },
    onkeydown: (e) => { if (e.key === "Enter") f.blur(); }, onchange: () => { const v = f.value.trim(); if (v === was) return; if (set(v) === false) f.value = was; else was = v; } });
  return { el: h("label.mn", drawn(ic || null), h("span.mi", h("span.mi-label", label), hint ? h("small.mi-desc", hint) : null), h("span", f)) };
}

/** A line with a small key of its own at the end (a saved view, and its ×). */
export function withKey(it, k) {
  return { el: (close) => h("div.mi-two", h("button", { type: "button", role: "menuitem", onclick: () => { close(); it.run(); } }, drawn(it.icon), h("span.mi-label", it.label)),
    h("button.mi-more", { type: "button", role: "menuitem", title: k.label, "aria-label": k.label, onclick: (e) => { if (k.keep) k.run(e.currentTarget); else { close(); k.run(); } } }, drawn(k.icon))) };
}
