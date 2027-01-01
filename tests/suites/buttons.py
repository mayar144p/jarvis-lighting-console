"""Making buttons: looks, pages, tiles, profiles, the show surface."""
from __future__ import annotations

import json
import math
import random
import re
import tempfile
from pathlib import Path
from app import config
from tests import fakes
from app.lights import fixtures
from tests.common import ROOT, _desk, _stack, check, suite


@suite("quick buttons")
def test_quick_buttons() -> None:
    """Quick buttons (flash, strobe, colour, kill, fx, go) and aim_at."""
    print("quick buttons and aim")

    from app.engine import core as eng
    from app.connect import merge

    # the override layer on its own
    head = {"head_no": 1, "map": ["dimmer", "red", "green", "blue"]}
    out = merge.resolve_head(head, {}, [], over={"level": 100})
    check("flash lifts a dark head to full", out["dimmer"] == 100, str(out))
    out = merge.resolve_head(head, {1: {"dimmer": 80}}, [], over={"kill": True})
    check("kill takes it to nothing", out["dimmer"] == 0, str(out))
    out = merge.resolve_head(head, {}, [], over={"level": 100}, blackout=True)
    check("blackout still beats a flash", out["dimmer"] == 0, str(out))
    out = merge.resolve_head(head, {}, [], over={"level": 100}, master=50)
    check("and the grand master still scales it", out["dimmer"] == 50, str(out))
    out = merge.resolve_head(head, {1: {"red": 255}}, [], over={"set": {"blue": 255, "red": 0}})
    check("a colour bump replaces the colour", out["red"] == 0 and out["blue"] == 255, str(out))
    lit = [merge.resolve_head(head, {}, [], over={"level": 100, "strobe": 10},
                              now=100 + i / 400)["dimmer"] for i in range(400)]
    frac = sum(1 for v in lit if v) / 400
    check("a strobe gates the light in time on the wire", 0.2 < frac < 0.5, str(frac))
    gate = {"head_no": 2, "map": ["pan", "tilt", "shutter", "red"]}
    out = merge.resolve_head(gate, {2: {"shutter": 200, "red": 90}}, [], blackout=True, gate_closed=None)
    check("a shutter that is open at 0 is not 'closed' to 0 (colour goes to 0 instead)",
          out["shutter"] == 200 and out["red"] == 0, str(out))

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "q.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.ensure_venue()
            e.act("add_heads", query="Moving Head Spot 16ch", qty=4)
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            r = e.act("quick_defaults")
            check("suggested buttons fit the rig",
                  r["ok"] and any(b["label"] == "Flash all" for b in e.quick)
                  and any(b["target"].get("type") == "par" for b in e.quick), r.get("error") or "")
            check("but never overwrite a page silently",
                  e.act("quick_defaults")["ok"] is False, "")
            check("setting buttons up is an undo step",
                  e.act("undo")["ok"] and not e.quick, "")
            e.act("quick_defaults")
            flash = next(b for b in e.quick if b["label"] == "Flash all")
            before = len(e._undo)
            e.act("quick_press", id=flash["id"], down=True)
            looks = e._looks()
            check("holding Flash all lights every head", all(r["a"] == 1.0 for r in looks),
                  str([r["a"] for r in looks]))
            check("pressing a button is not an undo step", len(e._undo) == before, "")
            e.act("quick_press", id=flash["id"], down=False)
            check("releasing it lets go", not any(r["a"] > 0 for r in e._looks()), "")
            red = next(b for b in e.quick if b["label"] == "All Red")
            e.act("select_all")
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#0000ff")
            e.act("quick_press", id=red["id"], down=True)
            pars = [r for r in e._looks() if e._head(r["n"])["model"].startswith("LED PAR")]
            check("a colour bump turns the PARs red while held",
                  all(r["hex"].lower().startswith("#ff00") for r in pars), str([r["hex"] for r in pars]))
            e.act("quick_press", id=red["id"], down=False)
            fx_btn = next(b for b in e.quick if b["kind"] == "fx")
            e.act("quick_press", id=fx_btn["id"], down=True)
            n_fx = len(e.fx)
            e.act("quick_press", id=fx_btn["id"], down=False)
            check("an effect button latches (release does not stop it)", len(e.fx) == n_fx >= 1, "")
            e.act("quick_press", id=fx_btn["id"], down=True)
            check("and a second press stops it", len(e.fx) == n_fx - 1, str(len(e.fx)))
            r = e.act("quick_set", page=2, slot=1, button={"kind": "colour", "label": "x"})
            check("a colour button without a colour is refused", r["ok"] is False, "")
            r = e.act("quick_set", page=2, slot=1, button={"kind": "strobe", "hz": 99, "target": {"group": 7}})
            check("values are clamped (strobe rate <= 30 Hz: a light's own strobe)",
                  r["ok"] and r["button"]["hz"] == 30, json.dumps(r.get("button")))
            e.act("save_show", name="qb")
            e2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
            try:
                e2.act("load_show", name="qb")
                check("buttons travel with the show file",
                      any(b["label"] == "Flash all" for b in e2.quick) and not e2.quick_active, "")
            finally:
                e2.shutdown()

            # aim_at: every mover's beam, recomputed the way the 3D view
            # draws it, passes through the target
            e.act("select_all")
            r = e.act("aim_at", x=1.0, y=0.5, z=9.0)
            check("aim_at aims the movers and skips the PARs",
                  r["ok"] and len(r["heads"]) == 4 and len(r["skipped"]) == 4, r.get("summary"))
            worst = 0.0
            for row in e._looks():
                if "pan" not in row:
                    continue
                h = e._head(row["n"])
                rng = row.get("deg") or {}
                pr, tr = rng.get("pan", [-270, 270]), rng.get("tilt", [-135, 135])
                p = math.radians(pr[0] + row["pan"] * (pr[1] - pr[0]))
                t = math.radians(tr[0] + row["tilt"] * (tr[1] - tr[0]))
                d = [math.sin(t) * math.sin(p), math.cos(t), math.sin(t) * math.cos(p)]
                hung = h.get("stance") == "hang"
                if hung:
                    d = [-d[0], -d[1], d[2]]
                from app.lights import fixture_kind as _fk
                dsc = _fk.describe(h)
                piv = dsc.get("pivot", 0.4)
                o = [h["x"], h["y"] + (-piv if hung else piv), h["z"]]      # the model's tilt axis
                v = [(1.0, 0.5, 9.0)[i] - o[i] for i in range(3)]
                along = sum(v[i] * d[i] for i in range(3))
                off = math.sqrt(max(0.0, sum(x * x for x in v) - along * along))
                # (half a step of an 8-bit pan and tilt is as near as the light can turn)
                near = along * math.radians(math.hypot((pr[1] - pr[0]) / 510, (tr[1] - tr[0]) / 510)) + 0.02
                worst = max(worst, off / near)
            check("each beam passes the target as near as the light's own steps allow", worst <= 1.0, f"{worst:.2f} x")
            e.act("venue_add", item={"kind": "mark", "name": "Singer", "x": -2, "z": 2, "y": 0.8})
            r = e.act("aim_at", mark="singer")
            check("aim_at a performer mark by name", r["ok"] and r["target"][0] == -2, r.get("error") or "")
        finally:
            e.shutdown()


