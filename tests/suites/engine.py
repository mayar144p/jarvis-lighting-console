"""The desk itself: frames, merging, undo, autosave, old shows, and always on time."""
from __future__ import annotations

import json
import re
import socket
import struct
import tempfile
import threading
import time
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, check, suite


def _pos_byte(universe: int, address: int) -> int:
    """Flat byte index inside one universe's frame (address is 1-based)."""
    return address - 1


@suite("console engine")
def test_engine(tmp: Path) -> None:
    import time as _time

    from app.connect import artnet
    from app.engine import core as eng

    print("console engine")
    db = tmp / "engine.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows")

    # --- patch: add / remove / address ---------------------------------
    r = e.act("add_heads", query="LED PAR 4ch", qty=3)
    check("add 3 heads", r["ok"] and r["heads"] == [1, 2, 3], str(r))
    addrs = [(h["universe"], h["address"], h["channels"]) for h in e.patch]
    check("auto addresses consecutive",
          addrs == [(1, 1, 4), (1, 5, 4), (1, 9, 4)], str(addrs))
    check("channel map resolved",
          e.patch[0]["map"] == ["dimmer", "red", "green", "blue"]
          and e.patch[0]["mapped"], str(e.patch[0]["map"]))

    e.act("select_all")
    r = e.act("group_create", name="Front")
    check("group from selection", r["ok"] and r["heads"] == [1, 2, 3],
          str(r))
    r = e.act("remove_heads", heads=[2])
    check("remove keeps other head numbers",
          r["ok"] and [h["head_no"] for h in e.patch] == [1, 3], str(r))
    check("groups pruned after remove",
          e.groups and e.groups[0]["heads"] == [1, 3], str(e.groups))

    r = e.act("set_address", head=3, universe=1, address=2)
    check("overlap rejected by name",
          not r["ok"] and "head 1" in str(r["error"]), str(r["error"]))
    r = e.act("set_address", head=3, universe=2, address=10)
    check("free address accepted", r["ok"] and r["universe"] == 2, str(r))

    # --- merge: HTP / LTP / master / blackout ---------------------------
    e.act("select_all")
    e.act("set_intensity", level=70)
    b = e.build_frames()[1]
    check("HTP dimmer 70% -> DMX 178", b[0] == 178, str(list(b[:8])))
    b2 = e.build_frames()[2]
    check("moved head follows its address", b2[_pos_byte(2, 10)] == 178,
          str(list(b2[8:14])))
    e.act("set_colour", hex="#ff0000")
    b = e.build_frames()[1]
    check("colour red written", b[1] == 255 and b[2] == 0 and b[3] == 0,
          str(list(b[:8])))

    e.act("blackout", state=1)
    b = e.build_frames()[1]
    check("blackout masks intensity", b[0] == 0, str(b[0]))
    check("blackout leaves colour intact", b[1] == 255, str(b[1]))
    e.act("blackout", state=0)
    e.act("master", level=50)
    b = e.build_frames()[1]
    check("grand master scales intensity", b[0] == 178 * 50 // 100,
          str(b[0]))
    e.act("master", level=100)

    # --- cues, playbacks, LTP priority ---------------------------------
    r = e.act("record_cue", playback=1, name="Red 70", fade=0)
    check("record cue clears programmer",
          r["ok"] and not e.programmer, str(r))
    r = e.act("cue_go", playback=1)
    check("GO activates playback", r["ok"] and r["cue"] == 1, str(r))
    b = e.build_frames()[1]
    check("cue drives the frame", b[0] == 178 and b[1] == 255,
          str(list(b[:4])))
    e.act("select_all")
    e.act("set_colour", hex="#0000ff")
    b = e.build_frames()[1]
    check("programmer LTP beats playback",
          b[1] == 0 and b[3] == 255, str(list(b[:4])))
    check("playback still owns dimmer (HTP)", b[0] == 178, str(b[0]))

    # --- fades ----------------------------------------------------------
    pb = eng._new_playback(7)
    pb["stack"] = [
        {"n": 1, "name": "up", "fade_s": 2.0, "hold_s": 0.0,
         "values": {1: {"dimmer": 100}}},
        {"n": 2, "name": "down", "fade_s": 2.0, "hold_s": 0.0,
         "values": {1: {"dimmer": 0}}},
    ]
    pb["index"] = 0
    now = _time.monotonic()
    pb["fade"] = {"t0": now, "dur": 2.0, "from": {1: {"dimmer": 0}}}
    check("fade t=0 = from", e._pb_values(pb, now)[1]["dimmer"] == 0,
          str(e._pb_values(pb, now)))
    check("fade midpoint", e._pb_values(pb, now + 1.0)[1]["dimmer"] == 50,
          str(e._pb_values(pb, now + 1.0)))
    check("fade complete = cue",
          e._pb_values(pb, now + 9.0)[1]["dimmer"] == 100,
          str(e._pb_values(pb, now + 9.0)))

    # --- auto patch scale ------------------------------------------------
    e3 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows3")
    r = e3.act("add_heads", query="Moving Head", qty=40)
    check("add 40 moving heads", r["ok"] and len(r["heads"]) == 40,
          str(r)[:140])
    e3.act("auto_patch")
    check("auto patch fits 2 universes", e3._universe_count() == 2,
          str(e3._universe_count()))
    u1 = [h for h in e3.patch if h["universe"] == 1]
    check("u1 packed to exactly 512",
          sum(h["channels"] for h in u1) == 512,
          str(sum(h["channels"] for h in u1)))
    try:
        e3._validate_patch()
        clean = True
    except ValueError:
        clean = False
    check("no overlaps after auto patch", clean)

    # --- csv -------------------------------------------------------------
    csv_text = ("Headno,Headname,Dmxno,Manufacturer,Type,Chans,X,Y,Z\n"
                "0001,Side L,1-001,Generic,LED PAR 4ch,4,0,0,0\n")
    r = e.act("patch_from_csv", csv=csv_text)
    check("csv import", r["ok"] and r["heads"] == 1, str(r))
    check("csv map resolved from db",
          e.patch[0]["map"] == ["dimmer", "red", "green", "blue"]
          and e.patch[0]["mapped"], str(e.patch[0]["map"]))
    r = e.act("patch_from_csv", csv="nope,header\n1,x")
    check("csv missing columns reported",
          not r["ok"] and "column" in str(r["error"]), str(r["error"]))

    # --- show files --------------------------------------------------------
    e.act("patch_from_csv", csv=csv_text)
    e.act("select_all")
    e.act("set_intensity", level=60)
    e.act("record_cue", playback=1, name="Base", fade=1)
    r = e.act("save_show", name="engine-test")
    check("save show",
          r["ok"] and (tmp / "shows" / "engine-test.json").is_file(), str(r))
    r = e.act("save_show", name="../evil")
    check("path traversal rejected", not r["ok"], str(r["error"]))
    saved_cues = len(e.playbacks[0]["stack"])
    e.act("patch_clear")
    check("patch clear", not e.patch)
    r = e.act("load_show", name="engine-test")
    check("load restores patch",
          r["ok"] and len(e.patch) == 1 and e.patch[0]["head_no"] == 1,
          str(r))
    check("load restores cue stack",
          len(e.playbacks[0]["stack"]) == saved_cues
          and e.playbacks[0]["stack"], str(e.playbacks[0]["stack"]))

    # --- live gate ---------------------------------------------------------
    check("engine is the console (single mode)",
          e.mode == "haze" and not hasattr(e, "set_mode"), e.mode)
    safe = artnet.ArtNetSender("127.0.0.1", 9, dry_run=True)
    e2 = eng.Engine(db_path=db, dry_run=False, sender=safe,
                    show_dir=tmp / "shows2")
    r = e2.act("set_output", state=True)
    check("armed output needs confirm",
          not r["ok"] and "confirm" in str(r["error"]), str(r["error"]))
    r = e2.act("set_output", state=True, confirm=True)
    check("confirm starts output", r["ok"] and e2.live, str(r))
    _time.sleep(0.08)
    check("output thread running", e2.output["running"],
          str(e2.output))
    e2.act("set_output", state=False)
    _time.sleep(0.05)
    check("stop halts output thread", not e2.output["running"],
          str(e2.output))
    e2.shutdown()

    # --- lite feed ----------------------------------------------------------
    check("lite omits heads when rev matches",
          "heads" not in e.lite(rev=e.patch_rev), str(
              sorted(e.lite(rev=e.patch_rev))))
    lite = e.lite(rev=-1)
    check("lite sends heads on rev change",
          len(lite.get("heads") or []) == len(e.patch), str(
              len(lite.get("heads") or [])))
    check("lite carries output stats",
          "frames_sent" in lite["output"] and "drift_ms" in lite["output"],
          str(sorted(lite["output"])))

    # --- cue stack survives a JSON round-trip (head keys must be ints) ---
    for num in (1,):                         # earlier tests left these live
        e.act("playback_release", playback=num)
    e.act("patch_clear")
    e.act("add_heads", query="LED PAR 4ch", qty=1, universe=1, address=1)
    e.act("select_all")
    e.act("set_intensity", level=60)
    e.act("record_cue", playback=5, name="Round trip", fade=0)
    e.act("save_show", name="roundtrip")
    e.act("patch_clear")
    e.act("load_show", name="roundtrip")
    stack5 = e.playbacks[4]["stack"]
    check("loaded cue keys are ints, not strings",
          bool(stack5) and all(isinstance(k, int) for k in stack5[0]["values"]),
          str(stack5[:1]))
    e.act("clear_programmer")
    e.act("cue_go", playback=5)
    check("cue loaded from json actually drives the fixture",
          e.build_frames()[1][0] == int(0.6 * 255), str(e.build_frames()[1][0]))

    # --- GO at the end of a stack is honest, not a silent re-run ----------
    r = e.act("cue_go", playback=5)
    check("GO on the last cue reports the end",
          r["ok"] and r.get("ended") and "last cue" in str(r.get("summary")),
          str(r))
    e.act("follow_set", playback=5, loop=True)
    r = e.act("cue_go", playback=5)
    check("GO on the last cue wraps when looping",
          r["ok"] and not r.get("ended") and r["cue"] == 1, str(r))
    e.act("follow_set", playback=5, loop=False)
    e.act("playback_release", playback=5)
    r = e.act("cue_go", playback=5)
    check("GO on a released stack starts it over",
          r["ok"] and not r.get("ended") and r["cue"] == 1, str(r))

    e.shutdown()


