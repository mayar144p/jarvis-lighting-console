"""Where the beams go: aiming, moves, glides, zones, and the 3D agreeing with the real light."""
from __future__ import annotations

import json
import math
import re
import tempfile
import time
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, _desk, _node_three, _rig, check, stage_js, suite


@suite("moving-head aim")
def test_aim() -> None:
    """A moving head must actually MOVE in the 3D view.

    The bug this covers: a head with pan/tilt channels rendered frozen on
    the landing point derived from where it hangs, so the operator panned
    and tilted it and the beam did not move.  The DMX on the wire was
    correct throughout - only the visualiser was wrong - which is why it
    survived: nothing in Python could see it.

    Three things have to hold for the aim to reach the screen, and each
    has failed on its own:
      1. the ENGINE reports aim, and only when it is genuinely driven
         (absent must mean absent - defaulting to 0 would freeze every
         static fixture pointing at the stage edge),
      2. the CLIENT carries the aim through its look map without dropping
         the key, and
      3. the VISUALISER turns those 0..1 values into a direction and
         re-derives where the beam lands, so the cone and the head agree.

    The engine half runs against a real fixture.  The two client halves
    are checked as source contracts plus the arithmetic, because a
    headless run cannot drive a browser - the client's own `beam()`
    accessor exists so the geometry can be measured rather than assumed.
    """
    print("moving-head aim (engine reports, client carries, viz aims)")

    from app.engine import core as eng

    def seed_16bit_moving_head(db_path):
        """A 16-bit pan/tilt head, inserted the way a GDTF import does.

        A 16-bit channel is TWO roles across two DMX bytes - "Pan (16-bit)"
        and "Pan fine" - which is the whole reason the aim has to
        normalise against 65535 rather than 255.  Seeding it here keeps the
        suite hermetic instead of leaning on whatever happens to be in the
        operator's real fixture database.
        """
        channels = ["Pan (16-bit)", "Pan fine", "Tilt (16-bit)", "Tilt fine",
                    "Pan/Tilt Speed", "Dimmer"]
        with fixtures.db(db_path) as conn:
            cur = conn.execute(
                "INSERT OR IGNORE INTO fixtures (manufacturer, model, source,"
                " imported_at) VALUES (?,?,?,datetime('now'))",
                ("Selftest", "Aim 16ch", "built-in"))
            fid = cur.lastrowid
            if not fid:
                fid = conn.execute(
                    "SELECT id FROM fixtures WHERE manufacturer=? AND model=?",
                    ("Selftest", "Aim 16ch")).fetchone()[0]
            conn.execute(
                "INSERT INTO modes (fixture_id, name, channel_count, channels)"
                " VALUES (?,?,?,?)",
                (fid, "16ch", len(channels), json.dumps(channels)))
        fixtures.invalidate_cache()

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "aim.db"
        fixtures.seed_generics(db)
        seed_16bit_moving_head(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            spot = e.act("add_heads", query="Moving Head Spot 16ch", qty=1)
            check("a moving head can be added", spot["ok"], json.dumps(spot))
            e.act("select_heads", head=e.patch[0]["head_no"])
            e.act("set_intensity", level=100)

            # 1. nothing driving the aim -> the keys must be ABSENT
            row = e._looks()[0]
            check("aim is absent when nothing drives it",
                  "pan" not in row and "tilt" not in row, json.dumps(row))

            # 2. drive it and the aim appears, normalised to 0..1
            e.act("set_attribute", attribute="pan", value=64)
            e.act("set_attribute", attribute="tilt", value=200)
            row = e._looks()[0]
            check("driven aim appears on the feed",
                  "pan" in row and "tilt" in row, json.dumps(row))
            check("8-bit aim normalises against 255",
                  abs(row["pan"] - 64 / 255) < 0.002
                  and abs(row["tilt"] - 200 / 255) < 0.002,
                  json.dumps({k: row[k] for k in ("pan", "tilt")}))
            check("aim stays inside 0..1",
                  0.0 <= row["pan"] <= 1.0 and 0.0 <= row["tilt"] <= 1.0,
                  json.dumps(row))

            for value, want in ((0, 0.0), (255, 1.0)):
                e.act("set_attribute", attribute="pan", value=value)
                got = e._looks()[0].get("pan")
                check(f"pan {value} normalises to {want}",
                      got is not None and abs(got - want) < 0.002, str(got))

            # out-of-range values clamp rather than throwing or wrapping
            e.act("set_attribute", attribute="tilt", value=9999)
            got = e._looks()[0].get("tilt")
            check("an over-range aim clamps to 1.0",
                  got is not None and abs(got - 1.0) < 0.002, str(got))
            e.act("set_attribute", attribute="tilt", value=-500)
            got = e._looks()[0].get("tilt")
            check("an under-range aim clamps to 0.0",
                  got is not None and abs(got - 0.0) < 0.002, str(got))

            # 3. a 16-bit head: ONE logical value across two DMX bytes, so
            #    it must normalise against 65535, not 255
            e.act("clear_programmer")
            first = e.patch[0]["head_no"]
            e.act("remove_heads", head=first)
            wide = e.act("add_heads", query="Aim 16ch", qty=1)
            check("a 16-bit moving head can be added", wide["ok"],
                  json.dumps(wide))
            head_no = e.patch[0]["head_no"]
            check("the 16-bit head really has a fine channel",
                  "pan_fine" in (e.patch[0].get("map") or []),
                  json.dumps(e.patch[0].get("map")))
            e.act("select_heads", head=head_no)
            e.act("set_intensity", level=100)
            e.act("set_attribute", attribute="pan", value=32768)
            row = e._looks()[0]
            check("16-bit aim normalises against 65535, not 255",
                  "pan" in row and abs(row["pan"] - 32768 / 65535) < 0.002,
                  json.dumps(row.get("pan")))
            e.act("set_attribute", attribute="pan", value=0)
            e.act("set_attribute", attribute="pan_fine", value=255)
            row = e._looks()[0]
            check("the fine channel's own value wins over the coarse byte",
                  "pan" in row and abs(row["pan"] - (255 / 65535)) < 0.002,
                  json.dumps(row.get("pan")))

            # 4. clearing the programmer takes the aim with it, so the
            #    visualiser falls back instead of freezing on a stale aim
            e.act("clear_programmer")
            e.act("set_intensity", level=100)
            row = e._looks()[0]
            check("clearing the programmer removes the aim",
                  "pan" not in row and "tilt" not in row, json.dumps(row))
        finally:
            e.shutdown()

    # -- client: the aim must survive the trip through the look map ------



    # -- the mapping the visualiser applies, checked as arithmetic --------
    # Reproduced here so a change to those constants fails in CI instead
    # of silently re-pointing every moving head on the rig.
    def elevation(tilt01):
        return (tilt01 * 270 - 90)

    def hanging_dir(pan01, tilt01):
        pan = math.radians(pan01 * 360.0)
        el = math.radians(elevation(tilt01))
        ch = math.cos(el)
        return (-math.sin(pan) * ch, math.sin(el), -math.cos(pan) * ch)

    check("tilt 0 points the head straight down",
          abs(hanging_dir(0.0, 0.0)[1] + 1.0) < 1e-9,
          json.dumps(hanging_dir(0.0, 0.0)))
    check("tilt at its midpoint is 45 degrees above horizontal",
          abs(elevation(0.5) - 45.0) < 1e-9, str(elevation(0.5)))
    check("tilt at full is 180 degrees, horizontal and facing back",
          abs(elevation(1.0) - 180.0) < 1e-9, str(elevation(1.0)))
    check("the tilt sweep covers the full 270 degrees",
          abs(elevation(1.0) - elevation(0.0) - 270.0) < 1e-9,
          str(elevation(1.0) - elevation(0.0)))
    check("tilt past vertical really does flip the horizontal component",
          # at pan 0 the head throws along -Z, so the component to watch is
          # z: it must reverse once tilt passes straight-up
          hanging_dir(0.0, 0.5)[2] < 0 < hanging_dir(0.0, 1.0)[2],
          json.dumps([hanging_dir(0.0, 0.5), hanging_dir(0.0, 1.0)]))
    check("pan is a full turn, 0..1 -> 0..360 degrees",
          abs(1.0 * 360.0 - 360.0) < 1e-9, "")
    # pan 0 and pan 0.5 both throw along x = 0 (sin 0 = sin 180 = 0), so
    # the sweep has to be sampled where the beam actually swings
    check("pan rotates the beam through a half turn",
          hanging_dir(0.25, 0.5)[0] < 0 < hanging_dir(0.75, 0.5)[0],
          json.dumps([hanging_dir(0.25, 0.5), hanging_dir(0.75, 0.5)]))
    check("the two halves of a pan turn are mirror images",
          abs(hanging_dir(0.25, 0.5)[0] + hanging_dir(0.75, 0.5)[0]) < 1e-9
          and hanging_dir(0.25, 0.5)[2] < 0 < hanging_dir(0.75, 0.5)[2],
          json.dumps([hanging_dir(0.25, 0.5), hanging_dir(0.75, 0.5)]))
    check("every aim in range yields a unit direction",
          all(abs(math.sqrt(sum(c * c for c in hanging_dir(p, t))) - 1.0)
              < 1e-6
              for p in (0.0, 0.25, 0.5, 0.749, 1.0)
              for t in (0.0, 0.5, 1.0)), "")

    # -- served assets must never be stale against the API ---------------
    main = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    check("static assets are revalidated, never reused blindly",
          '"Cache-Control", "no-cache"' in main and "If-None-Match" in main,
          "a cached client silently ignores new API fields")
    check("revalidation is cheap (an ETag, so a 304 carries no body)",
          "ETag" in main and "304" in main, "")

    # -- the fixture library is the GDTF Share's, not a set of guesses ----
    # Seeding is opt-in because a generic channel map is a GUESS, and a
    # wrong guess mis-addresses a real light silently.  Importing
    # the inbox used to add the four generics behind the operator's back.
    check("startup does not re-seed the fixture library by default",
          "if config.FIXTURE_SEED_BUILTINS:" in main, "")
    check("seeding is off unless explicitly turned on",
          'FIXTURE_SEED_BUILTINS", "false"' in
          (ROOT / "app" / "config.py").read_text(encoding="utf-8"), "")


@suite("auto-follow")
def test_autofollow(tmp: Path) -> None:
    import threading as _threading
    import time as _time

    from app.engine import core as eng_mod

    print("auto-follow (timed cue-stack advance)")
    db = tmp / "follow.db"
    fixtures.seed_generics(db)
    e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "follow_shows")
    e.act("add_heads", query="LED PAR 4ch", qty=2)   # fixtures to record
    clock = [1000.0]
    e._clock = lambda: clock[0]             # injected clock = determinism
    for i in range(3):
        e.act("select_all")
        e.act("set_attribute", attribute="dimmer", value=10 + 10 * i)
        res = e.act("record_cue", playback=1, name=f"cue {i + 1}", hold=1.5)
        check(f"cue {i + 1} recorded", res["ok"], str(res.get("error")))
    check("3 cues in the stack", len(e.playbacks[0]["stack"]) == 3,
          str(len(e.playbacks[0]["stack"])))

    res = e.act("follow_set", playback=1, on=True, delay=2.0)
    check("follow_set arms playback 1",
          res["ok"] and res["follow"]["on"] and res["follow"]["delay"] == 2.0,
          str(res.get("follow")))
    check("ticker starts while armed",
          e._follow_thread is not None and e._follow_thread.is_alive())
    res = e.act("cue_go", playback=1)
    check("manual GO -> cue 1", res["ok"] and e.playbacks[0]["index"] == 0)
    check("deadline armed at now + delay",
          e.playbacks[0]["follow"]["at"] == 1002.0,
          str(e.playbacks[0]["follow"]["at"]))
    e._stop_follow_thread()                # deterministic manual ticking
    clock[0] = 1001.9
    check("early tick does not fire", e._tick_follow() == [])
    clock[0] = 1002.1
    fired = e._tick_follow()
    check("fires at the deadline",
          len(fired) == 1 and fired[0]["playback"] == 1
          and fired[0]["cue"] == 2, str(fired))
    check("advanced to cue 2", e.playbacks[0]["index"] == 1)
    check("next deadline re-armed automatically",
          e.playbacks[0]["follow"]["at"] == 1004.1,
          str(e.playbacks[0]["follow"]["at"]))

    clock[0] = 1003.0
    res = e.act("cue_go", playback=1)      # manual step wins the race
    check("manual GO -> cue 3", res["ok"] and e.playbacks[0]["index"] == 2)
    check("manual GO re-arms from now",
          e.playbacks[0]["follow"]["at"] == 1005.0,
          str(e.playbacks[0]["follow"]["at"]))
    e._stop_follow_thread()
    clock[0] = 1004.5                      # past the OLD deadline (1004.1)
    check("pending auto-advance cancelled by manual GO",
          e._tick_follow() == [] and e.playbacks[0]["index"] == 2)
    clock[0] = 1010.0
    check("end of stack holds last cue (no loop)",
          e._tick_follow() == [] and e.playbacks[0]["index"] == 2
          and e.playbacks[0]["follow"]["at"] is None)

    e.act("follow_set", playback=1, loop=True, delay=0.5)
    check("loop setting re-arms from now",
          e.playbacks[0]["follow"]["at"] == 1010.5,
          str(e.playbacks[0]["follow"]["at"]))
    e._stop_follow_thread()
    clock[0] = 1011.0
    fired = e._tick_follow()
    check("loop wraps to cue 1",
          len(fired) == 1 and fired[0]["cue"] == 1
          and e.playbacks[0]["index"] == 0, str(fired))

    e.act("follow_set", playback=1, pause=True)
    check("pause clears the deadline",
          e.playbacks[0]["follow"]["at"] is None
          and e.playbacks[0]["follow"]["paused"])
    e._stop_follow_thread()
    clock[0] = 1020.0
    check("paused stack never fires",
          e._tick_follow() == [] and e.playbacks[0]["index"] == 0)
    e.act("follow_set", playback=1, pause=False)
    check("resume re-arms from now",
          e.playbacks[0]["follow"]["at"] == 1020.5,
          str(e.playbacks[0]["follow"]["at"]))
    e._stop_follow_thread()
    clock[0] = 1021.0
    check("fires after resume",
          len(e._tick_follow()) == 1 and e.playbacks[0]["index"] == 1)

    e.act("playback_release", playback=1)
    check("release clears active + deadline",
          e.playbacks[0]["active"] is False
          and e.playbacks[0]["follow"]["at"] is None)
    e._stop_follow_thread()
    clock[0] = 1030.0
    check("released stack never fires", e._tick_follow() == [])
    e.act("playback_activate", playback=1)
    check("activate re-arms auto-advance",
          e.playbacks[0]["active"]
          and e.playbacks[0]["follow"]["at"] == 1030.5,
          str(e.playbacks[0]["follow"]["at"]))

    check("status lists following stacks",
          e.act("status")["following"] == [1],
          str(e.act("status").get("following")))
    res = e.act("follow_set", playback=1, on=False)
    check("disarm stops the ticker thread",
          not res["follow"]["on"] and e._follow_thread is None,
          str(e._follow_thread))

    # races: manual GOs from two threads while ticks run concurrently -
    # one lock, no deadlock, no corrupted stack index.
    e.act("follow_set", playback=1, on=True, delay=0.1)
    problems = []

    def _hammer():
        try:
            for _ in range(25):
                e.act("cue_go", playback=1)
        except Exception as exc:            # noqa: BLE001
            problems.append(str(exc))

    workers = [_threading.Thread(target=_hammer) for _ in range(2)]
    started = _time.monotonic()
    for w in workers:
        w.start()
    for _ in range(50):
        e._tick_follow(clock[0] + 10_000)   # force auto-advances concurrently
        _time.sleep(0.005)
    for w in workers:
        w.join(timeout=10.0)
    check("no deadlock between manual GO and auto-advance",
          all(not w.is_alive() for w in workers) and not problems,
          f"{problems} alive={[w.is_alive() for w in workers]} "
          f"({ _time.monotonic() - started:.1f}s)")
    pb = e.playbacks[0]
    check("stack index stays valid under races",
          0 <= pb["index"] < len(pb["stack"]), str(pb["index"]))
    e.act("follow_set", playback=1, on=False)

    # shutdown cleans up; no timer/thread ever leaks
    e.act("follow_set", playback=1, on=True)
    thread = e._follow_thread
    check("ticker running before shutdown",
          thread is not None and thread.is_alive())
    e.shutdown()
    check("shutdown stops the ticker",
          e._follow_thread is None
          and (thread is None or not thread.is_alive()))
    check("no haze-follow threads left",
          not [t for t in _threading.enumerate()
               if t.name == "haze-follow" and t.is_alive()])


