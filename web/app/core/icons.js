// The desk's key icons, as on a pro desk's keys and soft buttons: Record,
// Update, the timings (Fade in, Fade out, Delay, Fan), Flip, Mirror and the
// rest.  Line drawings in a 16 x 16 box that take the text colour; Record's
// dot is filled (red on the key).  icon("rec") -> an <svg> element.
const P = {
  rec: '<circle cx="8" cy="8" r="4.6" class="fill"/>',
  update: '<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13 2.5v3h-3"/><circle cx="8" cy="8" r="1.6" class="fill"/>',
  // what the programmer holds (its foot): where, the beam, an effect, a channel
  aim: '<circle cx="8" cy="8" r="4.4"/><path d="M8 1.6v3.2M8 11.2v3.2M1.6 8h3.2M11.2 8h3.2"/>',
  beam: '<path d="M6 2.5h4M6.2 2.5L2.8 13M9.8 2.5l3.4 10.5"/><path d="M2.8 13c3 1.4 7.400 1.400 10.400 0"/>',
  wave: '<path d="M1.500 8c1.600-5 3.200-5 4.800 0s3.200 5 4.800 0c.8-2.500 1.900-3.700 3.400-3.600"/>',
  sliders: '<path d="M4 2v12M8 2v12M12 2v12"/><path class="fill" d="M2.500 9h3v2h-3zM6.500 4h3v2h-3zM10.500 7h3v2h-3z"/>',
  save: '<path d="M3 2.500h8l2.500 2.500v8.500h-10.500z"/><path d="M5.500 2.500v3.500h4.500v-3.500M5 13.500v-4h6v4"/>',
  clear: '<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>',
  magnet: '<path d="M3 2.500v5.500a5 5 0 0 0 10 0v-5.500h-3.200v5.500a1.800 1.800 0 0 1-3.600 0v-5.500z"/><path d="M3 5.500h3.200M9.800 5.500h3.200"/>',
  text: '<path d="M3 4.500v-1.500h10v1.500M8 3v10M6 13h4"/>',
  // menus: delete, where it is used, the last versions, pick, show in the 3D ...
  bin: '<path d="M2.500 4.500h11M6 4.500v-2h4v2M4 4.500l.7 9h6.600l.7-9M6.700 7v4M9.300 7v4"/>',
  links: '<path d="M6.800 9.200l2.400-2.400M7.500 4.800l1.300-1.300a2.600 2.600 0 0 1 3.700 3.700l-1.300 1.300M8.500 11.200l-1.300 1.300a2.600 2.600 0 0 1-3.700-3.700l1.300-1.300"/>',
  history: '<path d="M2.800 6.200a5.500 5.500 0 1 1-.3 2.400M2.500 2.800v3.600h3.600M8 5.200v3l2.200 1.400"/>',
  pick: '<path d="M2.500 5v-2.500h2.500M11 2.500h2.500v2.500M2.500 11v2.500h2.500M8 7.500l5.500 2.200-2.400.9-.9 2.400z"/>',
  dark: '<path d="M13 9.600a5.500 5.500 0 1 1-6.600-6.600 4.400 4.400 0 0 0 6.600 6.600z"/>',
  freeze: '<path d="M8 1.800v12.400M2.600 4.900l10.800 6.200M13.400 4.900l-10.800 6.200M6.200 2.600l1.800 1.600 1.800-1.600M6.200 13.400l1.800-1.600 1.800 1.600"/>',
  solo: '<circle cx="8" cy="8" r="2.600" class="fill"/><circle cx="8" cy="8" r="5.800" class="dim"/>',
  down: '<path d="M8 2v8M4.700 6.900L8 10.200l3.300-3.300M2.500 13.500h11"/>',
  group: '<circle cx="5" cy="5" r="2.200"/><circle cx="11" cy="5" r="2.200"/><circle cx="8" cy="11" r="2.200"/>',
  colour: '<circle cx="6" cy="6.200" r="3.700"/><circle cx="10" cy="6.200" r="3.700"/><circle cx="8" cy="9.800" r="3.700"/>',
  both: '<rect x="2" y="2.500" width="7" height="7" rx="1.500"/><path d="M11.500 5.500h2.500v8h-8v-1.500"/>',
  before: '<path d="M2.500 4v8M13.500 4.500h-6v7h6M7 8h-2.500"/>',
  tag: '<path d="M2.500 2.500h5l6 6-5 5-6-6z"/><circle cx="5.300" cy="5.300" r=".9" class="fill"/>',
  marker: '<path d="M4 14v-11.500h8l-2 2.800 2 2.800h-8"/>',
  gauge: '<path d="M2.500 11.500a5.500 5.500 0 1 1 11 0M8 11.500l2.800-3.800"/>',
  limits: '<path d="M8 13.500a1.200 1.200 0 1 0 .01 0M8 12L2.800 4.500M8 12l5.200-7.500" /><path d="M3 4.200a7.500 7.500 0 0 1 10 0" class="dim"/>',
  match: '<path d="M5.500 2l-2.500 6h5z"/><path d="M10.500 2l-2.500 6h5z"/><path d="M3 11.500h10M5 14h6" class="dim"/>',
  walk: '<circle cx="9" cy="2.800" r="1.300"/><path d="M8.500 5.500l-1 4 2.500 2 .8 3M7.500 9.500l-1.300 2.300-2.200 2M8.500 5.500l-2.700 1.300-.5 2M8.500 5.500l1.700 2.200 2.300.5"/>',
  headset: '<path d="M2 5h12v6.500h-4l-1-1.700h-2l-1 1.700h-4z"/><path d="M2 7.500h-.8M14 7.500h.8" class="dim"/>',
  swap: '<path d="M2 5.500h11M10.500 3l2.500 2.500L10.500 8M14 10.500h-11M5.500 8L3 10.500 5.500 13"/>',
  swapv: '<path d="M5.500 14v-11M3 5.500L5.500 3 8 5.500M10.500 2v11M8 10.500l2.500 2.500 2.500-2.500"/>',
  quit: '<path d="M8 2v5.500M4.700 4.200a5 5 0 1 0 6.600 0"/>',
  rows: '<path d="M2.500 4.500h11M2.500 8h11M2.500 11.500h11"/>',
  undo: '<path d="M6 4L2.5 7.5 6 11"/><path d="M3 7.5h6.5a4 4 0 0 1 0 8H8"/>',
  fadein: '<path d="M2 13.5h3l6-11h3"/><path d="M2 13.5h12" class="dim"/>',
  fadeout: '<path d="M2 2.5h3l6 11h3"/><path d="M2 13.5h12" class="dim"/>',
  delay: '<circle cx="8" cy="8.5" r="5.5"/><path d="M8 5.5v3.2l2.2 1.4M6.5 1.5h3"/>',
  fan: '<path d="M8 14V3M8 14L3 4M8 14l5-10M8 14L1.5 8M8 14l6.5-6"/>',
  flip: '<path d="M8 1.5v13" class="dim"/><path d="M5.5 4L2 8l3.5 4M10.5 4L14 8l-3.5 4"/>',
  mirror: '<path d="M8 1.5v13" class="dim"/><path d="M6 4H2.5v8H6M10 4h3.5v8H10"/>',
  locate: '<circle cx="8" cy="8" r="4.5"/><path d="M8 1v3M8 12v3M1 8h3M12 8h3"/><circle cx="8" cy="8" r="1.3" class="fill"/>',
  lineup: '<path d="M2 14l4-9 4 9"/><path d="M11 10.5l1.5 1.5L15 9" /><circle cx="6" cy="3.5" r="1.5"/>',
  highlight: '<circle cx="8" cy="8" r="3"/><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6L13 13M3 13l1.4-1.4M11.6 4.4L13 3"/>',
  prev: '<path d="M10.5 3L5.5 8l5 5"/>',
  next: '<path d="M5.5 3l5 5-5 5"/>',
  all: '<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>',
  odd: '<rect x="2" y="2" width="5" height="5" rx="1" class="fill"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1" class="fill"/>',
  even: '<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1" class="fill"/><rect x="2" y="9" width="5" height="5" rx="1" class="fill"/><rect x="9" y="9" width="5" height="5" rx="1"/>',
  none: '<rect x="2" y="2" width="12" height="12" rx="2" class="dim"/><path d="M4.5 4.5l7 7"/>',
  plot: '<rect x="1.5" y="2.5" width="13" height="11" rx="1"/><circle cx="5" cy="6" r="1.2" class="fill"/><circle cx="8" cy="6" r="1.2" class="fill"/><circle cx="11" cy="6" r="1.2" class="fill"/><path d="M3.5 10.5h9"/>',
  cues: '<path d="M2 3.5h2M6 3.5h8M2 8h2M6 8h8M2 12.5h2M6 12.5h8"/>',
  patch: '<path d="M5.5 1.5v4M10.5 1.5v4"/><path d="M3.5 5.5h9v2.5a4.5 4.5 0 0 1-9 0z"/><path d="M8 12.5v2"/>',
  outputs: '<path d="M2 8h2.5l2-4.5 3 9 2-4.5H14"/>',
  setup: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
  help: '<circle cx="8" cy="8" r="6.5"/><path d="M6 6.2a2 2 0 1 1 2.8 1.8c-.6.3-.8.7-.8 1.3v.4M8 11.8v.2"/>',
  loop: '<path d="M3 8.5V7a3 3 0 0 1 3-3h7"/><path d="M10.5 1.5L13 4l-2.5 2.5"/><path d="M13 7.5V9a3 3 0 0 1-3 3H3"/><path d="M5.5 14.5L3 12l2.5-2.5"/>',
  itself: '<path d="M13.5 8a5.5 5.5 0 1 1-1.7-4"/><path d="M13.5 1.5v3h-3"/><path d="M6.5 5.5l4 2.5-4 2.5z" class="fill"/>',
  go: '<path d="M4.5 2.5l9 5.5-9 5.5z" class="fill"/>',
  stop: '<rect x="3.5" y="3.5" width="9" height="9" rx="1" class="fill"/>',
  fit: '<path d="M2.500 5.500v-3h3M10.500 2.500h3v3M13.500 10.500v3h-3M5.500 13.500h-3v-3"/>',
  back: '<path d="M11.5 2.5l-9 5.5 9 5.5z" class="fill"/>',
  flash: '<path d="M9.5 1.5L3.5 9h4l-1 5.5 6-7.5h-4z" class="fill"/>',
  button: '<rect x="2" y="3.5" width="12" height="9" rx="2"/><path d="M5.5 8h5"/>',
  copy: '<rect x="5" y="5" width="9" height="9" rx="1.5"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"/>',
  enter: '<path d="M13.5 3v5.5H3"/><path d="M6 5.5l-3 3 3 3"/>',
  rubout: '<path d="M5 3.5h9v9H5L1.5 8z"/><path d="M7.5 6l4 4M11.5 6l-4 4"/>',
  cube: '<path d="M8 1.8l5.6 3.1v6.2L8 14.2l-5.6-3.1V4.9z"/><path d="M2.4 4.9L8 8l5.6-3.1M8 8v6.2"/>',
  caret: '<path d="M4 6.5l4 4 4-4"/>',
  cable: '<path d="M5.5 1.8v3M10.5 1.8v3M3.8 4.8h8.4v2.4A4.2 4.2 0 0 1 8 11.4a4.2 4.2 0 0 1-4.2-4.2zM8 11.4v2.8"/>',
  folder: '<path d="M1.8 12.2V3.9c0-.6.4-1 1-1h3.4l1.5 1.7h5.5c.6 0 1 .4 1 1v6.6c0 .6-.4 1-1 1H2.8c-.6 0-1-.4-1-1z"/>',
  computer: '<rect x="2" y="2.6" width="12" height="8.4" rx="1"/><path d="M5.5 13.8h5M8 11v2.8"/>',
  node: '<rect x="1.8" y="5" width="12.4" height="6" rx="1"/><path d="M4.4 8h.01M7 8h.01M9.6 8h.01M12 8h.01"/>',
  usb: '<path d="M8 13.8V2.2M6.3 4.2L8 2.2l1.7 2M8 11l-3-2V7M8 9.4l3-1.8V6"/>',
  upload: '<path d="M8 10.5v-8M4.8 5.5L8 2.3l3.2 3.2"/><path d="M2.5 10v2.2c0 .7.6 1.3 1.3 1.3h8.4c.7 0 1.3-.6 1.3-1.3V10"/>',
  up: '<path d="M4 9.5l4-4 4 4"/>',
  centre: '<circle cx="8" cy="8" r="5.2" class="dim"/><path d="M8 1.5v4M8 10.5v4M1.5 8h4M10.5 8h4"/>',
  caretr: '<path d="M6.5 4l4 4-4 4"/>',
  full: '<path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/>',
  pages: '<path d="M2.5 4h11M2.5 8h11M2.5 12h11"/>',
  music: '<path d="M6 12V3.5l7-1.5v8.5"/><circle cx="4.3" cy="12" r="1.8" class="fill"/><circle cx="11.3" cy="10.5" r="1.8" class="fill"/>',
  camera: '<path d="M2 5.5h3l1.2-2h3.6l1.2 2h3v7.5H2z"/><circle cx="8" cy="9" r="2.3"/>',
  print: '<path d="M5 6V2.5h6V6M5 11.500H3.500a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v3.500a1 1 0 0 1-1 1H11"/><path d="M5 9.500h6v4H5z"/>',
  play: '<path d="M4.5 2.5l9 5.5-9 5.5z" class="fill"/>',
  pause: '<rect x="4" y="3" width="3" height="10" rx="1" class="fill"/><rect x="9" y="3" width="3" height="10" rx="1" class="fill"/>',
  flag: '<path d="M4 14v-11.500M4 3c3-1.800 5 1.500 8.500 0v6c-3.500 1.500-5.500-1.800-8.500 0"/>',
  note: '<path d="M3 3h10v6.500l-3.500 3.500h-6.500zM13 9.500h-3.500v3.500M5.300 6h5.400M5.300 8.300h2.500"/>',
  pen: '<path d="M10.8 2.6l2.600 2.600-7.900 7.900-3.200.600.600-3.200zM9.200 4.200l2.600 2.600"/>',
  drop: '<path d="M8 1.800c2.500 3 4.300 5.300 4.300 7.700a4.300 4.300 0 0 1-8.600 0c0-2.400 1.800-4.700 4.300-7.700z"/><path d="M8 11.600a2.100 2.100 0 0 1-2.100-2.100"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  mic: '<rect x="6" y="1.8" width="4" height="7.6" rx="2"/><path d="M3.6 7.6a4.4 4.4 0 0 0 8.8 0M8 12v2.2M5.6 14.2h4.8"/>',
  talk: '<path d="M2.5 3h11v7.5h-6.2L4.5 13v-2.5h-2z"/><path d="M5.2 6.8h5.6"/>',
  phone: '<rect x="4.5" y="1.5" width="7" height="13" rx="1.5"/><path d="M7 12.2h2"/>',
  book: '<path d="M2 3.2c2-.8 4-.8 6 .6 2-1.4 4-1.4 6-.6v9.6c-2-.8-4-.8-6 .6-2-1.4-4-1.4-6-.6zM8 3.8v9.6"/>',
  eye: '<path d="M1.5 8S4 3.6 8 3.6 14.5 8 14.5 8 12 12.4 8 12.4 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2" class="fill"/>',
  send: '<path d="M8 13.5V3M3.6 7.2L8 2.8l4.4 4.4"/>',
  newchat: '<path d="M13.5 8.6v4.9h-11v-11h5"/><path d="M6 10l.5-2.3 6-6 1.8 1.8-6 6z"/>',
  bulb: '<path d="M5.7 10.6C4.3 9.7 3.4 8.2 3.4 6.5a4.6 4.6 0 0 1 9.2 0c0 1.7-.9 3.2-2.3 4.1v1.3H5.7zM6.3 14.2h3.4"/>',
  bolt: '<path d="M9.2 1.5L3.6 9.1h4.1l-.9 5.4 5.6-7.6H8.3z"/>',
  spark: '<path d="M7 2.5l1.5 4L12.5 8l-4 1.5L7 13.5 5.5 9.5 1.5 8l4-1.5z" class="fill"/><path d="M12.5 1.8v3.4M10.8 3.5h3.4"/>',
  search: '<circle cx="7" cy="7" r="4.3"/><path d="M10.2 10.2l3.6 3.6"/>',
  headphones: '<path d="M2.6 11.5V8.5a5.4 5.4 0 0 1 10.8 0v3"/><rect x="2" y="9.6" width="3" height="4.6" rx="1"/><rect x="11" y="9.6" width="3" height="4.6" rx="1"/>',
  lock: '<rect x="3" y="7" width="10" height="7.5" rx="1.5"/><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2"/>',
  hand: '<path d="M5.2 9.2V4a1 1 0 0 1 2 0v3.4M7.2 7.2V2.8a1 1 0 0 1 2 0v4.4M9.2 7.2V3.6a1 1 0 0 1 2 0v4.6M11.2 7.6V5.8a1 1 0 0 1 2 0v3.6c0 2.7-2 4.9-4.6 4.9-1.7 0-2.9-.8-3.9-2.3L2.8 9.6a1 1 0 0 1 1.6-1.2l.8 1"/>',
  check: '<path d="M3 8.6l3.4 3.4L13 4.6"/>',
  file: '<path d="M4 1.8h5.4L12.5 5v9.2H4z"/><path d="M9.2 1.8V5.2h3.3M6 8.4h4.4M6 11h4.4"/>',
  clip: '<path d="M12.6 7.4l-5 5a3 3 0 0 1-4.3-4.3l5.5-5.5a2 2 0 0 1 2.9 2.9L6.300 10.900a1 1 0 0 1-1.500-1.500l4.700-4.700"/>',
  warn: '<path d="M8 2.2l6.2 10.8H1.8z"/><path d="M8 6.6v3"/><circle cx="8" cy="11.2" r=".75" class="fill"/>',
};