@suite("buttons as customisable as possible")
def test_custom_buttons() -> None:
    """A button picks its lights (and odd / even / left / right of them),
    does any mix of level, dim, colour, strobe, blackout and effects - or the
    look on stage, captured - and behaves as hold, on/off or a timed shot,
    with an off-timer and radio groups; pages have names and buttons move."""
    print("custom buttons (mix, capture, dim, split, timer, radio, pages)")
    import time as _t

    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "q.db"
        fixtures.store_parsed(db, fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json"), "ofl")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=4, universe=1, address=1)
            m = e.patch[0]["map"]
            di = m.index("dimmer")
            e.act("select_all")
            e.act("set_intensity", level=80)
            r = e.act("quick_set", page=1, slot=1, button={"kind": "custom", "label": "Dim 30", "dim": 30, "mode": "latch"})
            check("a Dim button is a custom button with a ceiling", r.get("ok") and r["button"]["dim"] == 30, str(r))
            e.act("quick_press", id="q1-1")
            check("...and holds the lights DOWN to its level (80% -> 30%)",
                  e.build_frames()[1][di] == 76,
                  str(e.build_frames()[1][di]))
            e.act("quick_press", id="q1-1")
            check("...and lets go on the second press", e.build_frames()[1][di] == 204, str(e.build_frames()[1][di]))

            e.act("set_colour", hex="#ff0000")
            e.act("run_fx", name="circle", params={"size": 30, "arc": 180, "direction": -1})
            r = e.act("quick_set", page=1, slot=2, button={"label": "Red half turn", "capture": True, "mode": "latch",
                                                           "target": {"heads": [1, 2, 3, 4]}})
            b = r.get("button") or {}
            check("'From the stage' captures the programmer and the running effect",
                  r.get("ok") and b.get("kind") == "custom" and b.get("values", {}).get("1", {}).get("wheel") is not None
                  and b.get("fx_list", [{}])[0].get("name") == "circle"
                  and b["fx_list"][0]["params"].get("arc") == 180, str(b)[:300])
            e.act("clear_programmer")
            e.act("quick_press", id="q1-2")
            check("...pressing it brings the colour and the half turn back",
                  [f.get("lib") for f in e.fx] == ["circle"] and e.build_frames()[1][m.index("wheel")] > 0,
                  str([f.get("lib") for f in e.fx]))
            e.act("quick_press", id="q1-2")
            check("...and switching it off stops its effect", not e.fx, str(e.fx))
            r = e.act("quick_set", page=1, slot=3, button={"kind": "custom", "label": "nothing"})
            check("a custom button that does nothing is refused", not r.get("ok"), str(r))
            r = e.act("quick_set", page=1, slot=3, button={"kind": "custom", "label": "Mix", "colour": "#0033ff",
                                                           "hz": 8, "fx_list": [{"name": "pan_sweep",
                                                                                 "params": {"arc": 90}}]})
            check("a Mix button combines colour, strobe and an effect", r.get("ok") and r["button"]["hz"] == 8
                  and r["button"]["fx_list"][0]["params"] == {"arc": 90.0}, str(r.get("button")))

            # the picture on a tile: its lights left to right, in the colours they get
            pics = {b["id"]: b.get("pic") for b in e.snapshot()["quick"]["buttons"]}
            check("a Look button has its picture (lights in their colours, its effects); saved shows don't keep it",
                  set((pics["q1-3"] or {}).get("lights") or []) == {"#0033ff"} and pics["q1-3"]["fx"] == ["pan_sweep"]
                  and not any("pic" in b for b in e.quick), str(pics.get("q1-3")))
            e.moves = [{"id": "m9", "name": "Wide", "lib": "circle", "params": {"size": 30}}]
            r = e.act("quick_set", page=1, slot=30, button={"kind": "custom", "label": "Red wide", "colour": "#ff0000",
                                                            "mode": "latch", "fx_list": [{"name": "move:m9"}]})
            e.act("quick_press", id="q1-30")
            check("one of My moves mixes with a colour on one button", r.get("ok") and [f.get("lib") for f in e.fx] == ["circle"], str(r))
            e.act("quick_press", id="q1-30")
            e.moves = []
            e.act("quick_press", id="q1-30")
            check("...and a move deleted since leaves the colour", "q1-30" in e.quick_active and not e.fx, str(e.fx))
            e.act("quick_press", id="q1-30")
            e.act("quick_set", page=1, slot=30, clear=True)

            e.act("quick_set", page=1, slot=4, button={"kind": "flash", "label": "Odd", "mode": "tap", "seconds": 0.3,
                                                       "target": {"all": True, "split": "odd"}})
            e.act("quick_press", id="q1-4")
            check("split: odd lights only", e.quick_active["q1-4"]["heads"] == [1, 3], str(e.quick_active.get("q1-4")))
            e.act("quick_press", id="q1-4", down=False)
            check("a timed shot stays on after the finger lifts", "q1-4" in e.quick_active, "")
            _t.sleep(0.35)
            e.build_frames()
            check("...and lets go by itself when its time is up", "q1-4" not in e.quick_active, "")
            e.act("quick_set", page=1, slot=5, button={"kind": "flash", "target": {"all": True, "split": "left"}})
            e.act("quick_press", id="q1-5")
            check("split: the left half by where they hang", len(e.quick_active["q1-5"]["heads"]) == 2, "")
            e.act("quick_press", id="q1-5", down=False)

            for slot, hexc in ((6, "#00ff00"), (7, "#0000ff")):
                e.act("quick_set", page=1, slot=slot, button={"kind": "colour", "colour": hexc, "mode": "latch",
                                                              "exclusive": "colours"})
            e.act("quick_press", id="q1-6")
            e.act("quick_press", id="q1-7")
            check("a radio group: one colour at a time", "q1-7" in e.quick_active and "q1-6" not in e.quick_active,
                  str(sorted(e.quick_active)))
            r = e.act("quick_set", page=1, slot=8, button={"kind": "flash", "tint": "#ec4899", "label": "Pink tile"})
            check("a button has its own tile colour", r["button"].get("tint") == "#ec4899", "")
            r = e.act("quick_set", page=1, slot=9, button={"kind": "fx", "fx": "circle", "params": {"arc": 180, "size": 40}})
            check("an Effect button keeps its knobs (arc, size)", r["button"].get("params") == {"arc": 180.0, "size": 40.0}, "")

            e.act("quick_page", page=5, name="Drops")
            check("pages have names, and there are 32", e.snapshot()["quick"]["names"].get("5") == "Drops"
                  and e.snapshot()["quick"]["pages"] == 32, str(e.snapshot()["quick"].get("names")))
            e.act("quick_move", page=1, slot=8, to_page=5, to_slot=1)
            check("a button moves to another page", any(b["id"] == "q5-1" for b in e.quick)
                  and not any(b["id"] == "q1-8" for b in e.quick), "")
            e.act("quick_move", page=5, slot=1, to_slot=2, copy=True)
            check("...or is copied", {"q5-1", "q5-2"} <= {b["id"] for b in e.quick}, "")
            e.act("quick_move", page=1, slot=6, to_slot=7)
            b6 = next(b for b in e.quick if b["id"] == "q1-6")
            check("moving onto a button swaps them", b6["colour"] == "#0000ff", str(b6))
            e.act("save_show", name="btns")
            e.act("quick_page", page=5, name="")
            e.act("load_show", name="btns")
            check("page names are saved with the show", (e.quick_names or {}).get("5") == "Drops", str(e.quick_names))
        finally:
            e.shutdown()
    js = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the editor offers every option as a tap",
          all(k in js for k in ('b.capture = true', '"Hold down"', "SPLITS", "exclusive", "quick_move",
                                "quick_page", "Timed shot", '"Leave it"')), "")
    kinds = re.search(r"const BUTTONS = \[(.*?)\n\];", js, re.S).group(1)
    check("ten kinds of button, one of them for everything lights do (Look); STOP covers E-stop and KILL FX",
          len(re.findall(r'^  \["(\w+)", "', kinds, re.M)) == 10 and '["look", "Look"' in kinds
          and 'does === "fxkill" ? "stop"' in js and "function kindOf(s)" in js, "")


@suite("buttons: fade in / out and a keyboard key")
def test_button_fades() -> None:
    """A button can fade its brightness in when pressed and out when let go,
    and be played from a key on the keyboard."""
    print("button fades and keys")
    import time as _t

    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=1, universe=1, address=1)
            di = e.patch[0]["map"].index("dimmer")
            e.act("select_all")
            e.act("set_colour", hex="#ff0000")
            e.act("set_intensity", level=0)
            r = e.act("quick_set", page=1, slot=1, button={"kind": "flash", "fade_in": 0.6, "fade_out": 0.6,
                                                           "key": "Q", "mode": "hold"})
            check("a button keeps its fades and its key", r["button"].get("fade_in") == 0.6
                  and r["button"].get("key") == "q", str(r.get("button")))
            e.act("quick_press", id="q1-1")
            _t.sleep(0.25)
            mid = e.build_frames()[1][di]
            _t.sleep(0.5)
            full = e.build_frames()[1][di]
            check("it fades in (part way, then full)", 40 < mid < 220 and full == 255, str((mid, full)))
            e.act("quick_press", id="q1-1", down=False)
            _t.sleep(0.25)
            going = e.build_frames()[1][di]
            check("...and fades out when let go", 40 < going < 220 and "q1-1" in e.quick_active, str(going))
            _t.sleep(0.5)
            e.build_frames()
            check("...then lets go", e.build_frames()[1][di] == 0 and "q1-1" not in e.quick_active, "")
            e.act("quick_set", page=1, slot=2, button={"kind": "custom", "dim": 20, "fade_in": 0.5, "mode": "latch"})
            e.act("set_intensity", level=100)
            e.act("quick_press", id="q1-2")
            _t.sleep(0.2)
            easing = e.build_frames()[1][di]
            check("a dim button eases down to its level", 60 < easing < 255, str(easing))
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the editor sets fades and a key; keys play buttons", "fade_in" in qb and "RESERVED" in qb and '"keydown"' in qb, "")


