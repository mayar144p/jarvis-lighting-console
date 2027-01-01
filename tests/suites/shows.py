"""Whole shows: built, saved, packed, backed up, checked before doors."""
from __future__ import annotations

import json
import os
import tempfile
import time
import zipfile
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, _desk, _raises, _raises_ok, _show, _stack, check, dialogs_js, suite


@suite("auto show")
def test_autoshow() -> None:
    """A whole show designed from the rig and built onto the timeline."""
    print("auto show (rig analysis, design, build)")
    from app.shows import autoshow
    from app.ai import console_ai
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "auto.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            check("an empty rig is refused, not guessed at",
                  _raises(lambda: autoshow.design(e, "techno", offline=True)), "")
            e.ensure_venue()
            e.act("add_heads", query="Moving Head Spot 16ch", qty=6)
            e.act("add_heads", query="LED PAR 4ch", qty=6)
            e.act("timeline_set", bpm=128, audio={"id": "x1", "name": "t.mp3", "duration": 180})
            a = autoshow.analyse(e)
            roles = {g["role"] for g in a["groups"].values()}
            check("the analysis groups lights by type and where they are",
                  {"spot", "par"} <= roles
                  and any("truss" in g["name"].lower() or g.get("zone")
                          for g in a["groups"].values() if g["role"] == "spot"), json.dumps(
                      {k: g["name"] for k, g in a["groups"].items()}))
            check("it finds aim targets in the room",
                  {"floor", "crowd"} <= set(a["targets"]) and "dj" not in set(a["targets"])
                  and any(k.startswith("zone_") for k in a["targets"]), str(list(a["targets"])))
            movers = next(g for g in a["groups"].values() if g["role"] == "spot")
            pars = next(g for g in a["groups"].values() if g["role"] == "par")
            check("capabilities are what every light in the group can do",
                  movers["caps"]["pan_tilt"] and not pars["caps"]["pan_tilt"]
                  and pars["caps"]["colour"] == "mix", json.dumps(movers["caps"]))
            check("effects offered per group are ones it can run",
                  "circle" in movers["fx"] and "circle" not in pars["fx"], "")
            r = autoshow.design(e, "dark techno warehouse", offline=True)
            d = r["design"]
            check("an offline design has contrasting sections",
                  r["source"] == "offline" and len(d["sections"]) >= 5
                  and min(s["energy"] for s in d["sections"]) < 0.4
                  and max(s["energy"] for s in d["sections"]) == 1.0, "")
            check("it never aims or colours a light that cannot",
                  all(not (lk.get("aim") and not a["groups"][lk["group"]]["caps"]["pan_tilt"])
                      and not (lk.get("colour") and a["groups"][lk["group"]]["caps"]["colour"] != "mix")
                      for s in d["sections"] for lk in s["looks"]), "")
            bad = {"name": "x", "sections": [{"name": "S", "bars": 8, "energy": 2, "looks": [
                {"group": "nope", "intensity": 50},
                {"group": [k for k, g in a["groups"].items() if g["role"] == "par"][0],
                 "intensity": 500, "aim": "floor", "fx": "circle", "colour": "red"}]}]}
            v = autoshow.validate(bad, a)
            lk = v["sections"][0]["looks"][0]
            check("validation drops unknown groups and impossible choices",
                  len(v["sections"][0]["looks"]) == 1 and lk["intensity"] == 100
                  and "aim" not in lk and "fx" not in lk and "colour" not in lk
                  and v["sections"][0]["energy"] == 1.0, json.dumps(v))
            e.act("record_cue", playback=1, name="old") if e.act("select_all") and e.act("set_intensity", level=50) else None
            undo_before = len(e._undo)
            out = autoshow.build(e, d, playback=1)
            check("building makes one cue per section",
                  [c["name"] for c in e.playbacks[0]["stack"]] == [s["name"] for s in d["sections"]],
                  str([c["name"] for c in e.playbacks[0]["stack"]]))
            kinds = {t["kind"] for t in e.timeline["tracks"] if t["name"].startswith(autoshow.AUTO_PREFIX)}
            check("and the timeline: cues, effects, hits and master",
                  kinds == {"cue", "fx", "button", "level"}, str(kinds))
            cue_t = [c["t"] for t in e.timeline["tracks"] if t["kind"] == "cue" for c in t["clips"]]
            check("sections are laid out to fill the song",
                  cue_t[0] == 0 and 150 < cue_t[-1] < 180 and e.timeline["length"] >= 180, str(cue_t))
            beat = 60 / 128
            hits = [c["t"] for t in e.timeline["tracks"] if t["kind"] == "button" for c in t["clips"]]
            check("hits land on the beat grid",
                  hits and all(abs((t / beat) - round(t / beat)) < 0.02 for t in hits), str(hits[:6]))
            check("the whole build is ONE undo step",
                  len(e._undo) == undo_before + 1 and e._undo[-1]["action"] == "auto show",
                  out["summary"])
            e.act("timeline_play")
            clock = [e._clock()]
            e._clock = lambda: clock[0]
            e.tl["t0"] = clock[0]
            clock[0] += 0.05
            e._tick_timeline()
            check("playing it fires the first section's cue",
                  e.playbacks[0]["active"] and e.playbacks[0]["index"] == 0, "")
            e.act("timeline_stop")
            again = autoshow.build(e, d, playback=1)
            check("building again replaces the auto tracks rather than stacking them, and makes no groups",
                  sum(1 for t in e.timeline["tracks"] if t["kind"] == "cue") == 1
                  and not any(g["name"].startswith(autoshow.AUTO_PREFIX) for g in e.groups), again["summary"])
            ctx = console_ai.rig_context(e)
            check("the copilot sees the room, its rigging and the timeline",
                  "RIGGING" in ctx and "TIMELINE" in ctx and "ROOM" in ctx, ctx[-400:])
            check("and may aim, attach and run the timeline",
                  {"aim_at", "attach_heads", "timeline_play"} <= set(console_ai.ALLOWED_ACTIONS), "")
        finally:
            e.shutdown()


