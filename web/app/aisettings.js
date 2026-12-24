// Settings -> AI (backlog A12): the switch (Online / Local / Auto), the
// online key, and the desk's own offline AI - download (pause / resume), an
// AI pack from a USB stick, remove.  The key is sent once and never shown.
import { get, post, token } from "./api.js";
import { h, toast } from "./ui.js";
import { icon } from "./icons.js";
import { cards } from "./winparts.js";

const MODES = [
  ["online", "Online", "Gemini: smarter, needs internet, has daily limits"],
  ["local", "Local", "The offline AI on this computer: unlimited, no internet"],
  ["auto", "Auto", "Gemini first; at its limit or with no internet, the offline AI"],
];
const CARDS = [
  ["online", "node", "Online", "Gemini: smarter; needs internet and a free key"],
  ["local", "computer", "On this computer", "no internet, no limits; a download first"],
  ["auto", "update", "Both", "online first, this computer when that can't answer"],
];
const gb = (n) => `${(n / 2 ** 30).toFixed(1)} GB`;

/** The AI switch as a small menu (the copilot's header). */
export async function setAiMode(mode) {
  const d = await post("/api/ai", { mode }).catch((e) => ({ error: e.message }));
  if (d.error) { toast(d.error, "bad"); return null; }
  toast(`AI: ${MODES.find((m) => m[0] === mode)[1]}`, "ok");
  return d;
}
export const aiModes = MODES;

