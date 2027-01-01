"""Cues and cue lists: recording, editing, tracking, notes, changes to the whole show."""
from __future__ import annotations

import json
import re
import subprocess
import tempfile
import time
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, _desk, _rig, _show, _stack, check, dialogs_js, suite


@suite("cue-list editing")
def test_cue_editing(tmp: Path) -> None:
    """A cue list could only be built in the order it was recorded.

    There was `record_cue` (append, or overwrite a number) and `cue_go`
    (step).  There was no insert, no delete, no move and no rename - so a
    cue list was write-once in sequence, and one wrong cue in the middle
    meant re-recording everything after it.  Those are among the buttons an
    operator presses most while building a show.

    Two things are easy to get subtly wrong and are checked here rather
    than assumed:

      * EVERY edit renumbers.  A gap in the numbering is not cosmetic:
        `cue_go` clamps to the stack length, so a gap makes the tail of
        the list unreachable and the operator cannot tell why.
      * The playback pointer FOLLOWS the cue, not the index.  After a move,
        index 3 is a different cue, so leaving the pointer where it was
        makes GO continue from the wrong place - a silent, mid-show wrong.

    `cue_info` closes the other gap: the feed sent only `{n, name, fade_s}`,
    so a recorded cue was opaque and you could not see what it lit.
    """
    print("cue-list editing (insert, delete, move, rename, timing, info)")
    from app.engine import core as eng

    db = tmp / "cues.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "cs")
    try:
        e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=4,
              universe=1, address=1, x=0, y=0, z=5)

        def names():
            return [c["name"] for c in e.playbacks[0]["stack"]]

        def nums():
            return [c["n"] for c in e.playbacks[0]["stack"]]

        for label, colour in (("Open", "#ff0000"), ("Intro", "#00ff00"),
                              ("Build", "#0000ff"), ("Peak", "#ffffff")):
            e.act("select_all")
            e.act("set_intensity", level=70)
            e.act("set_colour", hex=colour)
            e.act("record_cue", playback=1, fade=1.0, hold=0.0, name=label)
        check("four cues recorded in order", names() == ["Open", "Intro",
                                                         "Build", "Peak"],
              str(names()))

        # -- insert --------------------------------------------------------
        r = e.act("insert_cue", playback=1, at=2)
        check("insert opens a slot in the middle",
              nums() == [1, 2, 3, 4, 5] and names()[1] == "Cue 2", str(names()))
        check("the inserted cue is empty, so it is a 'record me' marker",
              e.playbacks[0]["stack"][1]["values"] == {}, "")
        check("and it is numbered, not left as a gap",
              r.get("cue") == 2 and r.get("cues") == 5, str(r))
        e.act("delete_cue", playback=1, cue=2)          # back to four

        # -- rename --------------------------------------------------------
        e.act("rename_cue", playback=1, cue=2, name="  ")
        check("a blank name is refused rather than blanking the cue",
              names()[1] == "Intro", str(names()))
        e.act("rename_cue", playback=1, cue=2, name="Middle")
        check("rename works", names()[1] == "Middle", str(names()))

        # -- timing --------------------------------------------------------
        e.act("edit_cue", playback=1, cue=2, fade=2.5, hold=0.5)
        cue2 = e.playbacks[0]["stack"][1]
        check("fade and hold change without re-recording",
              cue2["fade_s"] == 2.5 and cue2["hold_s"] == 0.5
              and cue2["values"] != {}, str(cue2))
        bad = e.act("edit_cue", playback=1, cue=2)
        check("editing nothing is refused", not bad.get("ok"), str(bad))

        # -- move ----------------------------------------------------------
        e.act("rename_cue", playback=1, cue=2, name="Intro")
        e.act("move_cue", playback=1, cue=1, to=3)
        check("move reorders the list",
              names() == ["Intro", "Build", "Open", "Peak"], str(names()))
        check("and renumbers, so no gap appears", nums() == [1, 2, 3, 4],
              str(nums()))
        noop = e.act("move_cue", playback=1, cue=2, to=2)
        check("moving a cue onto itself says so rather than erroring",
              noop.get("ok") and "already there" in noop.get("summary", ""),
              str(noop))
        check("a move out of range is refused",
              not e.act("move_cue", playback=1, cue=1, to=99).get("ok"), "")

        # -- the pointer follows the CUE, not the index --------------------
        e.act("move_cue", playback=1, cue=1, to=4)      # Intro back to 4
        check("list restored", names() == ["Build", "Open", "Peak", "Intro"],
              str(names()))
        e.act("cue_go", playback=1, cue=2)              # "Open" is on air
        check("cue 2 is live", e.playbacks[0]["index"] == 1,
              str(e.playbacks[0]["index"]))
        e.act("move_cue", playback=1, cue=2, to=4)      # move the LIVE cue
        check("moving the live cue takes the pointer with it",
              e.playbacks[0]["index"] == 3
              and e.playbacks[0]["stack"][3]["name"] == "Open",
              "index=%d name=%s" % (e.playbacks[0]["index"],
                                    e.playbacks[0]["stack"][3]["name"]))
        e.act("delete_cue", playback=1, cue=2)          # delete a live cue
        check("deleting a cue before the pointer shifts it back",
              e.playbacks[0]["index"] == 2
              and e.playbacks[0]["stack"][2]["name"] == "Open",
              "index=%d name=%s" % (e.playbacks[0]["index"],
                                    e.playbacks[0]["stack"][2]["name"]))
        e.act("rename_cue", playback=1, cue=3, name="Open")

        # -- delete, and the last cue --------------------------------------
        # Asserted against the list as it stands rather than a hard-coded
        # one: the moves above make the order hard to predict by hand, and
        # a test that hard-codes it tests the author's arithmetic.
        before_names = names()
        e.act("delete_cue", playback=1, cue=1)
        check("delete removes exactly one cue",
              len(names()) == len(before_names) - 1, str(names()))
        check("and takes the FIRST one off", names() == before_names[1:],
              "%s -> %s" % (before_names, names()))
        check("and renumbers, so the list has no gap",
              nums() == list(range(1, len(nums()) + 1)), str(nums()))
        for _ in range(len(before_names) - 1):
            e.act("delete_cue", playback=1, cue=1)
        check("emptying the list leaves no pointer pointing at nothing",
              e.playbacks[0]["index"] == -1 and not e.playbacks[0]["active"],
              "index=%s active=%s" % (e.playbacks[0]["index"],
                                      e.playbacks[0]["active"]))
        check("deleting from an empty list is refused",
              not e.act("delete_cue", playback=1, cue=1).get("ok"), "")
        check("going on an empty list is refused",
              not e.act("cue_go", playback=1, cue=1).get("ok"), "")

        # -- an empty inserted cue does not break playback -----------------
        e.act("select_all")
        e.act("set_intensity", level=50)
        e.act("record_cue", playback=1, fade=0, name="Lit")
        e.act("insert_cue", playback=1, at=2)
        went = e.act("cue_go", playback=1, cue=2)
        check("an empty cue can still be taken",
              went.get("ok") and went.get("cue") == 2, str(went))

        # -- cue_info: what did that cue actually do? ---------------------
        info = e.act("cue_info", playback=1, cue=1)
        check("cue_info reports the heads it lights",
              info.get("heads") == [1, 2, 3, 4], str(info.get("heads")))
        check("and the roles it carries", "dimmer" in (info.get("roles") or []),
              str(info.get("roles")))
        check("and separates heads the patch no longer has",
              info.get("stale_heads") == [], str(info.get("stale_heads")))
        check("and says which heads carry each role",
              info.get("role_heads", {}).get("dimmer") == [1, 2, 3, 4],
              str(info.get("role_heads")))
        empty = e.act("cue_info", playback=1, cue=2)
        check("an empty cue reports no heads rather than failing",
              empty.get("heads") == [] and empty.get("ok"), str(empty))
        check("cue_info out of range is refused",
              not e.act("cue_info", playback=1, cue=99).get("ok"), "")

    finally:
        e.shutdown()


