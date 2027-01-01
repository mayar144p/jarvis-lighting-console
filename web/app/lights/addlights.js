// Add lights: one search over every library, a list of what hangs in the rig
// (with the address each light will get) and one key that adds all of it.
import { get, post, modelBytes } from "../core/api.js";
import { HAS_3D } from "../view3d/view3d.js";
import { patch, state } from "../core/store.js";
import { run } from "../core/actions.js";
import { h, hintBar, menu, modal, toast, confirmBox } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { lightPic } from "./lightpics.js";
import { gdtfSignIn } from "./gdtfsignin.js";
import { requestFixture, openManualFixture, openFixtureBuilder, offerLightTest } from "./lightdialogs.js";

const MAX = 64;
const clampN = (n) => Math.max(1, Math.min(MAX, Math.round(+n) || 1));
const plural = (n, w = "light") => `${n} ${w}${n === 1 ? "" : "s"}`;
const at = ([u, a]) => `${u}.${String(a).padStart(3, "0")}`;

// ------------------------------------------- the lights you use, on this computer
const read = (k) => { try { return JSON.parse(localStorage.getItem("haze.lights." + k)) || []; } catch { return []; } };
const write = (k, v) => { try { localStorage.setItem("haze.lights." + k, JSON.stringify(v.slice(0, 40))); } catch { /* private window */ } };
const who = (it) => `${it.manufacturer || ""} ${it.model || ""}`.trim();
const same = (a, b) => !!(a && b) && who(a).toLowerCase() === who(b).toLowerCase();
// what is needed to show it and add it again (not its whole profile)
const slim = (it) => ({ manufacturer: it.manufacturer, model: it.model, _origin: it._origin, id: it.id, src: it.src, key: it.key, rid: it.rid,
  default_mode: it.default_mode, body: it.body, type: it.type, modes: (it.modes || []).map((m) => ({ name: m.name, channel_count: count(m) })) });
const starred = (it) => read("fav").some((x) => same(x, it));
function star(it) {
  const list = read("fav");
  write("fav", starred(it) ? list.filter((x) => !same(x, it)) : [slim(it), ...list]);
}
const used = (items) => write("recent", [...items.map(slim), ...read("recent")].filter((x, i, all) => all.findIndex((y) => same(x, y)) === i).slice(0, 12));

// --------------------------------------------------------------- the search
function count(m) { return m ? m.channel_count ?? m.dmxfootprint ?? (m.channels || []).length : 0; }
const modesText = (modes) => {
  const n = [...new Set((modes || []).map(count).filter(Boolean))].sort((a, b) => a - b);
  return n.length ? `${n.length > 3 ? `${n[0]} to ${n[n.length - 1]}` : n.join(" or ")} ch` : "";
};
const FROM = { lib: "yours", ofl: "Open Fixture Library", qlc: "QLC+", haze: "Built in", share: "GDTF Share" };
const fromOf = (it) => (it._origin === "lib" ? FROM.lib : it._origin === "share" ? FROM.share : FROM[it.src] || FROM.haze);
const pickMode = (it) => (it.modes || []).find((m) => m.name === it.default_mode) || (it.modes || [])[0] || null;

const installed = async (q) => ((await get("/api/fixtures?q=" + encodeURIComponent(q)).catch(() => ({}))).results || [])
  .map((r) => ({ ...r, _origin: "lib" }));
const libraries = async (q) => (q.length < 2 ? [] : ((await get("/api/fixtures/library?limit=60&q=" + encodeURIComponent(q)).catch(() => ({}))).results || [])
  .map((r) => ({ ...r, _origin: "open", modes: (r.modes || []).map(([n, c]) => ({ name: n, channel_count: c })) })));
const share = async (q) => ((await get("/api/gdtf/search?limit=30&q=" + encodeURIComponent(q)).catch(() => ({}))).results || [])
  .map((r) => ({ ...r, model: r.fixture, _origin: "share" }));

/** "6x slimpar" -> [6, "slimpar"]; "slimpar" -> [1, "slimpar"].  In a pasted
 *  list the x may be left out ("6 slimpar"). */
