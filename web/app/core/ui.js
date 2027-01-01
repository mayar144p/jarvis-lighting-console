// Small DOM helpers: element builder, toasts, modals, menus, faders.
import { icon } from "./icons.js";

// replaceChildren(a, cond ? b : null) printed the word "null" into the
// panel (the Effects tab showed it on almost every light): skip null /
// undefined / false the way h() does, everywhere at once.
for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  const raw = proto.replaceChildren;
  proto.replaceChildren = function replaceChildren(...kids) {
    return raw.apply(this, kids.filter((k) => k !== null && k !== undefined && k !== false));
  };
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** h("div.cls#id", {attrs}, ...children) */
/** Keep a finger's moves on this element even when it slides off - when the
 *  browser still knows that finger.  A very quick tap, or a busy page, can
 *  end it before the handler runs: then capturing throws, and the press
 *  must go on without it (it used to be lost). */
export function grab(el, pointerId) {
  try { el.setPointerCapture(pointerId); } catch (e) { /* already let go: carry on */ }
}

export function h(tag, attrs, ...children) {
  const m = /^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i.exec(tag) || [];
  const el = document.createElement(m[1] || "div");
  for (const part of (m[2] || "").match(/[.#][\w-]+/g) || []) {
    if (part[0] === ".") el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") for (const [p, x] of Object.entries(v)) { if (p.startsWith("--")) el.style.setProperty(p, x); else el.style[p] = x; }
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "html") el.innerHTML = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// ------------------------------------------------------------------ toasts
/** What the desk did, for people: "4 head(s)" reads "4 lights". */
export const plain = (text) => String(text).replace(/(\d+) ([a-z]+(?: [a-z]+)?)\((e?s)\)/gi, (_, n, w, s) => `${n} ${w === "head" ? "light" : w}${n === "1" ? "" : s}`).replace(/([a-z])\((e?s)\)/gi, "$1$2");

/** "1 light", "4 lights". */
export const count = (n, word) => `${n} ${word}${+n === 1 ? "" : "s"}`;

/** `action`: {label, run} - the one thing to do about it, on the message. */
export function toast(text, kind = "", ms = 2600, action = null) {
  text = plain(text);
  const box = $("#toasts");
  // the same words already showing: one toast, kept a little longer
  const same = [...box.children].find((x) => x.dataset.says === String(text));
  if (same) { clearTimeout(same._t); same._t = setTimeout(() => same.remove(), kind === "bad" ? Math.max(ms, 5000) : ms); return; }
  const t = h("div.toast" + (kind ? "." + kind : ""), { dataset: { says: String(text) } }, text,
    action ? h("button.btn.small", { type: "button", onclick: () => { t.remove(); action.run(); } }, action.label) : null);
  box.append(t);
  while (box.children.length > 3) box.firstChild.remove();
  t._t = setTimeout(() => t.remove(), kind === "bad" ? Math.max(ms, 5000) : ms);
}

/** The status bar is on screen and shows the last thing done (topbar.js):
 *  then an everyday "done" is said there and nowhere else. */
export function barSays() {
  const el = $("#st-last");
  return !!el && !stack.length && !document.body.classList.contains("stage-full") && el.clientWidth > 160;
}

// ------------------------------------------------------------------ bars
// A question that can wait: a slim bar in the title bar, never a dialog that
// blocks the screen, never over a control.  One at a time - a warning before
// the rest, else the newest - and the next one waiting shows when it goes.
// Its buttons answer it, × puts it away.  `key`: the same question is one bar.
const bars = [];                      // {key, kind, el}, the one shown last
function showBar() {
  const box = $("#hintbars");
  if (!box) return;
  bars.sort((a, b) => (a.kind === "warn") - (b.kind === "warn"));
  const top = bars[bars.length - 1];
  if (!top) box.replaceChildren();
  else if (box.firstChild !== top.el) box.replaceChildren(top.el);
}
function dropBar(key) {
  const i = bars.findIndex((b) => b.key === key);
  if (i < 0) return;
  const [gone] = bars.splice(i, 1);
  showBar();
  if (gone.onClose) gone.onClose();
}
export function hintBar(key, text, actions = [], { detail = "", kind = "", onClose = null } = {}) {
  if (!$("#hintbars")) return null;
  const close = () => dropBar(key);
  const el = h("div.hintbar" + (kind ? "." + kind : ""), { role: "status", title: `${text} ${detail}`.trim(), dataset: { key } },
    h("div.hb-text", h("b", text), detail ? h("span.muted", detail) : null),
    h("div.hb-btns", ...actions.map((a) => h("button.btn.small" + (a.primary ? ".primary" : ""), {
      onclick: () => { close(); if (a.run) a.run(); } }, a.label)),
      h("button.icon-x", { "aria-label": "Not now", title: "Not now", onclick: close }, "×")));
  dropBar(key);
  bars.push({ key, kind, el, onClose });
  showBar();
  return close;
}
export function closeHintBar(key) { dropBar(key); }

// ------------------------------------------------------------------ modals
const stack = [];

/** A window.  With a `pic` it is a small one that asks one thing: the sign
 *  or the picture of what it is about beside the words, no bar on top. */
export function modal({ title, body, foot, wide = false, onClose, pic = null, danger = false }) {
  const close = () => {
    scrim.remove();
    const i = stack.indexOf(close);
    if (i >= 0) stack.splice(i, 1);
    if (onClose) onClose();
  };
  const sign = typeof pic === "string";
  const scrim = h("div.modal-scrim", { onmousedown: (e) => { if (e.target === scrim) close(); } },
    h("div.modal" + (wide ? ".wide" : pic ? ".ask" + (sign ? "" : ".pictured") : "") + (danger ? ".grave" : ""), { role: "dialog", "aria-modal": "true", "aria-label": title },
      pic ? h("div.modal-body", h("div.ask-pic" + (sign ? ".sign" : ""), { "aria-hidden": "true" }, sign ? icon(pic) : pic), h("div.ask-says", h("h2", title), body))
        : [h("div.modal-head", h("h2", title), h("button.icon-x", { "aria-label": "Close", onclick: () => close() }, "×")),
          h("div.modal-body", body)],
      foot ? h("div.modal-foot", foot) : null));
  $("#modal-root").append(scrim);
  stack.push(close);
  const first = scrim.querySelector("[data-first]") || scrim.querySelector("input, select, textarea, button.primary");
  if (first) setTimeout(() => first.focus(), 30);
  return close;
}

export function closeTopModal() {
  const close = stack[stack.length - 1];
  if (close) { close(); return true; }
  return false;
}

export const anyModal = () => stack.length > 0;

/** The words of a question.  "Undo brings it back" is a line of its own, with
 *  its arrow; `forever`, what can't come back, one in amber. */
function askWords(text, forever = "") {
  const undo = /(?:^|\s)((?:One )?Undo (?:brings|takes)[^.]*\.)/.exec(text), rest = (undo ? text.replace(undo[1], "") : text).trim();
  return [rest ? h("p", rest) : null, undo ? h("p.ask-undo", icon("undo"), undo[1].slice(0, -1)) : null, forever ? h("p.ask-undo.gone", icon("warn"), forever) : null];
}

/** Yes or no.  `pic`: a sign's name, or a picture of what it is about. */
export function confirmBox(title, text, { ok = "OK", danger = false, pic = danger ? "bin" : "help", forever = "" } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); close(); } };
    const close = modal({
      title, pic, danger,
      body: askWords(text, forever),
      foot: [
        // (deleting, clearing: Enter is Cancel - two quick Enters can't lose work)
        h("button.btn", { dataset: danger ? { first: "1" } : {}, onclick: () => finish(false) }, "Cancel"),
        h("button.btn" + (danger ? ".danger" : ".primary"), { onclick: () => finish(true) }, ok),
      ],
      onClose: () => { if (!done) { done = true; resolve(false); } },
    });
  });
}