@suite("buttons: big tiles and icons")
def test_button_tiles() -> None:
    """A button can be 2 wide, 2 tall or both, and carry an icon; the
    editor offers exactly the icons the engine accepts."""
    print("button tiles (size and icon)")

    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("quick_set", page=1, slot=1, button={"kind": "blackout", "size": "big", "icon": "moon"})
            b = r.get("button") or {}
            check("a button keeps its size and icon", b.get("size") == "big" and b.get("icon") == "moon", str(b))
            r = e.act("quick_set", page=1, slot=2, button={"kind": "blackout", "size": "normal"})
            check("normal size is not stored", "size" not in (r.get("button") or {}), str(r.get("button")))
            r = e.act("quick_set", page=1, slot=3, button={"kind": "blackout", "size": "huge"})
            check("an unknown size is refused", not r.get("ok"), str(r))
            r = e.act("quick_set", page=1, slot=3, button={"kind": "blackout", "icon": "<svg>"})
            check("an unknown icon is refused", not r.get("ok"), str(r))
            r = e.act("quick_move", page=1, slot=1, to_page=2, to_slot=5)
            moved = [x for x in e.quick if x["page"] == 2 and x["slot"] == 5]
            check("moving a button keeps its size and icon", bool(moved) and moved[0].get("size") == "big"
                  and moved[0].get("icon") == "moon", str(moved))
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    m = re.search(r"const ICONS = \{(.*?)\n\};", qb, re.S)
    ui = set(re.findall(r"^\s+(\w+):", m.group(1), re.M)) if m else set()
    check("the editor's icons are the engine's icons", ui == set(eng.Engine.QUICK_ICONS),
          str(ui ^ set(eng.Engine.QUICK_ICONS)))
    check("big tiles span the grid and cover the slots under them", "gridColumn" in qb and "covered" in qb, "")


@suite("buttons: a speed of their own")
def test_button_speed() -> None:
    """A button's effects run at its own speed, changeable live, and can
    ignore the Speed master."""
    print("button speed")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=2, universe=1, address=1)
            r = e.act("quick_set", page=1, slot=1, button={"kind": "fx", "fx": "rainbow", "mode": "latch", "rate": 2})
            check("a button keeps its speed", (r.get("button") or {}).get("rate") == 2.0, str(r.get("button")))
            e.act("quick_press", id="q1-1")
            row = next((f for f in e.fx if f["id"] in e.quick_active["q1-1"]["fx_ids"]), {})
            check("its effect runs at that speed", row.get("rate") == 2.0, str(row.get("rate")))

            def advance(secs):
                t0 = row.get("_last", row["t0"])
                v0 = row.get("_v", 0.0)
                e._fx_values(t0 + secs)
                return row["_v"] - v0

            e.act("speed_master", value=0.5)
            check("...times the Speed master", abs(advance(1.0) - 1.0) < 1e-6, "")
            r = e.act("quick_rate", id="q1-1", rate=3, free=True)
            check("the speed changes live, and it can ignore the master",
                  r.get("ok") and abs(advance(1.0) - 3.0) < 1e-6, str(r))
            r = e.act("quick_rate", id="q1-1", rate=1, free=False)
            b = next(x for x in e.quick if x["id"] == "q1-1")
            check("back to normal stores nothing", "rate" not in b and "free" not in b, str(b))
            check("changing the speed is not an undo step", "quick_rate" in eng.UNDO_EXCLUDED, "")
            e.act("quick_set", page=1, slot=2, button={"kind": "flash"})
            r = e.act("quick_rate", id="q1-2", rate=2)
            check("a button without effects has no speed", not r.get("ok"), str(r))
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the tile changes speed by scroll and right-click", '"wheel"' in qb and '"contextmenu"' in qb
          and "quick_rate" in qb, "")


@suite("buttons: a MIDI note per button")
def test_button_midi() -> None:
    """A MIDI note given to a button plays it (ahead of the map file), a
    hold button lets go on note off, and the last note is kept for Learn."""
    print("button MIDI notes")
    from app.engine import core as eng
    from app.connect import midi

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            r = e.act("quick_set", page=1, slot=1, button={"kind": "flash", "mode": "hold", "midi": 36})
            check("a button keeps its MIDI note", (r.get("button") or {}).get("midi") == 36, str(r.get("button")))
            r = e.act("quick_set", page=1, slot=2, button={"kind": "flash", "midi": 200})
            check("a note past 127 is refused", not r.get("ok"), str(r))
            e.act("quick_set", page=1, slot=3, button={"kind": "fx", "fx": "rainbow", "mode": "latch", "midi": 40})
            m = midi.MidiManager(e, mapper=midi.MidiMapper(), source=fakes.FakeMidiSource(), devices=[])
            m.handle(midi.parse_short(0x90, 36, 100))
            check("the note plays the button, not the map's GO",
                  "q1-1" in e.quick_active and not e.playbacks[0]["active"], str(list(e.quick_active)))
            check("the last note is kept for Learn", (m.status.get("last_note") or {}).get("number") == 36,
                  str(m.status.get("last_note")))
            m.handle(midi.parse_short(0x80, 36, 0))
            check("note off lets go of a hold button", "q1-1" not in e.quick_active, str(list(e.quick_active)))
            m.handle(midi.parse_short(0x90, 40, 100))
            m.handle(midi.parse_short(0x80, 40, 0))
            check("an on / off button stays on after note off", "q1-3" in e.quick_active, "")
            m.handle(midi.parse_short(0x90, 40, 100))
            check("...and the next note turns it off", "q1-3" not in e.quick_active, "")
            m.handle(midi.parse_short(0x90, 50, 100))
            check("other notes still go to the map", (m.status.get("last_note") or {}).get("number") == 50, "")
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the editor learns a note from the MIDI input", "learnMidi" in qb and "last_note" in qb, "")
    wm = (ROOT / "web" / "app" / "connect" / "webmidi.js").read_text(encoding="utf-8")
    check("a controller on this computer plays buttons too (Web MIDI, off until switched on)",
          "requestMIDIAccess" in wm and "onNote(" in qb and "haze.webmidi" in wm, "")
    check("speed by touch: the tile's speed badge opens the menu", 'closest(".qrate")' in qb, "")


@suite("group chips flash when held; laser looks make buttons")
def test_group_flash_laser_button() -> None:
    """Holding a group chip flashes that group (never stored); the Laser
    tab turns the laser look in the programmer into an on / off button."""
    print("group flash and laser buttons")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        fixtures.store_parsed(db, fixlib.load("haze", "laserworld/beambar-10b-mk3"), "haze:laserworld/beambar-10b-mk3")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=2, universe=1, address=1)
            e.act("add_heads", query="BeamBar 10B MK3", qty=1, universe=1, address=40)
            e.act("group_create", name="Left", heads=[1])
            di = e.patch[0]["map"].index("dimmer")
            dim2 = e.patch[1]["address"] - 1 + e.patch[1]["map"].index("dimmer")
            undo_before = len(e._undo)
            r = e.act("group_flash", group=1, down=True)
            f = e.build_frames()[1]
            check("holding a group chip flashes that group only", r.get("ok") and f[di] == 255 and f[dim2] == 0,
                  str((r, f[di], f[dim2])))
            e.act("group_flash", down=False)
            check("...and letting go ends it", e.build_frames()[1][di] == 0 and "flash:chip" not in e.quick_active, "")
            check("a group flash is not an undo step", len(e._undo) == undo_before, "")
            r = e.act("group_flash", auto="kind:nothing", down=True)
            check("a group with no lights says so", not r.get("ok"), str(r))
            e.act("select_heads", heads=[3])
            e.act("set_attribute", attribute="laser_beam1", value=255)
            e.act("set_attribute", attribute="laser_beam3", value=200)
            r = e.act("quick_from_laser", heads=[3], label="Beams 1+3")
            b = r.get("button") or {}
            check("the laser look becomes an on / off laser button", r.get("ok") and b.get("kind") == "laser"
                  and b.get("mode") == "latch" and b.get("target") == {"heads": [3]}
                  and b.get("values", {}).get("laser_beam1") == 255 and b["values"].get("laser_beam3") == 200, str(r))
            r = e.act("quick_from_laser", heads=[1])
            check("a PAR can't make a laser button", not r.get("ok"), str(r))
            # a group fader dims a beam bar's beams too
            e.act("clear")
            e.act("group_create", name="Lazers", heads=[3])
            g = e.groups[-1]
            e.act("fx_arm", on=True)
            e.act("quick_press", id=b["id"])
            lz = e.patch[2]
            b1 = lz["address"] - 1 + lz["map"].index("laser_beam1")
            full = e.build_frames()[1][b1]
            e.act("group_master", group=g.get("n", 2), level=50)
            half = e.build_frames()[1][b1]
            e.act("group_master", group=g.get("n", 2), level=0)
            dark = e.build_frames()[1][b1]
            check("a group fader dims a laser's beams (full, half, dark)", (full, half, dark) == (255, 127, 0),
                  str((full, half, dark)))
            e.act("group_master", group=g.get("n", 2), level=100)
            e.act("fx_kill")
        finally:
            e.shutdown()
    fx = (ROOT / "web" / "app" / "program" / "fxpanel.js").read_text(encoding="utf-8")
    check("the Laser tab records a cue and makes a button", "quick_from_laser" in fx and "openCueDialog" in fx, "")