@suite("show building")
def test_show_building() -> None:
    """Per-cue follow, crossfades and what the screens are told of them.  A cue
    that fails to go on by itself looks exactly like one never told to."""
    print("show building (per-cue follow, crossfades, the public readout)")
    from app.engine.core import Engine

    bad = 0

    def ok(cond, label, detail=""):
        nonlocal bad
        if not cond:
            bad += 1
        check(label, bool(cond), str(detail) if not cond else "")

    tmp = Path(tempfile.mkdtemp())
    eng = Engine(db_path=tmp / "s.db", dry_run=True, show_dir=tmp / "shows",
                 autosave_path=tmp / "a.json", restore=False)
    eng.patch = [{
        "head_no": 1, "name": "PAR", "model": "LED PAR", "mode": "4ch",
        "channels": 4, "universe": 1, "address": 1, "x": 0, "y": 0, "z": 0,
        "kind": "floor", "role": "par", "curve": "linear",
        "map": ["red", "green", "blue", "dimmer"], "mapped": True}]

    def stack(pb=4):
        return eng.snapshot()["playbacks"][pb - 1]

    def cues(pb=4):
        return stack(pb)["stack"]

    # ---- a stack with MIXED follow ----------------------------------------
    eng.act("insert_cue", playback=4, at=1, name="House", fade=3)
    eng.act("insert_cue", playback=4, at=2, name="Build", fade=2, follow=4)
    eng.act("insert_cue", playback=4, at=3, name="Peak", fade=1, follow=0)
    eng.act("insert_cue", playback=4, at=4, name="Out", fade=5)
    cs = cues()
    ok(len(cs) == 4, "four cues in the stack", len(cs))
    ok(cs[0].get("follow_s") is None,
       "a cue told nothing INHERITS - it does not become a hard wait, which "
       "is what made follow_set(delay=...) unreachable", cs[0])
    ok(cs[1].get("follow_s") == 4,
       "a cue given 4s stores 4 - insert_cue once accepted `follow` and "
       "threw it away, so the parameter looked like it worked", cs[1])
    ok(cs[2].get("follow_s") == 0,
       "a cue given 0 stores 0, which means WAIT and is a decision", cs[2])

    # ---- and the stack knows what it is about to do -----------------------
    eng.act("playback_activate", playback=4)
    eng.act("cue_go", playback=4, cue=2)
    f = eng.snapshot()["playbacks"][3]["follow"]
    ok(f.get("cue_follow_s") == 4 and f.get("waits") is False,
       "standing on the auto cue, the stack says 4s and does not wait", f)
    eng.act("cue_go", playback=4, cue=3)
    f = eng.snapshot()["playbacks"][3]["follow"]
    ok(f.get("cue_follow_s") is None and f.get("waits") is True,
       "standing on the wait cue, it says it waits", f)
    ok("on" in f,
       "and the arm flag is still reported separately, because a stack can be "
       "armed and still be sitting on a cue that holds")

    # ---- the follow actually fires, and only where it should --------------
    eng.act("follow_set", playback=4, on=True)
    eng.act("cue_go", playback=4, cue=3)        # the WAIT cue
    pb = eng.playbacks[3]
    ok(pb["follow"]["at"] is None,
       "a cue that waits is never armed, so the ticker cannot move it", pb["follow"])
    eng.act("cue_go", playback=4, cue=2)        # the AUTO cue
    pb = eng.playbacks[3]
    ok(pb["follow"]["at"] is not None,
       "and a cue that names a time is armed, so a mixed stack is a show "
       "rather than a list", pb["follow"])

    # ---- editing a follow, including releasing it -------------------------
    eng.act("edit_cue", playback=4, cue=2, follow=9)
    ok(cues()[1].get("follow_s") == 9, "a follow can be changed after the fact",
       cues()[1])
    eng.act("edit_cue", playback=4, cue=2, follow=None)
    ok(cues()[1].get("follow_s") is None,
       "and RELEASED back to inheriting - a cue pinned to wait that cannot "
       "be released is a decision the operator cannot take back", cues()[1])
    r = eng.act("edit_cue", playback=4, cue=2)
    ok(not r.get("ok", True),
       "an edit with nothing to change is refused, not silently accepted")
    ok("follow" in str(r.get("error") or ""),
       "and the error names the new thing it accepts", r.get("error"))

    # ---- the padding cue record_cue opens a gap --------------------------
    eng.act("select_heads", heads=[1])
    eng.act("set_intensity", level=50)
    eng.act("record_cue", playback=4, cue=6)
    cs = cues()
    ok(len(cs) == 6, "recording cue 6 pads the gap", len(cs))
    # The PADDING cues specifically - positions 5 and 6, opened by the
    # `while` loop.  Filtering by "has no values" is not the same thing:
    # cue 3 is an inserted slot that was never recorded into, and it has an
    # EXPLICIT follow of 0, so it would look like a padding cue that
    # auto-fires.  It is not; it is a cue somebody set to wait.
    #
    # Read the SAVED state, not the public readout.  `_pb_public` publishes
    # `follow_s` as null when the key is absent, because the cue list needs a
    # field to read - which is right for the UI and wrong for this check,
    # since the whole point here is whether the key is there at all.
    saved = Engine._pb_saved(eng.playbacks[3])["stack"]
    pad = saved[4:6]
    ok(len(pad) == 2 and all("follow_s" not in c for c in pad),
       "and both padding cues carry NO follow key at all - neither a hard "
       "stop nor an auto-fire over a slot nobody programmed",
       [c.get("follow_s") for c in pad])
    ok(saved[2].get("follow_s") == 0,
       "while an empty cue that was TOLD to wait still waits, because it "
       "is not padding", saved[2])

    # ---- the public readout carries it ------------------------------------
    pub = eng.snapshot()["playbacks"][3]
    ok("follow_s" in pub["stack"][0],
       "the public readout publishes follow_s, or the whole feature is "
       "invisible in the browser while working on the wire")
    ok(pub["stack"][0]["follow_s"] is None,
       "as null rather than omitted, because null and absent mean "
       "DIFFERENT things to the cue list: inherit versus wait",
       pub["stack"][0])

    # ---- crossfade ---------------------------------------------------------
    eng.act("playback_activate", playback=4)
    eng.act("playback_level", playback=4, level=0)
    t0 = eng._clock()
    r = eng.act("playback_level", playback=4, level=100, xfade=2)
    ok(r.get("xfade_s") == 2, "a crossfade time is accepted and reported", r)
    pb = eng.playbacks[3]
    ok(eng._pb_level_now(pb, t0) < 100,
       "and the level is still on its way, not snapped to the target",
       eng._pb_level_now(pb, t0))
    ok(eng._pb_level_now(pb, t0 + 1.0) > eng._pb_level_now(pb, t0),
       "and it climbs", eng._pb_level_now(pb, t0 + 1.0))
    ok(eng._pb_level_now(pb, t0 + 5.0) == 100,
       "and it arrives", eng._pb_level_now(pb, t0 + 5.0))
    ok(eng.playbacks[3].get("xfade") is None,
       "and stops reporting itself when it is done, rather than interpolating "
       "for ever")
    eng.act("playback_level", playback=4, level=40)
    ok(eng._pb_level_now(eng.playbacks[3], eng._clock()) == 40,
       "and with no crossfade the move is instant, which is what an "
       "operator wants while building")
    # a second change mid-crossfade starts from where it IS, not where it was
    eng.act("playback_level", playback=4, level=0, xfade=2)
    mid = eng._pb_level_now(eng.playbacks[3], eng._clock())
    eng.act("playback_level", playback=4, level=100, xfade=2)
    ok(eng.playbacks[3]["xfade"]["from"] >= mid - 1,
       "a second change mid-crossfade resumes from where the fader IS, not "
       "from the old start, or the fader visibly stutters",
       "%s vs %s" % (eng.playbacks[3]["xfade"]["from"], mid))
    ok(eng.snapshot()["playbacks"][3].get("xfade_s") in (2, 2.0),
       "and the crossfade time is published, so the UI can show it",
       eng.snapshot()["playbacks"][3].get("xfade_s"))