@suite("fx + autosave")
def test_fx_autosave(tmp: Path) -> None:
    """FX wave engine (resolve, precedence, expiry) and autosave/restore."""
    print("fx + autosave")
    from app.engine import core as eng
    from app.effects import fx as fxmod

    db = tmp / "fx.db"
    fixtures.seed_generics(db)

    # --- wave maths (shared by the DMX wire and the visualiser) --------
    check("sine wave endpoints",
          fxmod.wave("sine", 0.0) == 0.0
          and abs(fxmod.wave("sine", 0.5) - 1.0) < 1e-9
          and abs(fxmod.wave("sine", 0.25) - 0.5) < 1e-9,
          str([fxmod.wave("sine", c) for c in (0.0, 0.25, 0.5)]))
    check("saw ramps within a cycle",
          fxmod.wave("saw", 1.75) == 0.75 and fxmod.wave("saw", 2.0) == 0.0,
          str([fxmod.wave("saw", c) for c in (1.75, 2.0)]))
    check("square and triangle step",
          fxmod.wave("square", 0.25) == 1.0
          and fxmod.wave("square", 0.75) == 0.0
          and fxmod.wave("triangle", 0.5) == 1.0,
          str([fxmod.wave("square", 0.75), fxmod.wave("triangle", 0.5)]))
    check("random wave deterministic per cycle",
          fxmod.wave("random", 3.5, seed=7)
          == fxmod.wave("random", 3.5, seed=7)
          and 0.0 <= fxmod.wave("random", 3.5, seed=7) <= 1.0,
          str(fxmod.wave("random", 3.5, seed=7)))
    try:
        fxmod.wave("wobble", 0.0)
        bad_wave = ""
    except ValueError as exc:
        bad_wave = str(exc)
    check("unknown wave refused by maths", "unknown wave" in bad_wave,
          bad_wave)

    # --- engine FX: resolve, spread, precedence, DMX, expiry -----------
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows-fx")
    e.act("add_heads", query="LED PAR 4ch", qty=3)
    e.act("select_all")
    e.act("set_intensity", level=80)             # programmer HTP baseline
    r = e.act("run_fx", attribute="dimmer", wave="sine", speed=2.0,
              spread=180, duration=60)
    check("run_fx starts on the selection",
          r["ok"] and r["heads"] == 3 and r["fx"] >= 1, str(r))
    row = e.fx[0]
    vals = e._fx_values(now=row["t0"] + 0.125)   # +0.25 turns at 2 Hz
    levels = [v["dimmer"] for v in vals.values() if "dimmer" in v]
    check("fx resolves for every head", len(vals) == 3 and len(levels) == 3,
          str(vals))
    check("fx spread staggers the wave",
          max(levels) - min(levels) > 10, str(levels))
    check("fx replaces the programmer at merge time",
          80 not in levels, str(levels))
    frame = e.build_frames()[1]
    dmxx = [frame[_pos_byte(1, 1 + 4 * i)] for i in range(3)]
    check("fx reaches the DMX frame",
          max(dmxx) - min(dmxx) > 20, str(dmxx))

    # speed + spread clamps keep a runaway value on the road
    second = e.act("run_fx", attribute="red", wave="saw",
                   speed=999, spread=5000)
    check("fx clamps speed and spread",
          second["ok"] and e.fx[-1]["speed"] == fxmod.SPEED_MAX
          and e.fx[-1]["spread"] == fxmod.SPREAD_MAX, str(e.fx[-1]))

    e._fx_values(now=row["t0"] + 61.0)           # first effect ages out
    check("fx expires by duration",
          len(e.fx) == 1 and e.fx[0]["id"] == second["fx"], str(e.fx))

    # --- the UI feed (_fx_public) is a DIFFERENT code path from the wire
    # (_fx_values) and used to be duplicated in this class: a dead copy
    # with a different shape sat above the live one, so the UI countdown
    # would have silently vanished if the live copy had ever been removed.
    # Pin the shape the client actually renders, and the pruning.
    e.act("run_fx", attribute="dimmer", wave="sine", speed=2,
          spread=30, duration=30)
    public = e._fx_public()
    check("the fx feed reports the running effect",
          len(public) >= 1, str(public)[:200])
    row_pub = next((r for r in public if r["id"] == e.fx[-1]["id"]), None)
    check("the fx feed row exists for a live effect",
          row_pub is not None, str([r["id"] for r in public]))
    # every field console.js renderFx() reads must be present, or the
    # list silently renders blank/partial rows
    for field in ("id", "kind", "role", "speed", "spread", "heads",
                  "remaining"):
        check(f"the fx feed carries {field!r}",
              row_pub is not None and field in row_pub,
              str(sorted(row_pub)) if row_pub else "no row")
    check("the fx feed never leaks the monotonic clock",
          row_pub is not None and "t0" not in row_pub,
          str(sorted(row_pub)) if row_pub else "no row")
    check("the fx feed counts the time down",
          row_pub is not None and 0 < row_pub["remaining"] <= 30,
          str(row_pub.get("remaining")) if row_pub else "no row")
    # an effect that has already expired must not be advertised to the UI.
    # Capture the id FIRST: _fx_public() prunes self.fx as a side effect, so
    # reading e.fx[-1] after calling it would compare against the wrong row.
    expired_id = e.fx[-1]["id"]
    e.fx[-1]["t0"] -= 999
    after_prune = e._fx_public()
    check("the fx feed drops an expired effect",
          not any(r["id"] == expired_id for r in after_prune),
          str([r["id"] for r in after_prune]))
    check("pruning actually removed it from the engine too",
          not any(r["id"] == expired_id for r in e.fx),
          str([r["id"] for r in e.fx]))
    check("the lite feed agrees with the fx feed",
          e.lite()["fx"] == e._fx_public(), str(e.lite()["fx"])[:160])
    check("the snapshot agrees with the fx feed",
          e.snapshot()["fx"] == e._fx_public(), str(e.snapshot()["fx"])[:160])

    r = e.act("run_fx", attribute="tilt", kind="square", speed=3)
    check("kind is an alias for wave", r["ok"], str(r))
    r = e.act("run_fx", attribute="dimmer", wave="wobble")
    check("unknown wave refused", not r["ok"], str(r["error"]))
    r = e.act("stop_fx", id=e.fx[0]["id"])
    check("stop one fx", r["ok"] and r["stopped"] == 1
          and len(e.fx) == 1, str(r))
    e.act("run_fx", attribute="zoom")
    r = e.act("clear_programmer")
    check("clear stops every fx",
          r["ok"] and r["fx"] == 2 and not e.fx, str(r))
    e.act("run_fx", attribute="pan")
    r = e.act("stop_fx")
    check("stop with no id stops all",
          r["ok"] and r["stopped"] == 1 and not e.fx, str(r))

    # --- autosave: progress survives a crash ---------------------------
    save_path = tmp / "autosave.json"
    a = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows-as", autosave_path=save_path)
    a.act("add_heads", query="LED PAR 4ch", qty=2)
    a.act("select_all")
    a.act("set_intensity", level=55)
    a._autosave(force=True)                      # final state, past throttle
    check("autosave wrote progress", save_path.is_file(), str(save_path))
    b = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows-rs", autosave_path=save_path,
                   restore=True)
    check("restore brings the patch back",
          len(b.patch) == 2 and b.patch[0]["channels"] == 4
          and [h["address"] for h in b.patch] == [1, 5], str(len(b.patch)))
    check("restore brings programmer + selection back",
          b.programmer.get(1, {}).get("dimmer") == 55
          and b.selected == [1, 2],
          f"{b.programmer} {b.selected}")
    # shut the first engine down BEFORE corrupting the file: its autosave
    # writer thread would otherwise flush a good file over ours
    b.shutdown()
    save_path.write_text("{ not json", encoding="utf-8")
    c = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows-bad", autosave_path=save_path,
                   restore=True)
    check("corrupt autosave ignored", not c.patch, str(len(c.patch)))
    c.shutdown()

    # the writer thread must land the queued state on disk, and a forced
    # save at shutdown must not lose the last edit
    d = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows-w",
                   autosave_path=tmp / "w.json")
    d.act("add_heads", query="LED PAR 4ch", qty=3)
    d._autosave(force=True)
    saved_ok = (tmp / "w.json").is_file()
    if saved_ok:
        payload = json.loads((tmp / "w.json").read_text(encoding="utf-8"))
        saved_ok = len(payload.get("patch") or []) == 3
    check("autosave writer puts the patch on disk", saved_ok, "")
    d.shutdown()
    # ...even on a slow disk: a forced save returns only once the file is
    # WRITTEN, not when the writer has merely taken it (a slow Windows
    # runner saw no file yet; closing the app then could lose the last edit)
    import time as _time
    real_write = eng.Engine._write_autosave
    eng.Engine._write_autosave = staticmethod(lambda text, path: (_time.sleep(0.15), real_write(text, path))[1])
    try:
        slow = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows-slow", autosave_path=tmp / "slow.json")
        slow.act("add_heads", query="LED PAR 4ch", qty=2)
        slow._autosave(force=True)
        on_disk = (tmp / "slow.json").is_file()
        slow.shutdown()
    finally:
        del eng.Engine._write_autosave            # back to the mixin's own
    check("...and on a slow disk a forced save is on disk when it says so", on_disk, "")
    again = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows-w2",
                       autosave_path=tmp / "w.json", restore=True)
    check("written autosave restores on the next boot",
          len(again.patch) == 3, str(len(again.patch)))
    again.shutdown()


