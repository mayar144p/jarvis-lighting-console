// Songs: a light show per song.  The timeline (its music, parts and
// tracks) and the cues it plays are kept under the song's name; playing a
// song puts them back.  With Pro DJ Link a song is tied to a track on the
// CDJs and starts by itself, in step with the deck.
import { state } from "../core/store.js";
import { run } from "../core/actions.js";
import { icon } from "../core/icons.js";
import { top } from "../core/menuparts.js";
import { count, h, menu, modal, promptBox, confirmBox, toast } from "../core/ui.js";
import { openAuto } from "../play/runsby.js";
import { post, token } from "../core/api.js";
import { songParts, loudness, musicTraits } from "./songparts.js";

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const songs = () => (state.snap && state.snap.songs) || { songs: [], follow: false };

export async function keepAsSong() {
  const d = (state.snap && state.snap.timeline) || {};
  const music = (d.audio && d.audio.name || "").replace(/\.[A-Za-z0-9]{2,4}$/, "");
  const name = await promptBox("Keep the timeline as a song", "", music || "", { ok: "Keep it", pic: "music", placeholder: "The song's name" });
  if (name === null || name === undefined) return null;
  return run("song_save", { name }, { toast: true });
}

export const openSongs = () => openAuto("songs");

/** What the songs do now: the big line and the small one. */
export function songNow() {
  const s = songs(), x = s.songs.find((y) => y.id === s.following);
  if (x) return [x.name, "in step with the DJ's deck"];
  if (s.deck) return [`Track ${s.deck} has no song`, (s.between || "autopilot") === "autopilot" ? (s.fallback_problem ? "" : "the autopilot fills in") : "the last look stays"];
  return ["Waiting for the DJ's next track", s.songs.some((y) => y.deck) ? "" : "no song is tied to a track yet"];
}

/** The songs' part of the page Runs by itself. */
export function songsCard() {
  let latest = null;                            // the newest list an action answered with
  const act = (a, p, o) => run(a, p, o).then((r) => { if (r && r.songs) { latest = r.songs; key = ""; draw(); } return r; });
  const follow = h("input", { type: "checkbox", role: "switch", onchange: () => act("song_follow", { state: follow.checked }, { toast: true }) });
  const between = h("div.seg", { role: "group", "aria-label": "Between songs" }, ...[["autopilot", "The autopilot fills in"], ["hold", "The last look stays"]].map(([k, label]) =>
    h("button", { type: "button", dataset: { k }, onclick: () => act("song_follow", { state: null, between: k }) }, label)));
  const problem = h("p.small.warn");
  const list = h("div.ra-songs");
  const fromUsb = () => import("./rekordbox.js").then((m) => m.openRekordboxImport((l) => { latest = l && l.songs ? l : null; key = ""; if (!el.isConnected) openSongs(); draw(); }));
  const keepIt = () => keepAsSong().then((r) => { if (r && r.songs) { latest = r.songs; key = ""; draw(); } });
  const more = h("button.btn", { type: "button", "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, [
    { icon: "music", label: "Keep the timeline as a song…", hint: "its music, parts, cues and effects", run: keepIt },
    { icon: "usb", label: "From a rekordbox USB…", hint: "the DJ's tracks, their parts and tempo; no music files", run: fromUsb },
    "-",
    { icon: "spark", label: "Make shows for songs…", hint: "a show designed for each of them", run: openSongShows },
  ]) }, "Add songs ▾");
  const el = h("section.ra-card", { id: "ra-songs", "aria-label": "Songs" },
    h("header", h("h3", "Songs"), h("span.grow"), more),
    h("p.ra-what", "A song has a light show of its own, the same every night."),
    list,
    h("label.check", follow, h("span", "Play a song's show when the DJ plays it (Pro DJ Link)")),
    h("div.ra-row", h("span", "Between songs"), between), problem);

  const row = (x, s) => {
    const cur = s.current === x.id, here = s.following === x.id;
    // (the track on the master deck now, not tied yet: one tap ties it)
    const tie = s.deck && !here && String(s.deck) !== String(x.track);
    return h("div.ra-song" + (here || cur ? ".on" : ""),
      h("button.btn.icon", { type: "button", "aria-label": `Play ${x.name}`, title: "Play its show", onclick: () => act("song_load", { id: x.id, play: true }, { toast: true }) }, icon("play")),
      h("div.ra-text", h("b", x.name), h("small", [`${mmss(x.length)}`, `${Math.round(x.bpm)} BPM`, x.parts ? `${x.parts} parts` : "no parts yet", x.deck ? `starts with track ${x.track}` : ""].filter(Boolean).join(" · "))),
      tie ? h("button.btn", { type: "button", title: `Start it by itself when track ${s.deck} plays`, onclick: () => act("song_link", { id: x.id }, { toast: true }) }, `Tie to track ${s.deck}`) : null,
      h("button.btn.ghost.icon", { type: "button", "aria-label": `${x.name}: more`, "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, [
        top({ pic: "music", name: x.name, small: `${mmss(x.length)} · ${Math.round(x.bpm)} BPM${x.parts ? ` · ${count(x.parts, "part")}` : ""}`, rename: (n) => act("song_rename", { id: x.id, name: n }) }),
        { icon: "pen", label: "Edit on the timeline", hint: "then Update it from here", run: () => act("song_load", { id: x.id }, { toast: true }).then((r) => { if (r && r.ok !== false) import("../shell/workspaces.js").then((m) => m.usePage("timeline")); }) },
        cur ? { icon: "update", label: "Update from the timeline", run: () => act("song_save", { id: x.id }, { toast: true }) } : null,
        { icon: "spark", label: "Change it by asking…", hint: "“make the second drop harder”", run: () => changeSong(x, act) },
        x.deck ? { icon: "links", label: `Untie from track ${x.track}`, run: () => act("song_link", { id: x.id, unlink: true }, { toast: true }) } : null,
        "-",
        { icon: "bin", label: "Delete…", danger: true, run: async () => {
          if (await confirmBox(`Delete “${x.name}”?`, "The song and the show made for it go. Undo brings it back.", { ok: "Delete", danger: true, pic: "music" })) act("song_delete", { id: x.id }, { toast: true });
        } },
      ].filter(Boolean)) }, "⋯"));
  };
  let key = "", was = null;
  function draw() {
    if (state.snap && state.snap.songs !== was) { was = state.snap.songs; latest = null; }
    const s = latest || songs();
    const k = JSON.stringify(s);
    if (k === key) return;
    key = k;
    more.hidden = !s.songs.length;                // (the empty list has the same keys)
    follow.checked = !!s.follow;
    between.querySelectorAll("button").forEach((b) => { const lit = b.dataset.k === (s.between || "autopilot"); b.classList.toggle("on", lit); b.setAttribute("aria-pressed", String(lit)); });
    problem.hidden = !s.fallback_problem;
    problem.textContent = s.fallback_problem ? `The autopilot can't fill in: ${s.fallback_problem}.` : "";
    list.replaceChildren(...(s.songs.length ? s.songs.map((x) => row(x, s))
      : [h("div.empty-note", icon("music"), h("b", "No songs yet"), h("p", "Bring the DJ's tracks from their rekordbox USB stick: their parts and tempo come along. Or build a show on the timeline and keep it as a song."),
        h("div.row-btns", h("button.btn", { type: "button", onclick: fromUsb }, "From a rekordbox USB…"), ((state.snap || {}).timeline || {}).tracks && state.snap.timeline.tracks.some((t) => t.clips.length)
          ? h("button.btn", { type: "button", onclick: keepIt }, "Keep the timeline as a song…")
          : h("button.btn", { type: "button", onclick: () => import("../shell/workspaces.js").then((m) => m.usePage("timeline")) }, "Open the timeline")))]));
  }
  return { el, draw };
}