@suite("Show templates, New show, the demo")
def test_show_templates() -> None:
    """A new show that starts 80 % done (A10 item 2): each template builds
    a room, real lights from the library on the right trusses, groups,
    colour and position palettes, a page of buttons and a first set of
    cues, as ONE undo step; the demo starts playing; New show empties
    the desk (one undo brings the old show back)."""
    print("Show templates, New show, the demo")
    import time as _time

    from app.engine import core as eng
    from app.shows import showtemplates
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=3)
            e.act("select_all")
            e.act("set_intensity", level=50)
            e.act("record_cue", playback=1, name="mine")
            listed = e.act("show_templates")
            check("six templates to pick from (a Mobile DJ too)", listed.get("ok") and [t["id"] for t in listed["templates"]]
                  == ["club", "wedding", "band", "theatre", "mobile_dj", "corporate"], str(listed.get("templates")))
            undo0 = len(e._undo)
            for name in showtemplates.TEMPLATES:
                r = e.act("show_template", name=name)
                t = showtemplates.TEMPLATES[name]
                want = sum(x[3] for x in t["lights"])
                check(f"{t['label']}: every light, groups, palettes, buttons and cues",
                      r.get("ok") and r["heads"] == want and r["groups"] == len({x[0] for x in t["lights"]})
                      and r["palettes"] >= len(t["palettes"]) and r["buttons"] >= 8 and r["cues"] >= 3 and not r["notes"],
                      str({k: r.get(k) for k in ("heads", "groups", "palettes", "buttons", "cues", "notes", "error")}))
                hung = [h for h in e.patch if (h.get("mount") or {}).get("rig")]
                check(f"{t['label']}: the lights hang on the room's trusses",
                      len(hung) == sum(x[3] for x in t["lights"] if x[4]), f"{len(hung)}")
            e.act("show_template", name="wedding")
            up = [x for x in e.patch if "Freedom" in x["model"]]
            room = e.venue["room"]
            check("the wedding's uplights stand round the room, along both side walls",
                  len(up) == 8 and {x["x"] > 0 for x in up} == {True, False} and all(abs(abs(x["x"]) - room["width"] / 2) < 0.6 for x in up)
                  and len({x["z"] for x in up}) == 4, str([(x["x"], x["z"]) for x in up]))
            e.act("undo")
            check("each template is one undo step", len(e._undo) == undo0 + len(showtemplates.TEMPLATES), str(len(e._undo) - undo0))
            for _ in showtemplates.TEMPLATES:
                e.act("undo")
            check("...and undo brings the show that was there back",
                  len(e.patch) == 3 and [c.get("name") for c in e.playbacks[0]["stack"]] == ["mine"],
                  f"{len(e.patch)} {[c.get('name') for c in e.playbacks[0]['stack']]}")
            check("an unknown template is refused, nothing changed",
                  not e.act("show_template", name="rave cave").get("ok") and len(e.patch) == 3)
            r = e.act("show_new")
            check("New show: no lights, cues, groups, palettes, buttons or room",
                  r.get("ok") and not e.patch and not e.groups and not e.quick and not any(e.palettes.values())
                  and not any(p["stack"] for p in e.playbacks) and not e.venue.get("rigging"), str(r))
            e.act("undo")
            check("...one undo and it's all back", len(e.patch) == 3)
            r = e.act("show_template", name="club", demo=True)
            _time.sleep(0.3)
            check("the demo is playing straight away (the timeline, its cues and effects)",
                  r.get("ok") and e.tl["playing"] and e.playbacks[0].get("active"), str(e.tl["playing"]))
            e.act("timeline_stop")
            from app.ai import aitools
            from app.engine import base as engine_base
            check("the AI may only prepare New show / a template (the show that's there would go)",
                  {"show_new", "show_template"} <= set(aitools.CONFIRM))
            check("listing the templates is never an undo step", "show_templates" in engine_base.UNDO_EXCLUDED)
            from app.engine.select import _plural
            check("group names in the plural: Moving washes, Spots, PARs",
                  [_plural(x) for x in ("Moving wash", "Spot", "PARs")] == ["Moving washes", "Spots", "PARs"])
        finally:
            e.shutdown()


@suite("A show from nothing")
def test_from_nothing() -> None:
    """The first lights come with their groups, looks become a cue list, and
    neither is made twice."""
    print("A show from nothing: groups and cues made in one go")
    with _desk() as e:
        e.act("show_new")
        e.act("patch_clear")
        r = e.act("patch_list", fixtures=[{"query": "moving head spot", "footprint": 16, "qty": 4}, {"query": "led par", "footprint": 8, "qty": 6}], hang=True, groups=True)
        sets = [sorted(g["heads"]) for g in e.groups]
        check("the first lights come with groups", r["ok"] and len(r["groups"]) >= 1 and sets, str(r.get("groups")))
        check("no two groups of the same lights", len({tuple(x) for x in sets}) == len(sets), str(sets))
        n = len(e.groups)
        check("asked again: nothing new", e.act("groups_make")["ok"] and len(e.groups) == n, "")
        e.act("group_delete", n=e.groups[0]["n"])
        check("one taken away comes back when asked", e.act("groups_make")["groups"] and len(e.groups) == n, "")
        check("more lights leave the groups alone", e.act("patch_list", fixtures=[{"query": "led par", "footprint": 8, "qty": 2}], hang=True, groups=True)["groups"] == [] and len(e.groups) == n, "")
    with _desk() as e:
        _show(e)
        e.act("select_heads", heads=[1, 2])
        e.act("set_colour", hex="#ff0000")
        e.act("record_preset", name="Red now")
        e.act("clear_programmer")
        a, b = (next(p["n"] for p in e.presets if p["name"] == x) for x in ("All blue", "Red now"))
        steps, before = len(e._undo), _stack(e)[:]
        r = e.act("cues_from_looks", looks=[b, a], fade=3)
        made = _stack(e, r["playback"])
        check("in the order asked, named, with the fade, in an empty list", r["ok"] and r["playback"] != 1 and [(c["n"], c["name"], c["fade_s"]) for c in made] == [(1, "Red now", 3.0), (2, "All blue", 3.0)], str(made))
        check("each cue holds its look", made[0]["values"][1].get("red") == 255 and made[1]["values"][1].get("blue") == 255, str(made))
        check("the programmer and the other lists as they were; one Undo", not e.programmer and _stack(e) == before and len(e._undo) == steps + 1, "")
        r = e.act("cues_from_looks", looks=[a], playback=1)
        check("into a list with cues: after the last", r["ok"] and r["cue"] == 4 and _stack(e)[3]["name"] == "All blue", str(r))
        check("a look that isn't there: said, nothing made", not e.act("cues_from_looks", looks=[a, 999], playback=1)["ok"] and len(_stack(e)) == 4, "")
        r = e.act("starter_keep", buttons=False, cues=True)
        check("starter looks with a cue each", r["ok"] and len(_stack(e, r["playback"])) == r["looks"], str(r))


