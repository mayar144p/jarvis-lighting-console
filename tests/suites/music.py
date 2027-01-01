"""Time and music: tempo, sound, the timeline, songs, the DJ's players."""
from __future__ import annotations

import json
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from tests import fakes
from app.lights import fixtures
from tests.common import ROOT, _free_port, _raises_ok, _which, check, suite


@suite("timeline")
def test_timeline() -> None:
    """The show timeline: tracks, clips, the clock, seeking and saving."""
    print("timeline (tracks, clips, clock, chase)")
    from app.engine import core as eng
    from app.shows import timeline as T

    junk = T.normalise({"length": -5, "bpm": 9999, "tracks": [
        {"kind": "nope"}, {"kind": "button", "clips": [{"t": 1}]},
        {"kind": "level", "target": "evil", "clips": [{"t": 2, "v": 500}, {"t": 1, "v": 10}]}]})
    check("junk normalises safely",
          junk["length"] == 1 and junk["bpm"] == 300
          and [t["kind"] for t in junk["tracks"]] == ["button", "level"]
          and junk["tracks"][0]["clips"] == [] and junk["tracks"][1]["target"] == "pb1"
          and [c["t"] for c in junk["tracks"][1]["clips"]] == [1, 2]
          and junk["tracks"][1]["clips"][1]["v"] == 100, json.dumps(junk)[:300])
    lvl = {"clips": [{"t": 0, "v": 0}, {"t": 10, "v": 100}]}
    check("level keys interpolate and hold at the ends",
          T.level_at(lvl, 5) == 50 and T.level_at(lvl, -1) == 0 and T.level_at(lvl, 99) == 100, "")
    laid = T.clips_from_stack([{"n": 1, "fade_s": 2, "hold_s": 1, "follow_s": 3},
                               {"n": 2, "fade_s": 0, "hold_s": 0}, {"n": 3}], default_wait=4)
    check("a cue list lays out by fade + hold + follow",
          [c["t"] for c in laid] == [0, 6, 10], str([c["t"] for c in laid]))

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "tl.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        clock = [1000.0]
        e._clock = lambda: clock[0]
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            e.act("select_all")
            for hx in ("#ff0000", "#00ff00", "#0000ff"):
                e.act("set_colour", hex=hx)
                e.act("set_intensity", level=100)
                e.act("record_cue", playback=1, fade=0, hold=1)
            e.act("clear_programmer")
            r = e.act("timeline_from_playback", playback=1)
            check("a playback becomes a cue track", r["ok"] and len(r["track"]["clips"]) == 3,
                  r.get("error") or "")
            e.act("quick_defaults")
            strobe = next(b for b in e.quick if b["label"] == "Strobe all")
            bt = e.act("timeline_track", kind="button", name="Hits")["id"]
            e.act("timeline_clip", track=bt, t=2.0, dur=1.0, button=strobe["id"])
            lv = e.act("timeline_track", kind="level", target="master")["id"]
            e.act("timeline_clip", track=lv, t=0, v=100)
            e.act("timeline_clip", track=lv, t=10, v=0)
            undo_before = len(e._undo)
            e.act("timeline_play")
            seen = {}
            for step in (0.1, 2.5, 3.5, 5.0, 6.5):
                clock[0] = 1000.0 + step
                e._tick_timeline()
                seen[step] = (e.playbacks[0]["index"] + 1, sorted(e.quick_active), e.master)
            check("cue 1 fires at the start", seen[0.1][0] == 1, str(seen))
            check("the hit holds its button for its length only",
                  seen[2.5][1] == [strobe["id"]] and seen[3.5][1] == [], str(seen))
            check("the next cue fires on time", seen[6.5][0] == 2, str(seen))
            check("level automation drives the grand master",
                  seen[5.0][2] == 50, str(seen))
            e.act("timeline_seek", t=2.2)
            check("seeking chases the rig (back to cue 1, hit held)",
                  e.playbacks[0]["index"] == 0 and e.quick_active.get(strobe["id"]) is not None,
                  str(e.playbacks[0]["index"]))
            e.act("timeline_pause")
            check("pausing lets go of held hits", not e.quick_active, "")
            check("the transport never adds undo steps", len(e._undo) == undo_before,
                  f"{undo_before} -> {len(e._undo)}")
            r = e.act("timeline_clip", track=bt, t=1, dur=1, button="")
            check("a button clip without a button is refused", r["ok"] is False, "")
            e.act("save_show", name="tl")
            e2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
            try:
                e2.act("load_show", name="tl")
                check("the timeline travels with the show file",
                      [t["kind"] for t in e2.timeline["tracks"]] == ["cue", "button", "level"], "")
            finally:
                e2.shutdown()
            e.act("timeline_set", loop=True, length=4)
            e.act("timeline_play", at=3.9)
            clock[0] += 0.3
            e._tick_timeline()
            check("a looping timeline wraps round",
                  e.tl["playing"] and e.tl["pos"] < 1.0, str(e.tl["pos"]))
        finally:
            e.shutdown()