// ---------------------------------------------------------------------------
// A show for each song, by the AI (or the desk's own designer): each song in
// turn goes on the timeline, its parts are found from its music when it has
// none, the design is made for this rig and these parts, built, and kept.
async function decodeMusic(tl) {
  const a = tl.audio;
  if (!a || !a.id) return null;
  const t = token();
  const r = await fetch("/api/console/audio?id=" + encodeURIComponent(a.id), { headers: t ? { "X-Haze-Token": t } : {} });
  if (!r.ok) return null;
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    return await ctx.decodeAudioData(await r.arrayBuffer());
  } finally {
    ctx.close();
  }
}

/** The song's parts from its music (when it has none), and what each part
 * sounds like (when that isn't known yet): markers for the designer. */
async function partsFromMusic(tl) {
  const marks = tl.markers || [];
  if (marks.length >= 2 && marks.every((m) => m.hear)) return null;
  const buf = await decodeMusic(tl);
  if (!buf) return null;
  const off = (tl.audio && tl.audio.offset) || 0;
  const bpm = tl.bpm || 120;
  const raw = marks.length >= 2 ? marks.map((m) => ({ t: Math.max(0, m.t - off), name: m.name }))
    : songParts(loudness(buf.getChannelData(0), buf.sampleRate, 20), 20, bpm);
  if (raw.length < 2) return null;
  const hear = musicTraits(buf.getChannelData(0), buf.sampleRate, raw, bpm);
  return raw.map((p, i) => ({ t: +(p.t + off).toFixed(2), name: p.name, hear: (hear[i] || {}).hear || "" }));
}