export function howMany(text, list = false) {
  const t = String(text || "").trim().replace(/^[-*•]\s+/, "");
  const m = (list ? /^(\d{1,2})\s*(?:[x×*]\s*|\s)(.+)$/i : /^(\d{1,2})\s*[x×*]\s*(.+)$/i).exec(t);
  if (m) return [clampN(m[1]), m[2].trim()];
  const back = /^(.+?)\s+[x×*]\s*(\d{1,2})$/i.exec(t);              // "SlimPAR 64 x6"
  return back ? [clampN(back[2]), back[1].trim()] : [1, t];
}

/** A whole rig on one line: "8 mac aura, 6 slimpar 64 and 2 hazers" -> its
 *  parts; anything else -> none (a comma in a name is no list). */
export function rigList(text) {
  const parts = String(text || "").split(/[\n;,]+|\s\+\s|\s(?:and|och)\s/i).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 && parts.every((x) => howMany(x, true)[1] !== x) ? parts.slice(0, 40) : [];
}

/** The Add lights window.  `query` starts the search. */
// nothing typed yet: the kinds of light there are, each with what finds it
const BASE = { brand: "generic", brand_name: "Generic", class: "light", cells: 1, style: { body: "#26282c", accent: "#9aa4b2", finish: "matte" }, beam: { min: 12, max: 36 }, features: [] };
const KINDS = [["Moving spots", "moving head", "moving_spot"], ["Moving washes", "wash moving", "moving_wash"], ["Beams", "beam", "moving_beam"], ["PARs", "par", "par"],
  ["LED bars", "led bar", "bar"], ["Strobes", "strobe", "strobe"], ["Blinders", "blinder", "blinder"], ["Profiles", "profile", "profile"], ["Lasers", "laser", "laser"], ["Haze and fog", "hazer", "atmos"]];