@suite("beat clock: taps, MIDI clock, CDJs; effects locked to the beat")
def test_beat_clock() -> None:
    """One beat clock for the desk: taps, a typed BPM, MIDI clock, the CDJs
    (Pro DJ Link); the Speed master follows it; effects lock to the beat
    and keep their place in the bar when the tempo changes."""
    print("beat clock")
    import time as _time
    from app.engine import core as eng
    from app.effects import tempo

    c = tempo.Clock(120, now=100.0)
    for t in (100.0, 100.5, 101.0, 101.5):
        bpm = c.tap(t)
    check("four taps half a second apart: 120 BPM, the last on beat 4",
          abs(bpm - 120) < 0.01 and c.beat_in_bar(101.5) == 4 and c.phase(101.5) < 1e-6, str((bpm, c.public(101.5))))
    before = c.beats(103.0)
    c.set_bpm(128, 103.0)
    check("a new tempo doesn't jump the beat count", abs(c.beats(103.0) - before) < 1e-9
          and abs(c.beats(104.0) - before - 128 / 60) < 1e-9, "")
    c.align(110.0, 3)
    check("'now is beat 3' moves the phase, not the tempo", c.beat_in_bar(110.0) == 3 and c.phase(110.0) < 1e-6
          and c.bpm == 128, str(c.public(110.0)))
    m = tempo.Clock(120, now=0.0)
    for i in range(49):
        m.midi_tick(10.0 + i * (60 / 128 / 24))
    check("MIDI clock at 24 ticks a beat reads 128 BPM", abs(m.bpm - 128) < 0.2 and m.source == "midi"
          and m.live(10.0 + 48 * 60 / 128 / 24), str(m.public(11.0)))
    m.midi_start(20.0)
    check("MIDI Start is the 1", m.beat_in_bar(20.0) == 1 and m.phase(20.0) == 0, "")
    pkt = fakes.build_prodj_beat(2, 126.0, 3, pitch_pct=2.0)
    got = tempo.parse_prodj_beat(pkt)
    check("a CDJ beat packet: tempo with the pitch fader, the beat of the bar",
          got and got["device"] == 2 and abs(got["bpm"] - 128.52) < 0.02 and got["beat"] == 3, str(got))
    check("anything else on the port is ignored", tempo.parse_prodj_beat(b"Qspt1WmJOL" + bytes(90)) is None
          and tempo.parse_prodj_beat(b"junk") is None, "")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("speed_master", pct=50)
            check("moving the Speed master by hand stops it following", e.tempo_follow is False, "")
            e.act("tempo_tap")
            _time.sleep(0.25)
            r = e.act("tempo_tap")
            check("tapping sets the tempo and the Speed master follows (120 BPM = 1x)",
                  r.get("ok") and e.tempo_follow and abs(e.speed_master - r["tempo"]["bpm"] / 120) < 0.01, str(r))
            undo_n = len(e._undo)
            e.act("tempo_set", bpm=128)
            check("the tempo is played, not edited: no undo step", len(e._undo) == undo_n, "")
            check("it rides the live feed", e.lite()["tempo"]["bpm"] == 128, "")
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            e.act("select_all")
            e.act("set_intensity", level=100)
            r = e.act("run_fx", name="rainbow", params={"beats": 4})
            now = _time.monotonic()
            e._fx_values(now)
            row = e.fx[0]
            check("an effect locked to 1 bar runs one cycle per 4 beats", r.get("ok")
                  and abs(row["_beat_cycles"] - e.tempo.beats(now) / 4) < 1e-9, str(row.get("params")))
            e.act("tempo_set", bpm=140)
            e._fx_values()
            c1 = row["_beat_cycles"]
            e.act("fx_beats", id=row["id"], beats=0)
            e._fx_values()
            check("let go of the beat, it carries on from where it was",
                  abs(row["_v"] * row["params"]["speed"] - c1) < 0.05 and "beats" not in row["params"], "")
            r = e.act("fx_beats", id=row["id"], beats=100)
            check("a silly lock is refused", not r.get("ok"), str(r))
            e.act("fx_beats", id=row["id"], beats=2)
            e.act("record_cue", playback=1, name="On the beat")
            check("a cue keeps the effect's beat lock", e.playbacks[0]["stack"][0]["fx"][0]["params"].get("beats") == 2,
                  str(e.playbacks[0]["stack"][0].get("fx")))
            # the CDJs, over the network
            port = _free_port()
            check("listening to the CDJs", e._prodj_start(port) is None, "")
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.sendto(fakes.build_prodj_beat(1, 124.0, 2), ("127.0.0.1", port))
            s.close()
            deadline = _time.monotonic() + 2
            while _time.monotonic() < deadline and e.tempo.source != "prodj":
                _time.sleep(0.02)
            pub = e.tempo_public()
            check("a CDJ's beat sets the tempo and where we are in the bar",
                  pub["source"] == "prodj" and pub["bpm"] == 124 and pub["beat"] == 2 and pub["live"], str(pub))
            e._prodj_stop()
            # the desk's own MIDI input: clock bytes go to the beat clock
            e.tempo_midi(0xFA)
            check("MIDI Start from the desk's controller is the 1", e.tempo.beat_in_bar(_time.monotonic()) == 1, "")
        finally:
            e.shutdown()
    web = ROOT / "web"
    tj = (web / "app" / "music" / "tempo.js").read_text(encoding="utf-8")
    kj = (web / "app" / "core" / "keys.js").read_text(encoding="utf-8")
    wm = (web / "app" / "connect" / "webmidi.js").read_text(encoding="utf-8")
    (web / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    html = (web / "index.html").read_text(encoding="utf-8")
    check("the top bar has the tempo, a beat light, tap (T) and the 1 (Shift+T)",
          'id="tempo"' in html and 'id="tempo-dot"' in html and '"tempo_tap"' in tj and "downbeat" in kj, "")
    check("browser MIDI clock feeds the desk's tempo about once a second", '"tempo_set"' in wm and "0xf8" in wm, "")
    ej = (ROOT / "web" / "app" / "program" / "effects.js").read_text(encoding="utf-8")
    check("running effects can be locked to the beat", '"fx_beats"' in ej and "speedRow(" in ej, "")
    mj = (ROOT / "app" / "connect" / "midi.py").read_text(encoding="utf-8")
    check("the desk's MIDI input hands clock bytes to the beat clock", "tempo_midi" in mj and "0xF8" in mj, "")


@suite("sound-reactive: links, triggers, the room's tempo, never dark without sound")
def test_sound_reactive() -> None:
    """The room plays the lights: the bass (etc.) moves a brightness or the
    effects' speed, a beat or a drop presses a button, the room's beat can
    set the tempo - and with nothing listening nothing is dimmed."""
    print("sound-reactive")
    import time as _time
    from app.engine import core as eng
    from app.effects import sound

    link = sound.clean_link({"source": "bass", "target": {"type": "master"}, "depth": 60}, "s1")
    check("a link at 60% depth: full bass keeps it all, silence keeps 40%",
          abs(sound.link_factor(link, 1.0) - 1.0) < 1e-9 and abs(sound.link_factor(link, 0.0) - 0.4) < 1e-9, "")
    sp = sound.clean_link({"source": "level", "target": {"type": "fx_speed"}, "depth": 50}, "s2")
    check("effect speed: 0.5x .. 1.5x at 50%", abs(sound.link_factor(sp, 0) - 0.5) < 1e-9 and abs(sound.link_factor(sp, 1) - 1.5) < 1e-9, "")
    scales, _ = sound.apply({"links": [link]}, None, None, 0.0, [1, 2], {})
    check("no reading, no dimming", scales == {}, str(scales))

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2, universe=1, address=1)
            e.act("add_heads", query="Uplight rgb", qty=1, universe=1, address=20)
            e.act("select_all")
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ffffff")
            r = e.act("sound_link", link={"source": "bass", "target": {"type": "master"}, "depth": 100})
            check("a link is made (and is an undo step)", r.get("ok") and e._undo and e._undo[-1].get("action") == "sound_link", str(r))
            e.sound_feed({"level": 0.2, "bass": 0.0, "mid": 0.1, "high": 0.1})
            with e.lock:
                f = e.build_frames()[1]
            check("no bass: the rig is dark", f[0] == 0, str(list(f[:6])))
            dimless = e.patch[-1]
            a = dimless["address"] - 1
            check("...a light with no dimmer too", dimless["map"] == ["red", "green", "blue"]
                  and max(f[a:a + 3]) == 0, str((dimless["map"], list(f[a:a + 3]))))
            e.sound_feed({"level": 0.9, "bass": 1.0, "mid": 0.5, "high": 0.5})
            with e.lock:
                f = e.build_frames()[1]
            check("full bass: full", f[0] == 255, str(list(f[:6])))
            e._sound_at = _time.monotonic() - 5
            with e.lock:
                f = e.build_frames()[1]
            check("the microphone stops: the rig is back to full, never left dark", f[0] == 255, str(list(f[:6])))
            r = e.act("sound_link", link={"source": "bass", "target": {"type": "group", "group": 99}})
            check("a link to a group that isn't there is refused", not r.get("ok"), str(r))
            e.act("sound_link", link={"source": "level", "target": {"type": "fx_speed"}, "depth": 100})
            e.act("run_fx", name="rainbow")
            e.sound_feed({"level": 0.0})
            with e.lock:
                e._override_vals()
            check("quiet room: effects crawl", abs(e._sound_speed - 0.05) < 1e-6, str(e._sound_speed))
            # triggers
            e.act("quick_set", page=1, slot=1, button={"kind": "flash", "label": "Hit"})
            bid = e.quick[0]["id"]
            r = e.act("sound_trigger", trigger={"on": "beat", "button": bid, "every": 2})
            check("a trigger on every 2nd beat", r.get("ok"), str(r))
            presses = []
            real = e.act

            def spy(action, **kw):
                if action == "quick_press" and kw.get("down"):
                    presses.append(kw["id"])
                return real(action, **kw)
            e.act = spy
            for _ in range(4):
                e.sound_feed({"bass": 1.0, "beat": True})
            e.act = real
            check("...presses the button on beats 1 and 3", presses == [bid, bid], str(presses))
            r = e.act("sound_trigger", trigger={"on": "drop", "button": "nope"})
            check("a trigger for a button that isn't there is refused", not r.get("ok"), "")
            # the room's beat as the tempo
            e.act("sound_tempo", state=True)
            e.sound_feed({"bass": 1.0, "beat": True, "bpm": 126, "confidence": 0.8})
            check("the room sets the tempo", e.tempo.bpm == 126 and e.tempo.source == "audio", str(e.tempo_public()))
            e.act("save_show", name="loud")
            e.act("sound_link", id="s1", remove=True)
            e.act("load_show", name="loud")
            check("links, triggers and the tempo choice are saved with the show",
                  len(e.sound_cfg["links"]) == 2 and len(e.sound_cfg["triggers"]) == 1 and e.sound_cfg["tempo"], str(e.sound_cfg))
            check("it rides the live feed", "sound" in e.lite() and e.lite()["sound"]["links"], "")
        finally:
            e.shutdown()
    web = ROOT / "web" / "app"
    si = (web / "music" / "soundin.js").read_text(encoding="utf-8") + (web / "music" / "soundanalysis.js").read_text(encoding="utf-8")
    sd = (web / "music" / "sounddialog.js").read_text(encoding="utf-8")
    tj = (web / "music" / "tempo.js").read_text(encoding="utf-8")
    mj = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    check("the browser listens: bands with their own gain, beats, the tempo, drops",
          "getUserMedia" in si and "estimateBpm" in si and "breakdown" in si and '"/api/console/sound"' in si, "")
    cp = (web / "connect" / "connectpanes.js").read_text(encoding="utf-8")
    check("the Sound window: the music drawn, links, triggers; from Connect, Tempo and DJ decks, where the tempo's panel leads",
          '"sound_link"' in sd and '"sound_trigger"' in sd and "openSoundDialog" in cp and 'openSettingsAt("decks")' in tj, "")
    check("the feed is a route of its own, not an action", 'route == "/api/console/sound"' in mj, "")