/** The AI page of Settings. */
export function aiPanel() {
  const root = h("div.ai-panel.out-box", h("p.ow-word", "Loading…"));
  const teach = trainingBlock();
  const fold = (name, label) => h("details.out-more", { open: open.has(name), ontoggle: (e) => { if (e.target.open) open.add(name); else open.delete(name); } }, h("summary.small", label));
  const open = new Set();                    // what is folded open stays open while a download redraws the page
  let timer = 0;
  const render = (d) => {
    clearTimeout(timer);
    const off = d.offline_ai || {};
    const dl = off.download || {};
    const sug = off.suggest || {};
    const pick = (off.catalog || []).find((m) => m.id === sug.id) || (off.catalog || [])[0] || {};   // (resume: the one being fetched)
    const which = cards("Which AI answers", CARDS, d.mode, async (k) => { await setAiMode(k); refresh(); });
    const key = h("input", { type: "password", autocomplete: "off", placeholder: d.has_key ? "a key is saved: type here to change it" : "paste the key here" });
    // the models the service offers now (read from it): pick from the list
    const offered = d.online_models || [];
    const listId = "ai-model-list";
    const model = h("input", { type: "text", value: d.model || "", list: listId, placeholder: "e.g. gemini-3.5-flash-lite" });
    const modelList = h("datalist", { id: listId }, ...offered.map((m) => h("option", { value: m })));
    const mc = d.model_check || {};
    const useModel = (m) => h("button.btn.small", { onclick: () => save({ model: m }) }, `Use ${m}`);
    const modelNote = !d.has_key ? null
      : mc.gone ? h("div.ai-warn", `The service doesn't offer ${d.model} any more - the AI will fail until another is chosen.`,
        mc.suggest ? useModel(mc.suggest) : null)
        : mc.newer ? h("div.muted.small.row-btns", `Newer: ${mc.newer}.`, useModel(mc.newer))
          : mc.listed ? h("div.muted.small", `${offered.length} models offered by the service - type to pick from them.`)
            : h("div.muted.small", "The service's list of models couldn't be read just now.");
    // pictures (a photo or sketch of the room, the 3D view): only an AI that sees
    const sees = h("p.ow-word" + (d.can_see === false ? ".bad" : ""), d.can_see === false ? icon("warn") : null, d.can_see === false
      ? "It can't look at photos or sketches of the room. The online AI can, and so can one marked \"sees pictures\"."
      : "It can also look at a photo or a sketch of the room.");
    const ollama = h("input", { type: "text", value: d.local_url || "", placeholder: "http://127.0.0.1:11434/v1" });
    const pack = h("input", { type: "text", placeholder: "the AI pack's path, e.g. E:\\qwen3-8b.gguf" });
    // or pick the file: streamed to the desk (a 5 GB pack takes a minute or two)
    const packNote = h("span.muted.small");
    const packFile = h("input", { type: "file", accept: ".gguf", hidden: true, onchange: () => {
      const f = packFile.files && packFile.files[0];
      if (!f) return;
      const x = new XMLHttpRequest();
      x.open("POST", "/api/ai/pack?name=" + encodeURIComponent(f.name));
      const t = token();
      if (t) x.setRequestHeader("X-Haze-Token", t);
      x.upload.onprogress = (e) => { if (e.lengthComputable) packNote.textContent = `Copying ${f.name}: ${Math.round(e.loaded * 100 / e.total)} %`; };
      x.onload = () => {
        let r = {};
        try { r = JSON.parse(x.responseText || "{}"); } catch { /* not JSON */ }
        if (x.status >= 400 || r.error) { packNote.textContent = r.error || `the desk answered ${x.status}`; return; }
        toast(`${f.name} is ready`, "ok");
        refresh();
      };
      x.onerror = () => { packNote.textContent = "the copy stopped - try again"; };
      packNote.textContent = `Copying ${f.name}…`;
      x.send(f);
    } });
    const save = async (body) => {
      const r = await post("/api/ai", body).catch((e) => ({ error: e.message }));
      if (r.error) toast(r.error, "bad"); else { toast("Saved", "ok"); refresh(); }
    };
    const local = async (body) => {
      const r = await post("/api/ai/local", body).catch((e) => ({ error: e.message }));
      if (r.error) toast(r.error, "bad");
      refresh();
    };
    const ci = off.catalog_info || {};
    const ago = ci.checked ? Math.max(0, Math.round((Date.now() / 1000 - ci.checked) / 3600)) : null;
    const catLine = (ci.source === "online" ? `Model list from the Haze site (${ci.updated})` : `Model list: the one built in (${ci.updated || "?"})`)
      + ((ci.new || []).length ? ` · ${ci.new.length} new` : "")
      + (ci.error ? ` · couldn't check: ${ci.error}` : ago === null ? (ci.off ? " · checks are off (Settings → Screen & 3D)" : "") : ` · checked ${ago < 1 ? "just now" : ago + " h ago"}`);
    const pct = dl.total ? Math.min(100, (dl.done || 0) * 100 / dl.total) : 0;
    const dlRow = dl.running || dl.paused || dl.error
      ? h("div.ai-dl",
        h("div.ai-bar", h("i", { style: { width: pct.toFixed(1) + "%" } })),
        h("div.row-btns",
          h("span.muted.small", dl.error ? dl.error
            : `${dl.file || "the model"}: ${gb(dl.done || 0)} of ${dl.total ? gb(dl.total) : "?"}${dl.paused && !dl.running ? " - paused" : ""}`),
          dl.running ? h("button.btn.small", { onclick: () => local({ pause: true }) }, "Pause")
            : h("button.btn.small", { onclick: () => local({ download: dl.id || pick.id }) }, dl.error ? "Try again" : "Resume")))
      : null;
    const modelRow = (m) => {
      const o = (sug.options || []).find((x) => x.id === m.id) || { ok: m.id === sug.id && sug.ok, why: sug.why };
      const isNew = (ci.new || []).includes(m.id);
      const have = (off.models || []).some((f) => f.file.toLowerCase().includes(m.repo.split("/")[1].replace("-GGUF", "").toLowerCase()));
      return h("div.ai-model" + (m.id === sug.id ? ".rec" : ""),
        h("div", h("b", m.label), m.id === sug.id && o.ok ? h("span.ai-rec", "best for this computer") : null,
          isNew ? h("span.ai-rec", "new") : null, m.sees ? h("span.ai-sees", "sees pictures") : null,
          h("small", `${m.gb} GB · ${m.note}`),
          !o.ok ? h("small.warn", `Not on this computer: ${o.why}`) : o.slow ? h("small.warn", `Works, but ${o.why}`) : null),
        have ? h("small", "installed")
          : h("button.btn" + (m.id === sug.id ? ".primary" : ""), { type: "button", disabled: !o.ok, onclick: () => local({ download: m.id }) }, "Download"));
    };
    const offer = (off.runtime || off.can_fetch_engine) && !dl.running ? off.catalog || [] : [];
    const best = offer.filter((m) => m.id === sug.id), rest = offer.filter((m) => m.id !== sug.id);
    const others = fold("others", `${best.length ? "Other AIs" : "AIs"} to download (${rest.length})`);
    others.append(h("p.ow-word", `This computer has ${sug.ram_gb} GB of memory${sug.vram_gb ? `, a ${sug.vram_gb} GB graphics card` : ""} and ${sug.free_gb} GB free on the disk.`),
      h("div.ai-models", ...rest.map(modelRow)),
      // the list itself: read from the Haze repository once a day, so new
      // models show up here without a new version of the desk
      h("div.row-btns", h("span.muted.small", catLine), h("button.btn.small", { type: "button", onclick: () => local({ catalog: true }) }, "Check for new models")));
    const more = fold("more", "Advanced: the model, an AI from a file, another program, training");
    more.append(
      h("section", h("h3", "The online model"),
        h("div.ow-set", h("label.field", h("span", "Name"), model, modelList), h("button.btn", { type: "button", onclick: () => save({ model: model.value.trim() }) }, "Save")), modelNote),
      h("section", h("h3", "An AI pack from a file"), ...(off.runtime || off.can_fetch_engine ? [
        h("p.ow-word", "A .gguf file, for example from a USB stick when there is no internet."),
        h("div.row-btns", h("button.btn", { type: "button", title: "A .gguf model file, e.g. from a USB stick", onclick: () => packFile.click() }, "Choose an AI pack…"), packFile, packNote),
        h("div.ow-set", h("label.field", h("span", "Or where the file is"), pack), h("button.btn", { type: "button", onclick: () => pack.value.trim() && local({ import: pack.value.trim() }) }, "Use this path"))]
        : [h("p.ow-word", "This kind of computer can't run one inside Haze. Use Ollama or LM Studio, below.")])),
      h("section", h("h3", "Ollama or LM Studio instead"),
        h("p.ow-word", "If you run your own AI in one of them, give its address."),
        h("div.ow-set", h("label.field", h("span", "Address"), ollama), h("button.btn", { type: "button", onclick: () => save({ local_url: ollama.value.trim() }) }, "Save"))),
      teach);
    if (!off.runtime && !off.can_fetch_engine) { open.add("more"); more.open = true; }
    root.replaceChildren(
      h("section", h("h3", "Which AI answers"), which,
        d.last_note ? h("p.ow-word", `Last time: ${d.last_note}`) : null,
        d.available ? sees : null),
      h("section", h("h3", "Online", d.has_key ? h("small.ai-ok", "a key is saved") : null),
        h("div.ow-set", h("label.field", h("span", "Your key"), key),
          h("button.btn", { type: "button", onclick: () => key.value.trim() && save({ key: key.value.trim() }) }, "Save")),
        h("p.ow-word", "The key is free: make one at aistudio.google.com and paste it here. It stays on this computer, never in a show or a bug report."),
        mc.gone && d.has_key ? h("p.ow-word.bad", icon("warn"), `The service doesn't offer ${d.model} any more: it can't answer until another is chosen.`, mc.suggest ? useModel(mc.suggest) : null) : null),
      h("section", h("h3", "On this computer", d.local_running ? h("small.ai-ok", "running") : (off.models || []).length ? h("small.ai-ok", "ready") : null),
        h("p.ow-word", d.local_running ? `Running: ${(d.local_models || []).join(", ")}`
          : (off.models || []).length ? "It starts by itself the first time it is asked; that first answer takes a minute."
            : "Nothing downloaded yet. Once it is, it answers with no internet at all."),
        ...(off.models || []).map((m) => h("div.ai-model", h("div", h("b", m.file), m.sees ? h("span.ai-sees", "sees pictures") : null, h("small", gb(m.bytes))),
          h("button.btn.danger", { type: "button", onclick: () => local({ remove: m.file }) }, "Remove"))),
        ...((off.models || []).length ? [] : best.map(modelRow)), dlRow, rest.length ? others : null),
      h("section", h("h3", "Looking things up"),
        h("label.check", h("input", { type: "checkbox", checked: d.web !== false, onchange: (e) => save({ web: e.target.checked }) }),
          h("span", "Let it look things up online for ideas")),
        h("p.ow-word", d.web === false ? "Off: it uses only what it already knows."
          : `A theme's colours, a genre's style, what a light can really do. It searches ${d.google_search ? "Google with your key" : "DuckDuckGo and Bing"}, and shows what it looked up and where it read it.`)),
      h("section", h("h3", "What it has learned"),
        h("div.ow-tools", h("button.ow-tool", { type: "button", onclick: () => import("./ailearning.js").then((m) => m.openLearning()) },
          icon("book"), h("b", "What the AI has learned…"), h("small", "its notes, your habits, the requests you kept and undid")))),
      more);
    if (dl.running) timer = setTimeout(refresh, 1000);
  };
  const refresh = () => get("/api/ai").then((d) => { if (root.isConnected || !root.parentNode) render(d); })
    .catch((e) => root.replaceChildren(h("p.muted.small", e.message)));
  refresh();
  return root;
}