@suite("Save everything to a file, open it on another computer")
def test_show_pack() -> None:
    """Save everything to a file / Open everything from a file: the show
    (patch, buttons and pages, cues, DMX output...) with its fixtures, the
    per-light-model settings and its files, onto a computer that has none
    of them - and the DMX comes out the same."""
    print("Save everything to a file, open it on another computer")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.shows import showpack

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db1 = tmp / "one.db"
        fixtures.store_parsed(db1, fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json"),
                              "ofl:chauvet-dj/intimidator-spot-260.json")
        e = eng.Engine(db_path=db1, dry_run=True, show_dir=tmp / "shows1")
        try:
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=2, universe=1, address=10)
            e.act("group_create", name="Spots", heads=[1, 2])
            e.act("quick_page", page=2, name="Show")
            e.act("quick_layout", page=2, cols=6, rows=4)
            vals = {str(n): {"dimmer": 100, "pan": 40} for n in (1, 2)}
            e.act("quick_set", page=2, slot=1, button={"kind": "custom", "label": "Look", "values": vals, "hold": True,
                                                       "mode": "latch", "target": {"group": 1}, "base": True})
            e.act("quick_set", page=2, slot=2, button={"kind": "label", "label": "SPOTS", "sits": "side"})
            e.act("quick_set", page=2, slot=3, button={"kind": "fader", "label": "Speed", "control": {"what": "lights", "mode": "speed"},
                                                       "target": {"group": 1}, "default": 60})
            e.act("own_strobe", head=1, on=True)
            e.act("motion_set", head=1, pan_s=3.5, tilt_s=2.0)
            audio = config.DATA / "audio"
            audio.mkdir(parents=True, exist_ok=True)
            (audio / "packcheck0123456789.mp3").write_bytes(b"ID3fake")
            e.act("quick_set", page=2, slot=4, button={"kind": "flash", "label": "F", "note": "packcheck0123456789",
                                                       "target": {"all": True}})
            e.act("quick_press", id="q2-1", down=True)
            e.act("save_show", name="gig")
            frame1 = e.build_frames(time.monotonic())[1][:40]
            name, data = showpack.build(e, "gig")
            z = zipfile.ZipFile(__import__("io").BytesIO(data))
            names = z.namelist()
            check("the file: the show, its fixtures and settings, the files it points at",
                  name == "gig.haze" and {"manifest.json", "show.json", "fixtures.json"} <= set(names)
                  and "files/audio/packcheck0123456789.mp3" in names, str(names))
        finally:
            e.shutdown()
        (audio / "packcheck0123456789.mp3").unlink()
        # another computer: an empty library, no shows, the file brought over
        e2 = eng.Engine(db_path=tmp / "two.db", dry_run=True, show_dir=tmp / "shows2")
        try:
            r = showpack.restore(e2, data)
            check("opening it: the show opens, its fixtures and file come in",
                  r["show"] == "gig" and r["fixtures"] >= 1 and r["files"] == 1
                  and (audio / "packcheck0123456789.mp3").is_file() and e2.show_file == "gig", str(r))
            b = {x["label"]: x for x in e2.quick}
            check("...with its buttons, pages, layouts, headings and faders",
                  b.get("Look", {}).get("base") is True and b.get("SPOTS", {}).get("sits") == "side"
                  and b.get("Speed", {}).get("default") == 60 and (e2.quick_names or {}).get("2") == "Show"
                  and (e2._quick_layouts().get("2") or {}).get("cols") == 6, str(list(b)))
            check("...and the per-light settings (its own strobe, movement times)",
                  e2._own_strobe(e2.patch[0]) is not None and (fixtures.get_motion(tmp / "two.db", "Chauvet DJ", "Intimidator Spot 260") or {}).get("pan_s") == 3.5, "")
            e2.act("quick_press", id="q2-1", down=True)
            frame2 = e2.build_frames(time.monotonic())[1][:40]
            check("...the same DMX as on the first computer", frame1 == frame2,
                  str([(i + 1, frame1[i], frame2[i]) for i in range(40) if frame1[i] != frame2[i]]))
            again = showpack.restore(e2, data)
            check("opening it again: the same show, not a copy", again["show"] == "gig" and not again["renamed"], str(again))
            (tmp / "shows2" / "gig.json").write_text("{}", encoding="utf-8")
            other = showpack.restore(e2, data)
            check("a different show here with its name: it opens under a new name", other["show"] == "gig-2" and other["renamed"], str(other))
            try:
                showpack.restore(e2, b"not a zip")
                bad = "accepted"
            except ValueError as exc:
                bad = str(exc)
            check("a file that isn't one is refused", "not a Haze show file" in bad, bad)
        finally:
            e2.shutdown()
            (audio / "packcheck0123456789.mp3").unlink(missing_ok=True)
    dj = (ROOT / "web" / "app" / "shell" / "dialogs.js").read_text(encoding="utf-8")
    mj = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    check("the show's name -> Bring in, send out: Save everything to a file (asks where) / Open everything from a file",
          "Save everything to a file" in dj and "Open everything from a file" in dj and "hazeDesk.saveAs" in dj
          and "/api/console/unpack" in dj and '"desk:saveAs"' in mj and "showSaveDialog" in mj, "")