_SOUND_SIM = r"""
import { createAnalysis } from "MODULE";
const out = {};
for (const bpm of [128, 97]) {
  const sr = 44100, bins = 1024, a = createAnalysis(sr, bins);
  const beat = 60000 / bpm, bin = (hz) => Math.round(hz / (sr / 2) * bins);
  let beats = 0; const drops = [];
  for (let t = 0; t < 32000; t += 40) {
    const inBreak = t >= 12000 && t < 20000, since = t % beat, kick = !inBreak && since < 160;
    const hat = Math.abs(since - beat / 2) < 40;
    const f = new Float32Array(bins).fill(-90);
    for (let i = bin(30); i <= bin(150); i++) f[i] = kick ? -12 - since / 20 : (inBreak ? -85 : -60);
    for (let i = bin(150); i <= bin(2000); i++) f[i] = -40 + (i % 4);
    for (let i = bin(2000); i <= bin(12000); i++) f[i] = hat ? -30 : -70;
    const w = new Float32Array(2048).map((_, i) => Math.sin(i / 7) * (kick ? 0.8 : 0.1));
    const ev = a.step(f, w, t);
    if (ev.beat) beats++;
    if (ev.drop) drops.push(t);
  }
  out[bpm] = { beats, bpm: a.reading.bpm, drops };
}
console.log(JSON.stringify(out));
"""