@suite("Button looks: size, shape, fill, text, icons; a page's grid")
def test_button_looks() -> None:
    """Buttons as customisable as they look: any size (1-4 across, 1-3
    down; the old wide / tall / big still read), shape, fill, text size,
    name only, blinking while on, icon only, 33 icons; a page's own grid
    (buttons across, rows, row height); a look copied onto other buttons.
    All of it saved, undone and kept by the autosave; what a button DOES
    is never touched by its look."""
    print("Button looks: size, shape, fill, text, icons; a page's own grid")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            r = e.act("quick_set", page=1, slot=1, button={
                "kind": "colour", "colour": "#ff0000", "label": "Red", "w": 3, "h": 2, "shape": "circle", "fill": "solid",
                "text": "xl", "plain": True, "blink": True, "icon": "party", "icon_only": True})
            b = r.get("button") or {}
            check("a tile 3 across and 2 down, round, solid, big text, name only, blinking, icon only",
                  (b.get("w"), b.get("h"), b.get("shape"), b.get("fill"), b.get("text"), b.get("plain"), b.get("blink"), b.get("icon_only"))
                  == (3, 2, "circle", "solid", "xl", True, True, True) and "size" not in b, str(b))
            b = e.act("quick_set", page=1, slot=9, button={"kind": "blackout", "size": "big"}).get("button") or {}
            check("an old show's 'big' is 2 x 2 (and still says big for older desks)",
                  (b.get("w"), b.get("h"), b.get("size")) == (2, 2, "big"), str(b))
            b = e.act("quick_set", page=1, slot=10, button={"kind": "blackout", "w": 2, "h": 1}).get("button") or {}
            check("2 x 1 is the old 'wide'", b.get("size") == "wide", str(b))
            b = e.act("quick_set", page=1, slot=11, button={"kind": "flash", "shape": "rounded", "fill": "outline", "text": "m"}).get("button") or {}
            check("the defaults aren't stored", not {"shape", "fill", "text", "w", "h", "size"} & set(b), str(b))
            for bad, why in (({"w": 13}, "too wide"), ({"h": 13}, "too tall"), ({"shape": "hexagon"}, "a shape it doesn't have"),
                             ({"fill": "neon"}, "a fill it doesn't have"), ({"text": "huge"}, "a text size it doesn't have"),
                             ({"icon": "unicorn"}, "an icon it doesn't have")):
                check(f"refused: {why}", not e.act("quick_set", page=1, slot=12, button={"kind": "flash", **bad}).get("ok"))
            b = e.act("quick_set", page=1, slot=12, button={"kind": "flash", "icon_only": True}).get("button") or {}
            check("icon only with no icon shows the name", "icon_only" not in b, str(b))
            check("33 icons", len(e.QUICK_ICONS) == 33 and len(set(e.QUICK_ICONS)) == 33)
            # a look copied onto other buttons, what they do untouched
            before = {k: v for k, v in next(x for x in e.quick if x["id"] == "q1-11").items()}
            look = {k: v for k, v in next(x for x in e.quick if x["label"] == "Red").items() if k in e.STYLE_KEYS}      # (moved over: others were put on its places)
            r = e.act("quick_style", ids=["q1-11"], style=look)
            after = next(x for x in e.quick if x["id"] == "q1-11")
            check("paste look: the same shape, fill, size, icon...", r.get("ok") and all(after.get(k) == v for k, v in look.items()), str(after))
            check("...and it still does what it did", after["kind"] == before["kind"] and after["label"] == before["label"]
                  and after["target"] == before["target"] and after["mode"] == before["mode"], str(after))
            r = e.act("quick_style", page=1, style={"shape": "pill"})
            check("paste look on a whole page", r.get("ok") and all(x.get("shape") == "pill" for x in e.quick if x["page"] == 1), r.get("summary"))
            check("a look naming only the shape leaves the rest (size, fill...)",
                  next(x for x in e.quick if x["label"] == "Red").get("w") == 3 and next(x for x in e.quick if x["label"] == "Red").get("fill") == "solid")
            e.act("quick_style", ids=["q1-11"], style={"shape": None, "fill": None, "w": None, "h": None, "size": None})
            after = next(x for x in e.quick if x["id"] == "q1-11")
            check("a full look (as Paste look sends it) takes off what the copied button doesn't have",
                  not {"shape", "fill", "w", "h", "size"} & set(after), str(after))
            check("paste look needs buttons", not e.act("quick_style", ids=[], style={"shape": "pill"}).get("ok"))
            # a page's own grid
            check("a page has the usual grid until it is changed", e._quick_public()["layout"] == {}
                  and e._quick_public()["layout_default"] == {"cols": 8, "rows": 3, "height": "fit"})
            r = e.act("quick_layout", page=2, cols=4, rows=3, height="xl")
            check("4 big buttons across on page 2", r.get("ok") and e._quick_public()["layout"]["2"] == {"cols": 4, "rows": 3, "height": "xl"}, str(r))
            r = e.act("quick_layout", page=2, cols=12, rows=8)
            check("12 across, 8 rows: room for move buttons too", e._quick_public()["layout"]["2"]["rows"] == 8, str(r))
            r = e.act("quick_layout", page=2, cols=12, rows=20)
            check("never more buttons than a page holds (12 across: 12 rows)", e._quick_public()["layout"]["2"]["rows"] == 12, str(r))
            check("refused: 13 across", not e.act("quick_layout", page=2, cols=13).get("ok"))
            check("refused: a row height it doesn't have", not e.act("quick_layout", page=2, height="giant").get("ok"))
            e.act("quick_set", page=3, slot=20, button={"kind": "flash"})
            r = e.act("quick_layout", page=3, cols=4, rows=2)
            check("a button past the last row is kept, and said", r.get("hidden") == [20] and any(x["id"] == "q3-20" for x in e.quick)
                  and "kept" in r["summary"], str(r))
            r = e.act("quick_layout", page=3, cols=8, rows=3, height="fit")
            check("back to the usual grid stores nothing", "3" not in e._quick_public()["layout"], str(e._quick_public()["layout"]))
            r = e.act("quick_layout", page=1, cols=6, all_pages=True)
            check("one grid for every page there (the first four and any with buttons)", all(e._quick_public()["layout"][str(p)]["cols"] == 6 for p in range(1, 5))
                  and "8" not in e._quick_public()["layout"])
            check("slot 48 is a real slot (12 x 4)", e.act("quick_set", page=4, slot=48, button={"kind": "flash"}).get("ok"))
            e.act("undo")
            check("undo takes a button back", not any(x["id"] == "q4-48" for x in e.quick))
            e.act("undo")
            check("undo takes a grid back", e._quick_public()["layout"].get("1", {}).get("cols") != 6, str(e._quick_public()["layout"]))
            e.act("quick_layout", page=2, cols=5, rows=4, height="l")
            e.act("quick_page", page=2, name="Drops")
            e.act("save_show", name="looks")
            e.act("quick_layout", page=2, cols=8, rows=3, height="m")
            e.act("quick_set", page=1, slot=1, clear=True)
            e.act("load_show", name="looks")
            check("a saved show keeps its grids and looks", e._quick_public()["layout"].get("2") == {"cols": 5, "rows": 4, "height": "l"}
                  and next(x for x in e.quick if x["label"] == "Red").get("w") == 3, str(e._quick_public()["layout"]))
            e2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
            try:
                with e.lock:
                    pay = json.loads(e._autosave_payload())
                pay["quick_layout"]["33"] = {"cols": 8}
                pay["quick_layout"]["1"] = {"cols": 13}
                pay["quick_layout"]["3"] = "junk"
                e2._restore_payload(pay)
                lay = e2._quick_public()["layout"]
                check("after a restart: the grids and the page names come back (the names used to be lost)",
                      lay.get("2") == {"cols": 5, "rows": 4, "height": "l"} and e2.quick_names.get("2") == "Drops", f"{lay} {e2.quick_names}")
                check("a bad grid in a file is dropped, not trusted", not {"33", "1", "3"} & set(lay), str(lay))
            finally:
                e2.shutdown()
            from app.ai import assistant
            check("the AI can style buttons and set a page's grid", {"quick_style", "quick_layout"} <= set(assistant.ALLOWED))
        finally:
            e.shutdown()