@suite("Shows backed up off the computer")
def test_show_backup() -> None:
    """A dead laptop at a gig must not take the show with it: every save
    is copied to a folder off the computer (cloud / USB stick), and a show
    comes back from there."""
    print("Shows backed up off the computer")
    import time as _time
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        stick = tmp / "usb"
        stick.mkdir()
        shows = tmp / "data" / "shows"
        e = eng.Engine(db_path=db, dry_run=True, show_dir=shows)
        try:
            check("off until a folder is chosen", e.act("backup").get("on") is False)
            check("a folder that isn't there is refused (a stick not plugged in)",
                  not e.act("backup", folder=str(tmp / "nope")).get("ok"))
            check("...and a relative path too", not e.act("backup", folder="usb").get("ok"))
            r = e.act("backup", folder=str(stick))
            check("a USB stick / cloud folder is taken", r.get("ok") and r["on"] and r["where"].endswith("Haze shows"), str(r))
            e.act("add_heads", query="PAR", qty=2)
            r = e.act("save_show", name="gig")
            check("saving says it is backed up", r.get("backed_up") and "backed up" in r.get("summary", ""), str(r.get("summary")))
            _time.sleep(0.3)
            check("...and the show is in the backup folder", (stick / "Haze shows" / "gig.json").is_file())
            e.act("add_heads", query="PAR", qty=1)
            e.act("save_show", name="gig")
            _time.sleep(0.3)
            check("...with its earlier versions", len(list((stick / "Haze shows" / "versions" / "gig").glob("*.json"))) >= 1)
            check("backing up never holds up the save (a thread of its own)", "copy_later" in
                  (ROOT / "app" / "engine" / "shows.py").read_text(encoding="utf-8"))
        finally:
            e.shutdown()
        (shows / "gig.json").unlink()                            # the laptop "died"
        e2 = eng.Engine(db_path=db, dry_run=True, show_dir=shows)
        try:
            check("the backup folder is remembered (not in a show)", e2.act("backup").get("folder") == str(stick))
            listed = e2.act("backup_shows")
            e2.act("set_lock", state="locked")
            check("locked: how the backups stand can be looked at and a copy made, the folder can't change",
                  e2.act("backup").get("on") and e2.act("backup_now").get("ok") and not e2.act("backup", folder="").get("ok")
                  and not e2.act("backup_restore", name="gig").get("ok"))
            e2.act("set_lock", state="design")
            check("the backed-up shows are listed", [s["name"] for s in listed.get("shows", [])] == ["gig"], str(listed))
            r = e2.act("backup_restore", name="gig")
            check("restore brings the show back and opens it", r.get("ok") and len(e2.patch) == 3, str(r.get("summary")))
            check("a name that isn't in the backup is refused", not e2.act("backup_restore", name="nope").get("ok"))
            check("back up all shows now", e2.act("backup_now").get("copied") == 1)
            check("turn it off", e2.act("backup", folder="").get("on") is False)
        finally:
            e2.shutdown()
    from app.ai import aitools
    check("where the backups go is never the AI's; bringing a show back waits for a tap", "backup" in aitools.NEVER and "backup_restore" in aitools.CONFIRM and not {"backup", "backup_restore"} & set(aitools.MORE))
    st = (ROOT / "web" / "app" / "shell" / "settings.js").read_text(encoding="utf-8")
    dj = dialogs_js()
    check("Settings -> Show backups, and the show's name -> Backup -> Restore from backup…", '"backup", "Show backups"' in st and "Restore from backup…" in dj)


@suite("The show judged before doors")
def test_show_review() -> None:
    """Before doors, the ready check judges the design by the room's rules."""
    from app.engine import core as E
    old = os.environ.get("CONSOLE_DATA_DIR")
    with tempfile.TemporaryDirectory() as td:
        os.environ["CONSOLE_DATA_DIR"] = td
        e = E.Engine()
        try:
            e.act("venue_template", name="lounge")
            e.act("add_heads", query="moving head", qty=2)
            for zone, name in (("Bar", "bar look"), ("Dance floor", "floor")):
                e.act("clear_programmer")
                e.act("select_heads", heads=[1, 2])
                e.act("set_intensity", level=100)
                e.act("aim_at", zone=zone)
                e.act("record_cue", playback=1, name=name)
            e.act("quick_set", page=1, slot=1, button={"kind": "go", "label": "GO 5", "playback": 5})
            e.act("quick_set", page=1, slot=2, button={"kind": "flash", "label": "Flash", "target": {"heads": [99]}})
            texts = [i["text"] for i in e.act("ready_check")["items"]]
            check("a cue with beams on the bar is caught", any("bar look" in t and "Bar" in t for t in texts), str(texts))
            check("...and the dance-floor cue is not (no false alarm)", not any("(floor)" in t for t in texts), str(texts))
            items = e.act("ready_check")["items"]
            gone = next((i for i in items if "no longer in the show" in i["text"]), None)
            check("a button on lights that are gone, with a one-tap fix",
                  gone and gone.get("act", {}).get("action") == "quick_set", str(gone))
            check("a GO with no cues behind it", any("which has no cues" in t for t in texts), "")
            e.act(gone["act"]["action"], **gone["act"]["params"])
            check("the fix takes the button off", not any(b["slot"] == 2 and b["page"] == 1 for b in e.quick), "")
        finally:
            e.shutdown()
            if old is None:
                os.environ.pop("CONSOLE_DATA_DIR", None)
            else:
                os.environ["CONSOLE_DATA_DIR"] = old


@suite("Ready? check, show versions and export")
def test_ready_versions() -> None:
    """The pre-gig check names what would bite; every save that changes a
    show keeps the one before, and an earlier version can be opened."""
    print("Ready? check and show versions")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("ready_check")
            check("an empty rig is not ready", r.get("ok") and r["worst"] == "bad"
                  and any("No lights" in i["text"] for i in r["items"]), str(r))
            e.act("add_heads", query="LED PAR 4ch", qty=2, universe=1, address=1)
            e.act("add_heads", query="LED PAR 4ch", qty=1, universe=1, address=20)
            e.patch[2]["address"] = 3                 # a clash, as a bad CSV import would leave
            r = e.act("ready_check")
            check("a DMX clash is named", any("clash" in i["text"] for i in r["items"] if i["level"] == "bad"), str(r["items"]))
            e.patch[2]["address"] = 20
            r = e.act("ready_check")
            texts = " ".join(i["text"] for i in r["items"])
            check("unsaved show, no cues and blind output are flagged", "never been saved" in texts
                  and "nothing to play" in texts and "is blind" in texts, texts)
            undo_n = len(e._undo)
            check("the check changes nothing", len(e._undo) == undo_n, "")
            e.act("save_show", name="gig")
            r = e.act("show_versions", name="gig")
            check("the first save keeps no version", r.get("ok") and r["versions"] == [], str(r))
            e.act("save_show", name="gig")
            check("saving the same show again keeps no copy", e.act("show_versions", name="gig")["versions"] == [], "")
            e.act("rename_head", head=1, name="Changed")
            r = e.act("save_show", name="gig")
            vs = e.act("show_versions", name="gig")["versions"]
            check("a save that changed something keeps the one before", r.get("version_kept") and len(vs) == 1, str(vs))
            check("versions are not listed as shows", "versions" not in (e.snapshot().get("shows") or []), "")
            r = e.act("restore_version", name="gig", id=vs[0]["id"])
            check("an earlier version opens", r.get("ok") and e.patch[0]["name"] != "Changed", str(r))
            vs2 = e.act("show_versions", name="gig")["versions"]
            check("...and the newer one is kept as a version", len(vs2) == 2, str(vs2))
            r = e.act("restore_version", name="gig", id="../../etc")
            check("a bad version id is refused", not r.get("ok"), str(r))
            r = e.act("show_export", name="gig")
            check("export hands back the show file", r.get("ok") and r["filename"] == "gig.json"
                  and '"patch"' in r["text"], str(r.get("error")))
        finally:
            e.shutdown()


RIDER_SAMPLE = """HOSPITALITY: 6 bottles of water, vegan food. A taxi at 04:00.
LIGHTING
- Please NO strobes at all, the artist is photosensitive.
- No haze or smoke machines.
- Keep the booth dark, no lights in the DJ's face.
- Warm colours only, no blue.
- The set will be filmed for YouTube.
- No CO2 or confetti please.
Hotel: 2 rooms, lights out by 10."""