// A question with its own buttons (the desktop app's "Close Haze?" and
// questions come here instead of the system's grey box).
// Resolves with the index of the pressed button; closing it is `cancel`.
export function choiceBox(title, { message = "", detail = "", buttons = ["OK"], primary = 0, cancel = 0, danger = -1, focus = -1, pic = danger >= 0 ? "warn" : buttons.length > 1 ? "help" : "check" } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (i) => { if (!done) { done = true; resolve(i); close(); } };
    // "Cancel" sits on the left, the main button on the right
    const rest = buttons.map((_, i) => i).filter((i) => i !== cancel && i !== primary);
    const order = cancel === primary ? [...rest, primary] : [cancel, ...rest, primary].filter((i) => i >= 0 && i < buttons.length);
    const close = modal({
      title, pic, danger: danger >= 0,
      body: [message ? h("p.ask-main", message) : null, detail ? h("p", detail) : null],
      foot: order.map((i) => h("button.btn" + (i === danger ? ".danger" : i === primary ? ".primary" : ""),
        { dataset: i === focus ? { first: "1" } : {}, onclick: () => finish(i) }, buttons[i])),
      onClose: () => { if (!done) { done = true; resolve(cancel); } },
    });
  });
}

/** One thing to type; resolves with it (a number when it has a `unit`), or
 *  null.  `pic`: a sign, a picture, or one drawn from what is typed;
 *  `picks`: [value, name] to press instead of typing; `say(v)`: a line under
 *  it that follows what is typed ({bad: true}: it can't be taken); `alt`:
 *  another way to take it, resolved as {alt: value}. */