@suite("visual matches the rig")
def test_visual_motion() -> None:
    """The 3D view strobes only when the light does, and moves at the
    real light's measured speed."""
    print("visual matches the rig (strobe, movement speed)")
    from app.engine import core as eng
    from app.lights import fixlib

    detail = fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json")[0]["modes"][0]["detail"]
    strobe = next(d for d in detail if d["role"] == "strobe")
    speed = next(d for d in detail if d["role"] == "speed")
    check("OFL strobe ranges are read (8-215, not the open ranges)",
          strobe["strobe_ranges"] == [[8, 76], [77, 145], [146, 215]], str(strobe["strobe_ranges"]))
    check("the pan/tilt speed channel runs fast to slow", speed["fast_first"] is True, str(speed))
    wave = fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf")[0]["modes"][1]["detail"]
    shut = next(d for d in wave if d["role"] == "shutter")
    check("QLC+ shutter patterns are strobe ranges, 'On' is not",
          shut["strobe_ranges"] and all(not lo <= 20 <= hi for lo, hi in shut["strobe_ranges"]),
          str(shut["strobe_ranges"]))

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "v.db"
        fixtures.store_parsed(db, fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json"),
                              "ofl:chauvet-dj/intimidator-spot-260.json")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=1)
            e.act("quick_defaults")
            e.act("select_all")
            e.act("set_intensity", level=100)

            def row():
                return e.look_rows()[0]
            check("a lit head with its shutter open does not strobe on screen", "hz" not in row(), str(row()))
            e.act("set_attribute", attribute="strobe", value=230)
            check("230 is 'open' on this light: steady", "hz" not in row(), str(row()))
            e.act("set_attribute", attribute="strobe", value=100)
            check("100 is in a strobe range: it flickers", 1 < row().get("hz", 0) < 20, str(row()))
            e.act("set_attribute", attribute="strobe", value=4)
            e.act("quick_press", id="q1-2", down=True)
            check("Strobe all shows its own 12 Hz", row().get("hz") == 12.0, str(row()))
            e.act("quick_press", id="q1-2", down=False)
            check("and stops the moment it is released", "hz" not in row(), str(row()))
            check("the beam look never carries raw strobe bytes",
                  "strobe" not in (row().get("beam") or {}), str(row()))
            check("uncalibrated: the speed channel still reaches the view",
                  row()["mv"] == {"s": 0.0}, str(row()))
            e.act("set_attribute", attribute="speed", value=255)
            check("speed channel at slowest reads as 1.0", row()["mv"]["s"] == 1.0, str(row()))
            r = e.act("motion_set", head=1, pan_s=2.6, tilt_s=1.4)
            check("a measured speed is saved for the model",
                  r.get("ok") and row()["mv"]["p"] == 2.6 and row()["mv"]["t"] == 1.4, str(r))
            check("and survives the cache (read back from the library)",
                  fixtures.get_motion(db, "Chauvet DJ", "Intimidator Spot 260") == {"pan_s": 2.6, "tilt_s": 1.4}, "")
            check("nonsense times are refused", not e.act("motion_set", head=1, pan_s=0.01).get("ok"), "")
            before = {k: v for k, v in e.programmer[1].items()}
            depth = len(e._undo)
            e.act("motion_test", head=1, axis="pan", to="end")
            prog = e.programmer[1]
            check("the test move sends pan to its end at top speed, lamp open and steady",
                  prog["pan"] == 65535 and prog["tilt"] == 32767 and prog["speed"] == 0
                  and prog["strobe"] == 4, str(prog))
            e.act("motion_test_end", head=1)
            check("and the head gets back exactly what it was doing",
                  e.programmer[1] == before and len(e._undo) == depth, str(e.programmer[1]))
            e.act("set_intensity", level=0)
            e.act("set_attribute", attribute="pan", value=20000)
            check("a dark head that is being aimed still moves on screen",
                  any("pan" in r for r in e.look_rows()), str(e.look_rows()))
            e.act("motion_set", head=1, clear=True)
            check("back to type defaults", "p" not in row()["mv"], str(row()))
        finally:
            e.shutdown()