@suite("sound analysis: beats, tempo and drops from a made-up track")
def test_sound_analysis() -> None:
    """The browser's listening, run under node on a made-up track: kicks
    at 128 and 97 BPM, an 8 s breakdown, then the drop."""
    print("sound analysis (node)")
    import subprocess as _sp
    node = _which("node")
    if node is None:
        print("  skip  node not found")
        check("node is needed for the sound analysis check", True, "")
        return
    mod = (ROOT / "web" / "app" / "music" / "soundanalysis.js").as_uri()
    proc = _sp.run([node, "--input-type=module", "-e", _SOUND_SIM.replace("MODULE", mod)], capture_output=True, text=True, timeout=60)
    try:
        got = json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        got = {}
    check("the analysis runs under node", bool(got), (proc.stderr or proc.stdout)[:200])
    if not got:
        return
    for bpm, want_beats in (("128", 51), ("97", 39)):
        g = got[bpm]
        check(f"{bpm} BPM: every kick is a beat, the tempo is right", abs(g["beats"] - want_beats) <= 2
              and g["bpm"] and abs(g["bpm"] - float(bpm)) < 1.0, str(g))
        check(f"{bpm} BPM: one drop, when the bass comes back after the breakdown",
              len(g["drops"]) == 1 and 20000 <= g["drops"][0] <= 20600, str(g["drops"]))