export function openSongShows() {
  const list = (songs().songs || []);
  const brief = h("textarea", { rows: 2, spellcheck: "false", placeholder: "e.g. dark techno in a warehouse, red and white, hard drops", style: { width: "100%" } });
  let offline = !((state.status || {}).llm_configured);
  const who = h("div.seg"), drawWho = () => who.replaceChildren(...[[false, "The AI, from your words"], [true, "The desk's own designer"]].map(([v, l]) =>
    h("button" + (offline === v ? ".on" : ""), { type: "button", onclick: () => { offline = v; drawWho(); } }, l)));
  drawWho();
  const ticks = list.map((x) => h("input", { type: "checkbox", checked: true, "data-id": x.id }));
  const says = new Map(list.map((x) => [x.id, h("small", x.parts ? `${x.parts} parts` : "its parts are found first")]));
  const rows = new Map(list.map((x, i) => [x.id, h("label.sgs", ticks[i], h("b", x.name), says.get(x.id))]));
  const log = h("p.muted.small");
  const go = h("button.btn.primary", { disabled: !list.length }, "Make the shows");
  const body = h("div.csv",
    list.length ? h("div.sgs-list", ...rows.values()) : h("div.empty-note", h("b", "No songs yet"), h("p", "Bring the DJ's tracks from their USB stick, or build a show on the timeline and keep it as a song.")),
    h("label.field", h("span", "What should the shows be like?"), brief),
    h("div.field", h("span", "Who designs them"), who),
    h("p.muted.small", "Each gets a look for every part, effects, and hits on the beat, made for this rig and kept in the song."), log);
  const close = modal({ title: "Make shows for songs", wide: true, body, foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Close"), go] });
  go.addEventListener("click", async () => {
    const ids = ticks.filter((t) => t.checked).map((t) => t.dataset.id);
    if (!ids.length) { toast("Pick a song"); return; }
    go.disabled = true;
    let made = 0;
    for (const id of ids) {
      const say = (txt, cls = "busy", more = "") => { says.get(id).textContent = txt; says.get(id).title = more; rows.get(id).className = "sgs " + cls; };
      say("opening it…");
      const ld = await run("song_load", { id }, { silentError: true });
      if (!ld.ok) { say(`couldn't open it: ${ld.error}`, "bad"); continue; }
      const tl = ld.timeline || {};                // this song's (the screen's copy may lag)
      say("listening for its parts…");
      const parts = await partsFromMusic(tl).catch(() => null);
      if (parts) await run("timeline_set", { markers: parts }, { silentError: true });
      const known = parts ? parts.length : (tl.markers || []).length;
      say(known >= 2 ? `designing it: ${known} parts…` : "no music on it: a usual song shape. Designing it…");
      const des = await post("/api/console/autoshow", { prompt: brief.value.trim() || "A high-energy club night.", offline })
        .catch((e) => ({ error: e.message }));
      const dr = des.result || des;
      if (des.error || !dr.design) { say(`no design: ${des.error || dr.error || "nothing came back"}`, "bad"); continue; }
      // (one song's show: its cues and timeline - no button profile per song)
      say("building it…");
      const built = await post("/api/console/autoshow", { apply: true, design: dr.design, buttons: false }).catch((e) => ({ error: e.message }));
      const br = built.result || built;
      if (built.error || br.ok === false) { say(`couldn't build it: ${built.error || br.error}`, "bad"); continue; }
      const kept = await run("song_save", { id }, { silentError: true });
      if (!kept.ok) { say(`built, but not kept: ${kept.error}`, "bad"); continue; }
      made++;
      say(`${br.summary || "built"} · by ${dr.source === "llm" ? "the AI" : "the desk"}${dr.note ? ` (${dr.note})` : ""}`, "ok", parts ? parts.map((p) => `${p.name} (${p.hear})`).join(", ") : "");
    }
    log.textContent = `${made} of ${ids.length} song${ids.length === 1 ? " has" : "s have"} a new show. Undo takes them back one step at a time.`;
    go.disabled = false;
    go.textContent = "Make them again";
  });
}

/** Change part of a song's show by asking, and keep it in the song:
 * the song on the timeline, the change designed (the AI, or the desk's own
 * rules), built, kept.  Undo takes the build and the keeping back. */
async function changeSong(x, act) {
  const ask = await promptBox(`What should change in “${x.name}”?`, "", "", { ok: "Change it", pic: "spark", placeholder: "make the second drop harder", note: "The rest stays as it is." });
  if (!ask) return;
  const ld = await run("song_load", { id: x.id }, { silentError: true });
  if (!ld.ok) { toast(ld.error || "couldn't open the song", "bad"); return; }
  const offline = !((state.status || {}).llm_configured);
  // with an AI: in the Copilot, as three versions to pick from (it keeps the picked one in the song)
  if (!offline) { import("../copilot/copilot.js").then((m) => m.askCopilot(`Three versions of a change to the song “${x.name}”: ${ask}`)); return; }
  const d = await post("/api/console/autoshow", { refine: ask, offline }).catch((e) => ({ error: e.message }));
  const r = d.result || d;
  if (d.error || r.error || !r.design) {
    toast(d.error || r.error || "no change came back", "bad", 7000);
    return;
  }
  const b = await post("/api/console/autoshow", { apply: true, design: r.design, playback: r.design.playback || 1, buttons: false }).catch((e) => ({ error: e.message }));
  const br = b.result || b;
  if (b.error || br.ok === false || !br.built) { toast(b.error || br.error || "couldn't build it", "bad"); return; }
  await act("song_save", { id: x.id }, { silentError: true });
  toast(`“${x.name}”: ${r.summary || "changed"} (${(r.changed || []).join(", ")})${r.note ? " - " + r.note : ""}`, "ok", 7000);
}