export function promptBox(title, label, value = "", { ok = "OK", placeholder = "", big = false, note = "", pic = "pen", unit = "", min = 0, max = Infinity, step = 1, picks = null, say = null, secret = false, maxlength = null, alt = "" } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const read = () => { const v = input.value.trim(); if (!unit) return v; const n = parseFloat(v.replace(",", ".")); return Number.isFinite(n) ? n : null; };
    const drawn = typeof pic === "function" ? h("div.ask-draw") : null, line = h("p.ask-say");
    const finish = (v) => { if (!done) { done = true; resolve(v); close(); } };
    const good = () => { const v = read(); if (unit && v !== null && (v < min || v > max)) return `From ${min} to ${max}`; const s = say ? say(v) : null; return s && s.bad ? s.text : ""; };
    const take = () => { if (unit && read() === null) { input.focus(); return; } if (good()) { input.focus(); follow(); return; } finish(read()); };
    const follow = () => {
      const bad = good(), s = !bad && say ? say(read()) : null;
      line.textContent = bad || (s && s.text) || "";
      line.classList.toggle("bad", !!bad);
      if (drawn) drawn.replaceChildren(pic(read()));
      for (const b of row ? row.children : []) b.classList.toggle("on", b._v === input.value.trim());
    };
    const input = h("input" + (big ? ".big-code" : ""), { type: secret ? "password" : "text", value, placeholder, maxlength, autocomplete: "off", spellcheck: "false", "aria-label": label || title, ...(unit ? { inputmode: "decimal" } : {}),
      oninput: () => follow(), onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); take(); } } });
    const by = (d) => () => { const n = read() ?? +value ?? 0; input.value = String(+Math.min(max, Math.max(min, n + d)).toFixed(2)); follow(); };
    const row = picks ? h("div.ask-picks", { role: "group", "aria-label": "Or one of these" }, ...picks.map(([v, name]) => { const b = h("button.btn.small", { type: "button", onclick: () => { input.value = String(v); follow(); input.focus(); } }, name); b._v = String(v); return b; })) : null;
    const field = unit ? h("div.ask-num", h("button.btn", { type: "button", "aria-label": "Less", onclick: by(-step) }, "−"), h("span", input, h("i", unit)), h("button.btn", { type: "button", "aria-label": "More", onclick: by(step) }, "+")) : input;
    const close = modal({
      title, pic: drawn || pic,
      body: [label ? h("label.field", h("span", label), field) : field, row, line, note ? h("p", note) : null],
      foot: [
        h("button.btn", { onclick: () => finish(null) }, "Cancel"),
        alt ? h("button.btn", { onclick: () => { if (read() !== null && !good()) finish({ alt: read() }); } }, alt) : null,
        h("button.btn.primary", { onclick: take }, ok),
      ],
      onClose: () => { if (!done) { done = true; resolve(null); } },
    });
    follow();
    setTimeout(() => { input.focus(); input.select(); }, 30);
  });
}