@suite("Buttons page: control tiles")
def test_control_tiles() -> None:
    """The buttons page's control tiles: faders (master, speed, playback,
    group), an XY pad on the tile's lights, tempo taps, a cue list's GO,
    the E-stop - and a fader is moved, not pressed."""
    print("Buttons page: control tiles")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            mv = e.act("add_heads", query="Moving Head", qty=2)["heads"]
            par = e.act("add_heads", query="LED PAR", qty=2)["heads"]
            e.act("select_heads", heads=par)
            e.act("group_create", name="PARs")
            e.act("select_all")
            e.act("set_intensity", level=100)
            e.act("record_cue", playback=1, name="A")
            tiles = {1: {"kind": "fader", "label": "GM", "control": {"what": "master"}},
                     2: {"kind": "fader", "label": "PB", "control": {"what": "playback", "n": 1}},
                     3: {"kind": "fader", "label": "Grp", "control": {"what": "group", "n": 1}},
                     4: {"kind": "fader", "label": "Spd", "control": {"what": "speed"}},
                     5: {"kind": "xy", "label": "XY", "target": {"all": True}},
                     6: {"kind": "tempo", "label": "BPM"}, 7: {"kind": "cuelist", "label": "List", "playback": 1},
                     8: {"kind": "estop", "label": "STOP"}}
            ok = all(e.act("quick_set", page=2, slot=k, button=b).get("ok") for k, b in tiles.items())
            check("every kind of tile saves", ok, "")
            e.act("quick_fader", id="q2-1", level=40)
            e.act("quick_fader", id="q2-2", level=70)
            e.act("quick_fader", id="q2-3", level=25)
            e.act("quick_fader", id="q2-4", level=100)
            g = next(x for x in e.groups if x["name"] == "PARs")
            check("faders: master, playback, group master, speed (50 = 1x)",
                  e.master == 40 and e.playbacks[0]["level"] == 70 and g.get("master") == 25 and abs(e.speed_master - 2.0) < 0.01,
                  f"{e.master} {e.playbacks[0]['level']} {g.get('master')} {e.speed_master}")
            e.act("quick_xy", id="q2-5", pan=10, tilt=200)
            check("the XY pad moves only the tile's movers", all(e.programmer[n].get("pan") == 10 for n in mv)
                  and all("pan" not in e.programmer.get(n, {}) for n in par), str(e.programmer))
            check("a fader tile is not pressed", not e.act("quick_press", id="q2-1").get("ok"), "")
            r = e.act("quick_press", id="q2-7")
            check("the cue list tile GOes", r.get("ok") and e.playbacks[0]["active"], str(r))
            check("E-stop stops the effects", e.act("quick_press", id="q2-8").get("ok"), "")
            check("moving a fader is not an undo step", "quick_fader" not in [u["action"] for u in e._undo], "")
        finally:
            e.shutdown()


@suite("B3 buttons: edit in the programmer, page tiles, colour only, patterns")
def test_b3_buttons() -> None:
    """A15 B3: a button opened in the programmer and updated; page tiles
    (heading, go to page, folder) and tiles up to 4 x 4; a colour-only
    button that says so and leaves the movement alone; ready-made programs
    on a pattern of lights, in an order, moved by degrees; a colour picked
    on dark lights brings them up."""
    print("B3 buttons: edit in the programmer, page tiles, colour only, patterns")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "b.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Moving Head Spot 16ch", qty=4)
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            # a colour picked on dark lights
            e.act("select_heads", heads=[5, 6])
            r = e.act("set_colour", hex="#ff0000")
            check("a colour on lights at 0% brings them up (and says so)",
                  sorted(r.get("brought_up") or []) == [5, 6] and all(lk["a"] for lk in e._looks() if lk["n"] in (5, 6)),
                  r.get("summary", ""))
            e.act("set_intensity", level=0)
            r = e.act("set_colour", hex="#00ff00")
            check("...but lights put at 0 on purpose stay there, named", not r.get("brought_up") and "at 0%" in r["summary"], r["summary"])
            # colour only
            e.act("select_heads", heads=[1, 2])
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ff0000")
            e.act("run_fx", name="circle")
            r = e.act("quick_from_programmer", label="Red", keep=["colour"])
            b = next(x for x in e.quick if x["id"] == r["id"])
            roles = {k for row in (b.get("values") or {}).values() for k in row}
            check("a colour-only button keeps only the colour", b.get("keep") == ["colour"] and roles
                  and all(e._family(k) == "colour" for k in roles) and not b.get("fx_list"), str(b))
            check("...and says so on the tile", b.get("keeps") == "Colour · 2 lights", b.get("keeps"))
            check("...the movement and the level stay in the programmer",
                  any(f.get("lib") == "circle" for f in e.fx) and (e.programmer.get(1) or {}).get("dimmer") == 100,
                  str(e.programmer.get(1)))
            e.act("quick_press", id=b["id"], down=True)            # latch: off
            # open it in the programmer, change it, update
            e.act("quick_edit", id=b["id"])
            check("Edit in Program: its lights selected, its colour in the programmer",
                  e.selected == [1, 2] and e.quick_editing == b["id"]
                  and any(e._family(k) == "colour" for k in e.programmer.get(1) or {}), str(e.programmer.get(1)))
            before = dict((b.get("values") or {}).get("1") or {})
            e.act("set_colour", hex="#0000ff")
            r = e.act("quick_update")
            nb = next(x for x in e.quick if x["id"] == b["id"])
            check("...Update button saves the change back, same place and name",
                  nb["label"] == "Red" and nb["slot"] == b["slot"] and nb.get("values", {}).get("1") != before
                  and nb.get("keep") == ["colour"] and e.quick_editing is None, r.get("summary", ""))
            # page tiles and sizes
            r1 = e.act("quick_set", page=1, slot=20, button={"kind": "folder", "label": "Movers", "to_page": 3})
            r2 = e.act("quick_set", page=1, slot=21, button={"kind": "label", "label": "DROPS"})
            check("a folder / go-to-page / heading tile", r1.get("button", {}).get("to_page") == 3
                  and r2.get("button", {}).get("kind") == "label"
                  and e.act("quick_press", id=r1["id"], down=True).get("page") == 3, str(r1))
            check("...a go-to-page needs its page", not e.act("quick_set", page=1, slot=22, button={"kind": "page"}).get("ok", True), "")
            r = e.act("quick_set", page=12, slot=1, button={"kind": "flash", "w": 4, "h": 4})
            check("pages past 8, tiles up to 4 x 4", r.get("button", {}).get("h") == 4 and e._quick_public()["pages"] == 32, str(r))
            # patterns, order, offsets
            r = e.act("quick_set", page=2, slot=1, button={"kind": "fx", "fx": "circle", "order": "reverse",
                                                         "offset": {"pan": 30}, "target": {"heads": [1, 2, 3, 4], "pattern": "1100"}})
            fb = r.get("button") or {}
            check("a ready-made program on 2 on, 2 off, in reverse", e._quick_heads(fb) == [2, 1], str(e._quick_heads(fb)))
            e.act("quick_press", id=fb["id"], down=True)
            row = next((f for f in e.fx if f.get("offset")), {})
            check("...moved by degrees (pan +30 as a share of each light's travel)",
                  row and all(0 < v.get("pan", 0) < 0.2 for v in row["offset"].values()), str(row.get("offset")))
            e.act("quick_press", id=fb["id"], down=False)
            check("...centre out and ends in", e._ordered([1, 2, 3, 4, 5], "centre_out")[0] == 3
                  and e._ordered([1, 2, 3, 4, 5], "ends_in")[:2] == [1, 5], "")
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the screen: Edit in Program / Update button, page tiles, patterns, order, offsets, what goes in",
          '"quick_edit"' in qb and qb.count('"Edit in Program"') == 2 and '"quick_update"' in pj and "Update button" in pj and "folderBack" in qb
          and "PATTERNS" in qb and "Pan offset" in qb and "What goes in" in pj and "keep: [...keep]" in pj, "")
    # closing a window counts as Cancel (onClose): Make it must answer
    # before it closes, or the answer is always "cancelled" and no button
    # is made (it was, until the operator found it)
    check("Make a button... answers Make it before the window closes",
          "resolve(true); close();" in pj and "close(); resolve(true)" not in pj, "")