export function openAddDialog(query = "") {
  let shown = null;                 // the light looked at
  let lines = [];                   // the rig: {item, qty, mode, universe, address, name, asked}
  let plan = null;                  // the desk's answer: where each line goes
  let preview = null;
  let shut = false;
  let busy = false;

  const search = h("input.al-q", { type: "search", placeholder: "Brand or model, or the whole rig: 8 mac aura, 6 slimpar", value: query, autocomplete: "off", spellcheck: "false", "aria-label": "Search every light", dataset: { first: "1" } });
  const results = h("div.al-results", { role: "list" });
  const pv = h("div.al-pv");
  const card = h("div.al-card");
  const rig = h("div.al-rig");
  const strips = h("div.al-unis");
  const total = h("span.al-total");
  const addBtn = h("button.btn.primary", { type: "button", onclick: add }, "Add lights");

  const close = modal({
    title: "Add lights", wide: true,
    body: h("div.al",
      h("section.al-find", { "aria-label": "Find a light" }, search, results,
        h("button.al-cant", { type: "button", "aria-haspopup": "menu", onclick: (e) => cantFind(e.currentTarget) }, "Can't find it?")),
      h("section.al-side", { "aria-label": "What will be added" }, h("div.al-shown", pv, card), rig, strips)),
    foot: [total, h("span.grow"), h("button.btn", { type: "button", onclick: () => close() }, "Close"), addBtn],
    onClose: () => { shut = true; if (preview) { preview.destroy(); preview = null; } },
  });
  close.root = results.closest(".modal");
  close.root.classList.add("al-modal");

  // ------------------------------------------------------------ the results
  let seq = 0, timer = 0, loose = false;       // (loose: "8 mac aura" typed with no x is eight of them)
  const asked = () => howMany(search.value, loose);
  const row = (it) => {
    const fav = starred(it);
    const el = h("div.al-row" + (same(it, shown) ? ".on" : ""), { role: "listitem" },
      h("button.al-pick", { type: "button", onclick: () => show(it), ondblclick: () => put(it) },
        lightPic(it), h("span.al-name", h("b", who(it)),
          h("small", [it.close ? "close match" : "", (it.body && it.body.label) || it.type || "", modesText(it.modes), fromOf(it)].filter(Boolean).join(" · ")))),
      h("button.al-star" + (fav ? ".on" : ""), { type: "button", title: fav ? "Take it off your favourites" : "Keep it at the top", "aria-label": "Favourite", "aria-pressed": String(fav),
        onclick: () => { star(it); find(); } }, fav ? "★" : "☆"),
      h("button.al-plus", { type: "button", title: "Put it on the list", "aria-label": `Put ${who(it)} on the list`, onclick: () => put(it, asked()[0]) }, "+"));
    el._item = it;
    return el;
  };
  const section = (title, items) => (items.length ? [h("h3.al-h", title), ...items.map(row)] : []);

  async function find() {
    const my = ++seq;
    const list = rigList(search.value);
    if (list.length) { await findAll(list, my); return; }
    loose = false;
    let q = asked()[1], [mine, open] = await Promise.all([installed(q), libraries(q)]);
    // ("8 mac aura", with no x: how many, unless a light is called that)
    if (!mine.length && !open.length && howMany(q, true)[1] !== q) { loose = true; q = asked()[1]; [mine, open] = await Promise.all([installed(q), libraries(q)]); }
    if (my !== seq || shut) return;
    if (q.length < 2) {
      // nothing typed: the lights you use
      const fav = read("fav"), recent = read("recent").filter((x) => !fav.some((y) => same(x, y)));
      const rest = mine.filter((x) => ![...fav, ...recent].some((y) => same(x, y)));
      results.replaceChildren(...section("Favourites", fav), ...section("Used lately", recent), ...section("In your library", rest));
      results.append(h("h3.al-h", "By kind"), h("div.al-kinds", { role: "group", "aria-label": "By kind" }, ...KINDS.map(([label, words, type]) =>
        h("button.al-kind", { type: "button", onclick: () => { search.value = words; search.focus(); find(); } },
          lightPic({ body: { ...BASE, type, moving: type.startsWith("moving"), cells: type === "bar" ? 12 : 1 } }), h("b", label)))));
      if (!fav.length && !recent.length && !rest.length) results.append(h("p.al-none", "Or type a brand or a model. Thousands of lights are here, with no internet needed."));
      if (!shown) keep([...fav, ...recent, ...rest]);
      return;
    }
    // one line for a light two libraries have; the card offers the other's file
    const seen = [...mine];
    for (const x of open) {
      const y = seen.find((z) => same(x, z));
      if (!y) seen.push(x); else if (y._origin === "open") (y.others = y.others || []).push(x);
    }
    results.replaceChildren(...seen.map(row));
    keep(seen);
    const st = await get("/api/gdtf/status").catch(() => ({}));
    if (my !== seq || shut) return;
    if (st.signed_in || st.catalogue) {
      const more = (await share(q)).filter((x) => !seen.some((y) => same(x, y)));
      if (my !== seq || shut) return;
      results.append(...more.map(row));
      if (!seen.length) keep(more);
      seen.push(...more);
    }
    if (!seen.length) results.append(h("p.al-none", `No library has "${q}". Try fewer words, or press Can't find it.`));
    if (!st.signed_in) {
      results.append(h("button.al-more", { type: "button", onclick: async () => { if (await gdtfSignIn()) find(); } },
        h("b", "Also search GDTF Share"), h("small", "the makers' own files, free account")));
    }
  }
  // a whole rig typed on one line: what each part finds, and one key for them all
  async function findAll(list, my) {
    const found = await Promise.all(list.map(async (r) => { const [n, q] = howMany(r, true); return { n, q, it: (await installed(q))[0] || (await libraries(q))[0] }; }));
    if (my !== seq || shut) return;
    const ok = found.filter((f) => f.it);
    results.replaceChildren(h("h3.al-h", "Your rig, as you typed it"), ...found.map((f) => h("div.al-typed" + (f.it ? "" : ".none"), h("b", `${f.n} ×`), h("span", f.it ? who(f.it) : f.q, f.it ? null : h("small", "in no library")))),
      ok.length ? h("button.btn.primary.al-all", { type: "button", onclick: typedIn }, `Put ${ok.length === 1 ? "it" : "them"} on the list`) : null);
  }
  function typedIn() { const list = rigList(search.value); search.value = ""; pasteList(list).then(find); }
  // the light shown is one of the results (a pick left over from before the
  // search was what got added)
  function keep(items) { show(items.find((x) => same(x, shown)) || items[0] || null); }

  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(find, 220); });
  search.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    clearTimeout(timer);
    if (rigList(search.value).length) return typedIn();
    await find();
    if (shown) { put(shown, asked()[0]); search.select(); }
  });
  // a whole rig pasted in: a line each, "6 SlimPAR 64"
  search.addEventListener("paste", (e) => {
    const rows = String((e.clipboardData && e.clipboardData.getData("text")) || "").split(/[\n;]+/).map((x) => x.trim()).filter(Boolean);
    if (rows.length < 2) return;
    e.preventDefault();
    pasteList(rows.slice(0, 40));
  });
  async function pasteList(rows) {
    const lost = [];
    const found = await Promise.all(rows.map(async (r) => {
      const [n, q] = howMany(r, true);
      const it = (await installed(q))[0] || (await libraries(q))[0];
      return it ? { it, n, asked: q } : void lost.push(q);
    }));
    for (const f of found) if (f) put(f.it, f.n, f.asked);
    if (lost.length) toast(`Not in any library: ${lost.join(", ")}`, "warn", 6000);
  }

  function cantFind(anchor) {
    const back = (fx) => { if (fx && fx.model) search.value = `${fx.manufacturer || ""} ${fx.model}`.trim(); shown = null; find(); };
    menu(anchor, [
      { icon: "file", label: "From its manual…", hint: "paste the DMX chart or drop the PDF, ready in a minute", run: () => openManualFixture(back) },
      { icon: "sliders", label: "Build it yourself…", hint: "type in its channels, one by one", run: () => openFixtureBuilder(back) },
      { icon: "send", label: "Request it…", hint: "it arrives with an update, for everyone", run: () => requestFixture(asked()[1]) },
    ]);
  }

  // ------------------------------------------------------- the light looked at
  function show(it) {
    shown = it;
    for (const el of results.children) el.classList && el.classList.toggle("on", !!el._item && same(el._item, it));
    const box = card.parentElement;
    box.hidden = !it;
    if (it) {
      const qty = h("input", { type: "number", min: 1, max: MAX, value: asked()[0], "aria-label": "How many" });
      const mode = modeSelect(it, (pickMode(it) || {}).name);
      const from = it._origin === "lib" ? "" : it._origin === "share" ? "The maker's file is fetched when you add it." : "";
      card.replaceChildren(
        h("div.al-title", h("b", who(it)), it.id && it._origin === "lib"
          ? h("button.btn.ghost.small.icon", { type: "button", "aria-label": "Delete it from your library", title: "Delete it from your library…", onclick: () => removeFromLibrary(it) }, icon("bin")) : null),
        h("small", [(it.body && it.body.label) || it.type, fromOf(it) === FROM.lib ? "in your library" : fromOf(it), from].filter(Boolean).join(" · ")),
        ...(it.others || []).map((o) => h("button.linkish", { type: "button", title: "The same light, read by another library: take it if this one doesn't match the manual",
          onclick: () => show({ ...o, others: [it, ...it.others.filter((x) => x !== o)].map((x) => ({ ...x, others: null })) }) }, `Use the file from ${fromOf(o)}`)),
        h("div.al-set", h("label.field", h("span", "Mode, as set on the light"), mode), h("label.field.al-n", h("span", "How many"), qty)),
        h("button.btn", { type: "button", onclick: () => put(it, qty.value, "", mode.value) }, "Put on the list"));
      card._qty = qty; card._mode = mode;
      qty.addEventListener("input", foot);
      drawPreview(it);
    }
    foot();
  }
  function modeSelect(it, value, onchange) {
    const s = h("select.select", { "aria-label": "DMX mode", onchange }, ...(it.modes || []).map((m) => h("option", { value: m.name }, `${m.name}${count(m) && !new RegExp(`\\b${count(m)}\\s*ch`, "i").test(m.name) ? ` (${count(m)} ch)` : ""}`)));
    if (value) s.value = value;
    return s;
  }
  async function removeFromLibrary(it) {
    if (!await confirmBox(`Delete ${who(it)}?`, "It goes from your library. Lights already in the rig keep working.", { ok: "Delete", danger: true, pic: h("div", lightPic(it)), forever: "Undo can't bring it back; adding it again can." })) return;
    const r = await post("/api/fixtures/delete", { id: it.id }).catch((e) => ({ error: e.message }));
    if (r.error) { toast(r.error, "bad"); return; }
    toast(`Deleted ${r.manufacturer} ${r.model}`, "ok");
    write("fav", read("fav").filter((x) => !same(x, it)));
    write("recent", read("recent").filter((x) => !same(x, it)));
    shown = null;
    find();
  }
  // its own 3D when it has one, else the drawn stand-in (three.js loads now)
  async function drawPreview(it) {
    if (!preview) { pv.replaceChildren(lightPic(it, "hero")); return; }
    pv.querySelectorAll(".lp").forEach((x) => x.remove());
    preview.clear();
    let real = false;
    try {
      const r = await post("/api/fixtures/real_model", { manufacturer: it.manufacturer || "", model: it.model || "", source: it.source || "", moving: !!(it.body && it.body.moving), fetch: true });
      if (shown !== it || !preview) return;
      if (r.ok && r.definition) real = await preview.showReal(r.definition, it.body, who(it), modelBytes);
    } catch { /* no 3D to be had: the stand-in */ }
    if (shown !== it || !preview) return;
    if (!real && it.body) preview.show(it.body, who(it));
    pv.title = real ? "Its own 3D" : "A stand-in: no 3D model came with this light";
  }
  if (HAS_3D) {
    import("/js/stage/preview.js").then((m) => {
      if (shut) return;
      preview = new m.FixturePreview(pv);
      if (shown) drawPreview(shown);
    }).catch(() => { if (shown) drawPreview(shown); });
  }

  // ------------------------------------------------------------- the rig list
  function put(it, n = 1, asked = "", mode = "") {
    const want = mode || (pickMode(it) || {}).name || "";
    const line = lines.find((x) => same(x.item, it) && x.mode === want && !x.address && !x.name);
    if (line) line.qty = clampN(line.qty + clampN(n));
    else lines.push({ item: it, qty: clampN(n), mode: want, universe: "", address: "", name: "", asked: asked && !who(it).toLowerCase().includes(asked.toLowerCase()) ? asked : "" });
    paintRig();
  }
  const entry = (x) => {
    const e = { qty: x.qty, mode: x.mode, name: x.name || undefined };
    if (x.universe) e.universe = +x.universe;
    if (x.address) { e.address = +x.address; e.universe = +x.universe || 1; }
    if (x.item._origin === "lib" && x.item.id) e.fixture_id = x.item.id;
    else e.footprint = count((x.item.modes || []).find((m) => m.name === x.mode)) || 1;
    return e;
  };
  let planSeq = 0;
  async function replan() {
    const my = ++planSeq;
    if (!lines.length) { plan = null; paintPlan(); return; }
    const r = await run("lights_plan", { fixtures: lines.map(entry) }, { silentError: true });
    if (my !== planSeq || shut) return;
    plan = r.ok ? r : null;
    paintPlan();
  }
  function paintRig() {
    rig.replaceChildren(...(lines.length ? [h("h3.al-h", "Your list", h("button.linkish", { type: "button", onclick: () => { lines = []; paintRig(); } }, "Empty it")),
      ...lines.map((x) => {
        const qty = h("input.al-qty", { type: "number", min: 1, max: MAX, value: x.qty, "aria-label": `How many ${who(x.item)}`, onchange: (e) => { x.qty = clampN(e.target.value); paintRig(); } });
        const step = (d) => h("button.al-step", { type: "button", "aria-label": d > 0 ? "One more" : "One less", onclick: () => {
          if (x.qty + d < 1) lines = lines.filter((y) => y !== x); else x.qty = clampN(x.qty + d);
          paintRig();
        } }, d > 0 ? "+" : "−");
        x.where = h("button.al-where", { type: "button", title: "The addresses these lights get. Press to say where they start, or to name them", onclick: () => { x.open = !x.open; paintRig(); } });
        const el = h("div.al-line" + (x.open ? ".open" : ""),
          h("span.al-count", step(-1), qty, step(1)),
          h("span.al-name", h("b", who(x.item)), x.asked ? h("small.warn", `you wrote "${x.asked}": is this the one?`) : null),
          modeSelect(x.item, x.mode, (e) => { x.mode = e.target.value; replan(); }),
          x.where,
          h("button.icon-x", { type: "button", "aria-label": `Take ${who(x.item)} off the list`, onclick: () => { lines = lines.filter((y) => y !== x); paintRig(); } }, "×"));
        if (x.open) {
          const num = (key, label, max) => h("label.field", h("span", label), h("input", { type: "number", min: 1, max, placeholder: "auto", value: x[key],
            onchange: (e) => { x[key] = e.target.value ? Math.max(1, Math.min(max, Math.round(+e.target.value) || 1)) : ""; replan(); } }));
          el.append(h("div.al-pin", num("universe", "Universe", 256), num("address", "First address", 512),
            h("label.field.al-nm", h("span", "Name"), h("input", { type: "text", maxlength: 40, value: x.name, placeholder: "e.g. Back truss", onchange: (e) => { x.name = e.target.value.trim(); } }))));
        }
        return el;
      })] : [h("p.al-none", "Making a whole rig? Put each kind of light on a list with +, check the addresses, and add it all at once. Or type the whole rig in the search: 8 mac aura, 6 slimpar, 2 hazer.")]));
    replan();
    foot();
  }
  const spans = (heads, ch) => {
    // consecutive lights read as one run: 1.001 - 1.048
    const out = [];
    for (const [u, a] of heads) {
      const last = out[out.length - 1];
      if (last && last.u === u && a === last.end + 1) last.end = a + ch - 1;
      else out.push({ u, from: a, end: a + ch - 1 });
    }
    return out;
  };
  function paintPlan() {
    const got = (plan && plan.lines) || [];
    lines.forEach((x, i) => {
      const p = got[i];
      if (!x.where) return;
      x.where.classList.toggle("bad", !!(p && p.error));
      const sp = p && p.heads ? spans(p.heads, p.channels) : [];
      x.where.textContent = !p ? "" : p.error ? p.error : sp.length ? `${at([sp[0].u, sp[0].from])} to ${at([sp[sp.length - 1].u, sp[sp.length - 1].end])}` : "";
    });
    // each universe they land in: what is there now, and what comes
    const now = (state.snap && state.snap.patch) || [];
    const news = got.flatMap((p, i) => (p.heads || []).map(([u, a]) => ({ u, a, n: p.channels, name: who((lines[i] || {}).item || {}) })));
    const unis = [...new Set(news.map((x) => x.u))].sort((a, b) => a - b).slice(0, 6);
    const block = (cls, a, n, title) => h("i" + cls, { title, style: { left: `${((a - 1) / 512) * 100}%`, width: `${(n / 512) * 100}%` } });
    strips.replaceChildren(...unis.map((u) => {
      const here = now.filter((x) => (x.universe || 1) === u), mine = news.filter((x) => x.u === u);
      const free = 512 - [...here.map((x) => x.channels || 1), ...mine.map((x) => x.n)].reduce((a, b) => a + b, 0);
      return h("div.al-uni", h("span", `Universe ${u}`), h("div.su-uni-bar", ...here.map((x) => block("", x.address, x.channels || 1, `#${x.head_no} ${x.name || x.model}`)),
        ...mine.map((x) => block(".sel", x.a, x.n, `${x.name}: ${at([x.u, x.a])}`))), h("small", `${free} free`));
    }));
    foot();
  }
  function foot() {
    const n = lines.reduce((a, x) => a + x.qty, 0);
    const bad = !!(plan && plan.lines.some((x) => x.error));
    const ch = plan ? plan.lines.reduce((a, x) => a + (x.heads ? x.heads.length * x.channels : 0), 0) : 0;
    total.textContent = bad ? "One address doesn't fit: press it to change it." : n ? `${plural(n)}, ${ch} channels` : "New lights hang where that kind goes. Move them in the 3D view.";
    total.classList.toggle("bad", bad);
    const one = shown ? clampN(card._qty && card._qty.value) : 0;
    addBtn.textContent = busy ? "Adding…" : n ? `Add ${plural(n)}` : one > 1 ? `Add ${one}` : "Add it";
    addBtn.disabled = busy || bad || !(n || shown);
  }

  // -------------------------------------------------------------- adding them
  // a light from a library is installed first, one from GDTF Share fetched
  async function ready(it) {
    if (it._origin === "lib") {
      // (a favourite may have been deleted from the library since)
      const mine = (await installed(who(it))).find((x) => same(x, it));
      if (mine) return mine;
      const again = (await libraries(who(it))).find((x) => same(x, it));
      if (!again) return it;
      it = again;
    }
    if (it._origin === "share") {
      let d = await post("/api/gdtf/download", { rid: it.rid });
      if (d.error && ["no_session", "unauthorized", "no_credentials"].includes(d.code)) {
        if (!(await gdtfSignIn(`${who(it)} is on GDTF Share.`))) throw new Error(`${who(it)} needs a GDTF Share sign-in`);
        d = await post("/api/gdtf/download", { rid: it.rid });
      }
      if (d.error) throw new Error(d.error);
      const got = (await installed(`${d.manufacturer} ${d.model}`))[0];
      if (!got) throw new Error(`${who(it)} was downloaded, but it is not in the library`);
      return got;
    }
    const d = await post("/api/fixtures/library/install", { src: it.src, key: it.key });
    if (d.error || !d.fixture) throw new Error(d.error || `${who(it)} could not be installed`);
    return { ...d.fixture, _origin: "lib" };
  }
  async function add() {
    if (busy) return;
    const list = lines.length ? lines : shown ? [{ item: shown, qty: clampN(card._qty.value), mode: card._mode.value, universe: "", address: "", name: "" }] : [];
    if (!list.length) return;
    busy = true;
    foot();
    try {
      const fixtures = [];
      for (const x of list) {
        const it = await ready(x.item);
        x.item = { ...x.item, ...slim(it), body: it.body || x.item.body, type: it.type || x.item.type, _origin: "lib" };
        const e = entry(x);
        if (!it.id) { delete e.fixture_id; e.query = who(it); }
        delete e.footprint;
        fixtures.push(e);
      }
      const first = !patch().length;
      const r = await run("patch_list", { fixtures, hang: true, groups: first });
      if (!r.ok) return;                       // (run says why; the list stays)
      used(list.map((x) => x.item));
      const n = (r.heads || []).length;
      const made = (r.groups || []).length;
      toast(`${plural(n)} added${made > 1 ? `, in ${made} groups` : ""}`, "ok");
      close();
      offerLightTest((r.heads || [])[0]);
      const { hasShow, openLightLike } = await import("../program/wholeshow.js");
      if (!first && n && hasShow()) hintBar("join-show", n === 1 ? "The new light is in no cue yet" : `The ${n} new lights are in no cue yet`, [{ label: "Put them in the show…".replace("them", n === 1 ? "it" : "them"), primary: true, run: () => openLightLike(r.heads, { fresh: true }) }]);
      if (first) import("../program/starters.js").then((m) => m.offerStarters());
    } catch (err) {
      toast(err.message, "bad", 6000);
    } finally {
      busy = false;
      if (!shut) { replan(); foot(); }
    }
  }

  show(null);
  paintRig();
  find();
  return close;
}