// ------------------------------------------------------------------- menus
let openMenu = null, openAnchor = null;
export function menu(anchor, items, { panel = "" } = {}) {
  // (its own button pressed again: it closes)
  const again = openMenu && openAnchor === anchor;
  if (openMenu) openMenu();
  if (again) return () => {};
  const box = panel ? h("div.pop", { role: "dialog", "aria-label": panel }) : h("div.menu", { role: "menu" });
  // ("✓ " before a label, or the spaces that stand in for it: a choice.  Its
  // tick is drawn, in a column of its own that every line of the menu keeps)
  const MARK = /^(✓ | {2,})/;
  let ticks = false;
  // (lines left out can leave two rules together, or one at an end)
  const tidy = (list) => { const l = list.filter(Boolean); return l.filter((it, i) => it !== "-" || (i > 0 && l[i - 1] !== "-" && l.slice(i).some((x) => x !== "-"))); };
  const fill = (all) => { const list = tidy(all); ticks = list.some((it) => it && MARK.test(it.label || "")); box.replaceChildren(); for (const it of list) add(it); box.scrollTop = 0; };
  function add(it) {
    if (it === "-") { box.append(h("hr")); return; }
    if (!it) return;
    if (it.head) { box.append(h("h3", it.head)); return; }
    // something drawn: a switch, keys, pictures to choose by (menuparts.js)
    if (it.el) { box.append(typeof it.el === "function" ? it.el(() => close()) : it.el); return; }
    // a menu inside the menu takes its place, with a way back at the top
    const go = it.sub ? () => {
      fill([{ label: it.label.replace(/…$/, ""), back: true, keep: true, run: () => { fill(items); place(); } }, "-", ...it.sub]);
      place(); const first = box.querySelectorAll("button")[1]; if (first) first.focus({ preventScroll: true });
    } : null;
    // a short hint (a key, a count) sits at the right; a description goes
    // under the item, where the eye already is
    const said = (x) => (x instanceof Node ? x : icon(x));
    const long = it.hint && String(it.hint).length > 14, mark = MARK.test(it.label) ? it.label[0] === "✓" : null, name = typeof it.label === "string" ? it.label.replace(MARK, "") : it.label;
    box.append(h("button" + (it.danger ? ".danger" : "") + (long ? ".has-desc" : "") + (it.back ? ".mi-back" : "") + (it.sub ? ".mi-sub" : ""), {
      role: mark === null ? "menuitem" : "menuitemcheckbox", ...(mark === null ? {} : { "aria-checked": String(mark) }), disabled: it.disabled, ...(it.id ? { id: it.id } : {}), ...(it.sub ? { "aria-haspopup": "menu" } : {}),
      onclick: () => {
        if (go) { go(); return; }
        if (it.keep) { it.run(); if (typeof it.keep === "function") it.keep(); return; }   // a toggle: the menu stays
        close(); it.run();
      },
    }, ticks && !it.back ? h("i.mi-tick", mark ? icon("check") : null) : null, it.icon ? said(it.icon) : null, it.swatch ? h("i.mi-sw", { style: { "--c": it.swatch } }) : null, long ? h("span.mi", h("span.mi-label", name), h("small.mi-desc", it.hint)) : h("span.mi-label", name),
    !long && it.hint ? h("small", it.hint) : null));
  }
  fill(items);
  document.body.append(box);
  function place() {
    const r = anchor.getBoundingClientRect();
    const w = box.offsetWidth, ht = box.offsetHeight;
    // (never over the output column - BLACKOUT stays in reach - unless it was opened there)
    const rail = document.getElementById("rail"), rr = rail && rail.getClientRects()[0];
    // (a right-click's anchor is a point, not a button)
    const inRail = rail && anchor instanceof Node && rail.contains(anchor);
    const right = rr && !inRail && rr.left > innerWidth / 2 ? rr.left : innerWidth;
    box.style.left = Math.max(8, Math.min(r.left, right - w - 8)) + "px";
    box.style.top = (r.bottom + ht + 8 > innerHeight ? Math.max(8, r.top - ht - 4) : r.bottom + 4) + "px";
  }
  place();
  // (what it holds can grow while it is open: it stays on the screen)
  const grown = new ResizeObserver(() => { if (!(anchor instanceof Node) || anchor.isConnected) place(); });
  grown.observe(box);
  const key = anchor instanceof HTMLElement ? anchor : null;
  const away = (e) => { if (!box.contains(e.target) && !(key && key.contains(e.target))) close(); };
  const esc = (e) => {
    if (e.key === "Escape") { if (e.target instanceof HTMLInputElement && box.contains(e.target)) e.target.dispatchEvent(new CustomEvent("letgo")); e.stopPropagation(); close(); return; }      // (Esc closes the menu, not what it is on)
    // the arrows walk its lines and keys, as in any menu
    const at = document.activeElement, step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (panel || (at && at.dataset.arrows !== undefined && /Up|Down/.test(e.key)) || (!step && e.key !== "Home" && e.key !== "End") || (box.contains(at) && at instanceof HTMLInputElement)) return;
    const all = [...box.querySelectorAll("button:not(:disabled)")].filter((b) => b.offsetParent);
    if (!all.length) return;
    e.preventDefault(); e.stopPropagation();
    const i = all.indexOf(at);
    // (sideways: only along a row of keys)
    if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && (i < 0 || !all[i + step] || all[i + step].parentNode !== at.parentNode || !at.closest(".mk, .mc"))) return;
    const down = () => { const y = at.getBoundingClientRect(), row = all.filter((b) => (step > 0 ? b.getBoundingClientRect().top >= y.bottom - 2 : b.getBoundingClientRect().bottom <= y.top + 2)); return step > 0 ? row[0] : row.pop(); };
    const to = e.key === "Home" ? all[0] : e.key === "End" ? all[all.length - 1] : i < 0 ? all[step > 0 ? 0 : all.length - 1]
      : /Left|Right/.test(e.key) ? all[i + step] : down() || all[step > 0 ? 0 : all.length - 1];
    to.focus();
  };
  function close() {
    // (a name or a number still being typed counts)
    if (box.contains(document.activeElement)) document.activeElement.blur();
    grown.disconnect();
    box.remove();
    document.removeEventListener("mousedown", away, true);
    document.removeEventListener("keydown", esc, true);
    openMenu = openAnchor = null;
    if (key) key.removeAttribute("aria-expanded");
  }
  if (key) key.setAttribute("aria-expanded", "true");
  setTimeout(() => {
    document.addEventListener("mousedown", away, true);
    document.addEventListener("keydown", esc, true);
  });
  openMenu = close; openAnchor = anchor;
  return close;
}