@suite("Buttons: moved, put down freely, titles, solid colours")
def test_quick_surface() -> None:
    """The page of buttons set up by hand: a grid that keeps every button's
    place, buttons that change places, ones put down freely, titles with a
    row of their own, solid colours instead of pictures."""
    print("Buttons: moved, put down freely, titles, solid colours")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        e = eng.Engine(db_path=Path(td) / "f.db", dry_run=True, show_dir=Path(td) / "s")
        try:
            def at(label):
                return next((b["id"] for b in e.quick if b["label"] == label), None)

            def places():
                return {b["label"]: (b["slot"], b.get("w", 1), b.get("h", 1)) for b in e.quick if b["page"] == 1}
            r = e.act("quick_place", page=1, buttons=[
                {"slot": 1, "button": {"kind": "flash", "label": "A"}},
                {"slot": 8, "button": {"kind": "colour", "colour": "#ff0000", "label": "R", "mode": "latch"}},
                {"slot": 9, "button": {"kind": "fader", "label": "M", "control": {"what": "master"}, "h": 2}},
                {"button": {"kind": "several", "label": "S", "steps": [{"action": "quick_press", "args": {"id": "q1-8"}}]}}])
            check("ready-made ones put on a page in one step, one without a place in the next free one", r.get("ok") and at("S") == "q1-2", str(r))
            e.act("quick_press", id="q1-8")
            e.act("quick_move", page=1, slot=8, to_page=1, to_slot=12)
            check("moved while it is on: it stays on", list(e.quick_active) == ["q1-12"], str(e.quick_active))
            check("...and the button that presses it still finds it",
                  next(b for b in e.quick if b["label"] == "S")["steps"][0]["args"]["id"] == "q1-12")
            e.act("quick_layout", page=1, cols=9, keep=True)
            check("one more across: every button keeps its place", (at("A"), at("M"), at("R")) == ("q1-1", "q1-10", "q1-13"), str(places()))
            e.act("quick_layout", page=1, cols=3, rows=3, keep=True)
            check("fewer across: the ones with no place left move to a free one", len({b["slot"] for b in e.quick}) == 4 and at("M") == "q1-4", str(places()))
            r = e.act("quick_layout", page=1, cols=2, rows=1, keep=True)
            check("a grid they don't fit in is refused, in words", not r.get("ok") and "fit" in r["error"], str(r))
            r = e.act("quick_page", page=1, copy=True)
            two = [b for b in e.quick if b["page"] == 2]
            check("a page copied: its buttons press the copies", r.get("page") == 2 and len(two) == 4
                  and next(b for b in two if b["label"] == "S")["steps"][0]["args"]["id"].startswith("q2-"), str(r))
            r = e.act("quick_place", new=True, name="Sliders", cols=8, rows=3, buttons=[{"kind": "fader", "control": {"what": "master"}, "label": "x", "slot": 1, "h": 3}])
            check("a new page with its buttons and name", r.get("page") == 3 and e.quick_names["3"] == "Sliders", str(r))
            e.act("undo")
            check("...is one Undo", not [b for b in e.quick if b["page"] == 3] and "3" not in e.quick_names)
        finally:
            e.shutdown()
        e = eng.Engine(db_path=Path(td) / "g.db", dry_run=True, show_dir=Path(td) / "s2")
        try:
            def P():
                return {b["label"]: (b["slot"], b.get("w", 1), b.get("h", 1)) for b in e.quick if b["page"] == 1}

            def one(label):
                return next(b for b in e.quick if b["label"] == label)
            e.act("quick_place", page=1, buttons=[
                {"slot": 1, "button": {"kind": "flash", "label": "A", "w": 2, "h": 2}}, {"slot": 3, "button": {"kind": "flash", "label": "b"}},
                {"slot": 4, "button": {"kind": "flash", "label": "c"}}, {"slot": 12, "button": {"kind": "flash", "label": "d"}}])
            e.act("quick_move", page=1, slot=1, to_page=1, to_slot=3, room=True)
            check("a big one makes room for itself", P() == {"A": (3, 2, 2), "b": (1, 1, 1), "c": (2, 1, 1), "d": (5, 1, 1)}, str(P()))
            r = e.act("quick_move", page=1, slot=1, to_page=1, trade=3)
            check("two change places, each taking the other's size; nothing else moves",
                  P() == {"A": (1, 1, 1), "b": (3, 2, 2), "c": (2, 1, 1), "d": (5, 1, 1)} and r.get("id") == "q1-3", str((P(), r)))
            e.act("quick_place", page=1, buttons=[{"slot": 9, "button": {"kind": "colour", "colour": "#00ff00", "mode": "latch", "label": "free"}}])
            e.act("quick_press", id="q1-9")
            r = e.act("quick_move", page=1, slot=9, to_page=1, at=[5.4, 1.25, 1, 1])
            check("put down anywhere: free of the grid, and still on", one("free")["at"] == [5.4, 1.25, 1.0, 1.0] and one("free")["slot"] > e.QUICK_SLOTS
                  and list(e.quick_active) == [r.get("id")], str((one("free"), r)))
            r = e.act("quick_place", page=1, buttons=[{"button": {"kind": "flash", "label": f"n{i}"}} for i in range(12)])
            under = e._quick_under_free(1, 8)
            check("a new one never goes under it", under == {14, 15, 22, 23} and not {one(f"n{i}")["slot"] for i in range(12)} & under, str((under, P())))
            f = one("free")
            e.act("quick_set", page=1, slot=f["slot"], button={**{k: v for k, v in f.items() if k != "at"}, "label": "still"})
            check("its settings changed: it stays where it is", one("still")["at"] == f["at"])
            e.act("quick_move", page=1, slot=one("still")["slot"], to_page=1, trade=one("A")["slot"])
            check("a free one and one on the grid change places", P()["still"] == (1, 1, 1) and one("A")["at"] == [5.4, 1.25, 1.0, 1.0], str(P()))
            e.act("quick_move", page=1, slot=one("A")["slot"], to_page=1, to_slot=2, room=True)
            check("back on the grid: the one there steps aside", P()["A"] == (2, 1, 1) and "at" not in one("A") and P()["c"][0] != 2, str(P()))
            check("a place that isn't four numbers is refused in words",
                  "in grid places" in e.act("quick_move", page=1, slot=2, to_page=1, at=[1, 2]).get("error", ""))
            e.act("quick_move", page=1, slot=2, to_page=1, at=[99, 99, 1, 1])
            check("never off the page for good", one("A")["at"] == [11.0, 11.0, 1.0, 1.0], str(one("A")))
            r = e.act("save_show", name="free")
            e.act("show_new")
            e.act("load_show", name="free")
            check("saved with the show", one("A").get("at") == [11.0, 11.0, 1.0, 1.0], str(r))
            # titles
            e.act("show_new")
            e.act("quick_place", page=1, buttons=[{"slot": i, "button": {"kind": "flash", "label": f"f{i}"}} for i in (1, 2, 9, 10)])
            r = e.act("quick_place", page=1, buttons=[{"slot": 9, "row": True, "button": {"kind": "label", "label": "Second\nrow", "w": 4, "align": "left"}}])
            check("a title over a row of buttons gets a row of its own; what was there goes down",
                  P() == {"f1": (1, 1, 1), "f2": (2, 1, 1), "Second\nrow": (9, 4, 1), "f9": (17, 1, 1), "f10": (18, 1, 1)}
                  and e._quick_layouts()["1"]["rows"] == 4, str((P(), r)))
            e.act("quick_move", page=1, slot=9, to_page=1, to_slot=1, row=True)
            check("moved over the first row: its own row goes along, no empty one stays",
                  P() == {"Second\nrow": (1, 4, 1), "f1": (9, 1, 1), "f2": (10, 1, 1), "f9": (17, 1, 1), "f10": (18, 1, 1)}, str(P()))
            e.act("quick_set", page=1, slot=1, clear=True, row=True)
            check("taken away: its row goes too", P() == {"f1": (1, 1, 1), "f2": (2, 1, 1), "f9": (9, 1, 1), "f10": (10, 1, 1)}, str(P()))
            long = "Band on at nine.\nWalk-in music until then, house lights at 40%, no strobe before the speeches"
            e.act("quick_set", page=1, slot=20, button={"kind": "label", "label": long})
            check("a note keeps its words and its lines", any(b["label"] == long for b in e.quick))
            check("...a button's name stays short", len(e.act("quick_set", page=1, slot=21, button={"kind": "flash", "label": long})["button"]["label"]) <= 24)
            # solid colours
            e.act("quick_layout", page=1, face="solid", all_pages=True)
            check("solid colours for every page - the ones to come too, and no grid changes", e._quick_layouts().get("0") == {"face": "solid"}
                  and e._quick_layouts()["1"]["rows"] == 3 if "1" in e._quick_layouts() else e._quick_layouts() == {"0": {"face": "solid"}}, str(e._quick_layouts()))
            e.act("quick_layout", page=2, face="lights")
            check("...but pictures on this one", e._quick_layouts()["2"]["face"] == "lights", str(e._quick_layouts()))
            e.act("quick_layout", page=2, cols=6, all_pages=True)
            check("a new grid for every page keeps each page's look", e._quick_layouts()["2"].get("face") == "lights" and "face" not in e._quick_layouts()["1"], str(e._quick_layouts()))
            e.act("save_show", name="solid")
            e.act("show_new")
            e.act("load_show", name="solid")
            check("saved with the show", e._quick_layouts().get("0") == {"face": "solid"} and e._quick_layouts()["2"]["face"] == "lights", str(e._quick_layouts()))
            check("one button its own way", e.act("quick_set", page=1, slot=22, button={"kind": "flash", "fill": "lights"})["button"]["fill"] == "lights")
            # moved about at random: none lost, none in another's place
            e.act("show_new")
            e.act("quick_place", page=1, buttons=[{"slot": i + 1, "button": {"kind": "label" if i == 3 else "flash", "label": f"x{i}"}} for i in range(9)])
            rnd = random.Random(3)
            bad = ""
            for i in range(400):
                b, o, k = rnd.choice(e.quick), rnd.choice(e.quick), rnd.random()
                if k < .2:
                    r = e.act("quick_set", page=1, slot=b["slot"], button={**b, "w": rnd.randint(1, 3), "h": rnd.randint(1, 3)})
                elif k < .3:
                    r = e.act("quick_layout", page=1, cols=rnd.randint(4, 9), rows=rnd.randint(3, 6), keep=True)
                elif k < .5:
                    r = e.act("quick_move", page=1, slot=b["slot"], to_page=1, trade=o["slot"])
                elif k < .7:
                    r = e.act("quick_move", page=1, slot=b["slot"], to_page=1, at=[rnd.random() * 8, rnd.random() * 3, 1, 1])
                else:
                    r = e.act("quick_move", page=1, slot=b["slot"], to_page=1, to_slot=rnd.randint(1, 24), room=True, row=b["kind"] == "label")
                ids = [x["id"] for x in e.quick]
                if len(ids) != len(set(ids)) or {x["label"] for x in e.quick} != {f"x{j}" for j in range(9)} \
                        or any(bool(x.get("at")) != (x["slot"] > e.QUICK_SLOTS) for x in e.quick):
                    bad = f"step {i}: {ids} {r}"
                    break
            check("400 moves at random: none lost, none in another's place", not bad, bad)
        finally:
            e.shutdown()