@suite("On the beat: quantised buttons, size from the sound, Link")
def test_on_the_beat() -> None:
    """Item 4 of the plan: buttons that fire on the next beat / bar, the
    effects' size from the sound, and Ableton Link (a fake peer on
    localhost: the tempo and the place in the bar come across)."""
    print("On the beat: quantised buttons, size from the sound, Ableton Link")
    from app.engine import core as eng
    from app.connect import link as link_mod
    from app.effects import sound as sound_mod

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        fixtures.invalidate_cache()
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("quick_set", page=1, slot=1, button={"kind": "flash", "label": "Hit", "mode": "hold"})
            e.act("quick_set", page=1, slot=2, button={"kind": "flash", "label": "Now", "mode": "hold", "quant": 0})
            e.act("quick_set", page=1, slot=3, button={"kind": "strobe", "label": "Bar hit", "mode": "latch", "quant": 4})
            ids = {b["label"]: b["id"] for b in e.quick}
            e.act("tempo_set", bpm=120)
            r = e.act("quick_quant", beats=1)
            check("buttons on the beat: a desk setting", r.get("ok") and e.quick_quant == 1.0 and e._quick_public()["quant"] == 1.0)
            t = e._tempo()
            t.anchor = time.monotonic() - 0.25            # half way through a beat at 120 BPM
            r = e.act("quick_press", id=ids["Hit"], down=True)
            check("pressed mid-beat: it waits", r.get("pending") and ids["Hit"] not in e.quick_active, str(r))
            at = t.anchor + 0.5                           # the next beat
            e._quick_pending_tick(at - 0.02)
            check("not before the beat", ids["Hit"] not in e.quick_active)
            e._quick_pending_tick(at + 0.001)
            check("on the beat it fires", ids["Hit"] in e.quick_active)
            e.act("quick_press", id=ids["Hit"], down=False)
            check("let go after it fired: off at once", ids["Hit"] not in e.quick_active)
            # a quick tap before the beat: on at the beat, off a quarter beat on
            t.anchor = time.monotonic() - 0.25
            e.act("quick_press", id=ids["Hit"], down=True)
            e.act("quick_press", id=ids["Hit"], down=False)
            at = t.anchor + 0.5
            e._quick_pending_tick(at + 0.001)
            on_at_beat = ids["Hit"] in e.quick_active
            e._quick_pending_tick(at + 0.5 * 0.25 + 0.002)
            check("a tap between beats: a hit on the beat, then off", on_at_beat and ids["Hit"] not in e.quick_active)
            # pressed just after the beat: it was meant to be on it
            t.anchor = time.monotonic() - 0.01
            r = e.act("quick_press", id=ids["Hit"], down=True)
            check("pressed just after the beat: straight away", not r.get("pending") and ids["Hit"] in e.quick_active, str(r))
            e.act("quick_press", id=ids["Hit"], down=False)
            t.anchor = time.monotonic() - 0.25
            r = e.act("quick_press", id=ids["Now"], down=True)
            check("a button set to 'as pressed' ignores the desk setting", not r.get("pending") and ids["Now"] in e.quick_active)
            e.act("quick_press", id=ids["Now"], down=False)
            t.anchor = time.monotonic() - 0.75             # beat 1.5: the bar is at beat 4
            r = e.act("quick_press", id=ids["Bar hit"], down=True)
            pend = e.quick_pending.get(ids["Bar hit"])
            check("'on the bar' waits for the next 1", r.get("pending") and pend and pend["at"] == 4.0, str(pend))
            e._quick_pending_tick(t.anchor + 2.0 + 0.001)
            check("and latches on it", ids["Bar hit"] in e.quick_active)
            e.act("quick_release_all")
            check("a bad beat setting is refused", not e.act("quick_quant", beats=3).get("ok")
                  and not e.act("quick_set", page=1, slot=4, button={"kind": "flash", "quant": 3}).get("ok"))
            e.act("save_show", name="beat")
            e.act("quick_quant", beats=0)
            e.act("load_show", name="beat")
            check("the beat setting is saved with the show", e.quick_quant == 1.0
                  and next(b for b in e.quick if b["label"] == "Bar hit").get("quant") == 4.0)

            # the effects' size from the sound
            cfg = {"links": [{"source": "level", "target": {"type": "fx_size"}, "depth": 100}]}
            clean = sound_mod.clean_config(cfg)
            check("fx_size: quiet = nothing, loud = as made",
                  sound_mod.size(clean, {"level": 0.0}, None, 0) == 0.0
                  and sound_mod.size(clean, {"level": 1.0}, None, 0) == 1.0
                  and sound_mod.size(clean, None, None, 0) == 1.0)
            e.act("select_all")
            e.act("run_fx", name="pulse", params={"low": 0, "high": 100})
            e.act("sound_link", link=cfg["links"][0])
            e.sound_feed({"level": 0.0})
            e._override_vals()
            quiet = e._fx_values(time.monotonic() + 0.3)
            e.sound_feed({"level": 1.0})
            e._override_vals()
            loud = e._fx_values(time.monotonic() + 0.3)
            qd = max(v.get("dimmer", 0) for v in quiet.values())
            ld = max(v.get("dimmer", 0) for v in loud.values())
            check("a quiet room shrinks a dimmer effect to its low", qd == 0 and ld > 0, f"{quiet} {loud}")
            p = e._sized({"size": 40.0, "speed": 0.2}, "move")
            check("and a movement's size", p == {"size": 40.0, "speed": 0.2}, str(p))
            e._sound_size = 0.5
            check("half as loud, half the swing", e._sized({"size": 40.0}, "move")["size"] == 20.0)
            e._sound_size = 1.0
        finally:
            e.shutdown()
        aj = (ROOT / "web" / "app" / "program" / "aimfollow.js").read_text(encoding="utf-8")
        check("follow-me sends its glide to the desk (straight there: no speed row on screen)", "pending.glide = 0;" in aj)

        # Ableton Link: the pure part
        node = b"peer0001"
        pkt = fakes.build_alive(node, 128.0, 2.5, 1_000_000, mep4=("127.0.0.1", 4000))
        msg = link_mod.parse_discovery(pkt)
        check("a Link alive message reads back", msg and msg["timeline"] == (468750, 2_500_000, 1_000_000)
              and msg["mep4"] == ("127.0.0.1", 4000) and msg["node"] == node.hex(), str(msg))
        check("junk is not Link", link_mod.parse_discovery(b"_asdp_v\x01\x01") is None
              and link_mod.parse_discovery(b"hello") is None and link_mod.parse_pong(b"_link_v\x01\x02") is None)
        fol = link_mod.Follower()
        fol.alive(msg, 0)
        ping = fakes.parse_ping(link_mod.build_ping(10_000))
        pong = link_mod.parse_pong(fakes.build_pong(node, 10_000 + 7_000_000 + 50, ping["payload"]))
        fol.pong(pong, 10_100)
        check("the clocks measured: offset from a ping and its pong", fol.offset == 7_000_000, str(fol.offset))
        b = fol.beats(1_000_000 - 7_000_000 + 468750)       # one beat after the origin, in our time
        check("the session's beat at our time", abs(b - 3.5) < 1e-6 and abs(fol.bpm() - 128.0) < 1e-9, str(b))

        # and on the network: a fake peer on localhost
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s2")
        peer = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        peer.bind(("127.0.0.1", 0))
        peer.settimeout(0.05)
        try:
            port = _free_port()
            err = e._link_start(port=port, group="239.255.0.1")
            check("follows Link", err is None, str(err))
            skew = 3_000_000                                   # the session's clock runs 3 s ahead of ours
            ghost0 = int(time.monotonic() * 1e6) + skew
            alive = fakes.build_alive(node, 128.0, 2.5, ghost0, mep4=peer.getsockname())
            sender = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            deadline = time.monotonic() + 3.0
            while time.monotonic() < deadline:
                sender.sendto(alive, ("127.0.0.1", port))
                try:
                    data, addr = peer.recvfrom(2048)
                    pg = fakes.parse_ping(data)
                    if pg:
                        peer.sendto(fakes.build_pong(node, int(time.monotonic() * 1e6) + skew, pg["payload"]), addr)
                except socket.timeout:
                    pass
                tp = e.tempo_public()
                if tp.get("link", {}).get("synced") and e._tempo().source == "link":
                    break
            sender.close()
            time.sleep(0.15)
            now = time.monotonic()
            t = e._tempo()
            want = 2.5 + ((now * 1e6 + skew) - ghost0) / 468750
            got = t.beats(now)
            d = (want - got) % 4
            d = min(d, 4 - d)
            check("the tempo comes from the session", abs(t.bpm - 128.0) < 0.01 and t.source == "link", f"{t.bpm} {t.source}")
            check("and the place in the bar (within 20 ms)", d * 60 / 128 < 0.02, f"want {want % 4:.3f} got {got % 4:.3f}")
            check("the tempo menu says so", e.tempo_public()["link"]["peers"] == 1, str(e.tempo_public()))
            e.act("tempo_link", state=False)
            check("and stops", not e.__dict__.get("_link_thread"))
        finally:
            peer.close()
            e.shutdown()