export function icon(name, cls = "") {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 16 16");
  s.setAttribute("aria-hidden", "true");
  s.setAttribute("class", ("ic ic-" + name + " " + cls).trim());
  s.innerHTML = P[name] || "";
  return s;
}


// The old text symbols (▾ ▸ ◀ ▶ ⛶ ☰ ♪) and the emoji once used as icons
// (📷 🎙 🗣 📱 📖 👍 👎 💡 ⚡ 🔎 🎧 🔒 ✋ ⚠) on buttons, chips, labels, menus
// and messages become these line icons wherever they appear - also in text
// set later, and in what the copilot writes.  (Never inside a field, a
// select or the 3D's own drawing.)
const GLYPH = { "▾": "caret", "▸": "caretr", "◀": "prev", "▶": "play", "⛶": "full", "☰": "pages", "♪": "music", "📷": "camera",
  "🎙": "mic", "🗣": "talk", "📱": "phone", "📖": "book", "👍": "check", "👎": "clear", "💡": "bulb", "⚡": "bolt",
  "🔎": "search", "🎧": "headphones", "🔒": "lock", "✋": "hand", "⚠": "warn" };
const GLYPH_ALT = Object.keys(GLYPH).join("|");
const GLYPH_RE = new RegExp(GLYPH_ALT, "u");
// (an emoji's "show me in colour" mark after it goes with it)
const GLYPH_SPLIT = new RegExp(`(${GLYPH_ALT})\uFE0F?`, "u");
function swapText(node) {
  const p = node.parentElement;
  if (!p || p.closest("select, option, textarea, input, svg, canvas, script, style, [contenteditable], .no-glyph")) return;
  const parts = node.data.split(GLYPH_SPLIT);
  if (parts.length < 2) return;
  const frag = document.createDocumentFragment();
  parts.forEach((s, k) => {
    if (!s) return;
    if (k % 2) frag.append(icon(s === "▶" && /next/i.test(parts[k - 1] || "") ? "next" : GLYPH[s], "glyph"));
    else frag.append(s.replace(/^ (?=$)/, ""));
  });
  node.replaceWith(frag);
}
function sweep(root) {
  if (root.nodeType === 3) { if (GLYPH_RE.test(root.data)) swapText(root); return; }
  if (root.nodeType !== 1 || !GLYPH_RE.test(root.textContent || "")) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (GLYPH_RE.test(n.data)) hits.push(n);
  hits.forEach(swapText);
}
export function upgradeGlyphs(root = document.body) {
  sweep(root);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "characterData") sweep(m.target);
      else for (const n of m.addedNodes) sweep(n);
    }
  }).observe(root, { childList: true, subtree: true, characterData: true });
}