// Teaching the offline AI: the good examples kept from the copilot (Keep /
// 👍), counted, and saved as the training file tools/finetune/ takes.
function trainingBlock() {
  const box = h("section.ai-train", h("h3", "Teaching the offline AI"), h("p.ow-word", "Counting…"));
  const paint = (e) => box.replaceChildren(
    h("h3", "Teaching the offline AI"),
    h("p.ow-word", "Every request is written down on this computer. The ones you keep, or mark as good, are its examples: a few hundred of them can teach the offline AI your way of working. How, on a PC with an NVIDIA card: tools/finetune/README.md."),
    h("div.row-btns", h("button.btn", { type: "button", disabled: !e.usable, onclick: async () => {
      const r = await post("/api/console/assistant", { example: "", export: true });
      if (r.ok) toast(`${r.examples} examples saved: ${r.file}`, "ok", 8000); else toast(r.error || "couldn't save", "bad");
    } }, "Save the training file"),
    h("span", h("b", `${e.usable} good example${e.usable === 1 ? "" : "s"}`), h("span.muted.small", ` · ${e.kept} kept · ${e.answers} answers · ${e.thrown} thrown away${e.undone ? ` (${e.undone} undone)` : ""} · ${e.all} in all`))));
  post("/api/console/assistant", { example: "" }).then((r) => paint(r.examples || { usable: 0, kept: 0, answers: 0, thrown: 0, all: 0 }))
    .catch(() => box.replaceChildren(h("h3", "Teaching the offline AI"), h("p.ow-word", "The examples couldn't be counted.")));
  return box;
}