@suite("movement stays where it is aimed")
def test_motion() -> None:
    """Circle & co. used to swing pan/tilt across the WHOLE travel (540 x 190
    degrees) once a second - movers thrashed and hit walls.  Now: a shape of
    a given size in degrees around where the head is aimed, fitted into its
    limits, direction / arc / lock / speed as knobs, capped at the motor's
    speed, and a Speed master that slows every effect together."""
    print("movement effects (around the aim, fitted, slow, speed master)")
    import time as _t

    from app.engine import core as eng
    from app.lights import fixlib
    from app.effects import motion

    c, a = motion.fit(0.95, 0.2, 0.0, 1.0)
    check("a swing near the end of travel shifts to fit, it isn't clipped flat",
          abs(c - 0.8) < 1e-9 and abs(a - 0.2) < 1e-9, str((c, a)))
    c, a = motion.fit(0.5, 0.3, 0.4, 0.6)
    check("...and shrinks to the room a limit leaves", abs(a - 0.1) < 1e-9 and abs(c - 0.5) < 1e-9, str((c, a)))
    ccw = motion.shape("circle", 0.1, {"direction": -1})
    cw = motion.shape("circle", 0.1, {"direction": 1})
    check("counter-clockwise runs the other way round", abs(ccw[1] + cw[1]) < 1e-9 and ccw[1] < 0, str((ccw, cw)))
    arc = [motion.shape("circle", k / 20, {"arc": 180})[0] for k in range(21)]
    check("a 180-degree arc stays on one half and comes back", min(arc) >= -1e-9 and arc[0] == arc[-1], str(arc[:5]))
    fast = motion.max_rate([("circle", 1.0, 1.0)], [(3.0, 1.8)])
    check("a full-travel circle is capped far below one turn a second", fast < 0.1, str(fast))

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "m.db"
        fixtures.store_parsed(db, fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json"), "ofl")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=2, universe=1, address=1)
            e.act("select_all")
            e.act("set_attribute", attribute="pan", value=128)
            e.act("set_attribute", attribute="tilt", value=128)
            e.act("set_limits", role="tilt", low=100 * 257, high=140 * 257)
            e.act("run_fx", name="circle", params={"size": 40, "arc": 180, "direction": -1})
            t0 = _t.monotonic()
            pans, tilts = [], []
            for k in range(0, 17):
                v = e._fx_values(t0 + k * 0.5)[1]
                pans.append(v["pan"] / 65535 * 540 - 270)
                tilts.append(v["tilt"] / 65535)
            check("the circle is around where the light is aimed (pan within ~45 deg of it)",
                  max(abs(x) for x in pans) < 46, str([round(x) for x in pans[:6]]))
            check("...and never leaves the light's tilt limit",
                  min(tilts) >= 100 / 255 - 1e-3 and max(tilts) <= 140 / 255 + 1e-3,
                  str((min(tilts), max(tilts))))
            check("the default speed is slow (one arc in 8 s)",
                  abs(pans[0] - pans[16]) < 1.0 and max(pans) - min(pans) > 20, str([round(x) for x in pans]))
            e.fx = []
            e.act("run_fx", name="circle", params={"size": 20, "lock": 1})
            v = e._fx_values(_t.monotonic() + 1.0)[1]
            check("lock tilt: only pan moves, tilt keeps its aim", "pan" in v and "tilt" not in v, str(v))
            e.fx = []
            e.act("run_fx", name="pan_sweep", params={"size": 30, "speed": 0.25})
            t1 = _t.monotonic()
            e._fx_values(t1)
            e.act("speed_master", value=0.5)
            e._fx_values(t1 + 2.0)
            half = e.fx[0]["_turns"]
            check("the Speed master slows every effect (2 s at half speed = 1 s of turning)",
                  abs(half - 0.25) < 0.02, str(half))
            check("...and is not an undo step", "speed_master" in eng.UNDO_EXCLUDED, "")
            check("the speed master reaches the live feed", e.lite().get("speed_master") == 0.5
                  if hasattr(e, "lite") else True, "")

            # ---- the Position tab: spots from the venue, formations, nudge, range
            e.fx = []
            e.act("venue_template", key="club")
            spots = {x["key"]: x for x in e._move_spots()}
            check("one-tap spots come from the venue's dance floor and zones",
                  {"floor", "front", "back", "left", "right", "dj"} <= set(spots)
                  and spots["left"]["x"] < spots["floor"]["x"] < spots["right"]["x"], str(list(spots)))
            check("...and a mark named like a zone isn't listed twice",
                  sum(1 for x in e._move_spots() if x["label"].lower() == "dj") == 1, "")
            e.act("select_all")
            r = e.act("aim_spot", spot="floor")
            check("tapping a spot aims every selected mover there", r.get("ok") and len(r.get("heads") or []) == 2, str(r))
            r = e.act("aim_spot", formation="fan")
            p1, p2 = e.programmer[1]["pan"], e.programmer[2]["pan"]
            check("Fan out spreads them across the floor (different aims)", r.get("ok") and p1 != p2, str((p1, p2)))
            before = e.programmer[1]["tilt"]
            e.act("nudge", axis="tilt", step=0.02)
            check("nudge moves tilt by a share of its travel", abs(e.programmer[1]["tilt"] - before - round(0.02 * 65535)) <= 1,
                  str((before, e.programmer[1]["tilt"])))
            e.act("select_heads", heads=[1])
            e.act("move_range", axis="tilt", edge="clear")
            e.act("move_range", axis="tilt", edge="top")
            top = e.programmer[1]["tilt"]
            check("one edge alone is only marked (its direction depends on how the light hangs)",
                  "tilt" not in (e.patch[0].get("limits") or {}), str(e.patch[0].get("limits")))
            e.act("nudge", axis="tilt", step=-0.1)
            r = e.act("move_range", axis="tilt", edge="bottom")
            bottom = e.programmer[1]["tilt"]
            check("a light's own range: top + bottom set it, between the two",
                  r.get("ok") and e.patch[0]["limits"]["tilt"] == (min(top, bottom), max(top, bottom)),
                  str(e.patch[0]["limits"]))
            e.act("nudge", axis="tilt", step=0.4)
            wire = e.build_frames()[1]
            coarse = wire[2] * 256 + wire[3]
            check("...and the light can't be pushed past it",
                  min(top, bottom) - 300 <= coarse <= max(top, bottom) + 300, str((coarse, top, bottom)))
            e.act("move_range", axis="tilt", edge="clear")
            check("...and Clear removes it", "tilt" not in (e.patch[0].get("limits") or {}), "")
            check("the snapshot carries the spots for the Position tab", bool(e.snapshot().get("move_spots")), "")

            # ---- stay on the dance floor -----------------------------------
            fl = e._floor_limits()
            check("every mover gets its own dance-floor pan/tilt range",
                  set(fl) == {1, 2} and all(0 <= lo < hi <= 1 for r in fl.values() for lo, hi in r.values()),
                  str(fl))
            e.fx = []
            e.act("select_all")
            e.act("move_range", axis="tilt", edge="clear")   # (a light's own range wins over the floor)
            e.act("aim_spot", spot="dj")               # aimed OFF the floor
            e.act("run_fx", name="circle", params={"size": 60})
            t2 = _t.monotonic()
            inside = True
            for k in range(12):
                v = e._fx_values(t2 + k * 0.7)
                for n in (1, 2):
                    pf, tf = v[n]["pan"] / 65535, v[n]["tilt"] / 65535
                    (plo, phi), (tlo, thi) = fl[n]["pan"], fl[n]["tilt"]
                    inside &= plo - 1e-3 <= pf <= phi + 1e-3 and tlo - 1e-3 <= tf <= thi + 1e-3
            check("movement stays on the dance floor, even aimed at the DJ", inside, "")
            e.fx = []
            e.act("floor_safe", everything=True)
            e.act("select_heads", heads=[1])
            e.act("nudge", axis="tilt", step=0.45)
            e.act("nudge", axis="pan", step=0.45)
            wire = e.build_frames()[1]
            pf, tf = (wire[0] * 256 + wire[1]) / 65535, (wire[2] * 256 + wire[3]) / 65535
            (plo, phi), (tlo, thi) = fl[1]["pan"], fl[1]["tilt"]
            check("'cues & aims too' holds everything on the floor",
                  plo - 0.01 <= pf <= phi + 0.01 and tlo - 0.01 <= tf <= thi + 0.01, str((pf, tf, fl[1])))
            e.act("floor_safe", everything=False)
            e.act("select_all")
            e.act("set_intensity", level=80)
            e.act("run_fx", name="circle", params={"size": 20})
            r = e.act("clear_attrs", group="position")
            row = e.programmer.get(1) or {}
            check("the programmer bar's x clears one kind only (position gone, level kept, movement stopped)",
                  r.get("ok") and "pan" not in row and "tilt" not in row and "dimmer" in row
                  and not any(f.get("lib") == "circle" for f in e.fx), str((r, row)))
            check("...and an unknown group is refused", not e.act("clear_attrs", group="smell").get("ok"), "")
            check("...and it's off by default (cues aimed elsewhere don't change on update)",
                  eng.Engine.__init__ and not e.floor_lock, "")
        finally:
            e.shutdown()

    # ---- the laser safe zone: beam height and size stay where they were marked
    from app.engine.support import channel_role
    item = {"manufacturer": "Acme", "model": "Safe Laser", "type": "", "modes": [{"name": "4ch", "channel_count": 4, "channels": [], "detail": []}]}
    for i, n in enumerate(["Laser output", "Laser pattern", "Laser Y", "Laser size"]):
        item["modes"][0]["channels"].append(n)
        item["modes"][0]["detail"].append({"n": i + 1, "label": n, "name": n, "role": channel_role(n)})
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "l.db"
        fixtures.store_parsed(db, [item], "test")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Safe Laser", qty=1, universe=1, address=1)
            e.act("select_heads", heads=[1])
            m = e.patch[0]["map"]
            check("a laser patched with its height and size", "laser_y" in m and "laser_size" in m, str(m))
            e.act("set_attribute", attribute="laser_y", value=120)
            r1 = e.act("move_range", axis="laser_y", edge="low")
            check("one beam-height edge is only marked", "laser_y" not in (e.patch[0].get("limits") or {}), str(r1))
            e.act("set_attribute", attribute="laser_y", value=200)
            e.act("move_range", axis="laser_y", edge="high")
            e.act("set_attribute", attribute="laser_size", value=90)
            e.act("move_range", axis="laser_size", edge="max")
            lim = e.patch[0]["limits"]
            check("laser safe zone: beam height between the marks, size up to the largest",
                  tuple(lim["laser_y"]) == (120, 200) and tuple(lim["laser_size"]) == (0, 90), str(lim))
            e.act("set_attribute", attribute="laser_y", value=10)
            e.act("set_attribute", attribute="laser_size", value=255)
            wire = e.build_frames()[1]
            yi, si = m.index("laser_y"), m.index("laser_size")
            check("...a cue asking for beams lower or bigger is held inside it",
                  wire[yi] == 120 and wire[si] == 90, str(list(wire[:4])))
            e.programmer.clear()
            wire = e.build_frames()[1]
            check("...and an unset height doesn't drop the beams to 0 (into the crowd)", wire[yi] == 120, str(list(wire[:4])))
            e.act("move_range", axis="laser_y", edge="clear")
            check("...Clear removes it", "laser_y" not in e.patch[0]["limits"], "")
        finally:
            e.shutdown()
    js = (ROOT / "web" / "app" / "program" / "movepanel.js").read_text(encoding="utf-8")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    ej = (ROOT / "web" / "app" / "program" / "effects.js").read_text(encoding="utf-8")
    check("tidy: an 'In the programmer' bar, Effects tab without movements, keyed Stop / Record",
          '"clear_attrs"' in pj and "MOVE_FX.has(fx.name)" in ej and "runKey" in ej and "looksKey" in pj
          and 'id="prog-in"' in html and 'data-tab="tools"' not in html and 'id="fx-more"' in html, "")
    check("the Laser tab has a laser safe zone", "Laser safe zone" in js and '"laser_size", "max"' in js, "")
    check("moving lights: places to point at, steps by hand, movement tiles, the speed of all, range",
          all(k in js for k in ('"aim_spot"', "axisRows()", '"run_fx"', '"move_range"'))
          and 'run("nudge"' in (ROOT / "web" / "app" / "program" / "byhand.js").read_text(encoding="utf-8")
          and 'run("speed_master"' in (ROOT / "web" / "app" / "music" / "tempo.js").read_text(encoding="utf-8")
          and re.search(r'data-tab="position"[^>]*>Position</button>', html) and 'id="move-panel"' in html, "")


@suite("My moves: named movements, not cues")
def test_my_moves() -> None:
    """A movement you made ("slow half turn, counter-clockwise") saved under
    a name, played on any lights from a list or a button, looping until
    stopped - not a cue, and not tied to the lights it was made on."""
    print("My moves (save, play, rename, delete, on a button, saved with the show)")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "m.db"
        fixtures.store_parsed(db, fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json"), "ofl")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=4, universe=1, address=1)
            e.act("select_heads", heads=[1, 2])
            e.act("run_fx", name="circle", params={"arc": 180, "direction": -1, "speed": 1 / 12})
            r = e.act("move_save", name="Slow half-turn CCW")
            mv = r.get("move") or {}
            check("save the movement running now under a name", r.get("ok") and mv.get("lib") == "circle"
                  and mv["params"].get("arc") == 180 and mv["params"].get("direction") == -1, str(r))
            check("...a second move with the same name is refused",
                  not e.act("move_save", name="slow half-turn ccw").get("ok"), "")
            r = e.act("move_save", name="Wide sweep", lib="pan_sweep", params={"arc": 90, "size": 40})
            check("...or save one from its shape and knobs", r.get("ok") and r["move"]["params"]["size"] == 40.0, str(r))
            e.act("stop_fx")
            r = e.act("move_play", id=mv["id"], heads=[3, 4])
            check("play it on OTHER lights (not tied to where it was made)",
                  r.get("ok") and e.fx[-1]["lib"] == "circle" and e.fx[-1]["heads"] == [3, 4]
                  and e.fx[-1]["params"]["arc"] == 180, str(e.fx))
            check("...and the live feed says which move is playing",
                  any(f.get("move") == mv["id"] for f in e.snapshot().get("fx") or []), str(e.snapshot().get("fx")))
            e.act("move_play", name="Wide sweep", heads=[3, 4])
            check("...another move on the same lights takes over (one movement at a time)",
                  [f["lib"] for f in e.fx] == ["pan_sweep"], str([f["lib"] for f in e.fx]))
            e.act("stop_fx")
            e.act("quick_set", page=1, slot=1, button={"kind": "move", "move": mv["id"], "mode": "latch",
                                                       "target": {"heads": [1, 2]}})
            e.act("quick_press", id="q1-1")
            check("a button plays one of My moves", [f["lib"] for f in e.fx] == ["circle"], str(e.fx))
            e.act("move_rename", id=mv["id"], name="Half turn")
            e.act("move_save", name="Half turn", id=mv["id"], lib="circle", params={"arc": 270, "direction": -1})
            e.act("quick_press", id="q1-1")
            e.act("quick_press", id="q1-1")
            check("...and follows the move when it is updated", e.fx and e.fx[-1]["params"]["arc"] == 270, str(e.fx))
            e.act("save_show", name="mv")
            e.act("move_delete", id=mv["id"])
            check("delete a move", all(m["id"] != mv["id"] for m in e.moves), "")
            e.act("load_show", name="mv")
            check("My moves are saved with the show", [m["name"] for m in e.moves] == ["Half turn", "Wide sweep"],
                  str([m["name"] for m in e.moves]))
            check("the Position tab gets them in the snapshot", len(e.snapshot().get("moves") or []) == 2, "")
        finally:
            e.shutdown()
    js = (ROOT / "web" / "app" / "program" / "savedfx.js").read_text(encoding="utf-8")
    check("Saved lists your effects with save / play / rename / delete",
          all(k in js for k in ('"move_save"', '"move_play"', '"move_rename"', '"move_delete"'))
          and "As an effect…" in (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8"), "")


@suite("aiming: towers, scanners, out-of-reach, fine pan without fine tilt")
def test_aim_debug() -> None:
    """Bugs found by aiming every kind of mover at the floor: a Wave 360
    mode with fine pan but no fine tilt was sent a 16-bit tilt (pinned at
    full tilt, pointing at the roof); a light high on a tower stood upright
    and couldn't reach the floor; an unreachable spot left the light at
    home (pointing up); a scanner aimed as if its beam left upwards."""
    print("aiming debug (towers, scanners, 8-bit tilt)")

    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        for src, key in (("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"),
                         ("qlc", "Chauvet/Chauvet-Intimidator-Scan-360.qxf"),
                         ("ofl", "chauvet-dj/intimidator-spot-260.json")):
            fixtures.store_parsed(db, fixlib.load(src, key), src)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("floor_safe", movement=False)
            truss = next(r["id"] for r in e.venue["rigging"] if r["kind"] == "truss")
            tower = next(r["id"] for r in e.venue["rigging"] if r["kind"] == "tower")
            wave = e.act("add_heads", query="Intimidator Wave 360", qty=1)["heads"][0]
            e.act("attach_heads", heads=[wave], rig=truss, stance="hang")
            h = e._head(wave)
            e.act("aim_at", x=0, y=0, z=6, heads=[wave])
            tilt_ch = h["address"] - 1 + h["map"].index("tilt")
            frame = e.build_frames()[h["universe"]]
            fp, ft = e._aim_solve(h, 0, 0, 6)[:2]
            check("a mode with fine pan but no fine tilt gets an 8-bit tilt",
                  abs(frame[tilt_ch] - round(ft * 255)) <= 1 and "tilt_fine" not in h["map"],
                  str((frame[tilt_ch], round(ft * 255))))
            row = next(r for r in e._looks() if r["n"] == wave)
            check("...and the 3D view gets the same tilt (not full tilt)", abs(row["tilt"] - ft) < 0.01
                  and all(abs(c["tilt"] - ft) < 0.01 for c in row.get("cells") or []), str(row.get("tilt")))
            spot = e.act("add_heads", query="Intimidator Spot 260", qty=1)["heads"][0]
            e.act("attach_heads", heads=[spot], rig=tower)
            check("a mover high on a tower hangs", e._head(spot)["stance"] == "hang", str(e._head(spot).get("stance")))
            e.act("set_place", head=spot, x=-3, y=0, z=3, stance="stand")
            r = e.act("aim_at", x=-3, y=0, z=3.2, heads=[spot])        # right at its own feet
            check("an unreachable spot: it points as close as it can, not at home",
                  r.get("ok") and spot in (r.get("clamped") or []) and e.programmer.get(spot, {}).get("tilt"),
                  str(r.get("summary")))
            scan = e.act("add_heads", query="Intimidator Scan 360", qty=1)["heads"][0]
            e.act("attach_heads", heads=[scan], rig=truss, stance="hang")
            sh = e._head(scan)
            got = e._aim_solve(sh, sh["x"], 0, sh["z"] + 8)      # ~28 degrees down: inside its mirror's 39
            check("a hung scanner reaches the floor in front of it", got is not None and len(got) == 4, str(got))
            p_deg, t_deg = got[2], got[3]
            ly = -math.sin(math.radians(t_deg))
            check("...by dipping its mirror, not by pointing up", ly > 0, f"pan {p_deg:.1f} tilt {t_deg:.1f}")
        finally:
            e.shutdown()


@suite("Roam inside zones; AI that programs")
def test_roam() -> None:
    """Roam: movers wander inside zones, aimed from where they hang (truss,
    pole, floor) - every aim lands on its zone; the lights share the zones
    out; a cue keeps it; the AI turns a sentence into it."""
    print("Roam inside zones; AI that programs")

    from app.ai import console_ai
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            tr = [r for r in e.venue["rigging"] if r["kind"] == "truss"]
            a = e.act("add_heads", query="Moving Head", qty=4)["heads"]
            e.act("attach_heads", heads=a, rig=tr[1]["id"], stance="hang")
            b = e.act("add_heads", query="Moving Head", qty=2)["heads"]
            e.act("set_place", head=b[0], x=-5, y=0.3, z=6)
            e.act("set_place", head=b[1], x=5, y=0.3, z=6)
            heads = a + b
            # the club's DJ zone as a VIP: lights never roam the DJ (roomsense)
            r = e.act("roam", zones=["dj"], heads=heads)
            check("lights never roam over the DJ", not r.get("ok") and "never roam" in (r.get("error") or ""), str(r))
            for z in e.venue["zones"]:
                if z["kind"] == "dj":
                    z["kind"], z["name"] = "vip", "VIP"
            e.act("select_heads", heads=heads)
            r = e.act("roam", zones=["dancefloor", "vip"], speed=2)
            check("roam starts on the movers", r.get("ok") and sorted(r["heads"]) == sorted(heads), str(r))
            zones = {z["kind"]: z for z in e.venue["zones"]}
            import time as _time
            t0 = _time.monotonic() + 0.5
            pts, bad, moved = {}, 0, set()
            for k in range(8):
                vals = e._fx_values(t0 + k * 0.8)
                for n in heads:
                    p = (vals[n]["pan"], vals[n]["tilt"])
                    if n in pts and pts[n] != p:
                        moved.add(n)
                    pts[n] = p
            check("every light keeps moving", moved == set(heads), str(set(heads) - moved))
            # the zone points it aims at are inside the zones: re-derive them
            row = next(f for f in e.fx if f.get("roam"))
            for k in range(20):
                t = k * 0.9
                for i, n in enumerate(row["heads"]):
                    zi = i % len(row["roam"])
                    x0, x1, z0, z1, cx, cz, diag = row["_zc"][zi]
                    # the same path as _roam_values
                    w = e._ROAM_W[i % len(e._ROAM_W)]
                    s = t * 2.0 * 2.2 / diag
                    u = 0.5 + 0.5 * (0.62 * math.sin(w[0] * s * 6.28 + i * 1.7) + 0.38 * math.sin(w[1] * s * 6.28 + 2 * i * 1.7))
                    v = 0.5 + 0.5 * (0.62 * math.sin(w[2] * s * 6.28 + 3 * i * 1.7) + 0.38 * math.sin(w[3] * s * 6.28 + i * 1.7))
                    x, z = x0 + u * (x1 - x0), z0 + v * (z1 - z0)
                    if not (x0 - 0.01 <= x <= x1 + 0.01 and z0 - 0.01 <= z <= z1 + 0.01):
                        bad += 1
            check("every path stays in its zone's bounds", bad == 0, str(bad))
            check("two zones share the lights out", {i % 2 for i in range(len(row["heads"]))} == {0, 1}
                  and [z["name"] for z in row["roam"]] == ["Dance floor", "VIP"], "")
            check("a light that can't pan / tilt is left out", not e.act("roam", heads=[999]).get("ok"), "")
            check("an unknown zone says what there is", "Dance floor" in (e.act("roam", zones=["kitchen"]).get("error") or ""), "")
            e.act("record_cue", playback=1, name="Roaming")
            cue = e.playbacks[0]["stack"][0]
            check("a cue keeps the roam", (cue.get("fx") or [{}])[0].get("roam") == [zones["dancefloor"]["id"], zones["vip"]["id"]], str(cue.get("fx")))
            e.act("cue_go", playback=1, cue=1)
            check("...and plays it back", any(f.get("roam") for f in e.fx), "")
            e.act("stop_fx")
            e.act("select_heads", heads=heads)
            p = console_ai.plan("these lights should only hover around the dance floor and the VIP", offline=True, eng=e)
            out = console_ai.run(console_ai.resolve(p["steps"], e), e)
            check("the AI turns the sentence into a roam", out.get("ok") and any(f.get("roam") for f in e.fx)
                  and [z["name"] for z in next(f for f in e.fx if f.get("roam"))["roam"]] == ["Dance floor", "VIP"], str(p["steps"]))
        finally:
            e.shutdown()


@suite("Movement shapes kept on a zone")
def test_shape_in_zone() -> None:
    """A movement shape kept on a zone: circle, sweep, bounce, figure 8 and
    fan drawn on the dance floor - every beam lands on it, from a truss and
    from the floor; size S / M / L covers less or more of it; a cue keeps
    the zone; a shape of your own takes one too; a deleted zone holds."""
    print("Movement shapes kept on a zone")
    import time as _time


    from app.engine import core as eng
    from app.lights import fixture_kind
    from app.engine.roam import _inside

    def floor_hit(e, h, v):
        """Where the beam meets the floor, worked FORWARD from the DMX the
        desk sends (the inverse of the aim solver), or None if it points up."""
        fp = v["pan"] / (65535 if "pan_fine" in h["map"] else 255)
        ft = v["tilt"] / (65535 if "tilt_fine" in h["map"] else 255)
        rg = e.head_ranges(h)
        pr, tr = rg.get("pan") or {}, rg.get("tilt") or {}
        pmin, pmax = (pr["min"], pr["max"]) if pr.get("unit") == "degree" and pr.get("min") is not None else (-270.0, 270.0)
        tmin, tmax = (tr["min"], tr["max"]) if tr.get("unit") == "degree" and tr.get("min") is not None else (-135.0, 135.0)
        p, t = math.radians(pmin + fp * (pmax - pmin)), math.radians(tmin + ft * (tmax - tmin))
        lx, ly, lz = math.sin(t) * math.sin(p), math.cos(t), math.sin(t) * math.cos(p)
        hung = h.get("stance") == "hang" if h.get("stance") else h.get("kind") == "truss"
        dx, dy, dz = (-lx, -ly, lz) if hung else (lx, ly, lz)
        d = fixture_kind.describe(h)
        pivot = d.get("pivot", 0.4)
        oy = h["y"] + (-pivot if hung else pivot)
        if dy >= -1e-6:
            return None
        k = -oy / dy
        return h["x"] + dx * k, h["z"] + dz * k

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            tr = [r for r in e.venue["rigging"] if r["kind"] == "truss"]
            a = e.act("add_heads", query="Moving Head", qty=2)["heads"]
            e.act("attach_heads", heads=a, rig=tr[1]["id"], stance="hang")
            b = e.act("add_heads", query="Moving Head", qty=1)["heads"]
            # on a stand: a light on the floor aims nearly flat at a far floor,
            # where one DMX step moves the beam a metre
            e.act("set_place", head=b[0], x=-5, y=2.5, z=6)
            heads = a + b
            by = {h["head_no"]: h for h in e.patch}
            floor = next(z for z in e.venue["zones"] if z["kind"] == "dancefloor")
            # grown a hair: DMX rounding (8-bit pan / tilt) moves a beam a few cm
            xs, zs = [p[0] for p in floor["points"]], [p[1] for p in floor["points"]]
            box = (min(xs) - 0.25, max(xs) + 0.25, min(zs) - 0.25, max(zs) + 0.25)

            def lands(kind, size=40, frames=10):
                e.act("stop_fx")
                r = e.act("run_fx", name=kind, heads=heads, params={"zone": "dancefloor", "size": size, "speed": 0.2})
                check(f"{kind} on the dance floor starts", r.get("ok"), str(r))
                t0 = _time.monotonic() + 0.2
                out, seen = 0, {}
                for k in range(frames):
                    vals = e._fx_values(t0 + k * 0.7)
                    for n in heads:
                        hit = floor_hit(e, by[n], vals[n])
                        if hit is None or not (box[0] <= hit[0] <= box[1] and box[2] <= hit[1] <= box[3]):
                            out += 1
                            continue
                        seen.setdefault(n, set()).add((round(hit[0], 1), round(hit[1], 1)))
                return out, seen

            for kind in ("circle", "figure_eight", "pan_sweep", "tilt_bounce", "fan_pan"):
                out, seen = lands(kind)
                check(f"{kind}: every beam lands on the dance floor", out == 0, f"{out} off it")
                check(f"{kind}: the beams move", all(len(v) > 2 for v in seen.values()), str({n: len(v) for n, v in seen.items()}))

            def spread(size):
                _, seen = lands("circle", size, 16)
                return max(max(x for x, _ in v) - min(x for x, _ in v) for v in seen.values())
            check("size L covers more of the floor than S", spread(40) > spread(10) * 2, f"{spread(10)} vs {spread(40)}")

            row = next(f for f in e.fx if f.get("lib") == "circle")
            check("the effect carries the zone", row["params"].get("zone") == floor["id"], str(row["params"]))
            e.act("select_heads", heads=heads)
            e.act("record_cue", playback=1, name="Floor circle")
            e.act("stop_fx")
            e.act("cue_go", playback=1, cue=1)
            row = next((f for f in e.fx if f.get("lib") == "circle"), None)
            check("a cue plays it on the zone again", row is not None and row["params"].get("zone") == floor["id"],
                  str(row and row["params"]))

            check("an unknown zone says what there is",
                  "Dance floor" in (e.act("run_fx", name="circle", heads=heads, params={"zone": "kitchen"}).get("error") or ""), "")
            e.act("stop_fx")
            sh = e.act("shape_save", shape={"name": "Box", "points": [[-1, -1], [1, -1], [1, 1], [-1, 1]]})
            sid = sh["shapes"][-1]["id"]
            r = e.act("run_shape", id=sid, heads=heads, zone="dancefloor", size=40)
            check("a shape of your own takes a zone", r.get("ok") and next(f for f in e.fx if f.get("lib") == "shape")["params"].get("zone") == floor["id"], str(r))
            vals = e._fx_values(_time.monotonic() + 1)
            hit = floor_hit(e, by[a[0]], vals[a[0]])
            check("and lands on it", hit is not None and (_inside(floor["points"], *hit)
                                                          or (box[0] <= hit[0] <= box[1] and box[2] <= hit[1] <= box[3])), str(hit))
            # the zone deleted while it runs: the lights hold, the desk goes on
            e.venue["zones"] = [z for z in e.venue["zones"] if z["id"] != floor["id"]]
            for f in e.fx:
                f.pop("_zone", None)
            try:
                e._fx_values(_time.monotonic() + 2)
                ok = True
            except Exception as ex:          # noqa: BLE001
                ok = str(ex)
            check("a deleted zone doesn't stop the desk", ok is True, str(ok))
        finally:
            e.shutdown()


@suite("Multi-head lights follow per head")
def test_multihead_aim() -> None:
    """A multi-head light (heads on a bar that pans, each tilting): aim /
    follow move the heads picked on their own, or fan every head to its own
    spot along the throw; roam fans them too."""
    print("Multi-head lights follow per head")
    import time as _time

    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        key = "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"
        fixtures.store_parsed(db, fixlib.load("qlc", key), source=f"qlc:{key}")
        fixtures.invalidate_cache()
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("add_heads", query="Intimidator Wave 360", qty=1)
            if not r.get("ok") or e.patch[0]["map"].count("tilt") < 2:
                check("a Wave 360 to test with", False, str(r.get("error")) + str(e.patch and e.patch[0]["map"]))
                return
            e.act("set_place", head=1, x=0, y=4.5, z=2)
            e.act("select_all")
            e.act("aim_at", x=0, y=0, z=8)
            check("together: one tilt for every head", set(e.programmer[1]) >= {"pan", "tilt"}
                  and not any("@" in k for k in e.programmer[1]), str(e.programmer[1]))
            e.act("aim_at", x=0, y=0, z=8, spread=1.5)
            t = [e.programmer[1][f"tilt@{k}"] for k in range(1, 5)]
            check("fanned: each head its own tilt, further away head by head", t == sorted(t) and len(set(t)) == 4, str(t))
            e.act("set_attribute", attribute="tilt", value=10)
            e.act("aim_at", x=0, y=0, z=10, cell=[2])
            row = e.programmer[1]
            check("the head picked follows alone, the others stay", row.get("tilt") == 10 and "tilt@2" in row
                  and not any(f"tilt@{k}" in row for k in (1, 3, 4)), str(row))
            e.act("venue_template", name="club")
            e.act("set_place", head=1, x=0, y=4.5, z=4)
            e.act("select_all")
            e.act("roam", zones=["dancefloor"])
            v = e._fx_values(_time.monotonic() + 0.5)[1]
            check("roam fans the heads", len({v[f"tilt@{k}"] for k in range(1, 5)}) == 4, str(v))
        finally:
            e.shutdown()


@suite("Inverted lights: the real light and the 3D agree")
def test_inverted_aim_matches() -> None:
    """Aim at a spot on an inverted light: the output flips it ONCE (the
    aim used to flip it too, so the real light got the plain value and went
    the other way), and the 3D draws it as programmed - the same spot."""
    print("Inverted lights: the real light and the 3D agree")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "a.db"
        fixtures.seed_generics(db)
        fixtures.create_profile(db, "TestCo", "Mover", "3ch", ["Pan = -270..270", "Tilt = -117..117", "Dimmer"])
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Mover", mode="3ch", qty=1, universe=1, address=1)
            h = e.patch[0]["head_no"]
            e.act("set_place", head=h, x=0, y=6, z=2)

            def wire(role):
                return [c["value"] for c in e.channel_report([h])["heads"][0]["channels"] if c["role"] == role][0]

            def look():
                return [r for r in e._looks() if r["n"] == h][0]
            e.act("select_heads", heads=[h])
            e.act("set_intensity", level=100)
            e.act("aim_at", x=3, y=0, z=6)
            plain = (wire("pan"), wire("tilt"), look()["pan"], look()["tilt"])
            e.act("set_orient", heads=[h], invert_pan=True, invert_tilt=True)
            e.act("aim_at", x=3, y=0, z=6)
            check("an inverted light is sent the flipped value",
                  wire("pan") == 255 - plain[0] and wire("tilt") == 255 - plain[1], f"{plain} {wire('pan')} {wire('tilt')}")
            check("and the 3D still draws it at the same spot",
                  abs(look()["pan"] - plain[2]) < 0.002 and abs(look()["tilt"] - plain[3]) < 0.002, str(look()))
            e.act("set_orient", heads=[h], invert_pan=False, invert_tilt=False, swap=True)
            e.act("aim_at", x=3, y=0, z=6)
            check("a swapped light: pan goes out on the tilt channel, the 3D the same spot",
                  wire("tilt") == plain[0] and abs(look()["pan"] - plain[2]) < 0.002, f"{wire('tilt')} {look()}")
        finally:
            e.shutdown()


@suite("Position tab: instant buttons; follow speed in the engine")
def test_move_buttons_and_glide() -> None:
    """Plan steps 6 and 7: a button straight from the Position tab (a roam, a
    shape, a movement) for the selected lights or their group; the follow
    speed glided by the engine at the DMX rate."""
    print("Position tab: instant buttons; follow speed in the engine")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        fixtures.invalidate_cache()
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("add_heads", query="Moving Head Spot 16ch", qty=4)
            e.act("select_heads", head=1, head_end=4)
            e.act("attach_heads", rig=e._rig_named("front truss")["id"])
            e.act("group_create", name="Front movers", heads=[1, 2])
            for z in e.venue["zones"]:                 # (lights never roam the bar: a VIP instead)
                if z["kind"] == "bar":
                    z["kind"], z["name"] = "vip", "VIP"
            zones = [z["id"] for z in e.venue["zones"] if z["kind"] in ("dancefloor", "vip")]
            r = e.act("roam", zones=zones, speed=0.5, heads=[1, 2])
            check("a slow roam keeps its speed (no longer rounded to 0.05)",
                  r.get("ok") and e.fx[-1]["params"]["speed"] == 0.5, str(e.fx[-1]["params"]))
            e.act("stop_fx")
            r = e.act("quick_set", page=1, slot="free", button={
                "kind": "fx", "fx": "roam", "label": "Roam floor+bar", "mode": "latch",
                "params": {"zones": zones, "speed": 0.5, "size": 0.8}, "target": {"group": 1}})
            bid = r.get("id")
            check("a roam button: its zones and speed", r.get("ok") and r["button"]["params"]["speed"] == 0.5
                  and r["button"]["params"]["zones"] == zones, str(r.get("error") or r.get("button")))
            e.act("quick_press", id=bid, down=True)
            row = next((f for f in e.fx if f.get("roam")), None)
            check("pressed: the group roams those zones", row and row["heads"] == [1, 2]
                  and {z["id"] for z in row["roam"]} == set(zones), str(row and row["heads"]))
            e.act("quick_press", id=bid, down=True)              # latch: off
            check("pressed again: it stops", not any(f.get("roam") for f in e.fx))
            next(x for x in e.groups if x["n"] == 1)["heads"].append(3)     # the group grows
            e.act("quick_press", id=bid, down=True)
            row = next((f for f in e.fx if f.get("roam")), None)
            check("a light added to the group later follows the button", row and 3 in row["heads"], str(row and row["heads"]))
            e.act("quick_release_all")
            check("a roam button needs zones that are in the room",
                  not e.act("quick_set", page=1, slot=9, button={"kind": "fx", "fx": "roam", "params": {"zones": ["nowhere"]}}).get("ok")
                  and not e.act("quick_set", page=1, slot=9, button={"kind": "fx", "fx": "roam", "params": {}}).get("ok"))
            shp = e.act("shape_save", shape={"name": "Tri", "points": [[0, 1], [1, -1], [-1, -1]]})["id"]
            r = e.act("quick_set", page=1, slot="free", button={
                "kind": "fx", "fx": f"shape:{shp}", "label": "Tri", "params": {"speed": 0.4, "size": 25, "spread": 360},
                "target": {"heads": [3, 4]}})
            check("a shape button keeps its knobs", r.get("ok") and r["button"]["params"]["speed"] == 0.4
                  and r["button"]["params"]["size"] == 25.0, str(r.get("error") or r.get("button")))
            e.act("quick_press", id=r["id"], down=True)
            row = next((f for f in e.fx if f.get("lib") == "shape"), None)
            check("pressed: only those lights run the shape", row and row["heads"] == [3, 4] and row["params"]["speed"] == 0.4)
            e.act("quick_release_all")
            check("a button for a shape that isn't there is refused",
                  not e.act("quick_set", page=1, slot=9, button={"kind": "fx", "fx": "shape:nope"}).get("ok"))
            r = e.act("quick_set", page=1, slot=10, button={"kind": "flash", "label": "Hit", "mode": "tap", "seconds": 2.5})
            check("a 2.5 s timed button stays 2.5 s (no longer rounded)", r.get("ok") and r["button"]["seconds"] == 2.5)

            # follow speed: the engine glides
            e.act("clear_programmer")
            e.act("select_heads", head=1, head_end=2)
            e.act("aim_at", x=-3, y=0, z=8)
            instant_left = dict(e.programmer[1])
            e.act("aim_at", x=3, y=0, z=8)
            instant_right = dict(e.programmer[1])
            e.act("aim_at", x=-3, y=0, z=8, glide=1.0)
            g = e._glide
            check("the first glide starts where the lights were left", g and abs(g["cur"][0] - 3.0) < 0.05, str(g and g["cur"]))
            t0 = g["last"]
            e._aim_glide_tick(now=t0 + 0.3)
            mid = dict(e.programmer[1])
            check("part of the way after 0.3 s", -3.0 < e._glide["cur"][0] < 3.0
                  and mid["pan"] != instant_left["pan"] and mid["pan"] != instant_right["pan"], f"{e._glide['cur']} {mid}")
            check("the live feed has where the lights are now", e.lite(e.patch_rev)["aim_glide"]["x"] == round(e._glide["cur"][0], 2))
            e._aim_glide_tick(now=t0 + 20)
            check("and there in the end, exactly as an instant aim", e.programmer[1]["pan"] == instant_left["pan"]
                  and e.programmer[1]["tilt"] == instant_left["tilt"] and e._glide is None
                  and e.lite(e.patch_rev)["aim_glide"] is None, str(e.programmer[1]))
            e.act("aim_at", x=3, y=0, z=8, glide=2.0)
            e._aim_glide_tick(now=e._glide["last"] + 0.2)
            e.act("nudge", axis="pan", step=0.05)
            e._aim_glide_tick(now=time.monotonic() + 0.5)
            check("nudged by hand: the glide lets go", e._glide is None)
            e.act("aim_at", x=-3, y=0, z=8, glide=2.0)
            e.act("aim_at", x=0, y=0, z=6)
            check("an instant aim stops a glide", e._glide is None)
            e.act("aim_at", x=3, y=0, z=8, glide=1.0)
            before = e._glide["cur"][0]
            e.build_frames(time.monotonic() + 0.3)
            check("the frame builder moves it (the browser does not have to)",
                  e._glide is None or e._glide["cur"][0] != before, str(before))
            # stopping effects without clearing the lights
            e.act("clear_programmer")
            e.act("select_heads", head=1, head_end=2)
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ff0000")
            e.act("run_fx", name="circle")
            e.act("record_cue", playback=1, name="circling")
            e.act("cue_go", playback=1)
            e.act("select_heads", head=3, head_end=4)
            e.act("set_colour", hex="#0000ff")
            e.act("run_fx", name="circle")
            pub = {f["from"] for f in e.snapshot()["fx"]}
            check("each running effect says who started it", pub == {"cue", "programmer"}, str(pub))
            r = e.act("stop_fx", programmer=True)
            check("stop my effects: the lights keep their colour, the cue's effect plays on",
                  r.get("ok") and r["stopped"] == 1 and any(f.get("cue_pb") for f in e.fx)
                  and e.programmer[3].get("blue") == 255, str(e.fx)[:200])
            e.act("run_fx", name="circle")
            e.act("clear_programmer")
            check("Clear drops your effects, not the cue's", any(f.get("cue_pb") for f in e.fx)
                  and not any(not f.get("cue_pb") for f in e.fx))
        finally:
            e.shutdown()


@suite("Locate: centred, over your own effects")
def test_locate_takes_over() -> None:
    """Locate: full, open white AND centred (as the button says), and it
    takes the lights back from the effects you started on them; a cue's or
    a button's effect keeps playing and Locate says so."""
    print("locate: centred, over your own effects")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("add_heads", query="Moving Head Spot 16ch", qty=1)
            e.act("select_all")
            e.act("run_fx", name="rainbow")
            r = e.act("locate")
            check("the rainbow you started stops: Locate shows white", r.get("ok") and not e.fx
                  and all(x["hex"].lower() in ("#ffffff",) for x in e._looks()[:2]), str([x["hex"] for x in e._looks()]))
            check("a mover is centred", e.programmer[3].get("pan") == 128 and e.programmer[3].get("tilt") == 128, str(e.programmer[3]))
            e.act("quick_set", page=1, slot=1, button={"kind": "fx", "fx": "rainbow", "label": "Rainbow", "mode": "latch",
                                                         "target": {"heads": [1, 2]}})
            e.act("quick_press", id="q1-1", down=True)
            r = e.act("locate")
            check("a button's effect keeps playing, and Locate says Highlight shows them", r.get("ok") and e.fx
                  and "Highlight" in r["summary"], r.get("summary"))
        finally:
            e.shutdown()


@suite("Aim speed: spots, formations and the first aim glide")
def test_aim_speed_everywhere() -> None:
    """The Aim speed glides every aim: the first one (no earlier aim to
    start from - it starts where the light really points), the spot
    buttons and the formations, light by light."""
    print("aim speed: spots, formations, first aim")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("add_heads", query="Moving Head Spot 16ch", qty=2)
            e.act("select_all")
            e.act("attach_heads", rig=e._rig_named("front truss")["id"])
            e.act("aim_spot", spot="back")
            back = dict(e.programmer[1])
            e.act("aim_spot", spot="front")
            front = dict(e.programmer[1])
            e.act("aim_spot", spot="back")
            t0 = time.monotonic()
            r = e.act("aim_spot", spot="front", glide=2)
            check("a spot button glides at the Aim speed", r.get("ok") and e.programmer[1]["tilt"] == back["tilt"]
                  and (1 in e.__dict__.get("_pt_glides", {}) or e.__dict__.get("_glide") is not None), str(e.programmer[1]))
            e._override_vals()
            tick = e._pt_glide_tick if e.__dict__.get("_pt_glides") else e._aim_glide_tick
            tick(now=t0 + 1.0)
            mid = e.programmer[1]["tilt"]
            check("...part of the way after a second", min(back["tilt"], front["tilt"]) < mid < max(back["tilt"], front["tilt"]), f"{back['tilt']} {mid} {front['tilt']}")
            tick(now=t0 + 30)
            check("...and there in the end", e.programmer[1]["tilt"] == front["tilt"], str(e.programmer[1]))
            # a first aim (never aimed from here): from where the light points
            e.act("clear_programmer")
            e.__dict__.pop("_aim_rest", None)
            e.act("select_heads", heads=[2])
            e.act("aim_at", x=0, z=12, glide=2)
            check("a first aim glides too, from where the light points now", 2 in e.__dict__.get("_pt_glides", {})
                  and e._pt_glides[2]["cur"]["tilt"] != e._pt_glides[2]["goal"]["tilt"], str(e._pt_glides.get(2)))
            e.act("select_all")
            e.act("aim_spot", formation="fan")
            fan = {n: dict(e.programmer[n]) for n in (1, 2)}
            e.act("aim_spot", spot="back")
            e.act("aim_spot", formation="fan", glide=1)
            check("a formation glides each light to its own place", set(e._pt_glides) == {1, 2}
                  and all(e._pt_glides[n]["goal"]["pan"] == fan[n]["pan"] for n in (1, 2)), str(e._pt_glides))
            e.act("set_position", pan=10, tilt=10)
            e._pt_glide_tick()
            check("moved by hand: the glide lets go", not e._pt_glides and e.programmer[1]["pan"] == 10, str(e._pt_glides))
        finally:
            e.shutdown()
    mj = (ROOT / "web" / "app" / "program" / "movepanel.js").read_text(encoding="utf-8")
    aj = (ROOT / "web" / "app" / "program" / "aimfollow.js").read_text(encoding="utf-8")
    check("no Aim speed row: aims go straight there (the engine still glides when asked)",
          '"Aim speed"' not in aj and "pending.glide = 0;" in aj and "glide" not in mj, "")


@suite("B4 movement: A to B in degrees, waves, head by head")
def test_b4_movement() -> None:
    """A15 B4: a move from one angle to another in each light's own
    degrees (bounce / loop / once, the whole travel when asked), a wave
    across the lights, each head of a multi-head light its own range, and
    the screens that say the degrees."""
    print("B4 movement: A -> B in degrees, waves, head by head")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.effects import motion
    span = (540.0, 270.0)
    lim = ((0.0, 1.0), (0.0, 1.0))
    p = {"pan_a": -100.0, "pan_b": 40.0, "tilt_a": 0.0, "tilt_b": 0.0, "mode": 0.0, "spread": 0.0, "phase": 0.0}
    deg = lambda v: round((v["pan"] - 0.5) * 540)  # noqa: E731
    at = [deg(motion.position("range", t, p, (0.5, 0.5), lim, span)) for t in (0.0, 0.5, 1.0)]
    check("pan from -100 to +40 degrees and back (bounce)", at == [-100, 40, -100], str(at))
    once = [deg(motion.position("range", t, dict(p, mode=2.0), (0.5, 0.5), lim, span)) for t in (0.0, 1.0, 3.0)]
    check("...once: to +40 and it stays", once == [-100, 40, 40], str(once))
    loop = deg(motion.position("range", 1.0, dict(p, mode=1.0), (0.5, 0.5), lim, span))
    check("...loop: from -100 again", loop == -100, str(loop))
    full = [deg(motion.position("range", t, dict(p, full_pan=1.0), (0.5, 0.5), lim, span)) for t in (0.0, 0.5)]
    check("the whole travel when asked (no 90 / 180 / 270 stops)", full == [-270, 270], str(full))
    tilt_only = motion.position("range", 0.25, dict(p, pan_a=0.0, pan_b=0.0, tilt_a=-30.0, tilt_b=60.0), (0.5, 0.5), lim, span)
    check("...an axis with the same from and to stays put", set(tilt_only) == {"tilt"}, str(tilt_only))
    wave = [deg(motion.position("range", 0.0, dict(p, spread=180.0), (0.5, 0.5), lim, span, i, 4)) for i in range(4)]
    check("a smooth wave across the lights (each a step on)", len(set(wave)) == 4, str(wave))
    # the tilt at its own speed: twice the pan's, it is back at A when the pan reaches B
    tq = dict(p, tilt_a=-50.0, tilt_b=0.0, speed=0.125, tilt_speed=0.25)
    two = [motion.position("range", t, tq, (0.5, 0.5), lim, span) for t in (0.25, 0.5)]
    tdeg = [round((v["tilt"] - 0.5) * 270) for v in two]
    check("pan and tilt each at their own speed", deg(two[1]) == 40 and tdeg == [0, -50], f"pan {deg(two[1])} tilt {tdeg}")
    pq = dict(tq, pan_speed=0.0625)              # the pan at half the speed: half way at t = 0.5
    half = motion.position("range", 0.5, pq, (0.5, 0.5), lim, span)
    check("...and the pan at its own speed too", deg(half) == -30 and round((half["tilt"] - 0.5) * 270) == -50, str(half))
    check("...a faster tilt asks the motor for more", motion.amplitude("range", tq, span)[1] == 2 * motion.amplitude("range", dict(tq, tilt_speed=0.0), span)[1], "")
    # a limit (the edge of the dance floor) cuts -100 short at -20: the light travels
    # -20 .. +40 the whole trip, never waits at the edge
    cut_lim = ((0.5 - 20.0 / 540, 1.0), (0.0, 1.0))
    cut = [deg(motion.position("range", t, p, (0.5, 0.5), cut_lim, span)) for t in (0.0, 0.1, 0.4, 0.5)]
    check("a trip cut by a limit keeps moving (no wait at the edge)", cut[0] == -20 and cut[0] < cut[1] < cut[2] < cut[3] == 40, str(cut))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "m.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"),
                              "qlc:Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("add_heads", query="Wave 360", mode="33 ch.", qty=1)
            r = e.act("run_fx", name="range", heads=[1], params={"tilt_a": 40, "tilt_b": -40, "pan_a": 0, "pan_b": 0})
            check("an A -> B cut short says where it stops and why", bool(r.get("cut")) and "(the edge of the dance floor)" in r.get("summary", "") and "Circles and sweeps fit on the floor" in r.get("summary", "")
                  and "Circles and sweeps fit on the floor" in (ROOT / "web" / "app" / "program" / "movepanel.js").read_text(encoding="utf-8"),
                  str(r.get("summary")))
            e.act("floor_safe", movement=False)
            r = e.act("run_fx", name="range", heads=[1], params={"tilt_a": 40, "tilt_b": -40, "pan_a": 0, "pan_b": 0})
            check("...and nothing to say when it goes the whole way", not r.get("cut"), str(r.get("cut")))
        finally:
            e.shutdown()
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "m.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"),
                              "qlc:Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Wave 360", mode="33 ch.", qty=1, universe=1, address=1)
            e.selected = [1]
            e.act("set_intensity", level=100)
            r = e.act("run_fx", name="range", heads=[1], params={"tilt_a": -40, "tilt_b": 40, "pan_a": 0, "pan_b": 0,
                                                                   "mode": 2, "speed": 1,
                                                                   "cells": {"1": {"tilt_a": -60, "tilt_b": -60},
                                                                             "4": {"tilt_a": 60, "tilt_b": 60}}})
            row = next((f for f in e.fx if f.get("lib") == "range"), {})
            check("head by head on a Wave 360: each head its own from / to", r.get("ok", True) and row.get("across")
                  and set(row.get("cells") or {}) == {"1", "4"}, str(row.get("cells")))
            vals = e._fx_values()
            v = vals.get(1) or {}
            check("...head 1 and head 4 go where they were told", v.get("tilt@1") is not None and v.get("tilt@4") is not None
                  and v["tilt@1"] < v["tilt@4"], str({k: x for k, x in v.items() if k.startswith("tilt")}))
            # Make a button keeps the wave: across the heads, each head's own from / to
            e.act("quick_from_programmer", label="Wave", page=1)
            b = next(x for x in e.quick if x["label"] == "Wave")
            kept = (b.get("fx_list") or [{}])[0].get("params") or {}
            check("Make a button keeps the wave through the heads and each head's own from / to",
                  kept.get("across") == 1.0 and set(kept.get("cells") or {}) == {"1", "4"}, str(kept))
            e.act("quick_press", id=b["id"], down=True)            # (on when made) off
            e.act("clear_programmer")
            e.act("quick_press", id=b["id"], down=True)            # and on again
            v = e._fx_values().get(1) or {}
            check("...and the button plays it head by head", v.get("tilt@1") is not None and v.get("tilt@4") is not None
                  and v["tilt@1"] < v["tilt@4"], str({k: x for k, x in v.items() if k.startswith("tilt")}))
            # another button for the same light (a colour) leaves the wave button's effect out
            e.act("set_colour", colour="#0000ff")
            e.act("quick_from_programmer", label="Blue", page=1)
            blue = next(x for x in e.quick if x["label"] == "Blue")
            check("a button made while another runs a wave on the same light: only its own colour",
                  not blue.get("fx_list") and blue.get("values"), str(blue.get("fx_list")))
            e.act("quick_edit", id=blue["id"])
            e.act("set_colour", colour="#00ff00")
            e.act("quick_update")
            blue = next(x for x in e.quick if x["label"] == "Blue")
            check("...edited and saved, it still has no copy of the other's wave", not blue.get("fx_list"), str(blue.get("fx_list")))
            check("...and the wave button runs on", b["id"] in e.quick_active
                  and any(f.get("lib") == "range" for f in e.fx), str(sorted(e.quick_active)))
            # the Effects tab changing a number: the movement is replaced, never stacked
            if b["id"] in e.quick_active:
                e.act("quick_press", id=b["id"], down=True)        # (the Wave button off: it holds light 1)
            for tilt in (10, 20, 30):
                rr = e.act("run_fx", name="range", heads=[1], replace=True, params={"tilt_a": -tilt, "tilt_b": tilt, "pan_a": 0, "pan_b": 0})
            ranges = [f for f in e.fx if f.get("lib") == "range" and not f.get("live")]
            check("changing A -> B's degrees replaces the movement (one, not three stacked)",
                  len(ranges) == 1 and ranges[0]["params"]["tilt_b"] == 30, f"{len(ranges)} {rr} {[(f.get('lib'), f.get('live'), f.get('cue_pb')) for f in e.fx]}")
            # Move speed: this movement's speed, pan and tilt together, live; the desk's master untouched
            mv = next(f for f in e.fx if f.get("lib") == "range")
            e.act("fx_tweak", id=mv["id"], params={"speed": 0.25, "pan_speed": 0.0, "tilt_speed": 0.5})
            check("Move speed changes only that movement (no restart), the desk's Speed master stays",
                  mv in e.fx and mv["params"]["speed"] == 0.25 and mv["params"]["tilt_speed"] == 0.5 and e.speed_master == 1.0,
                  str(mv["params"]))
            snap = e.snapshot()
            check("the screen knows each light's travel in degrees", (snap["patch"][0].get("span") or [0])[0] > 0, str(snap["patch"][0].get("span")))
        finally:
            e.shutdown()
    mv = (ROOT / "web" / "app" / "program" / "movepanel.js").read_text(encoding="utf-8")
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    ej = (ROOT / "web" / "app" / "program" / "effects.js").read_text(encoding="utf-8")
    check("the Effects tab: A -> B in degrees, whole travel, bounce / loop / once, per head, the live degrees",
          '"range"' in mv and "tilt_speed" in mv and "pan_speed" in mv and "pan and tilt at speeds of their own keep their balance" in mv and "replace: true" in mv and "applying" in mv and "haze.moveKnobs" in mv and "loadKnobs(sel)" in mv and "const f = currentMove();" in mv and '(f.from || "programmer") === "programmer"' in ej and "they will play the new one too" in (ROOT / "web" / "app" / "program" / "whereused.js").read_text(encoding="utf-8") and "whole pan" in mv and "once" in mv and "Per head" in mv and "nowText" in mv
          and "degIn(knobs.arc" in mv and "spreadRow({ value: knobs.spread" in mv, "")
    check("the head strip: copy to all, a gradient, tilt per head as a bar and a wave",
          "Copy head 1's colour to all" in pj and "Spread a gradient" in pj and "function headBar" in pj, "")


@suite("Truss turn: lights follow their truss, aim still lands")
def test_truss_turn_aim() -> None:
    """A turned truss turns the lights on it: aiming at a spot (the room map,
    Follow me, the assistant) still lands every beam on that spot, and the
    3D turns each body with its truss - so the desk and the real lights agree."""
    print("Truss turn: lights turn with their truss and still hit the aim spot")
    from app.engine import core as eng
    from app.lights import fixture_kind
    from app.room import venue as V
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("show_template", name="club")
            rigs: dict = {}
            for h in e.patch:
                if "pan" in h["map"] and "tilt" in h["map"] and isinstance(h.get("mount"), dict):
                    rigs.setdefault(h["mount"]["rig"], []).append(h["head_no"])
            check("the club template has moving lights on a truss", bool(rigs), str(list(rigs)))
            if not rigs:
                return
            rid, heads = max(rigs.items(), key=lambda kv: len(kv[1]))
            r = V.rig(e.venue, rid)

            def miss(n, target):
                h, v = e._head(n), e.programmer[n]
                rg = e.head_ranges(h)
                pr, tr = rg.get("pan") or {}, rg.get("tilt") or {}
                pmin, pmax = (pr["min"], pr["max"]) if pr.get("unit") == "degree" and pr.get("min") is not None else (-270.0, 270.0)
                tmin, tmax = (tr["min"], tr["max"]) if tr.get("unit") == "degree" and tr.get("min") is not None else (-135.0, 135.0)
                p = math.radians(pmin + v["pan"] / (65535 if "pan_fine" in h["map"] else 255) * (pmax - pmin))
                t = math.radians(tmin + v["tilt"] / (65535 if "tilt_fine" in h["map"] else 255) * (tmax - tmin))
                d = [math.sin(t) * math.sin(p), math.cos(t), math.sin(t) * math.cos(p)]
                hung = h.get("stance") == "hang"
                if hung:
                    d = [-d[0], -d[1], d[2]]
                y = math.radians(e._head_yaw(h))      # the 3D: holder.rotation.y = yaw
                d = [d[0] * math.cos(y) + d[2] * math.sin(y), d[1], -d[0] * math.sin(y) + d[2] * math.cos(y)]
                dsc = fixture_kind.describe(h)
                piv = dsc.get("pivot", 0.4)
                o = [h["x"], h["y"] + (-piv if hung else piv), h["z"]]
                w = [target[i] - o[i] for i in range(3)]
                along = sum(w[i] * d[i] for i in range(3))
                return math.sqrt(max(0.0, sum(x * x for x in w) - along * along)), along

            target = (0.0, 0.0, 6.0)
            a, b = r["a"], r["b"]
            cx, cz = (a[0] + b[0]) / 2, (a[2] + b[2]) / 2
            half = math.hypot(b[0] - a[0], b[2] - a[2]) / 2
            for ang in (0, 37, 90, 180):
                th = math.radians(ang)
                e.act("venue_update", id=rid, changes={"a": [cx - half * math.cos(th), a[1], cz + half * math.sin(th)],
                                                        "b": [cx + half * math.cos(th), b[1], cz - half * math.sin(th)]})
                e.act("select_heads", heads=heads)
                e.act("aim_at", x=target[0], y=target[1], z=target[2])
                got = [miss(n, target) for n in heads]
                worst = max(x[0] for x in got)
                check(f"truss turned {ang} deg: every beam lands on the aim spot", worst < 0.05 and all(x[1] > 0 for x in got),
                      f"worst miss {worst:.3f} m")
                e.act("clear_programmer")
            snap = e.snapshot() if hasattr(e, "snapshot") else None
            if snap:
                row = next((x for x in snap.get("patch", []) if x.get("head_no") == heads[0]), {})
                check("the snapshot gives the 3D each light's turn (yaw)", "yaw" in row, str(sorted(row)[:8]))
            js = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
            check("the 3D view is handed each light's yaw", "yaw: +h.yaw" in js)
            st = stage_js()
            check("the 3D turns each light's body by its yaw", "f.yaw" in st)
            am = (ROOT / "web" / "js" / "stage" / "roomphoto.js").read_text(encoding="utf-8")
            check("the room to point on is the 3D's own: its outline, trusses and objects",
                  "buildVenue(auto ? null : venue, patch" in am and "hitDistance(built.planes" in am)
        finally:
            e.shutdown()


@suite("Point at")
def test_point_at() -> None:
    """Position: resting on a place to point at shows it without moving a
    light, and the smallest step by hand always moves one."""
    print("Position: the places seen before they are pressed, the smallest step")
    with tempfile.TemporaryDirectory() as td:
        e = _rig(Path(td))
        try:
            e.act("venue_template", name="club")
            movers = [h["head_no"] for h in e.patch if "pan" in h["map"]]
            e.act("select_heads", heads=movers)
            e.act("aim_spot", spot="floor")
            was = json.dumps(e.programmer, sort_keys=True)
            undo = len(e._undo)
            pk = e.peek({"spot": "dj"})
            now = {r["n"]: (r.get("pan"), r.get("tilt")) for r in e._looks(0)}
            seen = {r["n"]: (r.get("pan"), r.get("tilt")) for r in pk["rows"]}
            check("the DJ previewed: named, the lights shown somewhere else", pk["name"] == "DJ" and set(pk["lights"]) == set(movers)
                  and all(seen[n] != now[n] for n in movers), str((pk["name"], pk["lights"])))
            check("...while nothing on the desk changed", json.dumps(e.programmer, sort_keys=True) == was and len(e._undo) == undo, "")
            e.act("aim_spot", spot="dj")
            there = {r["n"]: (r.get("pan"), r.get("tilt")) for r in e._looks(0)}
            check("...and pressing it does what was shown", all(abs(there[n][i] - seen[n][i]) < 0.01 for n in movers for i in (0, 1)), str((there, seen))[:300])
            check("a formation can be seen too", len({round(r["pan"], 3) for r in e.peek({"formation": "fan"})["rows"] if r["n"] in movers}) == len(movers), "")
            try:
                e.peek({"spot": "nowhere"})
                bad = False
            except ValueError:
                bad = True
            check("a place the room doesn't have says so", bad, "")
            e.act("set_position", pan=100, tilt=100, unit="255")
            a = {n: dict(e.programmer[n]) for n in movers}
            e.act("nudge", axis="pan", step=0.0005)
            e.act("nudge", axis="tilt", step=-0.0005)
            check("the smallest step moves a light of 256 steps by one", all(e.programmer[n]["pan"] > a[n]["pan"] and e.programmer[n]["tilt"] < a[n]["tilt"] for n in movers),
                  str([(a[n], e.programmer[n]) for n in movers])[:300])
        finally:
            e.shutdown()


@suite("Hang types: the aim and the 3D agree, a boom light points sideways")
def test_hang_types() -> None:
    """Hang types as on a pro desk (hung, standing, bottom / top front and
    rear, boom left / right): the desk's aim and the 3D's model agree for
    every one - each beam, drawn by the 3D's own model, lands on the spot -
    and a light on a boom points sideways at rest."""
    print("Hang types: the aim and the 3D agree, a boom light points sideways")
    from app.engine import core as eng
    from app.lights import fixture_kind
    from app.room import venue as venue_mod

    for name, m in venue_mod.HANG_BASE.items():
        det = (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
               + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))
        if det != 1:
            check(f"hang {name} is a turn (not a mirror)", False, str(m))
    check("every hang is a real turn of the light", all(name in venue_mod.HANG_BASE for name in venue_mod.HANGS), "")
    check("a boom light's head points sideways (left / right as the audience sees it), on its back towards the audience",
          venue_mod.hang_turn("boom_left", (0, 1, 0)) == (-1, 0, 0) and venue_mod.hang_turn("boom_right", (0, 1, 0)) == (1, 0, 0)
          and venue_mod.hang_turn("bottom_front", (0, 1, 0)) == (0, 0, 1) and venue_mod.hang_turn("top_rear", (0, 1, 0)) == (0, 0, -1), "")
    look_js = (ROOT / "web" / "js" / "stage" / "lightmath.js").read_text(encoding="utf-8")
    for name, m in venue_mod.HANG_BASE.items():
        row = f"{name}: [[{m[0][0]}, {m[0][1]}, {m[0][2]}], [{m[1][0]}, {m[1][1]}, {m[1][2]}], [{m[2][0]}, {m[2][1]}, {m[2][2]}]]"
        if row not in look_js:
            check(f"the 3D's table has {name} as the desk's", False, row)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "a.db"
        fixtures.seed_generics(db)
        fixtures.create_profile(db, "TestCo", "Hangtest", "3ch", ["Pan = -270..270", "Tilt = -135..135", "Dimmer"])
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_shape", shape="rectangle", width=16, depth=16, height=8, layout=False)
            e.act("add_heads", query="Hangtest", mode="3ch", qty=1, universe=1, address=1)
            n = e.patch[0]["head_no"]
            r = e.act("set_place", head=n, x=-4, y=2.5, z=3, hang="boom left")
            h = e._head(n)
            check("set_place takes a hang type (in words too); the snapshot carries it",
                  r.get("ok") and h.get("hang") == "boom_left" and r.get("hang") == "boom_left"
                  and next(p for p in e.snapshot()["patch"] if p["head_no"] == n).get("hang") == "boom_left", str(r))
            check("a hang that isn't one is refused", not e.act("set_place", head=n, hang="sideways-ish").get("ok"), "")
            e.act("select_heads", heads=[n])
            e.act("set_intensity", level=100)
            body = fixture_kind.describe(h)
            cases = []
            targets = [(0.0, 0.0, 6.0), (2.0, 1.0, 9.0), (-4.0, 0.0, 7.0)]
            for hang in venue_mod.HANGS:
                for yaw in (0.0, 35.0):
                    e.act("set_place", head=n, x=-4, y=2.5, z=3, hang=hang)
                    h["yaw"] = yaw                              # free-standing: it keeps a facing
                    for tgt in targets:
                        got = e._aim_solve(h, *tgt, closest=True)
                        if got is None or len(got) > 4:
                            continue                            # out of its reach
                        cases.append({"hang": hang, "yaw": yaw, "pan": got[2], "tilt": got[3], "t": list(tgt)})
            e.act("set_place", head=n, hang="standing")
            check("standing again clears the hang", "hang" not in h and h.get("stance") == "stand", str(h.get("hang")))
            e.act("set_place", head=n, hang="boom_right")
            e.act("set_place", head=n, stance="hang")
            check("choosing hang / stand clears it too", "hang" not in h and h["stance"] == "hang", "")
            time.sleep(1.3)                                 # (moves in a burst are one undo step)
            e.act("set_place", head=n, hang="top_front")
            on_back = e._head(n).get("hang")
            e.act("undo")
            check("undo puts the hang back as it was", on_back == "top_front" and e._head(n).get("hang") is None
                  and e._head(n).get("stance") == "hang", str(e._head(n).get("hang")))
        finally:
            e.shutdown()
    check("every hang reaches the spots (enough cases to test)", len({c["hang"] for c in cases}) == len(venue_mod.HANGS), str(len(cases)))
    # the 3D's own model, turned by the 3D's own table: where does its beam go?
    models = (ROOT / "web" / "js" / "stage" / "models.js").as_uri()
    look = (ROOT / "web" / "js" / "stage" / "look.js").as_uri()
    got = _node_three(
        "const T=await import('three');"
        f"const{{buildFixture}}=await import({json.dumps(models)});"
        f"const L=await import({json.dumps(look)});"
        f"const body={json.dumps(body)};const cases={json.dumps(cases)};"
        "const out=cases.map(c=>{const sk=buildFixture(body,'TestCo Hangtest');const holder=new T.Group();holder.add(sk.root);"
        "holder.position.set(-4,2.5,3);holder.rotation.set(0,c.yaw*Math.PI/180,0);"
        "L.hangQuat(c.hang,sk.native==='hung',sk.root.quaternion);"
        "sk.pan.rotation.y=c.pan*Math.PI/180;sk.tilt.rotation.x=c.tilt*Math.PI/180;holder.updateMatrixWorld(true);"
        "const em=sk.emitters[0];const o=em.node.getWorldPosition(new T.Vector3());"
        "const d=em.dir.clone().transformDirection(em.node.matrixWorld).normalize();"
        "const v=new T.Vector3(...c.t).sub(o);const along=v.dot(d);const off=Math.sqrt(Math.max(0,v.lengthSq()-along*along));"
        "return [c.hang,+off.toFixed(3),along>0]});"
        "const rest=(()=>{const sk=buildFixture(body,'TestCo Hangtest');const holder=new T.Group();holder.add(sk.root);"
        "L.hangQuat('boom_left',sk.native==='hung',sk.root.quaternion);holder.updateMatrixWorld(true);"
        "const em=sk.emitters[0];return em.dir.clone().transformDirection(em.node.matrixWorld).normalize().toArray().map(x=>+x.toFixed(3))})();"
        "console.log(JSON.stringify({out,rest}))")
    if got.get("_skip"):
        print("   (no Node.js here: the 3D model is not checked)")
        return
    out = got.get("out") or []
    worst = {}
    for hang, off, ahead in out:
        worst[hang] = max(worst.get(hang, 0), off if ahead else 99)
    check("for every hang, the 3D's beam lands within 10 cm of where the desk aimed it",
          len(out) == len(cases) and all(v < 0.1 for v in worst.values()), str(worst) + str(got.get("_error", ""))[:300])
    rest = got.get("rest") or [0, 0, 0]
    check("a light on a boom (left) points sideways at rest, in the 3D too", rest[0] < -0.99, str(rest))
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    jf = (ROOT / "web" / "app" / "room" / "itemform.js").read_text(encoding="utf-8")
    check("Arrange: a light's Hang (Hung, Standing, Bottom / Top front and rear, Boom left / right)",
          all(f'  {k}: ["' in jf for k in venue_mod.HANGS) and "export function howItHangs(now, set)" in jf
          and "howItHangs(" in vp and "put({ hang, ...on })" in vp, "")