@suite("Buttons name themselves")
def test_button_names() -> None:
    """A button given no name is named after what it does."""
    print("Buttons name themselves")
    with _desk() as e:
        names = []
        for hexes in (("#ffb000",), ("#ffb000",), ("#ff0000", "#0000ff")):
            for n, hx in enumerate(hexes, 1):
                e.act("select_heads", heads=[n])
                e.act("set_colour", hex=hx)
            e.act("select_heads", heads=[1, 2])
            r = e.act("quick_from_programmer", label="")
            names.append(next(b["label"] for b in e.quick if b["id"] == r["id"]))
            e.act("quick_release_all")
            e.act("clear_programmer")
        check("after its colours, and never twice the same", names == ["Amber", "Amber 2", "Deep red and deep blue"[:22]], str(names))
        e.act("run_fx", name="rainbow")
        n = len(e.fx)
        e.act("record_cue", playback=4, keep=True)
        check("a cue recorded with the lights kept: its effect runs on too", n == 1 and len(e.fx) == 1 and _stack(e, 4)[0].get("fx"), str(e.fx))
        prog = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
        check("a button and the next cue: the cue keeps the lights for the button (it was made empty)", 'name: name.value.trim(), keep: true' in prog, "")


@suite("Button profiles (Default, Halloween...)")
def test_button_profiles() -> None:
    """Button profiles: a whole set of pages per kind of show ("Default",
    "Halloween"), one on the desk at a time, saved with the show."""
    print("Button profiles (Default, Halloween...)")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "p.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "shows")
        try:
            e.act("add_heads", query="LED PAR", qty=2)
            e.act("quick_set", page=1, slot=1, button={"kind": "flash", "label": "Normal", "target": {"all": True}})
            e.act("quick_page", page=1, name="Main")
            check("a show starts with the Default profile only",
                  e._quick_public()["profiles"] == ["Default"] and e._quick_public()["profile"] == "Default", "")
            e.act("quick_profile", new="Halloween")
            check("a new profile is empty and in use", e.quick == [] and e._profiles()["active"] == "Halloween", "")
            e.act("quick_set", page=1, slot=2, button={"kind": "colour", "label": "Pumpkin", "colour": "#ff6600",
                                                       "target": {"all": True}})
            e.act("quick_press", id=e.quick[0]["id"], down=True)
            e.act("quick_profile_use", name="default")
            check("switching lets go of the old profile's buttons and brings back the other's pages",
                  not e.quick_active and [b["label"] for b in e.quick] == ["Normal"]
                  and e.quick_names == {"1": "Main"}, str(e.quick))
            e.act("save_show", name="gigs")
            e.act("show_new")
            check("a new show has only Default", e._profiles()["order"] == ["Default"], "")
            e.act("load_show", name="gigs")
            e.act("quick_profile_use", name="Halloween")
            check("saved with the show: Halloween's buttons come back",
                  [b["label"] for b in e.quick] == ["Pumpkin"], str(e.quick))
            e.act("quick_profile", new="Copy", copy=True)
            check("a copy starts with the buttons in use", [b["label"] for b in e.quick] == ["Pumpkin"], "")
            e.act("quick_profile", rename="Copy", to="Xmas")
            e.act("quick_profile", delete="Xmas")
            check("deleting the profile in use goes back to Default",
                  e._profiles()["active"] == "Default" and e._profiles()["order"] == ["Default", "Halloween"], "")
            e.act("undo")
            check("undo brings a deleted profile back", "Xmas" in e._profiles()["order"], str(e._profiles()["order"]))
            for bad in ({"delete": "Default"}, {"rename": "Default", "to": "X"}, {"new": "halloween"}):
                r = e.act("quick_profile", **bad)
                check(f"refused: {bad}", not r.get("ok", True), str(r))
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the buttons bar has the profile picker", "quick_profile_use" in qb and "Button set: " in qb, "")


@suite("A new button profile never overwrites")
def test_new_profile_not_overwrite() -> None:
    """'A new profile of buttons for the Christmas show': a profile of its own, the operator's
    pages untouched; asked again, the first Christmas stays and the new one sits beside it."""
    from app.ai import assistant
    from app.shows import autoshow
    from app.engine import core as eng_mod
    old = config.DATA
    real = autoshow.design
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        e = eng_mod.Engine(dry_run=True, show_dir=Path(td) / "s")
        try:
            e.act("venue_template", name="lounge")
            e.act("add_heads", query="moving head", qty=3)
            e.act("add_heads", query="LED PAR", qty=4)
            e.act("quick_set", page=1, slot=1, button={"kind": "flash", "label": "My flash", "target": {"heads": [1]}})
            autoshow.design = lambda eng, brief="", offline=False, variants=1: real(eng, brief, offline=True)

            def turn():
                seq = iter([{"role": "assistant", "content": "", "tool_calls": [{"id": "1", "type": "function", "function": {
                    "name": "design_show", "arguments": json.dumps({"brief": "christmas", "name": "Christmas", "make": "buttons"})}}]},
                    {"role": "assistant", "content": "done"}])
                return assistant.run_turn(e, "create a new profile of buttons for the christmas show", session="p",
                                          preview=False, chat=lambda m, tools=None, **_: next(seq))
            turn()
            p = e._profiles()
            check("the buttons go in a profile of their own", p["active"] == "Christmas" and "Default" in p["order"], str(p["order"]))
            check("...your own pages untouched", any(b["label"] == "My flash" for b in (p["sets"].get("Default") or {}).get("quick") or []), "")
            first = sorted(b["id"] for b in e.quick)
            r = turn()
            p = e._profiles()
            check("asked again: the first Christmas stays as it was, the new one beside it (and it says so)",
                  "Christmas 2" in p["order"] and sorted(b["id"] for b in (p["sets"].get("Christmas") or {}).get("quick") or []) == first
                  and "already" in (r["steps"][0].get("summary") or ""), str(p["order"]))
            check("the AI knows the profiles there are, and to ask before replacing one",
                  "BUTTON PROFILES" in assistant._system(e, "x") and "never replace it by yourself" in assistant.SYSTEM, "")
        finally:
            autoshow.design = real
            e.shutdown()
            config.DATA = old