@suite("cue list: merge / replace / insert, update keeps the name")
def test_cue_list_modes() -> None:
    """Recording over a cue: Replace makes it the programmer, Merge adds the
    programmer's changes and keeps the rest, Insert puts a new cue before
    it.  Updating a cue used to rename it "Cue 2" and zero its fade."""
    print("cue list (merge / replace / insert; update keeps name and times)")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "c.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=2)
            e.act("select_heads", heads=[1, 2])
            e.act("set_colour", hex="#ff0000")
            e.act("record_cue", playback=1, name="Red", fade=3)
            e.act("select_heads", heads=[1])
            e.act("set_colour", hex="#0000ff")
            e.act("record_cue", playback=1, name="Blue one", fade=2)
            stack = e.playbacks[0]["stack"]
            e.act("select_heads", heads=[2])
            e.act("set_colour", hex="#00ff00")
            r = e.act("record_cue", playback=1, cue=2, mode="merge")
            c2 = e.playbacks[0]["stack"][1]
            check("merge adds the programmer's changes and keeps the rest of the cue",
                  r.get("ok") and c2["values"][1]["blue"] == 255 and c2["values"][2]["green"] == 255, str(c2["values"]))
            check("...and keeps its name and fade", c2["name"] == "Blue one" and c2["fade_s"] == 2.0, str(c2))
            e.act("select_heads", heads=[2])
            e.act("set_colour", hex="#ffffff")
            e.act("record_cue", playback=1, cue=2, mode="replace")
            c2 = e.playbacks[0]["stack"][1]
            check("replace makes it exactly the programmer (name and fade still kept)",
                  list(c2["values"]) == [2] and c2["name"] == "Blue one" and c2["fade_s"] == 2.0, str(c2))
            e.act("select_heads", heads=[1])
            e.act("set_colour", hex="#ff00ff")
            e.act("record_cue", playback=1, cue=2, mode="insert", name="Pink")
            names = [c["name"] for c in e.playbacks[0]["stack"]]
            check("insert puts a new cue before it and renumbers", names == ["Red", "Pink", "Blue one"]
                  and [c["n"] for c in e.playbacks[0]["stack"]] == [1, 2, 3], str(names))
            check("an unknown mode is refused", not e.act("record_cue", playback=1, cue=1, mode="squash").get("ok"), "")
            del stack
        finally:
            e.shutdown()
    dj = dialogs_js()
    check("the cue list drags to reorder, Update offers merge / replace, the record dialog says where",
          '"dragstart"' in dj and 'rec("merge")' in dj and "Put it before" in dj and "New, at the end" in dj, "")