/** A small panel of controls under its key (the tempo, a speed, the lock):
 *  it stays while they are used; a press beside it or Esc closes it. */
export const popup = (anchor, label, el) => menu(anchor, [{ el }], { panel: label });

// ---------------------------------------------------------------- faders
/**
 * A vertical fader.  onInput fires while dragging (throttled by the
 * caller), onChange on release.  set(value, {mixed, idle}) redraws it
 * without firing - unless the operator is holding it.
 */
export function vfader(el, { min = 0, max = 100, onInput, onChange } = {}) {
  el.replaceChildren(h("div.fill"), h("div.cap"));
  const fill = el.firstChild, cap = el.lastChild;
  let value = min, dragging = null;                // the finger (pointer) moving it
  // the cap travels inside the track: its middle from half a cap above
  // the foot to half a cap below the top - never out of the box
  const draw = (v) => {
    const t = (v - min) / (max - min);
    const pct = Math.max(0, Math.min(1, t));
    cap.style.bottom = `calc((100% - var(--cap-h)) * ${pct})`;
    fill.style.height = `max(0px, calc((100% - var(--cap-h)) * ${pct} + 3px))`;
  };
  const fromY = (y) => {
    const r = el.getBoundingClientRect();
    const c = cap.offsetHeight || 18;
    const t = 1 - (y - r.top - c / 2) / Math.max(1, r.height - c);
    return Math.round(min + Math.max(0, Math.min(1, t)) * (max - min));
  };
  el.addEventListener("pointerdown", (e) => {
    if (dragging !== null) return;                 // one finger per fader: a second one can't jump it
    dragging = e.pointerId;
    grab(el, e.pointerId);
    value = fromY(e.clientY);
    draw(value);
    if (onInput) onInput(value);
  });
  el.addEventListener("pointermove", (e) => {
    if (dragging !== e.pointerId) return;
    const v = fromY(e.clientY);
    if (v === value) return;
    value = v;
    draw(value);
    if (onInput) onInput(value);
  });
  const end = (e) => {
    if (dragging === null || dragging !== e.pointerId) return;
    dragging = null;
    if (onChange) onChange(value);
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("lostpointercapture", end);
  el.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;   // sideways: the strip of faders scrolls
    e.preventDefault();
    value = Math.max(min, Math.min(max, value + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 10 : 2)));
    draw(value);
    if (onInput) onInput(value);
    if (onChange) onChange(value);
  }, { passive: false });
  el.tabIndex = 0;
  el.setAttribute("role", "slider");
  el.setAttribute("aria-valuemin", min);
  el.setAttribute("aria-valuemax", max);
  el.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 10 : 1;
    let v = value;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") v += step;
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") v -= step;
    else if (e.key === "Home") v = min;
    else if (e.key === "End") v = max;
    else return;
    e.preventDefault();
    e.stopPropagation();
    value = Math.max(min, Math.min(max, v));
    draw(value);
    if (onInput) onInput(value);
    if (onChange) onChange(value);
  });
  draw(value);
  return {
    set(v, { mixed = false, idle = false } = {}) {
      el.classList.toggle("mixed", mixed);
      el.classList.toggle("idle", idle);
      if (dragging !== null) return;
      value = v;
      el.setAttribute("aria-valuenow", v);
      draw(v);
    },
    get dragging() { return dragging !== null; },
  };
}