@suite("A light show per song")
def test_songs() -> None:
    """A light show per song: the song's parts found from its loudness, an
    Auto show that follows them, songs kept with their cues and played
    back, and a CDJ (Pro DJ Link) starting the song tied to its track."""
    print("A light show per song")
    from app.shows import autoshow
    from app.engine import core as eng
    from app.effects import tempo as T

    node = shutil.which("node")
    if node:
        js = (f"import({json.dumps((ROOT / 'web' / 'app' / 'music' / 'songparts.js').as_uri())}).then(m=>{{"
              "const bpm=128,bar=240/bpm,rate=20,env=[];"
              "const plan=[[16,.3],[8,.6],[16,1],[16,.35],[8,.65],[16,1],[16,.25]];let k=0;"
              "for(const [b,l] of plan)for(let i=0;i<b*bar*rate;i++)env.push(l*(0.9+0.2*((k++*7919)%13)/13));"
              "console.log(JSON.stringify({club:m.songParts(env,rate,bpm),flat:m.songParts(new Array(4000).fill(.5),rate,bpm),"
              "none:m.songParts([],rate,bpm)}))})")
        out = json.loads(subprocess.run([node, "--input-type=module", "-e", js], capture_output=True, text=True,
                                        timeout=30).stdout or "{}")
        check("a club track's parts are found: intro, build, drop, breakdown, build, drop, outro",
              [p["name"] for p in out.get("club", [])] == ["Intro", "Build", "Drop", "Breakdown", "Build 2", "Drop 2", "Outro"],
              out.get("club"))
        bar = 240 / 128
        check("... at the right bars (16, 24, 40, 56, 64, 80)",
              [round(p["t"] / bar) for p in out["club"]] == [0, 16, 24, 40, 56, 64, 80], [p["t"] for p in out["club"]])
        check("a song as loud all through is one part (nothing made up); no audio, no parts",
              len(out["flat"]) == 1 and out["none"] == [], out)
    else:
        print("   (no Node.js here: the parts finder is not run)")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        shows = tmp / "shows"
        e = eng.Engine(db_path=db, dry_run=True, show_dir=shows)
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            bar = 240 / 128
            marks = [{"t": 0, "name": "Intro"}, {"t": 16 * bar, "name": "Build"}, {"t": 24 * bar, "name": "Drop"},
                     {"t": 40 * bar, "name": "Outro"}]
            e.act("timeline_set", bpm=128, length=round(56 * bar, 2), markers=marks)
            a = autoshow.analyse(e)
            secs = autoshow.song_sections(a)
            check("Auto show takes the song's own parts from the markers (bars, energy)",
                  [(n, b) for n, b, _ in secs] == [("Intro", 16), ("Build", 8), ("Drop", 16), ("Outro", 16)]
                  and dict((n, en) for n, _, en in secs)["Drop"] == 1.0, secs)
            d = autoshow.fallback_design(a)
            check("... and its show has one section per part", [s["name"] for s in d["sections"]] == ["Intro", "Build", "Drop", "Outro"],
                  [s["name"] for s in d["sections"]])
            autoshow.build(e, d, playback=1)
            check("the cues start where the parts do",
                  [round(c["t"] / bar) for c in next(t for t in e.timeline["tracks"] if t["kind"] == "cue")["clips"]] == [0, 16, 24, 40],
                  "")
            r = e.act("song_save", name="Track A")
            check("keep it as a song", r.get("ok") and r["songs"]["songs"][0]["name"] == "Track A", r)
            a_cues = [c["name"] for c in e.playbacks[0]["stack"]]
            # a second song, built on the same playback
            e.act("timeline_set", bpm=100, length=120, markers=[{"t": 0, "name": "Intro"}, {"t": 38.4, "name": "Drop"}])
            autoshow.build(e, autoshow.fallback_design(autoshow.analyse(e)), playback=1)
            e.act("song_save", name="Track B")
            check("a second song's show replaced the first one's cues on the desk",
                  [c["name"] for c in e.playbacks[0]["stack"]] == ["Intro", "Drop"], "")
            sid = {s["name"]: s["id"] for s in e.songs_public()["songs"]}
            r = e.act("song_load", id=sid["Track A"])
            check("playing Track A brings back its own cues and timeline",
                  [c["name"] for c in e.playbacks[0]["stack"]] == a_cues and e.timeline["bpm"] == 128, r)
            e.act("timeline_set", timeline={"tracks": []})
            r = e.act("song_save", name="x")
            check("an empty timeline can't be kept as a song", not r.get("ok") and "empty" in (r.get("error") or ""), r)
            e.act("song_load", id=sid["Track A"])
            e.act("song_delete", id=sid["Track B"])
            e.act("undo")
            check("a deleted song comes back with Ctrl+Z", len(e.songs_public()["songs"]) == 2, e.songs_public())
            check("tying a song with no deck playing says so", "master deck" in (e.act("song_link", id=sid["Track A"]).get("error") or ""), "")
            e.act("song_link", id=sid["Track A"], track=4711, first_beat=0.0)
            e.act("song_link", id=sid["Track B"], track=99)
            e.act("save_show", name="set")
            e.act("song_delete", id=sid["Track B"])
            e.act("load_show", name="set")
            check("songs are saved with the show, tied tracks and all",
                  [(s["name"], s["track"]) for s in e.songs_public()["songs"]] == [("Track A", 4711), ("Track B", 99)],
                  e.songs_public())

            r = e.act("song_follow", state=None)
            check("asking what happens between songs works before anyone chose (the Songs window's buttons do)",
                  r.get("ok") and "autopilot" in r.get("summary", ""), r)
            # the decks: a CDJ plays the tied tracks
            e.song_follow = True                    # (the action also starts the Pro DJ Link listener)
            deck = lambda **kw: e.tempo_dj_status(T.parse_prodj_status(fakes.build_prodj_status(1, master=True, **kw)))
            deck(track=4711, beat=1, playing=True)
            check("the master deck plays track 4711: Track A starts, from its first beat",
                  e.songs_public()["following"] == sid["Track A"] and e.tl["playing"] and e._tl_now() < 0.3
                  and e.timeline["bpm"] == 128, (e.songs_public(), e._tl_now()))
            check("... and the desk keeps quiet: the deck plays the music", e._tl_transport()["deck"] is True, "")
            deck(track=4711, beat=33, playing=True)
            check("the DJ jumps ahead to beat 33: the song follows (32 beats on)",
                  abs(e._tl_now() - 32 * 60 / 128) < 0.1, e._tl_now())
            deck(track=4711, beat=34, playing=True, pitch_pct=4.0)
            check("the deck pitched +4%: the song runs 4% faster", abs(e.tl.get("rate", 1) - 1.04) < 1e-3, e.tl.get("rate"))
            e.tempo_dj_status(T.parse_prodj_status(fakes.build_prodj_status(2, master=False, track=99, beat=1)))
            check("another (not master) deck loading a track changes nothing",
                  e.songs_public()["following"] == sid["Track A"], "")
            deck(track=4711, beat=34, playing=False)
            check("the deck pauses: so does the song", not e.tl["playing"], "")
            deck(track=99, beat=1, playing=True)
            check("the next track (99): Track B takes over, its own cues on the desk",
                  e.songs_public()["following"] == sid["Track B"] and e.tl["playing"]
                  and [c["name"] for c in e.playbacks[0]["stack"]] == ["Intro", "Drop"], e.songs_public())
            # Track B has played a while (its own fade long done), as in a set: the
            # clock may not even tick between two calls here (Windows: 16 ms)
            if e.playbacks[0].get("fade"):
                e.playbacks[0]["fade"]["t0"] -= 30.0
            deck(track=4711, beat=1, playing=True)
            pb1 = e.playbacks[0]
            check("Track B to Track A: A's first look fades in from B's (no cut to black)",
                  pb1["active"] and pb1["fade"] and pb1["fade"]["dur"] >= 2.0 and pb1["fade"]["from"], pb1.get("fade"))
            # between songs: the autopilot's own looks (playback 3)
            check("the autopilot can't fill in while it shares the songs' playback",
                  "cue list 1" in (e.songs_public()["fallback_problem"] or ""), e.songs_public()["fallback_problem"])
            e.act("autopilot", playback=3)
            check("... nor with fewer than 2 looks", "2 looks" in (e.songs_public()["fallback_problem"] or ""), "")
            e.act("select_all")
            for lvl, nm in ((40, "Warm"), (90, "Busy")):
                e.act("set_intensity", level=lvl)
                e.act("record_cue", playback=3, name=nm)
            e.act("clear_programmer")
            check("with its own playback and looks, it can", e.songs_public()["fallback_problem"] is None, "")
            deck(track=5, beat=1, playing=True)
            pb3 = e.playbacks[2]
            check("a track with no song: the song stops, its look fades out",
                  not e.tl["playing"] and e.songs_public()["following"] is None
                  and pb1["level"] == 0 and pb1.get("xfade"), (pb1["level"], pb1.get("xfade")))
            check("... and the autopilot takes over, fading its looks in",
                  e.autopilot_public()["on"] and pb3["active"] and pb3["level"] == 100 and pb3.get("xfade")
                  and e.songs_public()["fallback"], (e.autopilot_public(), pb3["level"]))
            deck(track=4711, beat=40, playing=True)
            check("a tied track again: the autopilot hands back (fades out), the song fades in",
                  not e.autopilot_public()["on"] and pb3["level"] == 0 and pb1["level"] == 100 and pb1.get("xfade")
                  and e.songs_public()["following"] == sid["Track A"], (pb3["level"], pb1["level"]))
            ok, said = e.osc_handle("/haze/song", ["track b"])
            check("a laptop DJ (no Pro DJ Link): /haze/song <name> from a Stream Deck key plays it",
                  ok and e.__dict__.get("song_current") == sid["Track B"] and e.tl["playing"], said)
            ok, said = e.osc_handle("/haze/song", ["nope"])
            check("... a song that isn't there is refused", not ok and "no song" in said, said)
            deck(track=4711, beat=41, playing=True)
            e.act("song_follow", state=None, between="hold")
            deck(track=6, beat=1, playing=True)
            check("'hold' between songs: the last look stays, no autopilot",
                  not e.autopilot_public()["on"] and pb1["level"] == 100 and pb1["active"], "")
            e.act("song_follow", state=False)
            check("following off: back to normal speed", e.tl.get("rate", 1.0) == 1.0 and not e._tl_transport()["deck"], "")
        finally:
            e.shutdown()