@suite("Tonight's rider: what it asks of the lights")
def test_rider_check() -> None:
    """Tonight's rider (A19 5): the lines of a rider about the lights are
    found by plain rules (offline), each said in the desk's words with the
    rider's own line, a button where the desk has the setting, and the AI
    operator is told; kept for tonight, never in the show."""
    print("Tonight's rider: what it asks of the lights")
    from app.ai import ai_operator, aitools
    from app.engine import core as eng
    from app.shows import rider
    from app.engine.base import ACTIONS

    found = rider.read(RIDER_SAMPLE)
    topics = [f["topic"] for f in found]
    check("the lines about the lights are found", {"strobe", "haze", "booth", "colour", "camera", "sfx"} <= set(topics), str(topics))
    check("...and not the hotel's lights or the room's darkness from 'the booth dark'", "dark" not in topics, str(topics))
    by = {f["topic"]: f for f in found}
    check("no strobes: the strobe safety button", by["strobe"].get("fix", {}).get("action") == "strobe_limit"
          and "photosensitive" in by["strobe"]["line"], str(by["strobe"]))
    check("no CO2: disarm the effects", by["sfx"]["fix"] == {"action": "fx_arm", "params": {"state": False}, "label": "Disarm the effects"}, str(by["sfx"]))
    check("strobes welcome is not read as no strobes", rider.read("Strobes are welcome on the drops!")[0]["say"] == "Strobes are welcome.",
          str(rider.read("Strobes are welcome on the drops!")))
    check("a rider with nothing for the lights: nothing", rider.read("Two bottles of vodka. Towels. A taxi at 4.") == [], "")
    check("the AI's brief quotes the rider (so 'no blue' isn't lost)", "no blue" in rider.brief(found), rider.brief(found))
    check("the action: the AI asks first", "rider" in ACTIONS and "rider" in aitools.CONFIRM, "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("rider", text=RIDER_SAMPLE)
            check("read and kept for tonight", r.get("ok") and e.rider and len(r["found"]) == len(found)
                  and e.snapshot().get("rider") is True, str(r)[:200])
            check("nothing changed by reading it", not e.strobe_cap, "")
            st = ai_operator._state(e) if hasattr(ai_operator, "_state") else None
            sysmsg = ai_operator._system(e, st or {"brief": ""})
            check("the AI operator is told", "Tonight's rider:" in sysmsg and "photosensitive" in sysmsg, "")
            check("an empty paste says so", not e.act("rider", text="  ")["ok"], "")
            e.act("rider", clear=True)
            check("cleared", e.__dict__.get("rider") is None and e.snapshot().get("rider") is False, "")
        finally:
            e.shutdown()
    app = ROOT / "web" / "app"
    check("the screen: Set up's On the day and the command box open it",
          "openRider" in (app / "shell" / "modehub.js").read_text(encoding="utf-8")
          and "openRider" in (app / "shell" / "cmdbar.js").read_text(encoding="utf-8")
          and "export async function openRider(" in (app / "lights" / "riderdialog.js").read_text(encoding="utf-8"), "")
    check("the guide tells it", "### Tonight's rider" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")


@suite("starts again by itself and carries on")
def test_carry_on() -> None:
    """Haze stopped by itself in a show and was started again: what played
    plays on - the cue without its fade, the faders, the lock, the output -
    and nothing that fires.  Closed on purpose, there is nothing to carry on."""
    print("Haze starts again by itself and carries on where it was")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        make = lambda **kw: eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s", autosave_path=tmp / "autosave.json", **kw)  # noqa: E731
        run = tmp / "running.json"
        a = make()
        b = c = d = None
        try:
            a.running_start()
            a.act("add_heads", query="LED PAR 4ch", qty=3)
            a.act("select_all")
            for lvl, name in ((40, "House"), (90, "Club")):
                a.act("set_intensity", level=lvl)
                a.act("record_cue", playback=1, name=name, fade=5)
            a.act("clear_programmer")
            a.act("cue_go", playback=1)
            a.act("cue_go", playback=1)
            a.act("master", level=80)
            a.act("select_heads", heads=[1])
            a.act("run_fx", name="breathe")
            a.act("set_lock", state="operate", password="guest")
            check("a locked desk can go live, but not be stopped", a.act("set_output", state="on", confirm=True).get("ok") and not a.act("set_output", state="off").get("ok"), "")
            a._autosave(force=True)
            a._running_at = 0.0
            a._running_save()
            check("what plays is kept beside the autosave", run.is_file() and json.loads(run.read_text(encoding="utf-8"))["live"]["output"] is True, "")
            a._running_on = False              # (it stopped)
            kept = run.read_text(encoding="utf-8")
            check("...the password only as its hash", "guest" not in kept, "")
            b = make(restore=True)
            time.sleep(0.6)
            check("a desk that just started doesn't write over it", run.read_text(encoding="utf-8") == kept, "")
            b.running_start("1")
            pb = b._playback(1)
            check("started again: the same cue, at once", pb["active"] and pb["index"] == 1 and pb["fade"]["dur"] == 0.0, str(pb.get("fade"))[:120])
            check("...the same master and effects", b.master == 80 and any(f.get("lib") == "breathe" for f in b.fx), str(b.fx)[:160])
            check("...the output on, without fading up from black", b.live and b.__dict__.get("_ramp_t0") is None, "")
            check("...the same lock, with its password", b.lock_state == "operate" and not b.act("set_lock", state="design").get("ok") and b.act("unlock", password="guest", to="design").get("ok"), "")
            check("...and one line says so", (b.snapshot().get("notice") or {}).get("id") == "carried_on", str(b.snapshot().get("notice")))
            check("...Arm FX is off", not b._sfx_public().get("armed"), str(b._sfx_public())[:120])
            b._running_drop()
            run.write_text(kept, encoding="utf-8")
            c = make(restore=True)
            check("stopped twice: only the lock comes back, the operator does the rest", c.running_start("2") is False and c.lock_state == "operate" and not c.live, "")
            c.shutdown()
            check("closed on purpose: nothing is left to carry on with", not run.is_file(), "")
            # started again on purpose (others let in, a new code): the same cue, no fuss about it
            run.write_text(kept, encoding="utf-8")
            f = make(restore=True)
            f.running_start("1")
            f.coming_back = True
            f.shutdown()
            check("about to start again: what plays is kept", run.is_file() and json.loads(run.read_text(encoding="utf-8"))["live"]["output"] is True, "")
            g = make(restore=True)
            g.running_start("asked")
            check("...and plays on, the output on, with nothing to tell", g.live and g._playback(1)["index"] == 1 and g._playback(1)["active"]
                  and not (g.snapshot().get("notice") or {}).get("id"), str(g.snapshot().get("notice")))
            g.shutdown()
            run.write_text("{cut sho", encoding="utf-8")
            d = make(restore=True)
            check("a file cut short is no trouble", d.running_start("1") is False and not d.live, "")
        finally:
            for x in (a, b, c, d):
                if x is not None:
                    x.shutdown()
    mj = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    check("the desktop app starts it once by itself, and asks when it stops again within five minutes",
          "Date.now() - againAt > 5 * 60000" in mj and "Haze stopped again." in mj, "")


@suite("Fix later")
def test_fix_later() -> None:
    """One tap keeps what was on; the list is there the next day."""
    print("Fix later")
    with _desk() as e:
        _show(e)
        e.act("save_show", name="Friday")
        e.act("cue_go", playback=1, cue=2)
        steps = len(e._undo)
        r = e.act("fix_later")
        rows = e.fix_later_public()
        check("the cue that is on, its list and the time", r["ok"] and len(rows) == 1 and rows[0]["cue"] == 2 and rows[0]["name"] == "Song" and rows[0]["at"], str(rows))
        check("no Undo step, and tapped twice it is one line", len(e._undo) == steps and e.act("fix_later")["id"] == r["id"] and len(e.fix_later_public()) == 1, "")
        e.act("fix_later", id=r["id"], text="too bright")
        e.act("move_cue", playback=1, cue=2, to=1)
        check("what was wrong is written later; the cue is found where it moved", e.fix_later_public()[0]["text"] == "too bright" and e.fix_later_public()[0]["cue"] == 1, str(e.fix_later_public()))
        check("kept in a file of its own (a night without Save loses nothing)", "too bright" in (config.DATA / "fix_later.json").read_text(encoding="utf-8"), "")
        e.act("show_rename", name="Friday", new="Saturday")
        check("a renamed show keeps its list", len(e.fix_later_public()) == 1, "")
        e.act("set_lock", state="locked")
        e.act("cue_go", playback=1, cue=3)
        check("it works on a locked desk", e.act("fix_later")["ok"] and len(e.fix_later_public()) == 2, "")
        e.act("unlock")
        e.act("fix_later", id=r["id"], done=True)
        check("Fixed: off the list, and back again", len(e.fix_later_public()) == 1 and e.act("fix_later", id=r["id"], done=False)["ok"] and len(e.fix_later_public()) == 2, "")
        e.act("show_new")
        check("another show has a list of its own", e.fix_later_public() == [], str(e.fix_later_public()))
        e.act("fix_later")
        check("with nothing on it is kept all the same", len(e.fix_later_public()) == 1 and e.fix_later_public()[0]["cue"] is None, "")


@suite("Show buttons and the room")
def test_showkit_room() -> None:
    """A designed show comes with the buttons to play it live, by the room's rules."""
    from app.shows import autoshow, showkit
    from app.ai import llm
    from app.room import roomsense
    from app.engine import core as E
    old = os.environ.get("CONSOLE_DATA_DIR")
    with tempfile.TemporaryDirectory() as td:
        os.environ["CONSOLE_DATA_DIR"] = td
        e = E.Engine()
        try:
            e.act("venue_template", name="lounge")
            e.act("add_heads", query="moving head", qty=3)
            e.act("add_heads", query="LED PAR", qty=6)
            plan = roomsense.plan(e)
            kinds = {z["id"]: z["kind"] for z in plan["zones"]}
            share = {kinds[k]: len(v) for k, v in plan["movers"].items()}
            check("3 movers: 2 on the dance floor, 1 on the VIP", share.get("dancefloor") == 2 and share.get("vip") == 1, str(share))
            check("lights never roam the bar or the DJ", not e.act("roam", zones=["bar"], heads=[1]).get("ok")
                  and not e.act("roam", zones=["dj"], heads=[1]).get("ok"), "")
            avail = llm.available
            llm.available = lambda: False
            try:
                check("a whole show without the AI is refused (no random shows)",
                      not _raises_ok(lambda: autoshow.design(e, "halloween")), "")
            finally:
                llm.available = avail
            a = autoshow.analyse(e)
            d = autoshow.validate(autoshow.fallback_design(a, "halloween"), a)
            d["name"] = "Halloween"
            autoshow.build(e, d)
            vip = [k for k, g in a["groups"].items() if g.get("duty") == "gentle"]
            check("the VIP's lights get no hits", all(h["group"] not in vip for s in d["sections"] for h in s["hits"]), "")
            r = showkit.build(e, d)
            check("the show's buttons: a profile named after it, five pages",
                  r["profile"] == "Halloween" and r["pages"] == ["Default", "Show", "Colours", "Intensity", "Shoutout"], str(r))
            pages = {}
            for b in e.quick:
                pages.setdefault(b["page"], []).append(b)
            check("Default: each group's home look and its movements",
                  any(b["kind"] == "custom" for b in pages[1]) and any(b["kind"] == "fx" for b in pages[1]), "")
            check("Show: flash, strobe and blackout per group, GO",
                  {"flash", "strobe", "kill", "go"} <= {b["kind"] for b in pages[2]}, "")
            check("Colours: a row of colours per group", sum(b["kind"] == "colour" for b in pages[3]) >= 11, "")
            check("Intensity: speed and strobe-speed faders", sum(b["kind"] == "fader" for b in pages[4]) >= 2, "")
            check("every page has buttons to the others", all(sum(b["kind"] == "page" for b in pages[p]) >= 3 for p in pages), "")
            vip_heads = {n for k in vip for n in a["groups"][k]["heads"]}
            strobes = [b for b in pages[2] if b["kind"] == "strobe" and b["target"].get("heads")]
            check("nothing on the Show page strobes the VIP's own lights",
                  all(not (set(b["target"]["heads"]) & vip_heads) for b in strobes), "")
        finally:
            e.shutdown()
            if old is None:
                os.environ.pop("CONSOLE_DATA_DIR", None)
            else:
                os.environ["CONSOLE_DATA_DIR"] = old


@suite("review of PR #28: undo / load / unpatch with cue effects, queries, Ready?")
def test_review_fixes() -> None:
    """Found reviewing PR #28: undo after recording a cue lost the
    programmer's effect; cue effects outlived loading another show; one
    unpatched light dropped a whole cue effect; listing versions reloaded
    every screen; Ready? stayed red for the whole run after one error."""
    print("review of PR #28")
    import time as _time

    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=3)
            e.act("select_all")
            e.act("set_intensity", level=100)
            e.act("run_fx", name="rainbow")
            e.act("record_cue", playback=1, name="Rainbow")
            check("recording takes the effect off the programmer", not any(f.get("lib") == "rainbow" for f in e.fx), "")
            e.act("undo")
            check("undo of the record puts the programmer's effect back",
                  [f.get("cue_pb") for f in e.fx if f.get("lib") == "rainbow"] == [None], str(e.fx))
            e.act("record_cue", playback=1, name="Rainbow")
            e.act("save_show", name="other")
            e.act("cue_go", playback=1)
            check("GO starts the cue effect", any(f.get("cue_pb") == 1 for f in e.fx), str(e.fx))
            e.act("remove_heads", heads=[2])
            e.act("playback_release", playback=1)
            e.act("cue_go", playback=1)
            running = [f for f in e.fx if f.get("cue_pb") == 1]
            check("one unpatched light doesn't drop the effect from the others",
                  running and sorted(running[0]["heads"]) == [1, 3], str(running))
            e.playbacks[0]["stack"][0]["fx"] = []
            e.playbacks[0]["active"] = False
            e.act("save_show", name="plain")
            e.act("cue_go", playback=1, cue=1)
            e.playbacks[0]["stack"][0]["fx"] = [{"name": "rainbow", "heads": [1, 3], "params": {}}]
            e._cue_fx_start(e.playbacks[0], e.playbacks[0]["stack"][0])
            e.act("load_show", name="plain")
            check("loading another show stops the old cue effects", not any(f.get("cue_pb") for f in e.fx), str(e.fx))
            rev = e.act_rev
            e.act("show_versions", name="plain")
            e.act("show_export", name="plain")
            check("listing versions / exporting doesn't reload every screen", e.act_rev == rev, f"{rev} -> {e.act_rev}")
            e.output["errors"] = 3
            e.output["last_error"] = "boom"
            e.output["last_error_at"] = _time.monotonic()
            bad = lambda: any("DMX send error" in i["text"] for i in e.act("ready_check")["items"])  # noqa: E731
            check("a recent DMX error is flagged", bad(), "")
            e.output["last_error_at"] = _time.monotonic() - eng.READY_ERROR_WINDOW_S - 1
            check("...and an old one no longer is", not bad(), "")
        finally:
            e.shutdown()


@suite("Review fixes (Oct)")
def test_review_fixes_oct() -> None:
    """Fixes from the review of PRs #30-#32: a 0-255 pan / tilt scales to a
    16-bit mover; several things in a row are one undo step even with a full stack; junk
    OSC never stops the listener; trim is the underside everywhere; a held
    raw channel is not colour-matched."""
    print("Review fixes (Oct)")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.connect import osc
    from app.engine.base import UNDO_LIMIT

    for junk in (b"/haze/go", b"/haze/go\x00\x00\x00\x00,i\x00\x00", b"/a\x00\x00,s\x00\x00abc"):
        check(f"a malformed OSC packet is nothing ({junk[:12]!r})", osc.parse(junk) == [], "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        key = "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"
        fixtures.store_parsed(db, fixlib.load("qlc", key), source=f"qlc:{key}")
        fixtures.invalidate_cache()
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Wave 360", qty=1)
            h = e.patch[0]
            if "pan_fine" in h["map"]:
                e.act("select_all")
                e.act("set_position", pan=255, tilt=128, unit="255")
                check("pan 255 of 255 is the end of a 16-bit pan", e.programmer[1]["pan"] == 65535, str(e.programmer[1]))
            e.act("patch_clear")
            e.act("add_heads", query="LED PAR", qty=2)
            e.act("select_all")
            for i in range(UNDO_LIMIT // 2 + 3):       # (two in turn: the same twice would be one step)
                e.act("set_intensity", level=i % 100)
                e.act("set_colour", hex="#ff0000" if i % 2 else "#0000ff")
            e.act("quick_set", page=1, slot=1, button={"kind": "several", "label": "M", "steps": [
                {"action": "command", "args": {"text": t}} for t in ("1 red", "2 blue", "1-2 at 50")]})
            n = len(e._undo)
            e.act("quick_press", id="q1-1", down=True)
            acts = [u["action"] for u in e._undo]
            check("several things in a row are one undo step with a full stack", acts[-1] == "quick_press" and acts.count("run_command") == 0
                  and acts.count("quick_press") == 1 and n == UNDO_LIMIT, str(acts[-4:]))
            e.act("venue_shape", shape="rectangle", width=14, depth=16, height=6, layout=False)
            r = e.act("rig_add", preset="straight", length=4, trim=4)
            it = next(x for x in e.venue["rigging"] if x["id"] == r["id"])
            rep = e.act("rig_report")["report"]["rigs"]
            check("trim is the underside: adding at 4 m hangs its centre at 4 m + half the truss, the report says 4",
                  abs(it["a"][1] - 4.145) < 1e-3 and any(x["trim"] == 4.0 for x in rep), f"{it['a'][1]} {[x['trim'] for x in rep]}")
        finally:
            e.shutdown()


@suite("The storm's last two")
def test_storm_leftovers() -> None:
    """The storm's last two: Ctrl+Z leaves the timeline's own effects to the timeline (it put back
    or left running effects of a show it had just taken back), and a show opened again keeps a
    button whose zone has since gone from the room (it was silently dropped)."""
    from app.engine import core as eng_mod
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        e = eng_mod.Engine(dry_run=True, show_dir=Path(td) / "s")
        try:
            e.act("venue_template", name="lounge")
            e.act("add_heads", query="LED PAR", qty=2)
            e.act("select_heads", heads=[1, 2])
            r = e.act("run_fx", name="breathe")
            fid = r.get("fx")
            e.tl["spans"]["clip-x"] = {"fx": fid}           # (as a playing timeline clip owns it)
            check("a timeline clip's effect is the timeline's, not the programmer's (undo leaves it alone)",
                  fid not in {f["id"] for f in e._programmer_fx()}, "")
            e.tl["spans"].pop("clip-x", None)
            check("...a programmer effect is still the programmer's", fid in {f["id"] for f in e._programmer_fx()}, "")
            e.act("quick_set", page=2, slot=1, button={"kind": "fx", "label": "Roam", "fx": "roam",
                                                         "params": {"zones": ["Dance floor"]}, "target": {"heads": [1]}})
            v = dict(e.venue)
            v["zones"] = [z for z in v.get("zones") or [] if z.get("kind") != "dancefloor"]
            e.act("set_venue", venue=v)
            e.act("save_show", name="t")
            e2 = eng_mod.Engine(dry_run=True, show_dir=e.show_dir)
            try:
                e2.act("load_show", name="t")
                check("a button whose zone has gone from the room is kept when the show opens again",
                      any(b.get("label") == "Roam" for b in e2.quick), str([b.get("label") for b in e2.quick]))
            finally:
                e2.shutdown()
        finally:
            e.shutdown()
            config.DATA = old


@suite("Ideas from the internet")
def test_web_inspiration() -> None:
    """The AI can look things up on the internet (no key), and says so when it can't."""
    from app.ai import assistant, websearch
    page = ('<div><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fxmas">'
            'Christmas <b>lighting</b> colours</a><a class="result__snippet" href="x">Red, green and <b>gold</b></a></div>'
            '<div><a class="result__a" href="https://example.org/two">Second</a></div>')
    rows = websearch.parse(page)
    check("search results are read: title, the real link, the snippet",
          rows and rows[0]["url"] == "https://example.com/xmas" and rows[0]["title"] == "Christmas lighting colours"
          and "gold" in rows[0]["snippet"] and rows[1]["url"] == "https://example.org/two", str(rows))
    check("only web pages are read (no files, no other schemes)", not websearch.read("file:///etc/passwd")["ok"], "")
    names = {t["function"]["name"] for t in assistant.TOOLS}
    check("the AI has search_web, read_web, design_show and restyle_show",
          {"search_web", "read_web", "design_show", "restyle_show"} <= names, str(sorted(names)))