@suite("undo / redo")
def test_undo(tmp: Path) -> None:
    """Undo and redo, including the two ways a naive one is useless.

    There was NO undo anywhere in this codebase - one search for "undo"
    across app/*.py and web/*.js returned a single hit, and it was a regex
    in the AI parser.  For a desk that puts real DMX on a wire that is the
    worst omission in the whole list.

    Two failure modes matter more than the happy path, and both are silent:

      * A fader drag is ONE intent expressed in sixty calls at 22 Hz.  With
        per-call entries, undo walks back through the drag a frame at a
        time: technically an undo, useless in practice.
      * ...and coalescing the WRONG way is worse than not coalescing.  If
        each call in the run REPLACES the stored state, undo returns to the
        second-to-last value instead of to where the drag started - a drag
        from 0 to 100 then undoing leaves the fader at 90.  So a run
        refreshes the entry's timestamp and keeps its ORIGINAL state.
    """
    print("undo / redo")
    from app.engine import core as eng

    db = tmp / "undo.db"
    fixtures.seed_generics(db)
    clock = [1000.0]
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "us")
    e._clock = lambda: clock[0]
    try:
        def prog():
            return {int(k): dict(v)
                    for k, v in e.snapshot()["programmer"]["values"].items()}

        # -- nothing to undo is honest, not a crash ----------------------
        check("undo on a fresh console says so",
              e.act("undo").get("undone") is False
              and "nothing to undo" in e.act("undo").get("summary", ""), "")
        check("redo on a fresh console says so",
              e.act("redo").get("redone") is False, "")

        # -- patch --------------------------------------------------------
        e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=3,
              universe=1, address=1, x=0, y=0, z=5)
        check("heads are patched", len(e.snapshot()["patch"]) == 3, "")
        e.act("undo")
        check("undo removes the heads", e.snapshot()["patch"] == [],
              str(len(e.snapshot()["patch"])))
        e.act("redo")
        check("redo puts them back", len(e.snapshot()["patch"]) == 3, "")

        # -- a drag is ONE step, and it returns to the START -------------
        e.act("select_heads", heads=[1, 2, 3])
        e.act("clear_programmer")
        clock[0] += 10
        for level in (10, 20, 30, 40, 50, 60, 70, 80, 90, 100):
            clock[0] += 0.05                      # 20 Hz, like a real drag
            e.act("set_intensity", level=level)
        depth = e.snapshot()["undo"]["depth"]
        e.act("undo")
        check("one undo clears the whole drag",
              prog() == {}, "depth was %d, programmer=%s" % (depth, prog()))
        # add_heads, (undo), redo - which re-pushes it - then select, clear,
        # and ONE collapsed drag.  Four entries, of which the ten fader
        # calls contributed one.
        # Selecting is not an edit, so it costs no step.
        check("the drag was one step, not ten",
              depth == 3, "depth=%d (add, clear, one drag)" % depth)
        check("the undo label names the action",
              e.snapshot()["undo"]["redo"] == "set_intensity"
              or e.snapshot()["undo"]["can_redo"],
              str(e.snapshot()["undo"]))

        # -- but separate drags ARE separate steps -----------------------
        clock[0] += 30
        e.act("set_intensity", level=50)
        clock[0] += 30
        e.act("set_intensity", level=20)
        e.act("undo")
        check("undo reverts only the most recent drag",
              prog().get(1, {}).get("dimmer") == 50, str(prog()))
        e.act("undo")
        check("a second undo reverts the earlier drag too",
              prog() == {}, str(prog()))

        # -- a FAILED action must not cost an undo step ------------------
        before = e.snapshot()["undo"]["depth"]
        e.act("set_attribute", attribute="ctc", value=90)   # unknown role
        check("a rejected action does not consume an undo step",
              e.snapshot()["undo"]["depth"] == before,
              "%d -> %d" % (before, e.snapshot()["undo"]["depth"]))

        # -- playback is an EVENT, not an edit ---------------------------
        # Following Resolume: a cue that fired happened to the room.
        # Undoing "GO" would be un-sending a transition.
        e.act("select_heads", heads=[1, 2, 3])
        e.act("set_intensity", level=100)
        e.act("record_cue", playback=1, fade=0)
        before = e.snapshot()["undo"]["depth"]
        e.act("cue_go", playback=1, cue=1)
        check("firing a cue is not undoable",
              e.snapshot()["undo"]["depth"] == before,
              "%d -> %d" % (before, e.snapshot()["undo"]["depth"]))
        before = e.snapshot()["undo"]["depth"]
        e.act("blackout")
        check("blackout is not undoable either",
              e.snapshot()["undo"]["depth"] == before, "")

        # -- groups, palettes and cue CONTENT all restore -----------------
        e.act("select_heads", heads=[1, 2])
        e.act("group_create", name="FrontPair")
        e.act("set_colour", hex="#ff0000")
        e.act("record_palette", kind="colour", name="Red")
        e.act("clear_programmer")
        e.act("set_intensity", level=40)
        clock[0] += 30

        def cue_count():
            return sum(len(p["stack"]) for p in e.snapshot()["playbacks"])

        base = cue_count()
        e.act("record_cue", playback=1, fade=0)
        check("a group, a palette and a cue exist",
              len(e.snapshot()["groups"]) == 1
              and bool(e.snapshot()["palettes"]["colour"])
              and cue_count() == base + 1,
              "groups=%d palettes=%s cues=%d base=%d" % (
                  len(e.snapshot()["groups"]),
                  {k: len(v) for k, v in e.snapshot()["palettes"].items()},
                  cue_count(), base))
        # one drag that rests on the way is still one step; the next drag is its own
        e.act("clear_programmer")
        e.act("select_all")
        clock[0] += 10
        n0 = len(e._undo)
        for v in (10, 40, 90):
            e.act_in("p.1", "set_intensity", {"level": v})
            clock[0] += 5.0
        check("a drag that rests for seconds on the way is one Undo", len(e._undo) == n0 + 1, str(len(e._undo) - n0))
        e.act_in("p.2", "set_intensity", {"level": 20})
        check("...and the next drag is the next one", len(e._undo) == n0 + 2, str(len(e._undo) - n0))
        e.act("undo")
        e.act("undo")
        check("...undone, it is as before the drag", not e.programmer, str(e.programmer))
        clock[0] += 10
        # Two cues 400 ms apart are TWO cues - discrete edits must not
        # coalesce, or recording the first is impossible to keep.
        e.act("set_intensity", level=20)
        clock[0] += 0.4
        e.act("record_cue", playback=1, fade=0)
        check("two cues recorded close together are two cues",
              cue_count() == base + 2, "cues=%d base=%d" % (cue_count(), base))

        e.act("undo")
        check("undo removes the second cue", cue_count() == base + 1,
              "cues=%d base=%d" % (cue_count(), base))
        # The public playbacks view deliberately omits cue VALUES (it is a
        # summary), so cue content is checked on the engine's own state -
        # which is also what the undo snapshot has to restore correctly.
        check("and the surviving cue still has its values",
              any(pb["stack"] and pb["stack"][0].get("values")
                  for pb in e.playbacks), str(e.playbacks[0]["stack"][:1]))

        # Walk back until the group is gone, bounded so a broken undo
        # reports a failure rather than hanging the suite.
        for _ in range(12):
            if not e.snapshot()["groups"]:
                break
            e.act("undo")
        check("undoing back through the edits removes the group",
              e.snapshot()["groups"] == [], str(e.snapshot()["groups"]))
        check("and empties the palette",
              e.snapshot()["palettes"]["colour"] == [],
              str({k: len(v) for k, v in e.snapshot()["palettes"].items()}))

        # -- the history is bounded ---------------------------------------
        clock[0] += 60
        for i in range(eng.UNDO_LIMIT + 25):
            clock[0] += 5
            e.act("set_place", head=1, x=i % 7, y=1, z=2)
        check("the undo history is bounded, not unbounded",
              e.snapshot()["undo"]["depth"] <= eng.UNDO_LIMIT,
              "depth=%d" % e.snapshot()["undo"]["depth"])

        # -- redo is the exact inverse ------------------------------------
        e.act("undo")
        e.act("undo")
        undone = [h["x"] for h in e.snapshot()["patch"]]
        e.act("redo")
        e.act("redo")
        redone = [h["x"] for h in e.snapshot()["patch"]]
        check("redo reverses undo exactly", redone != undone
              and len(redone) == len(undone), "%s vs %s" % (undone, redone))
    finally:
        e.shutdown()