@suite("DJ sync: the master deck, the phrase")
def test_dj_master_and_phrase() -> None:
    """DJ sync (A10 item 4): with two decks playing, the desk follows the
    MASTER (the players' status says who), else stays with the deck it
    follows until that goes quiet - never flip-flopping between two
    tempos.  And the phrase: 8 bars from a "phrase starts here", buttons
    that fire on the next 2 / 4 bars or phrase."""
    print("DJ sync: the master deck, the phrase")
    from app.engine import core as eng
    from app.effects import tempo as T
    f = T.DeckFollower()
    check("no master known: the first deck leads", f.take(1, 0.0) and not f.take(2, 0.1) and f.take(1, 0.5))
    check("...until it goes quiet for 2 s, then the other one", f.take(2, 2.6) and not f.take(1, 2.7))
    f.saw_status(T.parse_prodj_status(fakes.build_prodj_status(1, master=True)), 3.0)
    check("the players say deck 1 is master: deck 1 leads", f.take(1, 3.1) and not f.take(2, 3.2))
    check("a master that stopped saying so for 3 s no longer counts", f.master(6.5) is None)
    st = T.parse_prodj_status(fakes.build_prodj_status(3, master=False, playing=True, name="XDJ-1000"))
    check("a status packet read: device, name, playing, master",
          st == {"device": 3, "name": "XDJ-1000", "playing": True, "master": False, "synced": False, "on_air": False,
                 "track": 0, "speed": 1.0, "beat": None}, str(st))
    st = T.parse_prodj_status(fakes.build_prodj_status(2, master=True, track=4711, beat=65, pitch_pct=4.0))
    check("... and the track's rekordbox id, its beat and the deck's speed",
          st["track"] == 4711 and st["beat"] == 65 and abs(st["speed"] - 1.04) < 1e-3, str(st))
    check("not a status packet: nothing", T.parse_prodj_status(b"x" * 200) is None and T.parse_prodj_status(fakes.build_prodj_beat(1, 120, 1)) is None)
    c = T.Clock(128, 0.0)
    c.mark_phrase(10.0)
    spb = 60 / 128
    check("bars counted in the phrase (1..8)", c.bar_in_phrase(10.0) == 1 and c.bar_in_phrase(10.0 + 4 * spb + 0.01) == 2
          and c.bar_in_phrase(10.0 + 31 * spb) == 8 and c.bar_in_phrase(10.0 + 32 * spb + 0.01) == 1)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("quick_set", page=1, slot=1, button={"kind": "flash", "quant": 32})
            r = e.act("quick_set", page=1, slot=2, button={"kind": "flash", "quant": 7})
            check("a button can wait for the phrase (and 7 beats is refused)", not r.get("ok")
                  and next(b for b in e.quick if b["id"] == "q1-1")["quant"] == 32.0)
            e.act("tempo_set", bpm=120)
            e.act("tempo_phrase")
            e._tempo().anchor -= 0.5                       # half a second into the phrase (one beat)
            r = e.act("quick_press", id="q1-1", down=True)
            check("pressed in bar 1: waits for the next phrase", r.get("pending") and "phrase" in r.get("summary", ""), str(r))
            check("...which is 32 beats from the phrase start", e.quick_pending["q1-1"]["at"] % 32 == 0)
            check("the desk's buttons can all fire on the phrase", e.act("quick_quant", beats=32).get("ok"))
            check("the tempo says which bar of the phrase", "bar_in_phrase" in e.tempo_public())
        finally:
            e.shutdown()


