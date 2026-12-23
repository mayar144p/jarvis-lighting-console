// Songs: a light show per song.  The timeline (its music, parts and
// tracks) and the cues it plays are kept under the song's name; playing a
// song puts them back.  With Pro DJ Link a song is tied to a track on the
// CDJs and starts by itself, in step with the deck.
import { state } from "./store.js";
import { run } from "./actions.js";
import { h, menu, modal, promptBox, confirmBox, toast } from "./ui.js";
import { openAuto } from "./runsby.js";
import { post, token } from "./api.js";
import { songParts, loudness, musicTraits } from "./songparts.js";

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const songs = () => (state.snap && state.snap.songs) || { songs: [], follow: false };

export async function keepAsSong() {
  const d = (state.snap && state.snap.timeline) || {};
  const music = (d.audio && d.audio.name || "").replace(/\.[A-Za-z0-9]{2,4}$/, "");
  const name = await promptBox("Keep as a song", "The song's name", music || "");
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
  const more = h("button.btn", { type: "button", "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, [
    { label: "Keep the timeline as a song…", hint: "its music, parts, cues and effects", run: () => keepAsSong().then((r) => { if (r && r.songs) { latest = r.songs; key = ""; draw(); } }) },
    { label: "From a rekordbox USB…", hint: "the DJ's tracks, their parts and tempo; no music files", run: () => import("./rekordbox.js").then((m) => m.openRekordboxImport((l) => { latest = l && l.songs ? l : null; key = ""; openSongs(); draw(); })) },
    songs().songs.length ? "-" : null,
    songs().songs.length ? { label: "Make shows for songs…", hint: "a show designed for each of them", run: openSongShows } : null,
  ].filter(Boolean)) }, "Add songs ▾");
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
      h("button.btn.icon", { type: "button", "aria-label": `Play ${x.name}`, title: "Play its show", onclick: () => act("song_load", { id: x.id, play: true }, { toast: true }) }, "▶"),
      h("div.ra-text", h("b", x.name), h("small", [`${mmss(x.length)}`, `${Math.round(x.bpm)} BPM`, x.parts ? `${x.parts} parts` : "no parts yet", x.deck ? `starts with track ${x.track}` : ""].filter(Boolean).join(" · "))),
      tie ? h("button.btn", { type: "button", title: `Start it by itself when track ${s.deck} plays`, onclick: () => act("song_link", { id: x.id }, { toast: true }) }, `Tie to track ${s.deck}`) : null,
      h("button.btn.ghost.icon", { type: "button", "aria-label": `${x.name}: more`, "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, [
        { label: "Edit on the timeline", hint: "then Update it from here", run: () => act("song_load", { id: x.id }, { toast: true }).then((r) => { if (r && r.ok !== false) import("./workspaces.js").then((m) => m.usePage("timeline")); }) },
        cur ? { label: "Update from the timeline", run: () => act("song_save", { id: x.id }, { toast: true }) } : null,
        { label: "Change it by asking…", hint: "“make the second drop harder”", run: () => changeSong(x, act) },
        x.deck ? { label: `Untie from track ${x.track}`, run: () => act("song_link", { id: x.id, unlink: true }, { toast: true }) } : null,
        "-",
        { label: "Rename…", run: async () => { const n = await promptBox("Rename song", "Name", x.name); if (n) act("song_rename", { id: x.id, name: n }); } },
        { label: "Delete…", danger: true, run: async () => {
          if (await confirmBox("Delete song", `Delete “${x.name}”? Undo brings it back.`, { ok: "Delete", danger: true })) act("song_delete", { id: x.id }, { toast: true });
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
    follow.checked = !!s.follow;
    between.querySelectorAll("button").forEach((b) => { const lit = b.dataset.k === (s.between || "autopilot"); b.classList.toggle("on", lit); b.setAttribute("aria-pressed", String(lit)); });
    problem.hidden = !s.fallback_problem;
    problem.textContent = s.fallback_problem ? `The autopilot can't fill in: ${s.fallback_problem}.` : "";
    list.replaceChildren(...(s.songs.length ? s.songs.map((x) => row(x, s))
      : [h("p.muted", "No songs yet. Build a show on the timeline and keep it as a song, or bring the DJ's tracks from their USB stick.")]));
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
  const offline = h("input", { type: "checkbox" });
  const ticks = list.map((x) => h("input", { type: "checkbox", checked: true, "data-id": x.id }));
  const log = h("div.song-log");
  const go = h("button.btn.primary", {}, "Make the shows");
  const body = h("div.songs-box",
    h("p.muted.small", "For each song: its parts from its music (when it has none yet), then a show designed for this rig and those parts - "
      + "a look per part, effects, strobe and flash hits on the beat, master moves - built and kept in the song. "
      + "The AI designs it from your words below (Settings → AI); offline, the desk's own designer does."),
    h("label.field", h("span", "What should the shows be like?"), brief),
    h("label.check", offline, h("span", "The desk's own designer (no AI)")),
    h("div.song-picks", ...list.map((x, i) => h("label.check", ticks[i], h("span", x.name + (x.parts ? ` · ${x.parts} parts` : " · no parts yet"))))),
    h("div.row-btns", go),
    log);
  const close = modal({ title: "Make shows for songs", wide: true, body });
  go.addEventListener("click", async () => {
    const ids = ticks.filter((t) => t.checked).map((t) => t.dataset.id);
    if (!ids.length) { toast("Pick a song"); return; }
    go.disabled = true;
    const say = (txt, cls = "") => { log.append(h("div.small" + cls, txt)); log.scrollTop = log.scrollHeight; };
    let made = 0;
    for (const id of ids) {
      const x = list.find((y) => y.id === id);
      say(`${x.name}…`);
      const ld = await run("song_load", { id }, { silentError: true });
      if (!ld.ok) { say(`  couldn't open it: ${ld.error}`, ".out-bad"); continue; }
      const tl = ld.timeline || {};                // this song's (the screen's copy may lag)
      const had = (tl.markers || []).length >= 2;
      const parts = await partsFromMusic(tl).catch(() => null);
      if (parts) {
        await run("timeline_set", { markers: parts }, { silentError: true });
        say(had ? "  listened to its parts: " + parts.map((p) => `${p.name} (${p.hear})`).join(" · ")
          : `  parts: ${parts.map((p) => p.name).join(", ")}`, ".muted");
      } else if (!had) say("  no parts found (no music on it): a template song shape", ".muted");
      const des = await post("/api/console/autoshow", { prompt: brief.value.trim() || "A high-energy club night.", offline: offline.checked })
        .catch((e) => ({ error: e.message }));
      const dr = des.result || des;
      if (des.error || !dr.design) { say(`  no design: ${des.error || dr.error || "?"}`, ".out-bad"); continue; }
      // (one song's show: its cues and timeline - no button profile per song)
      const built = await post("/api/console/autoshow", { apply: true, design: dr.design, buttons: false }).catch((e) => ({ error: e.message }));
      const br = built.result || built;
      if (built.error || br.ok === false) { say(`  couldn't build it: ${built.error || br.error}`, ".out-bad"); continue; }
      const kept = await run("song_save", { id }, { silentError: true });
      if (!kept.ok) { say(`  built, but not kept: ${kept.error}`, ".out-bad"); continue; }
      made++;
      say(`  ✓ ${dr.source === "llm" ? "designed by the AI" : "designed offline"}${dr.note ? ` (${dr.note})` : ""}: ${br.summary || "built"}`, ".out-ok");
    }
    say(`Done: ${made} of ${ids.length} song(s) have a new show. Undo takes them back one step at a time.`);
    go.disabled = false;
    go.textContent = "Make them again";
    void close;
  });
}

/** Change part of a song's show by asking, and keep it in the song:
 * the song on the timeline, the change designed (the AI, or the desk's own
 * rules), built, kept.  Undo takes the build and the keeping back. */
async function changeSong(x, act) {
  const ask = await promptBox(`Change “${x.name}”`, "What should change? (the rest stays)", "", { placeholder: "make the second drop harder" });
  if (!ask) return;
  const ld = await run("song_load", { id: x.id }, { silentError: true });
  if (!ld.ok) { toast(ld.error || "couldn't open the song", "bad"); return; }
  const offline = !((state.status || {}).llm_configured);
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