/** Throttle to at most one call per `ms`, always delivering the last. */
export function throttle(fn, ms) {
  let last = 0, timer = 0, pending = null;
  return (...args) => {
    pending = args;
    const now = performance.now();
    const wait = ms - (now - last);
    if (wait <= 0) {
      last = now;
      clearTimeout(timer);
      timer = 0;
      fn(...pending);
      pending = null;
    } else if (!timer) {
      timer = setTimeout(() => {
        last = performance.now();
        timer = 0;
        if (pending) fn(...pending);
        pending = null;
      }, wait);
    }
  };
}

export function typingInField(e) {
  const t = e.target;
  return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Touch: Windows turns a finger held still into a right-click.  On a
// lighting button held for a flash or a strobe that must not open a menu
// mid-show; byTouch(e) tells a finger from the mouse.
let lastTouch = -1e9;
if (typeof addEventListener === "function") {
  addEventListener("pointerdown", (e) => { if (e.pointerType === "touch") lastTouch = performance.now(); }, true);
}
/** A named colour (or any named value) of the desk's look, as it is now -
 *  for what is drawn on a canvas, which CSS can't colour. */
export const cssVar = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();

export const byTouch = (e) => (e && e.pointerType === "touch") || performance.now() - lastTouch < 1500;

// A finger's tap is a click - but the browser drops it when another finger is
// down, or when a fader was let go still moving a moment before.  A tap that
// got no click is given one: no key of the desk misses a finger.
const fingers = new Map(), served = new Set();      // finger -> the key it went down on; taps given their click here
window.addEventListener("pointerdown", (e) => {
  const key = e.pointerType === "touch" && e.target instanceof Element && e.target.closest("button");
  if (key) fingers.set(e.pointerId, { key, x: e.clientX, y: e.clientY, t: performance.now() });
}, true);
window.addEventListener("pointercancel", (e) => fingers.delete(e.pointerId), true);
window.addEventListener("pointerup", (e) => {
  const f = fingers.get(e.pointerId);
  if (!f || performance.now() - f.t > 500 || Math.hypot(e.clientX - f.x, e.clientY - f.y) > 14) { fingers.delete(e.pointerId); return; }
  setTimeout(() => {
    if (fingers.get(e.pointerId) !== f) return;     // (its click came)
    fingers.delete(e.pointerId);
    if (!f.key.isConnected || f.key.disabled) return;
    served.add(e.pointerId);
    if (served.size > 40) served.delete(served.values().next().value);
    f.key.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: e.clientX, clientY: e.clientY, view: window }));
  }, 60);
}, true);
window.addEventListener("click", (e) => {
  if (!e.isTrusted) return;
  if (served.delete(e.pointerId)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  fingers.delete(e.pointerId);
}, true);

/**
 * A show key that acts the moment it is touched (GO, BLACKOUT, Clear, a
 * colour): on pointerdown, not on click - a click comes when the finger
 * lifts, so a GO hit on the beat landed a tap's length late.  It looks
 * pressed at once (.down) and every press counts, however fast.  The click
 * that follows is swallowed; a keyboard press (Enter / Space) still works.
 */
export function pressNow(el, fn) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || el.disabled) return;
    el.classList.add("down");
    try { fn(e); } catch (err) { console.error(err); }
  });
  const lift = () => el.classList.remove("down");
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(ev, lift);
  // a pointer's own click comes after its pointerdown, which already acted
  el.addEventListener("click", (e) => { if (e.detail === 0) fn(e); });
  return el;
}