@suite("cues keep their effects and part times; movements make buttons")
def test_cue_fx_parts() -> None:
    """Effects running when a cue is recorded go into the cue: GO starts
    them, the next cue replaces them, release stops them, and they survive
    a save.  A cue part (colour, position...) can have a fade of its own."""
    print("effects in cues, cue part times, buttons from movements")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=2)
            e.act("select_all")
            e.act("set_intensity", level=100)
            r = e.act("run_fx", name="rainbow")
            check("an effect runs", r.get("ok"), str(r))
            r = e.act("record_cue", playback=1, name="Rainbow")
            cue = e.playbacks[0]["stack"][0]
            check("recording keeps the effect in the cue", r.get("ok") and [f["name"] for f in cue.get("fx") or []] == ["rainbow"],
                  str(cue.get("fx")))
            check("...and takes it off the programmer", not any(f.get("lib") == "rainbow" for f in e.fx), str(e.fx))
            e.act("select_all")
            e.act("set_colour", hex="#0000ff")
            e.act("record_cue", playback=1, name="Blue")
            e.act("cue_go", playback=1)
            check("GO starts the cue's effect", [f.get("cue_pb") for f in e.fx if f.get("lib") == "rainbow"] == [1], str(e.fx))
            e.act("cue_go", playback=1)
            check("the next cue (no effects) stops it", not any(f.get("lib") == "rainbow" for f in e.fx), str(e.fx))
            e.act("cue_go", playback=1, cue=1)
            e.act("playback_release", playback=1)
            check("releasing the playback stops its effects", not any(f.get("cue_pb") for f in e.fx), str(e.fx))
            snap = e.snapshot()
            pub = next(p for p in snap["playbacks"] if p["n"] == 1)["stack"][0]
            check("the cue list shows the cue's effects", pub.get("fx") == ["Rainbow"], str(pub))
            e.act("save_show", name="cuefx")
            e2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
            try:
                e2.act("load_show", name="cuefx")
                check("a cue's effects survive save and load",
                      [f["name"] for f in e2.playbacks[0]["stack"][0].get("fx") or []] == ["rainbow"], "")
            finally:
                e2.shutdown()
            # part times: colour snaps, level keeps the cue's 4 s fade
            r = e.act("edit_cue", playback=1, cue=2, fade=4, times={"colour": 0})
            check("a cue part gets its own fade", r.get("ok") and e.playbacks[0]["stack"][1].get("times") == {"colour": 0.0}, str(r))
            r = e.act("edit_cue", playback=1, cue=2, times={"gobo": 1})
            check("an unknown part is refused", not r.get("ok"), str(r))
            t = [1000.0]
            e._clock = lambda: t[0]
            pb = e.playbacks[0]
            pb["index"] = 0
            pb["active"] = True
            pb["fade"] = None
            pb["target"] = None
            e.act("cue_go", playback=1, cue=2)
            t[0] += 2.0
            vals = e._pb_values(pb, t[0])[1]
            full = pb["stack"][1]["values"][1]
            colour_role = next(r for r in full if r in ("blue", "red", "green"))
            check("mid-fade: colour already there, level still on its way",
                  vals.get(colour_role) == full.get(colour_role), str((vals, full)))
            r = e.act("edit_cue", playback=1, cue=2, times={"colour": None})
            check("clearing the part puts it back on the cue's fade", "times" not in e.playbacks[0]["stack"][1], "")
            # a movement becomes a button in the first free slot
            r = e.act("quick_set", page=1, slot="free", button={"kind": "fx", "fx": "rainbow", "label": "Rainbow", "mode": "latch"})
            check("a button can go on the first free slot", r.get("ok") and r.get("id") == "q1-1", str(r))
            r = e.act("quick_set", page=1, slot="free", button={"kind": "flash"})
            check("...and the next one after it", r.get("id") == "q1-2", str(r))
        finally:
            e.shutdown()
    mv = (ROOT / "web" / "app" / "program" / "savedfx.js").read_text(encoding="utf-8")
    check("a movement, a saved effect or a roam becomes a button", "makeButton(" in mv and "makeHoldButton" in (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8"), "")
    dl = dialogs_js()
    check("the cue list shows effects and part times", "cue-fx" in dl and "Its parts in times of their own" in dl, "")


@suite("Cue lists: tracking, move in black, cue actions, blind")
def test_cue_modes() -> None:
    """Tracking / cue only / block, move in black, cue actions, blind."""
    print("Cue modes")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Moving Head", qty=2)
            heads = [h["head_no"] for h in e.patch]
            h1 = heads[0]
            check("a moving head with a dimmer", "dimmer" in e.patch[0]["map"] and "pan" in e.patch[0]["map"], str(e.patch[0]["map"]))

            def rec(vals, **kw):
                e.programmer = {h1: dict(vals)}
                return e.act("record_cue", playback=1, **kw)
            rec({"dimmer": 100, "pan": 10})
            rec({"pan": 200})
            rec({"red": 255})
            now = e._clock()
            e.act("cue_go", playback=1, cue=3)
            check("cue only (default): cue 3 holds only its own", e._pb_values(e.playbacks[0], now + 1).get(h1) == {"red": 255},
                  str(e._pb_values(e.playbacks[0], now + 1)))
            r = e.act("playback_mode", playback=1, tracking=True)
            check("tracking on", r.get("ok") and e.playbacks[0]["tracking"], str(r))
            e.act("cue_go", playback=1, cue=3)
            v = e._pb_values(e.playbacks[0], e._clock() + 1)[h1]
            check("tracking: cue 3 = 1 + 2 + 3", v == {"dimmer": 100, "pan": 200, "red": 255}, str(v))
            e.act("cue_set", playback=1, cue=3, block=True)
            e.act("cue_go", playback=1, cue=3)
            check("a block starts afresh", e._pb_values(e.playbacks[0], e._clock() + 1)[h1] == {"red": 255}, "")
            e.act("cue_set", playback=1, cue=3, block=False)
            rec({"dimmer": 50}, cue=1, mode="merge", cue_only=True)
            check("cue only in tracking: the next cue puts the old level back",
                  e.playbacks[0]["stack"][1]["values"][h1].get("dimmer") == 100, str(e.playbacks[0]["stack"][1]["values"]))
            e.act("cue_go", playback=1, cue=1)
            check("cue 1 has the new level", e._pb_values(e.playbacks[0], e._clock() + 1)[h1]["dimmer"] == 50, "")

            # move in black: cue A dark, cue B on somewhere else
            e.act("playback_mode", playback=2, mib=True)
            e.programmer = {h1: {"dimmer": 0, "pan": 0}}
            e.act("record_cue", playback=2, fade=0)
            e.programmer = {h1: {"dimmer": 100, "pan": 250, "tilt": 90}}
            e.act("record_cue", playback=2)
            e.act("cue_go", playback=2, cue=1)
            v = e._pb_values(e.playbacks[1], e._clock() + 1)[h1]
            check("move in black: dark, already at the next cue's pan/tilt", v == {"dimmer": 0, "pan": 250, "tilt": 90}, str(v))
            e.act("playback_mode", playback=2, mib=False)
            e.act("cue_go", playback=2, cue=1)
            check("MIB off: it stays where the cue says", e._pb_values(e.playbacks[1], e._clock() + 1)[h1]["pan"] == 0, "")

            # cue actions
            bad = e.act("cue_set", playback=2, cue=2, actions=[{"action": "patch_clear"}])
            check("a cue can't edit the show", not bad.get("ok"), str(bad))
            e.act("cue_set", playback=2, cue=2, actions=[{"action": "tempo_set", "args": {"bpm": 128}},
                                                         {"action": "cue_go", "args": {"playback": 1, "cue": 2}}])
            e.act("cue_go", playback=2, cue=2)
            check("cue actions play with the cue", round(e.tempo_public()["bpm"]) == 128 and e.playbacks[0]["index"] == 1,
                  f"{e.tempo_public()['bpm']} {e.playbacks[0]['index']}")
            e.act("cue_set", playback=1, cue=2, actions=[{"action": "cue_go", "args": {"playback": 2, "cue": 2}}])
            r = e.act("cue_go", playback=2, cue=2)
            check("a loop of cues stops", r.get("ok"), str(r))
            check("the list shows modes and actions", e._pb_public(e.playbacks[1])["mib"] is False
                  and e._pb_public(e.playbacks[1])["stack"][1]["actions"], "")

            # blind
            e.act("playback_release", playback=1)
            e.act("playback_release", playback=2)
            e.programmer = {h1: {"dimmer": 30}}
            r = e.act("blind", playback=1, cue=1)
            check("blind-edit a cue: its values come into the programmer", r.get("ok") and e.programmer.get(h1, {}).get("dimmer") == 50, str(e.programmer))
            e.programmer[h1]["dimmer"] = 80
            frame = e.build_frames()
            look = {x["n"]: x for x in e._looks()}
            uni, addr = e.patch[0]["universe"], e.patch[0]["address"]
            dim_slot = e.patch[0]["map"].index("dimmer")
            check("the rig keeps the live programmer", frame[uni][addr - 1 + dim_slot] < 200, str(frame[uni][addr - 1 + dim_slot]))
            check("3D shows the blind edit", look[h1]["a"] >= 0.79, str(look[h1]))
            e.act("record_cue", playback=1, cue=1)
            check("record puts it back into the cue", e.playbacks[0]["stack"][0]["values"][h1]["dimmer"] == 80, "")
            e.act("blind", state=False)
            check("blind off: the live programmer is back", e.programmer.get(h1) == {"dimmer": 30} and not e.blind_public()["on"], str(e.programmer))
            e.act("save_show", name="cm")
            e.act("playback_mode", playback=1, tracking=False)
            e.act("load_show", name="cm")
            check("tracking / MIB / block / actions are saved", e.playbacks[0]["tracking"] and e.playbacks[1]["stack"][1].get("actions"), "")
        finally:
            e.shutdown()


@suite("several things in a row: steps, waits, one undo, older macros")
def test_several() -> None:
    """Several things in a row: a button that presses buttons, types command
    lines, waits and goes on - what stands before the first wait is one undo
    step, a second press stops it; a cue does the same steps; the macros of
    older shows come in as such buttons."""
    print("several things in a row")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")

        def cmd(text):
            return {"action": "command", "args": {"text": text}}
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            r = e.act("quick_set", page=1, slot=1, button={"kind": "several", "label": "Walk-in", "steps": [cmd("1-4 dimmer 40"), cmd("  "), cmd("1-2 red")]})
            b = next((x for x in e.quick if x["id"] == "q1-1"), {})
            check("a button that types two lines (an empty one dropped)", r.get("ok") and [s["args"]["text"] for s in b["steps"]] == ["1-4 dimmer 40", "1-2 red"], str(r))
            r = e.act("quick_set", page=1, slot=9, button={"kind": "several", "steps": [{"action": "patch_clear", "args": {}}]})
            check("a step can't edit the show", not r.get("ok") and "can't" in r.get("error", ""), str(r))
            n0 = len(e._undo)
            r = e.act("quick_press", id="q1-1", down=True)
            check("it does every step", r.get("ok") and e.programmer[3].get("dimmer") == 40 and e.programmer[1].get("red") == 255, f"{r} {e.programmer}")
            check("...as ONE undo step, named after it", len(e._undo) == n0 + 1 and e._undo[-1]["label"] == "Walk-in", str(e._undo[-1:])[:200])
            e.act("undo")
            check("one undo takes all of it back", not e.programmer.get(3), str(e.programmer))
            e.act("quick_set", page=1, slot=2, button={"kind": "several", "label": "Half", "steps": [cmd("1-4 dimmer 70"), cmd("9-12 dimmer 50")]})
            n0 = len(e._undo)
            r = e.act("quick_press", id="q1-2", down=True)
            check("a step that can't work: nothing happens, and it says which", not r.get("ok") and "step 2" in r.get("error", "")
                  and not e.programmer.get(1) and len(e._undo) == n0, str(r))
            # a wait, and a button that stays on
            e.act("quick_set", page=1, slot=3, button={"kind": "look", "label": "Blue", "mode": "latch", "target": {"all": True}, "colour": "#0000ff", "level": 100})
            blue = next((x["id"] for x in e.quick if x["slot"] == 3 and x["page"] == 1), None)
            if blue is None:
                e.act("quick_set", page=1, slot=3, button={"kind": "flash", "label": "Blue", "mode": "latch", "target": {"all": True}})
                blue = "q1-3"
            r = e.act("quick_set", page=1, slot=4, button={"kind": "several", "label": "Drop", "steps": [
                {"action": "quick_press", "args": {"id": blue, "to": "on"}}, {"action": "wait", "args": {"s": 2}},
                {"action": "quick_press", "args": {"id": blue, "to": "off"}}, {"action": "master", "args": {"level": 50}}]})
            check("a button that presses another, waits, and lets it go", r.get("ok"), str(r))
            r = e.act("quick_press", id="q1-4", down=True)
            check("the first part happens at once, the rest waits", blue in e.quick_active and "q1-4" in e.several_runs and r["active"], str(r))
            check("...and it shows as going", "q1-4" in e._quick_public()["active"], str(e._quick_public()["active"]))
            at = e.several_runs["q1-4"]["at"]
            e._several_tick(at - 0.1)
            check("not before its time", blue in e.quick_active, "")
            e._several_tick(at + 0.01)
            check("...then the rest", blue not in e.quick_active and e.master == 50 and not e.several_runs, f"{e.master} {e.several_runs}")
            e.act("master", level=100)
            e.act("quick_press", id="q1-4", down=True)
            r = e.act("quick_press", id="q1-4", down=True)
            check("pressed again while it waits: it stops", not e.several_runs and "stopped" in r.get("summary", ""), str(r))
            e.act("quick_press", id="q1-4", down=True)
            e.act("quick_release_all")
            check("Release all stops it too", not e.several_runs, "")
            # itself: refused to run for ever
            loop = lambda b: {"kind": "several", "label": "Loop", "steps": [{"action": "quick_press", "args": {"id": b}}, {"action": "master", "args": {"level": 90}}]}
            check("a button can't press itself", not e.act("quick_set", page=1, slot=5, button=loop("q1-5")).get("ok"), "")
            e.act("quick_set", page=1, slot=5, button=loop("q1-1"))
            e.act("quick_set", page=1, slot=6, button=loop("q1-5"))
            e.act("quick_set", page=1, slot=5, button=loop("q1-6"))
            e.act("quick_press", id="q1-5", down=True)
            check("two that press each other come to an end", not e.several_runs and e.master == 90, f"{e.several_runs} {e.master}")
            e.act("master", level=100)
            # a cue does them too
            e.act("select_all")
            e.act("set_intensity", level=60)
            e.act("record_cue", playback=1, cue=1)
            r = e.act("cue_set", playback=1, cue=1, actions=[{"action": "wait", "args": {"s": 1}}, {"action": "quick_press", "args": {"id": blue, "to": "on"}}])
            check("a cue takes the same steps", r.get("ok"), str(r))
            e.act("cue_go", playback=1)
            check("...and plays them after its wait", "cue:1" in e.several_runs and blue not in e.quick_active, str(e.several_runs))
            e._several_tick(e.several_runs["cue:1"]["at"] + 0.01)
            check("...on time", blue in e.quick_active, "")
            e.act("save_show", name="sev")
            e.act("quick_clear", id="q1-1")
            e.act("load_show", name="sev")
            check("saved with the show", next(x for x in e.quick if x["id"] == "q1-1")["steps"][1]["args"]["text"] == "1-2 red" and not e.several_runs, "")
            # an older show's macros
            old = json.loads((tmp / "s" / "sev.json").read_text(encoding="utf-8")) if (tmp / "s" / "sev.json").exists() else e._show_payload()
            old["macros"] = [{"id": "m1", "name": "House look", "lines": ["1-4 at 90 -30", "3 at 50", "cue 2 at 40"]},
                             {"id": "m2", "name": "Red", "syntax": 2, "lines": ["1-4 red"]}]
            old["quick"] = [b for b in old["quick"] if b["id"] != "q1-1"] + [{"id": "q1-1", "page": 1, "slot": 1, "kind": "macro", "macro": "m2", "label": "Go red"}]
            old["playbacks"][0]["stack"][0]["actions"] = [{"action": "macro_run", "args": {"id": "m1"}}, {"action": "macro_run", "args": {"id": "Red"}}]
            new = e._macros_as_buttons(old)
            q = {b["id"] if "id" in b else f"q{b['page']}-{b['slot']}": b for b in new["quick"]}
            check("an old show's macro button does its lines", q["q1-1"]["kind"] == "several" and q["q1-1"]["steps"] == [cmd("1-4 red")] and "macro" not in q["q1-1"], str(q["q1-1"]))
            mine = [k for k, b in q.items() if b.get("label") == "House look"]
            check("...one without a button gets one, on a page called Macros", len(mine) == 1 and new["quick_names"].get(mine[0][1:].split("-")[0]) == "Macros", str(mine))
            check("...its old words rewritten (`at` was aim then)", [s["args"]["text"] for s in q[mine[0]]["steps"]] == ["1-4 aim 90 -30", "cue 3 at 50", "cue 2 at 40"], str(q[mine[0]]))
            check("...and its cue presses those buttons", new["playbacks"][0]["stack"][0]["actions"] == [
                {"action": "quick_press", "args": {"id": mine[0]}}, {"action": "quick_press", "args": {"id": "q1-1"}}], str(new["playbacks"][0]["stack"][0]["actions"]))
            check("...once: read in again it stays as it is", e._macros_as_buttons(new) == new and "macros" not in new, "")
            e._apply_show_payload(old, "old")
            check("the old show opens on this desk", any(b["label"] == "House look" and b["kind"] == "several" for b in e.quick), str([b["label"] for b in e.quick]))
            was = json.dumps(e.programmer, default=str)
            pk = e.peek({"button": "q1-1"})
            lit = [r for r in pk.get("rows") or [] if r["hex"] == "#ff3b30"]
            check("a picture of how it ends up, the lights themselves untouched", len(lit) == 4 and json.dumps(e.programmer, default=str) == was, str(pk)[:300])
        finally:
            e.shutdown()
    cj = (ROOT / "web" / "app" / "shell" / "cmdbar.js").read_text(encoding="utf-8")
    sl = (ROOT / "web" / "app" / "play" / "steplist.js").read_text(encoding="utf-8")
    offered = set(re.findall(r'^  \["(\w+)", "', sl, re.M))
    from app.engine.several import STEPS
    check("the editor offers every step the desk can do, for a button and for a cue", offered == set(STEPS)
          and "stepEditor" in (ROOT / "web" / "app" / "play" / "cuedialogs.js").read_text(encoding="utf-8")
          and "stepEditor" in (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8"), str(offered ^ set(STEPS)))
    check("the command box makes one", '"newButton", "several"' in cj and "openMacros" not in cj, "")


@suite("Next GO follows the playback in focus")
def test_next_go_focus() -> None:
    """Next GO previews the playback the operator is working with: the
    desk window tells the engine its focused playback, and the 3D (in any
    window) shows that playback's next cue - the DMX untouched."""
    print("Next GO follows the playback in focus")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "a.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=1, universe=1, address=1)
            e.act("select_heads", heads=[1])
            e.act("set_intensity", level=100)
            for pb, hexes in ((1, ("#ff0000", "#00ff00")), (2, ("#0000ff", "#ffffff"))):
                for hx in hexes:
                    e.act("set_colour", hex=hx)
                    e.act("record_cue", playback=pb)
            e.act("clear_programmer")
            e.act("cue_go", playback=1)                      # live: PB1 cue 1 (red); GO was last pressed on PB1
            wire = bytes(e.build_frames(time.monotonic())[1][:8])

            def shown():
                return {r["n"]: r for r in e.look_rows()}[1]["hex"].lower()
            e.act("vis_source", source="next")
            check("no focus told: the playback GO was last pressed on (PB1's next: green)", shown() == "#00ff00", shown())
            r = e.act("vis_source", focus=2)
            check("the desk says PB2 is in focus: the 3D shows PB2's next GO (its cue 1, blue)",
                  r["ok"] and shown() == "#0000ff" and e.vis_source["source"] == "next", shown())
            e.act("vis_source", source="output")
            e.act("vis_source", source="next")
            check("the focus is kept when the source is changed in the 3D window", shown() == "#0000ff", shown())
            e.act("vis_source", source="next", playback=1)
            check("a playback asked for by number still wins", shown() == "#00ff00", shown())
            check("the DMX never moved", bytes(e.build_frames(time.monotonic())[1][:8]) == wire, "")
            check("a focus on a playback that isn't there is refused", not e.act("vis_source", focus=999).get("ok"), "")
            check("telling the focus is not an undo step", "vis_source" not in str(e._undo_public()), str(e._undo_public())[:200])
        finally:
            e.shutdown()
    pj = (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8")
    check("the desk window tells the engine whenever the focused playback changes (GO and Back too)",
          'act("vis_source", { focus: n })' in pj and "tellFocus(n);" in pj
          and '() => { setFocus(n); run("cue_go"' in pj, "")


@suite("Notes on cues")
def test_cue_notes() -> None:
    """A note on a cue: kept, shown, and still there when it is recorded over."""
    print("Notes on cues")
    with _desk() as e:
        _show(e)
        r = e.act("cue_set", playback=1, cue=2, note="  wait for\nthe singer ")
        pub = next(p for p in e.snapshot()["playbacks"] if p["n"] == 1)["stack"][1]
        check("kept on one line and sent to the screens", r["ok"] and pub["note"] == "wait for the singer", str(pub.get("note")))
        e.act("select_heads", heads=[1])
        e.act("set_colour", hex="#00ff00")
        e.act("record_cue", playback=1, cue=2, mode="replace")
        check("recorded over: the note stays", _stack(e)[1].get("note") == "wait for the singer", "")
        e.act("cue_set", playback=1, cue=2, note="")
        check("emptied: gone", "note" not in _stack(e)[1], "")
        pb, deck = (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8"), (ROOT / "web" / "remote" / "cuedeck.js").read_text(encoding="utf-8")
        check("Play and the phone show it", "cue-note" in pb and "nxt.note" in deck, "")


def _all(e) -> str:
    return json.dumps([[p["stack"] for p in e.playbacks], e.presets, e.quick, e.groups, e.palettes], sort_keys=True, default=str)


@suite("The whole show: a light does as another light")
def test_whole_light_like() -> None:
    """A light does as another light: now, and in everything saved."""
    print("The whole show: a light does as another light")
    with _desk() as e:
        _show(e)
        was = _all(e)
        r = e.act("light_like", heads=[4], like=1, where="show")
        check("in every cue, look, button and group light 1 is in", r["ok"] and all(c["values"].get(4) == c["values"].get(1) for c in _stack(e))
              and 4 in e.groups[0]["heads"], str(r)[:300])
        check("...and light 3 is still in none", all(3 not in c["values"] for c in _stack(e)), "")
        e.act("undo")
        check("one Undo takes it all back", _all(e) == was, "")
        r = e.act("light_like", heads=[3], like=1, where="show", parts=["colour"])
        row = _stack(e)[0]["values"].get(3) or {}
        check("only its colour: no level comes along", r["ok"] and row.get("blue") == 255 and "dimmer" not in row, str(row))
        e.act("undo")
        e.act("clear_programmer")
        e.act("select_heads", heads=[1])
        e.act("set_colour", hex="#ff0000")
        e.act("light_like", heads=[2], like=1)
        check("just now: what light 1 does, on light 2, nothing saved", e.programmer.get(2, {}).get("red") == 255 and _all(e) == was, str(e.programmer))
        r = e.act("duplicate_heads", heads=[1])
        new = max(h["head_no"] for h in e.patch)
        check("a copied light is in the show at once", r["ok"] and all(new in c["values"] for c in _stack(e)), str(r)[:200])
        check("a light can't do as itself", not e.act("light_like", heads=[1], like=1, where="show")["ok"], "")


@suite("The whole show: one colour for another")
def test_whole_swap_colour() -> None:
    """One colour for another, in the whole show, seen first."""
    print("The whole show: one colour for another")
    with _desk() as e:
        _show(e)
        was = _all(e)
        cols = {c["hex"] for c in e.show_colours()}
        check("the show's colours are listed", {"#0000ff", "#ff0000"} <= cols, str(cols))
        seen = e.whole_change({"action": "swap_colour", "params": {"old": "#0000ff", "new": "#00ffff"}})
        check("pictures of before and after, and nothing changed yet", seen["ok"] and seen["cues"] == 2 and seen["pics"] and _all(e) == was, str(seen)[:200])
        r = e.act("swap_colour", old="#0000ff", new="#00ffff")
        rows = [c["values"][1] for c in _stack(e)]
        check("every blue became turquoise, the red stayed", r["ok"] and rows[0]["green"] == 255 and rows[2]["green"] == 255 and rows[1]["red"] == 255 and not rows[1].get("green"), str(rows))
        look = next(p for p in e.presets if p["name"] == "All blue")
        check("...in the looks too", "255" in str((look.get("values") or {}).get("green", "")) or any(v.get("green") == 255 for v in (look.get("each") or {}).values()), str(look)[:200])
        check("a cue called only Blue isn't called that any more", _stack(e)[2]["name"] != "Blue", _stack(e)[2]["name"])
        e.act("undo")
        check("one Undo takes it all back", _all(e) == was, "")
        e.act("swap_colour", old="#0000ff", new="#00ffff", playback=1, cues=[3])
        check("in some cues only", _stack(e)[2]["values"][1]["green"] == 255 and not _stack(e)[0]["values"][1].get("green"), "")


@suite("The whole show: several cues, copies, only a part")
def test_whole_cues() -> None:
    """Several cues at once; a cue copied; only a part of a look or a cue."""
    print("The whole show: several cues, copies, only a part")
    with _desk() as e:
        _show(e)
        was = _all(e)
        r = e.act("cues_edit", playback=1, cues=[1, 3], fade=5)
        check("the same fade for the picked ones", r["ok"] and [c["fade_s"] for c in _stack(e)] == [5.0, 2.0, 5.0], str([c["fade_s"] for c in _stack(e)]))
        e.act("undo")
        e.act("clear_programmer")
        e.act("select_heads", heads=[3])
        e.act("set_intensity", level=100)
        e.act("cues_edit", playback=1, cues=[1, 2], do="add")
        check("what is set in Program goes into them, the rest stays", [3 in c["values"] for c in _stack(e)] == [True, True, False] and _stack(e)[1]["values"][1]["red"] == 255, "")
        e.act("cues_edit", playback=1, cues=[1, 2], do="take", heads=[1], parts=["colour"])
        check("...and out again, one part of one light", "blue" not in _stack(e)[0]["values"].get(1, {}) and "blue" in _stack(e)[0]["values"][2], str(_stack(e)[0]["values"]))
        e.act("cues_edit", playback=1, cues=[1, 2], do="delete")
        check("several deleted, the rest numbered from 1", [(c["n"], c["name"]) for c in _stack(e)] == [(1, "Blue")], "")
        e.act("undo")
        e.act("cues_edit", playback=1, cues=[1], follow=4)
        pb = e.playbacks[0]
        check("the next one by itself after one cue: the list plays by itself there, the others still wait for GO",
              pb["follow"]["on"] and pb["stack"][0]["follow_s"] == 4 and pb["stack"][1].get("follow_s") == 0, str([c.get("follow_s") for c in pb["stack"]]))
        for _ in range(3):
            e.act("undo")
        check("each is one Undo", _all(e) == was, "")
        r = e.act("copy_cue", playback=1, cues=[2], to=3)
        check("a cue copied to another list", r["ok"] and [c["name"] for c in _stack(e, 3)] == ["Song"] and _stack(e, 3)[0]["values"][1]["red"] == 255, str(r)[:200])
        e.act("copy_cue", playback=1, cue=2)
        check("...and once more here, right after it", [c["name"] for c in _stack(e)][:3] == ["Doors", "Song", "Song 2"], str([c["name"] for c in _stack(e)]))
        e.act("clear_programmer")
        e.act("select_heads", heads=[4])
        e.act("include_preset", n=1, parts=["colour"])
        row = e.programmer.get(4) or {}
        check("only the colour of a look", row.get("blue") == 255 and "dimmer" not in row, str(row))
        e.act("clear_programmer")
        e.act("clear_selection")
        e.act("include_cue", playback=1, cue=2, parts=["intensity"])
        rows = list(e.programmer.values())
        check("only the level of a cue", rows and all("red" not in x and x.get("dimmer") for x in rows), str(e.programmer))
        check("a part that isn't one: said", not e.act("include_cue", playback=1, cue=2, parts=["smell"])["ok"], "")


@suite("Seeing a cue, look or button before it plays")
def test_peek() -> None:
    """Resting the pointer on a cue, a look, a button or a palette: what it
    would do, worked out on a copy of the desk - the desk itself, its
    programmer, its undo and its DMX frames stay exactly as they were."""
    print("Preview: a cue, a look, a button, a palette, without the lights")
    with tempfile.TemporaryDirectory() as td:
        e = _rig(Path(td))
        try:
            movers = [h["head_no"] for h in e.patch if "pan" in h["map"]]
            e.act("select_heads", heads=[1, 2, 3, 4])
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ff0000")
            e.act("record_cue", playback=1, name="Red", keep=True)
            e.act("set_colour", hex="#0000ff")
            e.act("record_cue", playback=1, name="Blue", keep=True)
            look = e.act("record_preset", name="Blue look")["n"]
            e.act("run_fx", name="colour_chase")
            e.act("record_preset", name="Chase")
            e.act("clear_programmer")
            e.act("clear_selection")
            e.act("quick_set", page=1, slot=1, button={"kind": "colour", "label": "Green", "colour": "#00ff00", "target": {"all": True}})
            e.act("quick_set", page=1, slot=2, button={"kind": "go", "label": "GO", "playback": 1})
            e.act("quick_set", page=1, slot=3, button={"kind": "label", "label": "Words"})
            ids = {b["label"]: b["id"] for b in e.quick}
            e.act("select_heads", heads=movers)
            e.act("set_intensity", level=100)
            e.act("set_position", pan=20000, tilt=42000)
            e.act("record_palette", kind="position", name="There")
            e.act("clear_programmer")
            e.act("select_heads", heads=[2])
            pal = e.palettes["position"][0]["n"]

            def desk():
                return json.dumps([e.programmer, e.fx, e.playbacks, sorted(e.quick_active), e.selected, len(e._undo),
                                   e.presets, e.palettes, e.quick, e.groups, e.patch], sort_keys=True, default=str)
            def frame():
                return {u: bytes(f) for u, f in e.build_frames().items()}
            sent = frame()
            red = e.peek({"cue": 1, "playback": 1})
            check("a cue: its lights in its colour, its name",
                  red["name"] == "Red" and all(r["hex"] == "#ff0000" and r["a"] > 0.9 for r in red["rows"] if r["n"] <= 4), str(red)[:300])
            check("...and the ones it doesn't light are dark", all(r["a"] == 0 for r in red["rows"] if r["n"] in movers), "")
            lk = e.peek({"look": look, "on": None})
            check("a look, with a light selected: on that light, as a tap would", lk["name"] == "Blue look" and lk["lights"] == [2], str(lk["lights"]))
            chase = e.peek({"look": e.presets[-1]["n"]})
            check("a look that moves comes with its movement, to play over and over", len(chase["steps"]) > 10 and chase["dt"] > 0, str(len(chase["steps"])))
            green = e.peek({"button": ids["Green"]})
            check("a colour button on dark lights: shown lit, or there would be nothing to see",
                  any(r["hex"] == "#00ff00" and r["a"] > 0.5 for r in green["rows"]) and green["lit"], str(green["lit"]))
            # a running button's own picture: only it, whatever else is on
            e.act("select_heads", heads=movers); e.act("set_intensity", level=100); e.act("set_colour", hex="#0000ff")
            both, alone = e.peek({"button": ids["Green"]}), e.peek({"button": ids["Green"], "alone": True})
            blue = lambda d: [r["n"] for r in d["rows"] if r["hex"] == "#0000ff" and r["a"] > 0.5]
            check("a button's own picture is only what it does, not what else is on", not blue(alone) and any(r["a"] > 0.5 for r in alone["rows"])
                  and (blue(both) or any(r["hex"] == "#00ff00" for r in both["rows"])), str([blue(both), blue(alone)]))
            e.act("clear_programmer"); e.act("select_heads", heads=[2])
            check("a GO button: the cue it would play", e.peek({"button": ids["GO"]})["name"] == "Red", "")
            e.act("clear_selection")
            was = desk()
            there = e.peek({"palette": pal, "kind": "position"})
            check("a position, nobody selected: the lights it was saved on", there["lights"] == movers, str(there["lights"]))
            check("the desk itself hasn't changed: programmer, effects, cue lists, buttons, undo", desk() == was, "")
            check("nor has what goes to the lights", frame() == sent, "")
            for bad in ({"cue": 99, "playback": 1}, {"button": ids["Words"]}, {}):
                try:
                    e.peek(bad)
                    ok = False
                except ValueError:
                    ok = True
                check(f"nothing to show for {bad or 'nothing'}: said in words", ok, "")

            # the small pictures: only what changed is sent again
            want = {"a": {"cue": 1, "playback": 1}, "b": {"look": look}, "c": {"button": ids["Words"]}}
            got = e.look_pics(want, {})
            have = {k: v["v"] for k, v in got["pics"].items() if v}
            check("pictures: a cue and a look have one, a heading has none", set(have) == {"a", "b"}, str(got["pics"])[:200])
            check("a picture row is short: number, level, colour...", got["pics"]["a"]["heads"][0][:3] == [1, 1, "#ff0000"], str(got["pics"]["a"]["heads"][0]))
            check("how far the moving lights turn comes with them", set(map(int, got["spans"])) == set(movers), str(got["spans"]))
            check("nothing changed: nothing sent", e.look_pics(want, have)["pics"] == {}, "")
            go = e.look_pics({"g": {"button": ids["GO"]}}, {})["pics"]["g"]
            check("a GO button's picture is the cue it would play", go["heads"] == got["pics"]["a"]["heads"], str(go)[:200])
            # one being set up has its picture too, before it is saved
            draft = {"kind": "colour", "colour": "#00ffff", "target": {"heads": [1, 2]}}
            d = e.look_pics({"d": {"draft": draft}}, {})["pics"]["d"]
            check("a button not saved yet has a picture, and none is made", d and [r[2] for r in d["heads"] if r[1] > 0] == ["#00ffff"] * 2 and desk() == was, str(d)[:200])
            check("...settings that make no button have none", e.look_pics({"d": {"draft": {"kind": "nonsense"}}}, {})["pics"]["d"] is None, "")
            e.act("select_heads", heads=[1, 2, 3, 4])
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ffff00")
            e.act("record_cue", playback=1, cue=1, mode="replace")
            again = e.look_pics(want, have)["pics"]
            check("a cue recorded over: that picture alone comes again", list(again) == ["a"] and again["a"]["heads"][0][2] == "#ffff00", str(again)[:200])

            # the timeline in colours: what every light does along the song, on a copy
            check("an empty timeline has no colours", e.song_colours()["cols"] == 0, "")
            e.act("clear_programmer")
            e.act("select_heads", heads=[1, 2, 3, 4]); e.act("set_intensity", level=100); e.act("set_colour", hex="#0000ff")
            blue_cue = e.act("record_cue", playback=1, name="Blue")["cue"]
            e.act("cue_set", playback=1, cue=blue_cue, actions=[{"action": "timeline_stop", "args": {}}])
            e.act("clear_programmer"); e.act("clear_selection")
            e.act("timeline_set", length=40)
            tr = e.act("timeline_track", kind="cue", playback=1)["id"]
            e.act("timeline_clip", track=tr, t=0, cue=1); e.act("timeline_clip", track=tr, t=20, cue=blue_cue)
            hit = e.act("timeline_track", kind="button")["id"]
            e.act("timeline_clip", track=hit, t=30.01, dur=0.05, button=ids["Green"])
            was, sent = desk() + str(e.tl), frame()
            song = e.song_colours()
            while song["more"]:
                nxt = e.song_colours(song["v"], len(song["rgb"]) // (6 * song["rows"]))
                song = {**nxt, "rgb": song["rgb"] + nxt["rgb"]}
            row, wide = [r[0] for r in e._song_stand_in()._song_rows()].index(1), 6 * song["rows"]
            at = lambda t: song["rgb"][int(t / song["dt"]) * wide + row * 6:][:6]  # noqa: E731
            check("the timeline in colours: a column for every moment of the song", len(song["rgb"]) == song["cols"] * wide and song["cols"] > 200, str(song["cols"]))
            check("...the light is yellow in the first cue and blue in the second", at(10) == "ffff00" and at(26) == "0000ff", f"{at(10)} {at(26)}")
            check("...a hit shorter than a column is still in it", at(30.01) == "00ff00" and at(31) == "0000ff", f"{at(30.01)} {at(31)}")
            check("...and the desk, its lights and its timeline are as they were", desk() + str(e.tl) == was and frame() == sent, "")
            check("...asked again with nothing changed: nothing sent", e.song_colours(song["v"], song["cols"])["rgb"] == "", "")
            now_at = e.peek({"at": 26})
            check("a moment of the timeline can be looked at", now_at["name"] == "0:26" and next(r for r in now_at["rows"] if r["n"] == 1)["hex"] == "#0000ff"
                  and desk() + str(e.tl) == was, str(now_at["rows"])[:200])
            e.act("timeline_track", id=hit, mute=True)
            check("a track muted: the colours are worked out anew", e.song_colours()["v"] != song["v"], "")

            # one speed for all the lights: the picture shows the colours it goes through
            e.act("quick_set", page=1, slot=4, button={"kind": "fx", "label": "Rainbow", "fx": "rainbow", "target": {"all": True}})
            rid = next(b["id"] for b in e.quick if b["label"] == "Rainbow")
            pic = e.look_pics({"r": {"button": rid}}, {})["pics"]["r"]["heads"]
            check("a rainbow's picture has more than one colour", len({r[2] for r in pic if r[1] > 0.02}) > 2, str(pic)[:200])
        finally:
            e.shutdown()


@suite("Cue cards and the selection")
def test_cards() -> None:
    """The cue cards' time bar, and the selection box: one light at a time,
    and the four picks drawn on screen are the ones the desk takes."""
    print("Cue cards and the selection: time left, one at a time, the picks")
    with tempfile.TemporaryDirectory() as td:
        e = _rig(Path(td))
        t = [100.0]
        e._clock = lambda: t[0]
        e.act("select_all")
        e.act("set_attribute", attribute="red", value=1.0)
        e.act("set_attribute", attribute="dimmer", value=1.0)
        e.act("record_cue", playback=1, name="Red", fade=4)
        row = lambda: next(p for p in e.lite()["playbacks"] if p["n"] == 1)
        check("nothing fades: no time bar", row()["fading"] is None, str(row()["fading"]))
        e.act("cue_go", playback=1)
        t[0] += 1.0
        check("a cue coming in: how far, of how long", row()["fading"] == [1.0, 4.0], str(row()["fading"]))
        t[0] += 4.0
        check("...and gone once it is there", row()["fading"] is None, str(row()["fading"]))
        e.act("select_heads", heads=[1, 2, 3])
        check("several selected: not going through them yet", e.lite()["step"] is None, str(e.lite()["step"]))
        e.act("select_step", step="next")
        e.act("select_step", step="next")
        check("one at a time: which one, of how many", e.lite()["step"] == [2, 3] and e.selected == [2], f"{e.lite()['step']} {e.selected}")
        e.act("select_step", step="all")
        check("all of them again", e.lite()["step"] is None and sorted(e.selected) == [1, 2, 3], str(e.selected))
        # the same picks on screen as on the desk, lights hung in any order
        for h, x in zip(e.patch, (3.0, -2.0, 0.5, -4.0, 1.0, 1.0)):
            h["x"] = x
        heads = [5, 1, 4, 2, 6]
        rows = [{"head_no": h["head_no"], "x": h["x"]} for h in e.patch]
        js = (ROOT / "web" / "app" / "program" / "selbar.js").read_text(encoding="utf-8")
        fn = js[js.index("export function splitOf"):js.index("// the dots of a pick")].replace("export ", "").replace("rows = patch()", "rows")
        code = fn + f"\nconst r = {json.dumps(rows)}; console.log(JSON.stringify(['odd','even','left','right'].map((s) => splitOf({heads}, s, r).sort((a, b) => a - b))));"
        try:
            got = json.loads(subprocess.run(["node", "-e", code], capture_output=True, text=True, timeout=30, check=True).stdout)
        except FileNotFoundError:
            check("node isn't here: skipped", True, "")
            return
        want = [sorted(e._split_heads(heads, s)) for s in ("odd", "even", "left", "right")]
        check("Odd, Even, Left, Right: shown exactly as the desk takes them", got == want, f"{got} != {want}")