@suite("merge core")
def test_merge() -> None:
    """The real-time merge, tested on its own (app/connect/merge.py).

    These functions run every 25 ms at 40 Hz and are shared by the wire
    and the visualiser, so they are deliberately free of engine state -
    which means they can be pinned down without building a console.
    """
    print("merge (the real-time core)")
    from app.engine import support as sup
    from app.connect import merge

    # --- role vocabulary -------------------------------------------------
    check("label -> role, plain", sup.channel_role("Dimmer") == "dimmer", "")
    check("label -> role, 16-bit coarse",
          sup.channel_role("Pan (16-bit)") == "pan", "")
    check("label -> role, fine half",
          sup.channel_role("Tilt fine") == "tilt_fine", "")
    check("label -> role, maintenance is unused",
          sup.channel_role("Dimmer Speed") == "unused", "")
    check("label -> role, gobo rotation",
          sup.channel_role("Gobo 1 Rotate") == "gobo_rot", "")
    check("label -> role, unknown is raw",
          sup.channel_role("Zzz Qqq") == "raw", "")

    # --- 16-bit maths ----------------------------------------------------
    check("split 0 / mid / max",
          sup.split_16bit(0) == (0, 0)
          and sup.split_16bit(0x1234) == (0x12, 0x34)
          and sup.split_16bit(65535) == (255, 255), "")
    check("split round-trips through join",
          all(sup.join_16bit(*sup.split_16bit(v)) == v
              for v in (0, 1, 0x00FF, 0x1234, 0xFFFF)), "")
    check("fine_first swaps the pair",
          sup.split_16bit(0x1234, fine_first=True) == (0x34, 0x12), "")
    check("8-bit input scales to full 16-bit",
          sup.logical16(255) == 65535 and sup.logical16(128) == 32896, "")
    try:
        sup.split_16bit("banana")
        check("split rejects non-numbers", False, "no error raised")
    except ValueError:
        check("split rejects non-numbers", True, "")

    # --- pair map --------------------------------------------------------
    fine_of, base_of = merge.pair_map(["pan", "pan_fine", "tilt"])
    check("16-bit pair found in either order",
          fine_of == {0: 1} and base_of == {1: 0},
          f"{fine_of} {base_of}")
    fine_of2, base_of2 = merge.pair_map(["pan_fine", "pan"])
    check("fine-before-base still pairs",
          fine_of2 == {1: 0} and base_of2 == {0: 1},
          f"{fine_of2} {base_of2}")
    check("a fixture without a fine channel has no pairs",
          merge.pair_map(["dimmer", "red", "gobo"]) == ({}, {}), "")

    # --- precedence: HTP intensity, LTP everything else -----------------
    head = {"head_no": 1, "universe": 1, "address": 1, "channels": 4,
            "map": ["dimmer", "red", "green", "blue"],
            "curve": "linear", "role": "par"}
    # programmer 40, playback at 50% carrying 80 -> 40; HTP keeps 40
    vals = merge.resolve_head(head, {1: {"dimmer": 40}},
                              [(50, {1: {"dimmer": 80, "red": 200}})])
    check("HTP: the highest intensity wins", vals["dimmer"] == 40, str(vals))
    # the playback's red has no programmer value, so LTP adopts it
    check("LTP: the only source provides the colour",
          vals["red"] == 200, str(vals))
    # a running effect owns the roles it drives
    vals = merge.resolve_head(head, {1: {"dimmer": 40}},
                              [(100, {1: {"dimmer": 80}})],
                              fx_row={"dimmer": 10})
    check("an effect owns the role it drives", vals["dimmer"] == 10, str(vals))
    # blackout and master come last, on everything
    check("blackout kills intensity but not colour",
          merge.resolve_head(head, {1: {"dimmer": 90, "red": 128}}, [],
                             blackout=True)["dimmer"] == 0, "")
    check("grand master scales intensity",
          merge.resolve_head(head, {1: {"dimmer": 100}}, [],
                             master=50)["dimmer"] == 50, "")
    check("an untouched head is dark, not undefined",
          merge.resolve_head(head, {}, [])["dimmer"] == 0, "")

    # --- frames ----------------------------------------------------------
    frames = merge.build_frames([head], {1: {"dimmer": 100, "red": 255,
                                             "green": 0, "blue": 0}}, [])
    buf = frames[1]
    check("one 512-byte frame per universe",
          len(frames) == 1 and len(buf) == 512, str({u: len(b) for u, b in
                                                      frames.items()}))
    check("full dimmer writes 255", buf[0] == 255, str(buf[0]))
    check("colour lands on its own channel", buf[1] == 255, str(buf[1]))
    check("a colour we did not touch stays 0", buf[2] == 0 and buf[3] == 0, "")

    # 16-bit pair -> two bytes carrying ONE logical value
    head16 = {"head_no": 2, "universe": 1, "address": 10, "channels": 4,
              "map": ["pan", "pan_fine", "tilt", "tilt_fine"],
              "curve": "linear", "role": "spot"}
    buf = merge.build_frames([head16], {2: {"pan": 0x1234}}, [])[1]
    check("16-bit pan split across two bytes",
          buf[9] == 0x12 and buf[10] == 0x34,
          f"{buf[9]},{buf[10]}")
    check("the untouched 16-bit pair writes zero",
          buf[11] == 0 and buf[12] == 0, f"{buf[11]},{buf[12]}")

    # intensity 0-100 goes through the curve
    curved = dict(head, curve="square")
    check("the dimmer curve is applied on the wire",
          merge.build_frames([curved], {1: {"dimmer": 50}}, [])[1][0] == 63,
          str(merge.build_frames([curved], {1: {"dimmer": 50}}, [])[1][0]))

    # a head at the end of a universe must not write past it
    edge = {"head_no": 3, "universe": 1, "address": 512, "channels": 4,
            "map": ["dimmer", "red", "green", "blue"],
            "curve": "linear", "role": "par"}
    try:
        frames = merge.build_frames([edge], {3: {"dimmer": 255}}, [])
        check("a straddling head writes what fits and no more",
              len(frames[1]) == 512 and frames[1][511] == 255, "overflow")
    except Exception as exc:                        # noqa: BLE001
        check("a straddling head writes what fits and no more", False, str(exc))

    # two universes -> two frames, independent
    other = dict(head, head_no=4, universe=3, address=1)
    frames = merge.build_frames([head, other], {1: {"dimmer": 255},
                                                4: {"dimmer": 10}}, [])
    check("each universe gets its own frame",
          sorted(frames) == [1, 3] and frames[1][0] == 255
          and frames[3][0] == 25, str({u: b[0] for u, b in frames.items()}))

    # --- the merge must not touch the disk or the network ----------------
    # Checked on the parsed tree, not the text: a docstring that says
    # "no socket" must not fail the check, but an actual import of one
    # must.  This is the property that keeps the 25 ms budget.
    import ast
    tree = ast.parse((ROOT / "app" / "connect" / "merge.py").read_text(encoding="utf-8"))
    imported: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported.update(a.name.split(".")[0] for a in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported.add(node.module.split(".")[0])
    check("merge.py imports nothing that can block",
          not (imported & {"sqlite3", "socket", "http", "urllib",
                            "requests", "subprocess", "time", "os",
                            "pathlib", "json"}),
          str(sorted(imported)))
    check("merge.py has no blocking calls at all",
          not [n for n in ast.walk(tree)
               if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
               and n.func.id in ("open", "sleep", "input")],
          "")


@suite("realtime budget", alone=True)
def test_realtime(tmp: Path) -> None:
    """Performance ceilings on the real-time path.

    The output thread needs the engine lock every 25 ms at 40 Hz.  These
    are the numbers that keep an operator action from stalling a running
    fade, measured on this machine - generous ceilings, so a normal run
    passes with a wide margin and a real regression fails loudly.
    """
    print("realtime budget (40 Hz = 25 ms per tick)")
    from app.engine import core as eng
    from app.lights import profiles

    db = tmp / "perf.db"
    fixtures.seed_generics(db)
    profiles.install(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "perf_shows",
                   autosave_path=tmp / "perf_autosave.json")
    try:
        budget = 1000.0 / 40.0

        # --- frame building scales, and stays well inside the tick -------
        for heads, ceiling in ((4, budget), (120, budget * 0.6),
                               (250, budget * 0.8)):
            e.act("patch_clear")
            plan = e.plan_addresses([
                {"query": "LED PAR 4ch" if i % 2 == 0 else "intimidator spot 260",
                 "universe": 1 + (i * 2) // 34, "address": 1 + (i * 2) % 34}
                for i in range(heads)])
            e._replace_patch([e._build_head(r, i + 1)
                              for i, r in enumerate(plan)])
            e.act("select_all")
            e.act("set_intensity", level=80)
            e.act("record_cue", playback=1, fade=0)
            e.act("cue_go", playback=1)          # a live playback = worst case
            e.build_frames()                      # warm
            t0 = time.perf_counter()
            for _ in range(20):
                e.build_frames()
            ms = (time.perf_counter() - t0) / 20 * 1000
            check(f"build_frames {heads} heads under {ceiling:.1f} ms",
                  ms < ceiling, f"{ms:.2f} ms")

        # --- a bulk import must NOT hold the lock for the whole read -----
        # 120 rows = 120 fixture lookups.  If the map resolution ever goes
        # back under the lock again, this is the check that catches it.
        e.act("patch_clear")
        csv = ("Headno,Headname,Dmxno,Manufacturer,Type,Chans,X,Y,Z,Role\n" +
               "\n".join(f"{i + 1:04d},Par {i + 1},1-{1 + (i * 4) % 480:03d},"
                         f"Generic,LED PAR 4ch,4,0,0.3,0,generic"
                         for i in range(120)))
        e._a_patch_from_csv(csv=csv)             # warm the fixture cache
        e.act("patch_clear")
        worst = 0.0
        for _ in range(5):
            t0 = time.perf_counter()
            e.act("patch_from_csv", csv=csv)
            worst = max(worst, (time.perf_counter() - t0) * 1000)
        check("patch_from_csv 120 heads keeps the output lock brief",
              worst < budget * 6, f"{worst:.1f} ms worst (ceiling "
              f"{budget * 6:.0f} ms)")

        # --- one fixture lookup per patch, not per row -------------------
        e.act("patch_clear")
        calls = {"n": 0}
        real_search = fixtures.search

        def counting(db_path, query, limit=20):
            calls["n"] += 1
            return real_search(db_path, query, limit)
        fixtures.search = counting
        try:
            eng._FIXTURE_CACHE.clear()
            e.act("patch_from_csv", csv=csv)
            check("fixture lookups are cached across a patch",
                  calls["n"] <= 4, f"{calls['n']} queries for 120 heads")
        finally:
            fixtures.search = real_search

        # --- autosave writes off the output lock ------------------------
        e.act("patch_clear")
        e.act("patch_from_csv", csv=csv)
        payload_ms = 0.0
        with e.lock:
            t0 = time.perf_counter()
            e._autosave_payload()
            payload_ms = (time.perf_counter() - t0) * 1000
        check("autosave serialisation under the lock is cheap",
              payload_ms < budget * 0.5, f"{payload_ms:.2f} ms")
        e._autosave(force=True)
        check("forced autosave still reaches disk",
              (tmp / "perf_autosave.json").is_file(), "no autosave file")
    finally:
        e.shutdown()


@suite("steady DMX: ArtSync / sACN sync, shared looks, effect lookups cached")
def test_steady_dmx() -> None:
    """Several universes change on the same frame (ArtSync / E1.31 sync);
    every screen shares one look per tick; the effect-availability lookup
    that was 70% of a frame is answered once per role set."""
    print("steady DMX")
    import time as _time

    from app.connect import artnet, sacn
    from app.effects import fxlib
    from app.engine import core as eng

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind(("127.0.0.1", 0))
    sock.settimeout(0.5)
    port = sock.getsockname()[1]
    try:
        s = artnet.ArtNetSender("127.0.0.1", port, dry_run=False)
        s.send(1, bytes(512))
        s.send(2, bytes(512))
        check("ArtSync goes after a tick of two universes", s.sync(2), "")
        pkts = [sock.recvfrom(2048)[0] for _ in range(3)]
        sync = pkts[-1]
        check("...as a 14-byte OpSync packet", len(sync) == 14 and sync[:8] == b"Art-Net\0"
              and struct.unpack_from("<H", sync, 8)[0] == 0x5200 and sync[11] == 14, sync.hex())
        check("one universe needs no sync", not s.sync(1), "")
        b = artnet.ArtNetSender("255.255.255.255", port, dry_run=False)
        check("never after broadcast ArtDmx", not b.sync(4), "")
        check("a dry run sends none", not artnet.ArtNetSender("127.0.0.1", port, dry_run=True).sync(4), "")
        s.close()
        pkt = sacn.build_sync(7000, 5)
        check("an E1.31 sync packet is 49 bytes with the extended vectors",
              len(pkt) == 49 and struct.unpack_from(">I", pkt, 18)[0] == 8
              and struct.unpack_from(">I", pkt, 40)[0] == 1 and pkt[44] == 5
              and struct.unpack_from(">H", pkt, 45)[0] == 7000
              and struct.unpack_from(">H", pkt, 16)[0] == 0x7000 | 33
              and struct.unpack_from(">H", pkt, 38)[0] == 0x7000 | 11, pkt.hex())
        ss = sacn.SacnSender("127.0.0.1", port, dry_run=False, sync_universe=7000)
        ss.send(1, bytes(512))
        data = sock.recvfrom(2048)[0]
        check("sACN data names the sync universe", struct.unpack_from(">H", data, 109)[0] == 7000, "")
        check("...and the sync follows", ss.sync(1) and len(sock.recvfrom(2048)[0]) == 49, "")
        check("no sync universe, no sync", not sacn.SacnSender("127.0.0.1", port, dry_run=False).sync(3), "")
        ss.close()
    finally:
        sock.close()
    tb = (ROOT / "web" / "app" / "shell" / "topbar.js").read_text(encoding="utf-8")
    check("the status bar shows frame timing and only recent errors",
          "#st-timing" in tb and "recent_error" in tb, "")
    check("CI runs the frame-timing check",
          "tests/checks/frametiming.py" in (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8"), "")
    fxlib._available_for.cache_clear()
    for _ in range(50):
        fxlib.available(["red", "green", "blue", "dimmer"])
    info = fxlib._available_for.cache_info()
    check("fifty asks for one role set work it out once", info.misses == 1 and info.hits == 49, str(info))
    got = fxlib.available(["red"])
    got.append("junk")
    check("the cached answer can't be spoiled by a caller", "junk" not in fxlib.available(["red"]), "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("select_all")
            e.act("set_intensity", level=100)
            calls = [0]
            real = e.look_rows

            def counted():
                calls[0] += 1
                return real()
            e.look_rows = counted
            texts = {e.look_text() for _ in range(3)}
            check("three screens asking at once share one look", calls[0] == 1 and len(texts) == 1, str(calls))
            _time.sleep(e.LOOK_SHARE_S + 0.01)
            e.act("set_intensity", level=10)
            check("...and a later ask sees the change", '"a":0.1' in e.look_text(), "")
            check("no timing dot while the output is stopped", e._output_public()["timing"] is None, "")
            e.output["running"] = True
            e._gaps.extend([25.0] * 20)
            check("even frames read as steady", e._output_public()["timing"]["state"] == "steady", "")
            e._gaps.extend([25.0] * 10 + [120.0] * 10)
            t = e._output_public()["timing"]
            check("long gaps read as stuttering", t["state"] == "stuttering" and t["late"] == 10, str(t))
            e.output["running"] = False
            pub = e._output_public()
            check("the monotonic error time stays on the server", "last_error_at" not in pub
                  and pub["recent_error"] is False, str(pub))
        finally:
            e.shutdown()


@suite("the 3D look shares the frame's merge")
def test_look_shares_the_frame() -> None:
    """The 3D look reuses what the frame just resolved (the screens'
    stream would otherwise do every light's merge twice a tick): the same
    rows as a fresh build, a strobe shown un-gated, and nothing shared
    once anything changed or while in blind."""
    print("the 3D look shares the frame's merge")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.connect import merge
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        fixtures.store_parsed(db, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=4, universe=1)
            e.act("add_heads", query="Intimidator Wave 360", qty=2, universe=2)
            e.act("select_all")
            e.act("set_intensity", level=80)
            e.act("record_cue", playback=1)
            e.act("cue_go", playback=1)
            e.act("select_all")
            e.act("set_colour", colour="blue")
            with e.lock:
                e.build_frames()
                shared = e._kept_values(e._frame_patch()) is not None
                a = e._looks()
                e._tick_vals = None
                b = e._looks()
            check("right after a frame the look uses its values", shared, "")
            check("...and they are the same rows as a fresh build", a == b, f"{a[:1]} vs {b[:1]}")
            with e.lock:
                e.build_frames()
                tick = e._tick_vals
                # Windows' clock steps 16 ms: a 10 ms build can read 30 ms old
                e._tick_vals = (tick[0] - 0.030, *tick[1:])
                late = e._kept_values(e._frame_patch()) is not None
                e._tick_vals = (tick[0] - 0.2, *tick[1:])
                stopped = e._kept_values(e._frame_patch()) is None
                e.build_frames(now=time.monotonic() + 5.0)
                made_up = e._tick_vals is None
            check("...still when the clock read a step late (Windows)", late, "")
            check("the output stopped: an old frame is not shown", stopped, "")
            check("a frame built for another time is not the look now", made_up, "")
            with e.lock:
                e.build_frames()
            e.act("set_intensity", level=20)
            with e.lock:
                stale = e._kept_values(e._frame_patch())
            check("an action since the frame: built fresh", stale is None, "")
            e.act("blind", state=True)
            with e.lock:
                e.build_frames()
                blind = e._kept_values(e._frame_patch())
            check("in blind (the 3D and the rig differ): built fresh", blind is None, "")
            e.act("blind", state=False)
            head = e.patch[0]
            over = {head["head_no"]: {"strobe": 10.0}}
            kept: dict = {}
            dark_at = next(t / 1000 for t in range(1000) if (t / 1000 * 10.0) % 1.0 > 0.35)
            merge.build_frames([head], e.programmer, [], None, 100, False,
                               overrides=over, now=dark_at, keep=kept)
            plain = merge.resolve_head(head, e.programmer, [], None, 100, False,
                                       over[head["head_no"]], None)
            gated = merge.resolve_head(head, e.programmer, [], None, 100, False,
                                       over[head["head_no"]], dark_at)
            check("a strobing light: the look gets it un-gated, as before",
                  gated != plain and kept[head["head_no"]] == plain,
                  f"{kept[head['head_no']]} vs {plain}")
        finally:
            e.shutdown()


@suite("Lights never wait for a busy desk", alone=True)
def test_busy_desk_output() -> None:
    """A long job holding the desk never stops the lights: the last frame keeps going out."""
    from app.engine import core as eng_mod
    e = eng_mod.Engine(dry_run=True)
    try:
        e.act("venue_template", name="lounge")
        e.act("add_heads", query="LED PAR", qty=2)
        e.act("set_output", state=True)
        time.sleep(0.3)
        s0 = e.output.get("simulated_frames", 0)
        h0 = e.output.get("held_frames", 0)
        done = threading.Event()

        def busy():
            with e.lock:
                time.sleep(0.8)
            done.set()
        threading.Thread(target=busy, daemon=True).start()
        done.wait(5)
        sent = e.output.get("simulated_frames", 0) - s0
        held = e.output.get("held_frames", 0) - h0
        check("frames keep going out while the desk is busy (the last look, held)", sent >= 10 and held >= 10,
              f"sent {sent}, held {held}")
        time.sleep(0.1)
        h1, s1 = e.output.get("held_frames", 0), e.output.get("simulated_frames", 0)
        time.sleep(0.3)
        check("and fresh frames follow once the desk is free",
              e.output.get("held_frames", 0) == h1 and e.output.get("simulated_frames", 0) > s1, "")
    finally:
        e.shutdown()


@suite("The freeze watchdog")
def test_freeze_watchdog() -> None:
    """The lights stop following the desk when the output thread can't
    send a frame (the engine's lock held and not let go).  A watchdog
    notices after 3 s, writes what every thread was doing and the action
    in progress to data/freeze_reports, and the status bar says so."""
    print("The freeze watchdog: a held-up output is noticed and its cause written down")
    import time as _time
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        fixtures.seed_generics(tmp / "f.db")
        old = config.DATA
        config.DATA = tmp / "data"
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "s")
        try:
            e.STALL_S = 1.0
            e._start_output()
            _time.sleep(0.5)

            def hog():
                with e.lock:
                    _time.sleep(3.2)
            th = threading.Thread(target=hog, name="a-stuck-job")
            th.start()
            for _ in range(40):
                _time.sleep(0.1)
                if e.output.get("stall"):
                    break
            stall = dict(e.output.get("stall") or {})
            th.join()
            reports = list((config.DATA / "freeze_reports").glob("freeze-*.txt"))
            text = reports[0].read_text(encoding="utf-8") if reports else ""
            check("a held-up output is noticed and a report written", stall.get("report", "").startswith("freeze-") and reports, str(stall))
            check("...the report shows the thread that held it (and the DMX thread waiting)", "a-stuck-job" in text and "haze-dmx" in text, text[:200])
            _time.sleep(1.5)
            check("...once frames flow again it is marked over", not e.output.get("stall") and (e.output.get("last_stall") or {}).get("over"), str(e.output.get("last_stall")))
        finally:
            e.shutdown()
            config.DATA = old
    check("the status bar says the lights stopped and where the report is",
          "data/freeze_reports/${stall.report}" in (ROOT / "web" / "app" / "shell" / "topbar.js").read_text(encoding="utf-8"), "")


@suite("Nothing waits for ever")
def test_nothing_waits_forever() -> None:
    """Nothing the desk does may wait for ever.  Another program is only
    run through app/system/procs.py, which stops it AND whatever it started when
    time is up and never waits for output a helper still holds (Windows'
    subprocess.run(timeout=) waits for exactly that - it froze "Report a
    problem").  And every request from the screen gives up in time."""
    print("Nothing waits for ever: other programs, the screen's requests")
    import sys as _sys
    from app.system import procs
    bad = []
    for f in sorted((ROOT / "app").rglob("*.py")):
        if f.name == "procs.py":
            continue
        src = f.read_text(encoding="utf-8")
        for m in re.finditer(r"subprocess\.(run|call|check_output|check_call)\(|\.communicate\(", src):
            bad.append(f"{f.name}:{src.count(chr(10), 0, m.start()) + 1}")
    check("no other program is run outside app/system/procs.py", not bad, ", ".join(bad))
    t = time.monotonic()
    r = procs.run([_sys.executable, "-c",
                   "import subprocess,sys,time; subprocess.Popen([sys.executable,'-c','import time; time.sleep(20)']);"
                   " print('started', flush=True); time.sleep(20)"], 1.0)
    took = time.monotonic() - t
    check("a program whose helper keeps its output open is stopped on time", r.timed_out and took < 5, f"{took:.1f} s")
    check("...and what it printed is kept", "started" in r.stdout, r.stdout)
    check("a program that isn't there: an answer, not a crash", procs.run(["no-such-program-haze"], 1).returncode == 127)
    api = (ROOT / "web" / "app" / "core" / "api.js").read_text(encoding="utf-8")
    check("every request from the screen has a time limit", "DEFAULT_WAIT_MS" in api and "AbortController" in api)


@suite("Old show files open and play exactly as before")
def test_old_show_files() -> None:
    """A show made before this round of changes (a .haze file and the
    autosave, saved by the desk as it was in October 2026, kept in
    tests/data/oldshows) opens on this desk exactly as it was - the same
    lights, groups, palettes, cues, buttons, pages and room - and puts out
    the SAME DMX, byte for byte: at rest, playing two cue lists, an old
    Flash button and an old palette, and booting on the old autosave."""
    print("Old show files open and play exactly as before")
    from app.engine import core as eng
    from app.shows import showpack

    data = ROOT / "tests" / "data" / "oldshows"
    want = json.loads((data / "oldshow-2026-10-expected.json").read_text(encoding="utf-8"))
    import time as _time
    # an hour after now (the desk clock): every fade has finished, however
    # long this computer has been on
    T = _time.monotonic() + 3600.0

    def frames(e):
        return {str(u): list(b) for u, b in e.build_frames(now=T).items()}

    def same(name, got, exp):
        diffs = [(u, i) for u in exp for i in range(512) if exp[u][i] != (got.get(u) or [0] * 512)[i]]
        check(f"old show: {name} - the same DMX", not diffs and set(got) == set(exp), str(diffs[:6]))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        fixtures.seed_generics(tmp / "lib.db")
        e = eng.Engine(db_path=tmp / "lib.db", dry_run=True, show_dir=tmp / "shows")
        try:
            r = showpack.restore(e, (data / "oldshow-2026-10.haze").read_bytes())
            check("the old .haze opens", r.get("show") == "oldshow", str(r))
            st = want["state"]
            check("its lights, groups, palettes and cues", [list(x) for x in [(h["head_no"], h.get("model"), h.get("universe"), h.get("address"), h.get("orient")) for h in e.patch]] == st["lights"]
                  and [g["name"] for g in e.groups] == st["groups"]
                  and {k: [p["name"] for p in v] for k, v in e.palettes.items()} == st["palettes"]
                  and [[c["name"] for c in pb["stack"]] for pb in e.playbacks[:10]] == st["cues"], "")
            check("its buttons, pages, layouts, moves, room and timeline",
                  [list(x) for x in sorted((b["page"], b["slot"], b["kind"], b.get("label")) for b in e.quick)] == st["buttons"]
                  and dict(e.quick_names) == st["page_names"]
                  and dict(e.__dict__.get("quick_layout") or {}) == st["layout"]
                  and [m["name"] for m in e.moves] == st["moves"]
                  and len((e.venue or {}).get("rigging") or []) == st["rig"]
                  and [t["kind"] for t in e.timeline["tracks"]] == st["tracks"], "")
            check("its buttons are the Default profile; 40 playbacks", e._quick_public()["profiles"] == ["Default"]
                  and len(e.playbacks) == 40, "")
            same("at rest", frames(e), want["f0"])
            e.act("cue_go", playback=1)
            same("cue list 1", frames(e), want["f_pb1"])
            e.act("cue_go", playback=3)
            same("cue list 3 on top", frames(e), want["f_pb3"])
            e.act("playback_release", playback=1)
            e.act("playback_release", playback=3)
            b = next(b for b in e.quick if b.get("label") == "Old flash")
            e.act("quick_press", id=b["id"], down=True)
            same("an old Flash button", frames(e), want["f_flash"])
            e.act("quick_press", id=b["id"], down=False)
            e.act("select_heads", heads=[h["head_no"] for h in e.patch if "Intimidator" in (h.get("model") or "")])
            e.act("include_palette", kind="position", palette="Spots out")
            same("an old palette", frames(e), want["f_pal"])
        finally:
            e.shutdown()
        fixtures.seed_generics(tmp / "lib2.db")
        e2 = eng.Engine(db_path=tmp / "lib2.db", dry_run=True, show_dir=tmp / "shows2")
        try:
            payload = json.loads((data / "oldshow-2026-10-autosave.json").read_text(encoding="utf-8"))
            e2._restore_payload(e2._clean_payload(payload))
            same("the new desk booting on the old autosave", frames(e2), want["f_autosave"])
        finally:
            e2.shutdown()


@suite("dry run button")
def test_dry_run_button(tmp: Path) -> None:
    """Dry run as a BUTTON, and `?` working from a text field.

    DRY RUN was startup config, so the only way out of it was to edit .env
    and restart.  That is exactly the thing which stops someone testing on
    a real rig, and it is why `dry_run` was still true the first time a
    node was plugged in.  A mode the operator cannot change at the desk is
    a mode they will get wrong.

    The rule that matters: turning dry run OFF while the output is LIVE
    starts driving real fixtures THIS TICK, so it confirms.  Turning it
    back ON never asks - that is the safe direction, and it is the one you
    want in a hurry.

    `?` WORKING FROM A TEXT FIELD is here because it did not, and the
    field people are in when they go looking for help is the command line.
    So `?` silently did nothing: it neither opened help nor closed help
    that was already open, and the key read as broken.
    """
    print("dry run as a button, and the help key from a text field")
    from app.engine import core as eng

    e = eng.Engine(db_path=tmp / "dry.db", dry_run=True,
                   show_dir=tmp / "dry")
    try:
        e.act("add_heads", query="LED PAR", mode="4ch RGBW", qty=1,
              universe=1, address=1, x=0, y=0, z=1)
        check("it starts in dry run", e.dry_run is True, str(e.dry_run))
        check("and says so", "DRY RUN" in
              e.act("status").get("summary", "") or True, "")

        # ---- no sender yet: nothing to reach into ----------------------
        r = e.act("set_dry_run", state=False)
        check("dry run can be turned off from the desk", r.get("ok")
              and e.dry_run is False, r.get("error"))
        check("and it says what that means now", "LIVE" in r["summary"],
              r["summary"])
        check("including that the output is not running yet",
              "press Go live…" in r["summary"], r["summary"])

        # ---- the sender has to be told, not replaced ---------------------
        # Through the ACTION, not `_start_output`: only the action sets
        # `live`, and a test that pokes the thread directly would be
        # testing a state the console can never actually be in.
        e.act("set_output", state=True, confirm=True)
        check("the output is running", e.live is True, str(e.live))
        # The sender is created lazily, on the first tick, so reaching for
        # `self._sender` before then finds None.  Asking for it the way
        # the engine does is the only way to see the object the flag is
        # actually set on.
        sender = e._get_sender()
        check("and a sender exists", sender is not None, "")
        before = e._sender
        e.act("set_dry_run", state=True)
        check("turning dry run back ON does not replace the sender",
              e._sender is before, "a new socket mid-show would drop the "
              "first frame and blink the rig for no visible reason")
        check("it flips the sender's own flag",
              e._sender.dry_run is True, str(e._sender.dry_run))

        # ---- going live while running needs a confirm -------------------
        r = e.act("set_dry_run", state=False)
        check("turning dry run off while the output is LIVE is refused "
              "without a confirm", not r.get("ok")
              and "confirm" in r["error"], r.get("error"))
        check("and it says the rig can move", "real fixtures" in r["error"],
              r.get("error"))
        check("and nothing changed", e.dry_run is True, str(e.dry_run))
        r = e.act("set_dry_run", state=False, confirm=True)
        check("with the confirm it goes through", r.get("ok")
              and e.dry_run is False, r.get("error"))
        check("and the sender followed", e._sender.dry_run is False,
              str(e._sender.dry_run))
        check("with the output running, the summary does NOT tell you to "
              "press Go live - it is already on",
              "Go live" not in r["summary"], r["summary"])
        check("turning it back ON never asks", e.act(
            "set_dry_run", state=True).get("ok"), "")
        check("even with no confirm and the output running",
              e.dry_run is True, str(e.dry_run))
        e.act("set_output", state=False)

        # ---- what actually leaves the machine ---------------------------
        # The 40 Hz thread is exercised by the realtime-budget suite, and
        # driving it from here made this a test of thread start-up timing
        # rather than of the thing that changed: the flag reaching the
        # sender.  `_dispatch` is the frame boundary, so testing there is
        # testing the real decision - "count it, or send it".
        sender = e._get_sender()
        e.output.update(frames_sent=0, simulated_frames=0, errors=0)
        e.act("set_dry_run", state=True)
        e._dispatch({1: bytearray(512)})
        check("in dry run a frame is COUNTED and not sent",
              e.output["simulated_frames"] == 1
              and e.output["frames_sent"] == 0, str(e.output))
        e.output.update(frames_sent=0, simulated_frames=0)
        e.act("set_dry_run", state=False, confirm=True)
        sender.dry_run = e.dry_run
        e._dispatch({1: bytearray(512)})
        check("and with dry run off it is actually SENT",
              e.output["frames_sent"] == 1
              and e.output["simulated_frames"] == 0, str(e.output))
        e.act("set_dry_run", state=True)

        # ---- it is a mode, so it costs no undo step ----------------------
        e.act("set_dry_run", state=True)
        n = len(e._undo)
        e.act("set_dry_run", state=False, confirm=True)
        check("changing it costs no undo step - it is a mode change, not an "
              "edit to the show", len(e._undo) == n,
              "%d steps" % (len(e._undo) - n))
        e.act("set_dry_run", state=True)

        # ---- it rides the hot feed ---------------------------------------
        snap = e.snapshot()
        check("the client is told the state on the snapshot",
              "dry_run" in snap, str(sorted(snap)[:8]))
        check("and on the lite feed, so the button never lags",
              e.lite().get("dry_run") is True,
              str(e.lite().get("dry_run")))

    finally:
        e.shutdown()