@suite("Show keeps its tempo")
def test_show_keeps_tempo() -> None:
    """A show keeps its tempo: a timeline built at 128 BPM came back at 120."""
    print("show file: the tempo comes back")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=1)
            e.act("tempo_set", bpm=128)
            e.act("save_show", name="t")
            e2.act("load_show", name="t")
            check("128 BPM saved and loaded", abs(e2._tempo().bpm - 128) < 0.01, str(e2._tempo().bpm))
        finally:
            e.shutdown()
            e2.shutdown()


@suite("Practise at home: the desk listens to a recorded set")
def test_practice_mode() -> None:
    """Practise at home (A19 5): a recorded set plays out of the computer
    and the desk listens to it as it would the room - the same analysis and
    feed as the microphone, so beats, drops, links and triggers all run.
    (Played and heard at 123.8 BPM from a 124 BPM test track in a browser
    when this was built; here the wiring is checked.)"""
    print("Practise at home: the desk listens to a recorded set")
    app = ROOT / "web" / "app"
    sin = (app / "music" / "soundin.js").read_text(encoding="utf-8")
    dlg = (app / "music" / "sounddialog.js").read_text(encoding="utf-8")
    check("a file is listened to through the same analysis as the microphone",
          "export async function practiseWith(" in sin and "createMediaElementSource" in sin
          and "attach(null, el)" in sin, "")
    check("...and heard as well (out of the speakers)", "src.connect(ctx.destination)" in sin, "")
    check("the desk is told it's a practice track", '"a practice track"' in sin, "")
    check("Stop listening stops the track too", "if (track) { track.pause();" in sin, "")
    check("the sound window offers it, with Pause and Stop",
          "Practise with a recorded set…" in dlg and "practiceRow(draw)" in dlg and '"Pause"' in dlg, "")
    check("the guide tells it", "### Practise at home" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")


@suite("DJ requests from a phone")
def test_dj_requests() -> None:
    """The DJ / host asks from a phone; the operator decides on the desk."""
    from app.system import djrequests as dj

    class E:
        pass
    e = E()
    c = dj.code(e)
    check("the requests page has its own code", len(c) == 8 and dj.allowed(e, c.lower()) and not dj.allowed(e, "nope"), c)
    r = dj.add(e, "  More   energy ", "DJ Max", "phone1")
    check("a request waits for the operator", [x["text"] for x in dj.pending(e)] == ["More energy"], str(dj.pending(e)))
    dj.add(e, "Calmer", "", "phone1")
    dj.add(e, "Speech", "", "phone1")
    check("a phone can't flood the desk (three waiting at most)", _raises_ok(lambda: dj.add(e, "again", "", "phone1")) is False, "")
    dj.answer(e, r["id"], False, "not now")
    check("the phone sees the answer", dj.mine(e, "phone1")[-1]["state"] == "declined", str(dj.mine(e, "phone1")))
    old = dj.code(e)
    dj.new_code(e)
    check("a new code shuts out the old link", not dj.allowed(e, old), "")
    html = (ROOT / "web" / "requests.html").read_text(encoding="utf-8")
    check("the phone page sends with the request code only", '"X-Haze-Request": code' in html and "X-Haze-Token" not in html, "")