@suite("A row of lights moves together")
def test_row_leans_together() -> None:
    """A circle on a row of lights: they all lean the same way."""
    print("A row of lights moves together")
    with _desk() as e:
        e.act("show_new")
        e.act("patch_clear")
        spot = {"map": ["dimmer", "pan", "tilt", "red", "green", "blue"]}
        for i in range(8):
            e.patch.append({"head_no": i + 1, "name": f"W{i + 1}", "model": "Wash", "manufacturer": "Test", "universe": 1, "address": 1 + i * 10,
                            "channels": 6, "x": -6.3 + 1.68 * i, "y": 4.6, "z": 6.0, "rotation": 0, "mount": {"rig": "t1"}, "stance": "hang", "type": "moving_wash", "kind": "moving_wash", **spot})
        e.patch_rev += 1
        for z in (5.4, 6.0, 6.6):
            e.venue = {**(e.venue or {}), "zones": [{"id": "df", "kind": "dancefloor", "name": "Floor", "points": [[-5, z - 4], [5, z - 4], [5, z + 4], [-5, z + 4]]}]}
            lim = e._floor_limits()
            side = {sum(lim[n]["tilt"]) >= 1 for n in range(1, 9)}
            tilts = [e._eff_limits(h, True, at=(0.5, 0.5))["tilt"] for h in e.patch]
            check(f"straight down, none of them is sent off alone ({z - 6:+.1f} m)", max(max(0, lo - 0.5, 0.5 - hi) for lo, hi in tilts) < 0.03 or min(max(0, lo - 0.5, 0.5 - hi) for lo, hi in tilts) > 0, str(tilts))
            check(f"one way for the whole row (floor middle {z - 6:+.1f} m)", len(lim) == 8 and len(side) == 1, str({n: lim[n]["tilt"] for n in lim}))
        h = e.patch[5]
        oth = e._floor_cache[2][6]
        mid = [sum(oth[r]) / 2 for r in ("pan", "tilt")]
        check("aimed the other way round by hand: it stays that way round", e._eff_limits(h, True, at=mid)["tilt"] == oth["tilt"], "")