@suite("Empty button pages go; the venue clears to start again")
def test_pages_and_venue_reset() -> None:
    """An old show whose "Every page" grid made 32 empty pages: they are
    dropped on load, can be deleted one by one or all at once, and Every
    page no longer makes them.  The venue clears to be designed again: the
    walls kept or not, the lights where they hang, one undo."""
    print("Empty button pages go; the venue clears to start again")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        fixtures.seed_generics(tmp / "f.db")
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Moving Head", qty=2)
            e.act("quick_set", page=5, slot=1, button={"kind": "flash", "label": "Hit"})
            e.act("quick_layout", page=1, cols=6, all_pages=True)
            check("Every page sets the grid of the pages that are there, not all 32",
                  set(e.quick_layout) == {"1", "2", "3", "4", "5"}, str(sorted(e.quick_layout)))
            e.quick_layout = {str(p): {"cols": 6, "rows": 3, "height": "m"} for p in range(1, 33)}
            e.act("save_show", name="old")
            e.act("load_show", name="old")
            check("an old show's grids on empty pages are dropped when it opens",
                  set(e.quick_layout) == {"1", "2", "3", "4", "5"}, str(sorted(e.quick_layout, key=int)))
            e.quick_layout = {"1": {"cols": 6, "rows": 4, "height": "xl"}, "8": {"cols": 4, "rows": 2, "height": "l"}}
            e.act("save_show", name="mine")
            e.act("load_show", name="mine")
            check("...but a row height set on a page before its buttons is kept, and page 1's too",
                  e.quick_layout.get("8") == {"cols": 4, "rows": 2, "height": "l"}
                  and e.quick_layout.get("1") == {"cols": 6, "rows": 4, "height": "xl"}, str(e.quick_layout))
            e.act("venue_template", name="lounge")
            e.act("venue_add", item={"kind": "bar_curve", "x": 2, "z": 8, "w": 4, "d": 1.2, "curve": 200, "colour": "#663300", "rot": 30})
            e.act("venue_add", item={"kind": "vip_booth", "x": -4, "z": 12, "colour": "#220044"})
            v0 = json.loads(json.dumps(e.venue))
            e.act("save_show", name="furnished")
            e.act("venue_reset", keep_room=False)
            e.act("load_show", name="furnished")
            check("a furnished venue (curves, colours, turns) comes back exactly from the show file",
                  json.loads(json.dumps(e.venue)) == v0, "")
            e.quick_layout = {str(p): {"cols": 6, "rows": 3, "height": "m"} for p in range(1, 33)}
            e.quick_names = {"7": "Spare"}
            r = e.act("quick_page", tidy=True)
            check("Remove the empty pages: every page with no buttons goes, in one step",
                  r.get("ok") and set(e.quick_layout) == {"1", "5"} and e.quick_names == {} and 7 in r["removed"], str(r))
            e.act("undo")
            check("...and Ctrl+Z brings them back", len(e.quick_layout) == 32, str(len(e.quick_layout)))
            e.act("venue_template", name="club")
            before = (len(e.venue["rigging"]), [dict(h.get("pos") or {}) for h in e.patch])
            r = e.act("venue_reset", keep_room=True)
            check("Clear the venue: no stage, rigging, objects or zones; the walls kept",
                  r.get("ok") and not e.venue["rigging"] and not e.venue["objects"] and not e.venue["zones"]
                  and not e.venue.get("stage") and e.venue["room"]["width"] == 16, str(r.get("summary")))
            check("...the lights stay where they are", [dict(h.get("pos") or {}) for h in e.patch] == before[1], "")
            e.act("undo")
            check("...one Ctrl+Z brings the venue back", len(e.venue["rigging"]) == before[0], "")
            e.act("venue_reset", keep_room=False)
            check("...or the room too: it sizes itself round the lights again", e.venue.get("auto") is True, "")
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("Pages: any page there can be deleted (an empty one without asking); Remove the empty pages",
          "disabled: !used.has(p)" in qb and 'run("quick_page", { tidy: true }' in qb, "")
    check("Clear the venue in Arrange, Room, on the Room page and in the command bar",
          "export async function resetVenue" in vp and "Empty the room…" in vp
          and "resetVenue" in (ROOT / "web" / "app" / "shell" / "modehub.js").read_text(encoding="utf-8")
          and "resetVenue" in (ROOT / "web" / "app" / "shell" / "cmdbar.js").read_text(encoding="utf-8"), "")


@suite("Buttons between pages")
def test_buttons_between_pages() -> None:
    """A button moves to another page (its first free place); Make a button
    saves on the page picked; a page that is named but still empty stays in
    the page list."""
    print("Buttons between pages")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "p.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=2)
            e.act("quick_set", page=2, slot=1, button={"kind": "flash", "label": "Taken", "target": {"all": True}})
            e.act("quick_set", page=1, slot=5, button={"kind": "flash", "label": "Mover", "target": {"all": True}})
            r = e.act("quick_move", page=1, slot=5, to_page=2, to_slot="free")
            moved = next((x for x in e.quick if x["label"] == "Mover"), {})
            check("a button moves to another page, into its first free place",
                  r.get("ok") and moved.get("page") == 2 and moved.get("slot") == 2
                  and not any(x["page"] == 1 and x["slot"] == 5 for x in e.quick), str((r, moved)))
            e.act("quick_layout", page=3, cols=4, rows=1)
            for sl in range(1, 33):
                e.act("quick_set", page=3, slot=sl, button={"kind": "flash", "label": f"F{sl}", "target": {"all": True}})
            r = e.act("quick_move", page=2, slot=2, to_page=3, to_slot="free")
            check("...to a page with no room left: refused, it stays", not r.get("ok") and "full" in (r.get("error") or ""), str(r))
            e.act("select_heads", heads=[1])
            e.act("set_intensity", level=60)
            r = e.act("quick_from_programmer", label="Look", page=4, heads=[1])
            look = next((x for x in e.quick if x["label"] == "Look"), {})
            check("Make a button saves on the page picked", r.get("ok") and look.get("page") == 4, str((r.get("error"), look)))
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the screen: Page in the button editor, drop on a page's tab, a named empty page stays, the spare tab is a +",
          'row("Page", pickList([[null, pageChoices()]]' in qb and 'to_slot: "free"' in qb and "function pagesThere" in qb
          and '"+"' in qb and "openNewPage()" in qb, "")
    check("Make a button: On the page", '"On the page"' in pj and "page: toPage" in pj, "")


@suite("Pages: preshow -> show, the Pages list")
def test_page_flow() -> None:
    """Buttons pages, MagicQ style: a Show button that leaves the preshow
    (its buttons off) and starts the show page's buttons, and the Pages
    list (rename, swap, empty) with every reference to a moved button kept."""
    print("Pages: preshow -> show, and the Pages list")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "p.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            pre = e.act("quick_set", page=1, slot=1, button={"kind": "colour", "colour": "#0033ff", "label": "Preshow blue"})["id"]
            start = e.act("quick_set", page=2, slot=1, button={"kind": "colour", "colour": "#ff0000", "label": "Show red"})["id"]
            e.act("quick_set", page=1, slot=2, button={"kind": "label", "label": "PRESHOW"})
            go = e.act("quick_set", page=1, slot=3, button={"kind": "page", "label": "SHOW", "to_page": 2,
                                                            "release_here": True, "turn_on": [start]})
            check("a go-to-page tile can turn this page's buttons off and the next page's on",
                  go["button"].get("release_here") and go["button"].get("turn_on") == [start], str(go["button"]))
            e.act("quick_press", id=pre, down=True)
            r = e.act("quick_press", id=go["id"], down=True)
            check("...pressing SHOW: the preshow look goes off, the show's red comes on, the page turns",
                  pre not in e.quick_active and start in e.quick_active and r.get("page") == 2, str(r))
            e.act("quick_page", page=2, name="Show")
            e.timeline.setdefault("tracks", []).append({"kind": "button", "name": "Hits", "clips": [{"t": 0, "dur": 1, "button": start}]})
            e.act("quick_page", page=1, swap=2)
            moved = next(b for b in e.quick if b["label"] == "Show red")
            tile = next(b for b in e.quick if b["label"] == "SHOW")
            check("Pages: swap two pages - names, buttons and the go-to-page tile follow",
                  e.quick_names.get("1") == "Show" and moved["page"] == 1 and tile["page"] == 2
                  and tile["to_page"] == 1 and tile["turn_on"] == [moved["id"]], f"{e.quick_names} {tile}")
            clip = e.timeline["tracks"][-1]["clips"][0]
            check("...a timeline clip still plays the same button", clip["button"] == moved["id"], str(clip))
            e.act("quick_page", page=2, delete=True)
            check("...empty a page", not any(b["page"] == 2 for b in e.quick), "")
            e.act("undo")
            check("...one Ctrl+Z brings it back", any(b["page"] == 2 for b in e.quick), "")
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the screen: Pages... (name, open, move up / down, delete, add), On the way / And turn on",
          "function editPages" in qb and 'id="qb-pages-btn"' in (ROOT / "web" / "index.html").read_text(encoding="utf-8")
          and "release_here" in qb and "turn_on" in qb, "")
