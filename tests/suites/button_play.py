"""Playing buttons: holds, several fingers, who wins on a light."""
from __future__ import annotations

import tempfile
import time
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, check, desk_css, suite


@suite("Hold button: a button of what the lights do now")
def test_hold_button() -> None:
    """Make a button of what the lights do now: it captures position,
    colour and the movement, turns on and HOLDS the lights - its movement
    goes round its own captured aim (never frozen), the programmer can't
    change what it holds until it is off, then can again."""
    print("hold button: make a button from the programmer")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Moving Head Spot 16ch", qty=2)
            h = e.patch[0]
            pan_at = h["address"] - 1 + h["map"].index("pan")

            def pans(k=4):
                out = []
                for _ in range(k):
                    out.append(e.build_frames()[h["universe"]][pan_at])
                    time.sleep(0.2)
                return out
            e.act("select_heads", heads=[1])
            e.act("set_intensity", level=100)
            e.act("set_colour", colour="#ff0000")
            e.act("set_position", pan=128, tilt=80)
            e.act("run_fx", name="circle", speed=0.5)
            n_undo = len(e._undo)
            r = e.act("quick_from_programmer", label="Floor circle")
            btn = next((b for b in e.quick if b["label"] == "Floor circle"), {})
            check("one step: a button, on, holding the light", r.get("ok") and btn.get("hold") and btn["id"] in e.quick_active
                  and len(e._undo) == n_undo + 1 and "colour, Circle" in r["summary"], r.get("summary") or r.get("error"))
            check("...the programmer let go of the light (the button has it)", not e.programmer.get(1)
                  and not any(f.get("from", "programmer") == "programmer" and not f.get("live") for f in e._fx_public()), str(e.programmer))
            p = pans()
            check("its movement moves, round the captured aim (not frozen, not centred)", len(set(p)) > 1
                  and all(abs(x - 128) < 30 for x in p), str(p))
            bad = e.act("set_position", pan=20, tilt=80)
            check("the programmer can't move it while the button is on", not bad.get("ok") and "turn it off" in bad.get("error", ""), str(bad))
            check("...nor change its colour", not e.act("set_colour", colour="#0000ff").get("ok"), "")
            check("...nor start another movement on it", not e.act("run_fx", name="circle").get("ok"), "")
            check("...nor its brightness (the button keeps everything it was made with)",
                  not e.act("set_intensity", level=50).get("ok"), "")
            check("other lights are free", e.act("set_position", pan=20, tilt=80, head=2).get("ok"), "")
            held = e.lite()["held"]
            check("the screens know which button holds which lights", held and held[0]["label"] == "Floor circle"
                  and held[0]["heads"] == [1], str(held))
            e.act("quick_press", id=btn["id"], down=True)
            check("turned off: the programmer can change it again", e.act("set_position", pan=20, tilt=80).get("ok")
                  and e.build_frames()[h["universe"]][pan_at] == 20 and not e.lite()["held"], "")
            e.act("quick_press", id=btn["id"], down=True)
            p = pans()
            check("on again: the same movement round the same aim", len(set(p)) > 1 and all(abs(x - 128) < 30 for x in p), str(p))
        finally:
            e.shutdown()
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("one Save… on every tab (a button, the next cue, both), with the held strip",
          ">Save…</button>" in (ROOT / "web" / "index.html").read_text(encoding="utf-8") and "prog-record" in pj
          and "function saveMenu(" in pj and "makeHoldButton" in pj
          and "quick_from_programmer" in pj and "Turn it off" in pj, "")


@suite("Hold button keeps a roam / shape")
def test_hold_button_roam() -> None:
    """A Wave 360 roaming the dance floor made into a button: the button
    keeps the roam (and a saved shape), so the light keeps moving - it
    was captured as a still position and held there."""
    print("hold button: keeps a roam / shape moving (Wave 360)")
    from app.engine import core as eng
    from app.lights import fixlib
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "lib.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"),
                              "qlc:Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf")
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("add_heads", query="Intimidator Wave 360", mode="17 ch.", qty=1, universe=1, address=1)
            e.act("add_heads", query="Moving Head Spot 16ch", qty=1, universe=1, address=40)
            h = e.patch[0]
            at = [h["address"] - 1 + i for i, r in enumerate(h["map"]) if r in ("pan", "tilt")]

            def frames(k=5):
                out = []
                for _ in range(k):
                    buf = e.build_frames()[1]
                    out.append(tuple(buf[i] for i in at))
                    time.sleep(0.15)
                return out
            e.act("select_heads", heads=[1])
            e.act("set_intensity", level=100)
            r = e.act("roam", zones=["dancefloor"], speed=3)
            check("the Wave 360 roams the dance floor", r.get("ok") and len(set(frames())) > 1, str(r))
            r = e.act("quick_from_programmer", label="hover dancefloor")
            btn = next((b for b in e.quick if b["label"] == "hover dancefloor"), {})
            check("the button keeps the roam with its zone", r.get("ok")
                  and [i["name"] for i in btn.get("fx_list") or []] == ["roam"]
                  and btn["fx_list"][0]["params"].get("zones"), str(btn.get("fx_list")))
            check("held by the button, it keeps moving", len(set(frames())) > 1, str(frames(3)))
            check("the programmer can't move it", not e.act("aim_spot", spot="dancefloor").get("ok"))
            e.act("quick_off", id=btn["id"]) if "quick_off" in eng.ACTIONS else e.act("quick_press", id=btn["id"], down=True)
            # a saved shape too
            e.act("select_heads", heads=[2])
            sh = e.act("shape_save", shape={"name": "Zig", "points": [[0, 0], [1, 1], [-1, 1], [1, -1]]})
            if sh.get("ok"):
                e.act("run_shape", id=sh.get("id") or sh.get("shape", {}).get("id"), heads=[2], speed=0.5)
                r = e.act("quick_from_programmer", label="zig")
                btn = next((b for b in e.quick if b["label"] == "zig"), {})
                check("a shape is kept too", r.get("ok") and str((btn.get("fx_list") or [{}])[0].get("name", "")).startswith("shape:"),
                      str(btn.get("fx_list")))
            else:
                check("shape_save works", False, str(sh))
        finally:
            e.shutdown()


@suite("Hold button keeps brightness, colour, rainbow")
def test_hold_button_keeps_everything() -> None:
    """A button made from the programmer keeps everything edited, not just
    the movement: brightness, a solid colour or a rainbow, and what a cue
    on a fader gives the lights; it plays exactly that (a brighter cue
    underneath doesn't lift it) and holds it until it's off."""
    print("hold button: brightness, colour, rainbow, cue look - all kept")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("add_heads", query="Moving Head Spot 16ch", qty=1)
            e.act("add_heads", query="LED PAR 4ch", qty=2)

            def look(n):
                x = next(x for x in e._looks() if x["n"] == n)
                return x["hex"].lower(), round(x.get("a", 0), 2)
            # a cue at full, blue, under everything
            e.act("select_heads", heads=[1, 2, 3])
            e.act("set_intensity", level=100)
            e.act("set_colour", colour="#0000ff")
            e.act("record_cue", playback=1)
            e.act("clear_programmer")
            e.act("playback_go", playback=1) if "playback_go" in eng.ACTIONS else e.act("cue_go", playback=1)
            # the programmer: 40 %, green, roaming
            e.act("select_heads", heads=[1, 2, 3])
            e.act("set_intensity", level=40)
            e.act("set_colour", colour="#00ff00")
            e.act("select_heads", heads=[1])
            e.act("roam", zones=["dancefloor"])
            e.act("select_heads", heads=[1, 2, 3])
            r = e.act("quick_from_programmer", label="green roam")
            check("the summary says what it keeps", r.get("ok") and all(w in r["summary"] for w in ("brightness 40%", "colour", "roam")),
                  r.get("summary"))
            check("it plays green at 40 %, not the full blue cue under it", look(2) == ("#00ff00", 0.4), str(look(2)))
            check("the brightness is held", not e.act("set_intensity", level=90).get("ok"))
            check("the colour is held", not e.act("set_colour", colour="#ff0000").get("ok"))
            check("no rainbow over it either", not e.act("run_fx", name="rainbow").get("ok"))
            # a cue's colour is kept when the programmer has none
            for b in list(e.quick):
                e.act("quick_set", page=b["page"], slot=b["slot"], button=None)
            e.act("quick_release_all")
            e.act("stop_fx")
            e.act("clear_programmer")
            e.act("select_heads", heads=[2, 3])
            e.act("run_fx", name="rainbow")
            r = e.act("quick_from_programmer", label="rainbow")
            btn = next(b for b in e.quick if b["label"] == "rainbow")
            check("a rainbow and the cue's look (blue at full) are kept", "Rainbow" in r.get("summary", "")
                  and (btn.get("values") or {}).get("2", {}).get("dimmer") == 100, f"{r.get('summary')} {btn.get('values')}")
        finally:
            e.shutdown()


@suite("The newest button on a light wins")
def test_newest_button_wins() -> None:
    """On the same lights the newest button wins - a show page strobe at
    10 Hz over a group strobe at its fader's 1 Hz, a dimmer look over a
    bright one - and letting go brings back the one under it."""
    print("The newest button on a light wins; let go, the one under it is back")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "n.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=3)
            e.act("group_create", name="Spots", heads=[1, 2])
            g = e.groups[-1]["n"]
            e.act("quick_group_controls", group=g, page=1)
            ids = {b["label"]: b["id"] for b in e.quick}
            check("a group's own strobe follows its strobe-speed fader",
                  next(b for b in e.quick if b["label"] == "Spots strobe").get("follow_fader") is True, "")
            e.act("quick_fader", id=ids["Spots strobe speed"], level=0)
            show = e.act("quick_set", page=2, slot=1, button={"kind": "strobe", "label": "Strobe", "hz": 10, "mode": "hold",
                                                              "target": {"group": g}})["id"]

            def hz():
                return {n: o.get("strobe") for n, o in e._override_vals().items() if o.get("strobe")}
            e.act("quick_press", id=ids["Spots strobe"], down=True)
            check("the group strobe at its fader's speed (1 Hz)", hz() == {1: 1.0, 2: 1.0}, str(hz()))
            e.act("quick_press", id=show, down=True)
            check("...a show strobe pressed on top: its own 10 Hz", hz() == {1: 10.0, 2: 10.0}, str(hz()))
            e.act("quick_fader", id=ids["Spots strobe speed"], level=50)
            check("...the fader doesn't touch it", hz() == {1: 10.0, 2: 10.0}, str(hz()))
            e.act("quick_press", id=show, down=False)
            check("...let go: the group strobe again, at the fader's speed now", hz() == {1: 15.5, 2: 15.5}, str(hz()))
            e.act("quick_press", id=ids["Spots strobe"], down=False)
            old = e._clean_payload({"quick": [{"kind": "strobe", "label": "Spots strobe"}, {"kind": "strobe", "label": "Strobe"},
                                              {"kind": "fader", "label": "Spots strobe speed",
                                               "control": {"what": "lights", "mode": "strobe"}}]})
            check("a show saved before: the group strobe follows its fader, any other keeps its own Hz",
                  [b.get("follow_fader") for b in old["quick"]] == [True, False, None], str(old["quick"]))

            def look(slot, lvl, rgb):
                vals = {str(n): {"dimmer": lvl, "red": rgb[0], "green": rgb[1], "blue": rgb[2]} for n in (1, 2)}
                return e.act("quick_set", page=3, slot=slot, button={"kind": "custom", "label": f"L{slot}", "values": vals,
                                                                     "hold": True, "mode": "latch", "target": {"heads": [1, 2]}})["id"]
            bright, dim = look(1, 100, (0, 0, 255)), look(2, 30, (255, 0, 0))
            e.act("quick_press", id=dim, down=True)
            e.act("quick_press", id=bright, down=True)
            o = e._override_vals()[1]
            check("a bright look pressed over a dim one: bright (the newest wins, not the dimmest)",
                  o.get("level") == 100 and o.get("cap") == 100, str(o))
            e.act("quick_press", id=bright, down=True)
            o = e._override_vals()[1]
            check("...let go: the dim one again", o.get("level") == 30 and o.get("cap") == 30, str(o))
            e.act("group_create", name="Others", heads=[3])
            go = e.groups[-1]["n"]
            mk = lambda slot, g, c: e.act("quick_set", page=5, slot=slot, button={  # noqa: E731
                "kind": "colour", "label": c, "colour": c, "mode": "latch", "target": {"group": g}, "exclusive": "Colour Spots"})["id"]
            amber, red, pink = mk(1, g, "#ffbf00"), mk(2, g, "#ff0000"), mk(11, go, "#ff69b4")
            e.act("quick_press", id=amber, down=True)
            e.act("quick_press", id=pink, down=True)
            check("colour rows for two groups, copied from one row (one tag): one colour per group, both on",
                  amber in e.quick_active and pink in e.quick_active, str(sorted(e.quick_active)))
            e.act("quick_press", id=red, down=True)
            check("...a new colour in a group's row replaces only that group's colour",
                  red in e.quick_active and amber not in e.quick_active and pink in e.quick_active, str(sorted(e.quick_active)))
            for x in (red, pink):
                e.act("quick_press", id=x, down=True)
            # the same for group strobes, flashes, effects and mixes
            for i, (kind, extra) in enumerate((("strobe", {"hz": 10}), ("flash", {}), ("fx", {"fx": "rainbow"}),
                                               ("custom", {"level": 50}))):
                mk2 = lambda slot, grp: e.act("quick_set", page=6 + i, slot=slot, button={  # noqa: E731
                    "kind": kind, "label": kind, "mode": "latch", "target": {"group": grp}, "exclusive": "Row", **extra})["id"]
                a1, a2, b1 = mk2(1, g), mk2(2, g), mk2(11, go)
                e.act("quick_press", id=a1, down=True)
                e.act("quick_press", id=b1, down=True)
                both = a1 in e.quick_active and b1 in e.quick_active
                e.act("quick_press", id=a2, down=True)
                check(f"...{kind} rows sharing a tag: one at a time per group, other groups stay on",
                      both and a2 in e.quick_active and a1 not in e.quick_active and b1 in e.quick_active,
                      str(sorted(e.quick_active)))
                for x in (a2, b1):
                    e.act("quick_press", id=x, down=True)
            fl = e.act("quick_set", page=3, slot=3, button={"kind": "flash", "label": "F", "mode": "hold",
                                                            "target": {"heads": [1, 2]}})["id"]
            e.act("quick_press", id=fl, down=True)
            o = e._override_vals()[1]
            check("...a flash pressed on top flashes full", o.get("level") == 100 and (o.get("cap") or 100) >= 100, str(o))
            e.act("quick_press", id=fl, down=False)
        finally:
            e.shutdown()
            r = e.act("quick_set", page=4, slot=1, button={"kind": "label", "label": "Spot 260", "sits": "side"})
            r2 = e.act("quick_set", page=4, slot=2, button={"kind": "label", "label": "Old"})
            check("a name-only tile can sit beside its buttons (Spot 260 | Red | Blue | UV)",
                  r["button"].get("sits") == "side" and "sits" not in r2["button"]
                  and e.act("quick_press", id=r["id"], down=True).get("active") is False, str((r["button"], r2["button"])))
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the strobe button editor: Speed from - its own / the strobe-speed fader",
          '"Speed from"' in qb and "follow_fader" in qb, "")
    check("Edit: a button whose lights aren't its row's heading group gets a warning (a Spot colour in the Cobra row)",
          "function rowChecker" in qb and "span.qwarn" in qb and "rowWarn(b, slot)" in qb, "")
    check("the editor: Heading -> Sits beside the buttons / over the row below",
          '"Beside the buttons"' in qb and '"qside"' in qb or ".qside" in qb, "")


@suite("Flash full, base looks, the last speed fader wins")
def test_flash_base_speed() -> None:
    """A flash goes full whatever the group slider says; a base look turned
    off takes its lights' colour buttons with it; the speed fader moved last
    sets a light's speed (like the group sliders); empty cells show nothing
    while playing."""
    print("Flash full, base looks, the last speed fader wins")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=3)
            h = e.patch[0]
            dim = h["address"] - 1 + h["map"].index("dimmer")
            red = h["address"] - 1 + h["map"].index("red")
            e.act("group_create", name="Cobras", heads=[1, 2])
            g = e.groups[-1]["n"]
            vals = {str(n): {"dimmer": 100, "red": 0, "green": 0, "blue": 255} for n in (1, 2)}
            base = e.act("quick_set", page=1, slot=1, button={"kind": "custom", "label": "Default", "values": vals, "hold": True,
                                                              "mode": "latch", "target": {"group": g}, "base": True})
            check("a button can be marked the show's base look", base["button"].get("base") is True, str(base["button"]))
            base = base["id"]
            colour = e.act("quick_set", page=2, slot=1, button={"kind": "colour", "label": "Red", "colour": "#ff0000",
                                                                "mode": "latch", "target": {"group": g}})["id"]
            other = e.act("quick_set", page=2, slot=2, button={"kind": "colour", "label": "Green", "colour": "#00ff00",
                                                               "mode": "latch", "target": {"heads": [3]}})["id"]
            for x in (base, colour, other):
                e.act("quick_press", id=x, down=True)
            e.act("group_master", group=g, level=27)
            fr = e.build_frames(time.monotonic())[1]
            check("the group slider at 27% holds them at 27%", fr[dim] == 68, str(fr[dim]))
            fl = e.act("quick_set", page=3, slot=1, button={"kind": "flash", "label": "Flash", "mode": "hold",
                                                            "target": {"group": g}})["id"]
            e.act("quick_press", id=fl, down=True)
            fr = e.build_frames(time.monotonic())[1]
            check("a flash goes full (not the slider's 27%), keeping their colour (red)", fr[dim] == 255 and fr[red] == 255,
                  f"{fr[dim]} {fr[red]}")
            e.act("quick_press", id=fl, down=False)
            check("...let go: back to 27%", e.build_frames(time.monotonic())[1][dim] == 68, "")
            e.act("group_master", group=g, level=100)
            e.act("quick_press", id=base, down=True)
            check("the base look off: the colour button on its lights goes off, one on other lights stays",
                  base not in e.quick_active and colour not in e.quick_active and other in e.quick_active,
                  str(sorted(e.quick_active)))
            # speed faders: the last one moved wins where they share lights
            a = e.act("quick_set", page=4, slot=1, button={"kind": "fader", "label": "Cobras speed",
                                                           "control": {"what": "lights", "mode": "speed"}, "target": {"group": g}})["id"]
            b = e.act("quick_set", page=4, slot=2, button={"kind": "fader", "label": "All speed",
                                                           "control": {"what": "lights", "mode": "speed"}, "target": {"all": True}})["id"]
            e.act("select_heads", heads=[1, 2])
            e.act("run_fx", name="rainbow")
            row = e.fx[-1]

            clock = [time.monotonic()]

            def rate():
                clock[0] += 10.0                          # always later than the last frame
                e._fx_values(clock[0])
                v0 = row["_v"]
                e._fx_values(clock[0] + 1.0)
                clock[0] += 1.0
                return round(row["_v"] - v0, 2)
            e.act("quick_fader", id=a, level=100)          # 2x
            e.act("quick_fader", id=b, level=25)           # 0.5x, moved last
            r1 = rate()
            e.act("quick_fader", id=a, level=100)          # the Cobras' moved last
            r2 = rate()
            check("speed faders on the same lights: the last one moved sets the speed (0.5x, then 2x)",
                  r1 == 0.5 and r2 == 2.0, f"{r1} {r2}")
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the editor: Going off - its lights' colour buttons too; empty cells blank while playing",
          '"Going off"' in qb and "b.base = true" in qb and '".blank"' in qb, "")


@suite("Touch: a finger lets go only of its own button")
def test_one_finger_per_button() -> None:
    """Two fingers on a touch screen: lifting one lets go only of the button
    it held (a BLACKOUT held with one finger stays on while the other taps a
    Flash) - it used to let go of every held button."""
    print("Touch: a finger lets go only of its own button")
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("held buttons remember their finger; a lifted finger releases only its own",
          "const held = new Map();" in qb and "press(b, true, e.pointerId)" in qb
          and "finger !== e.pointerId" in qb and 'addEventListener("pointercancel", liftFinger, true)' in qb, "")


@suite("Buttons: a fader for any lights")
def test_lights_fader() -> None:
    """A fader tile for some lights: their brightness (up from dark) or a
    master (a share of what they do), on the buttons page and in full screen."""
    print("Buttons: a fader for any lights")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=3)
            lv = e.act("quick_set", page=1, slot=1, button={"kind": "fader", "label": "PAR 2", "control": {"what": "lights"},
                                                            "target": {"heads": [2]}})
            check("a fader for one light", lv.get("button", {}).get("control") == {"what": "lights", "mode": "level"}, str(lv))
            a = lambda n: next(lk["a"] for lk in e._looks() if lk["n"] == n)  # noqa: E731
            check("...it starts dark", a(2) == 0, "")
            e.act("quick_fader", id=lv["id"], level=60)
            check("...up to 60%: that light lifts from dark, the others stay", abs(a(2) - 0.6) < 0.02 and a(1) == 0, str(a(2)))
            e.act("select_heads", heads=[1, 3])
            e.act("set_intensity", level=100)
            m = e.act("quick_set", page=1, slot=2, button={"kind": "fader", "label": "Sides", "control": {"what": "lights", "mode": "master"},
                                                           "target": {"heads": [1, 3]}})
            e.act("quick_fader", id=m["id"], level=25)
            check("a master fader: a share of what they do (full -> 25%)", abs(a(1) - 0.25) < 0.02 and abs(a(3) - 0.25) < 0.02, str(a(1)))
            check("the screen sees the faders' places", e._quick_public()["faders"] == {lv["id"]: 60, m["id"]: 25}, str(e._quick_public()["faders"]))
            # a group's own controls in one tap: dimmer, effect speed, strobe, strobe speed
            g = e.act("group_create", name="Sides", heads=[1, 3])
            gc = e.act("quick_group_controls", group=g.get("n", 1), page=2)
            tiles = [b for b in e.quick if b["id"] in gc.get("ids", [])]
            check("a group's controls on the buttons page in one tap (speed, strobe, strobe speed - its level is the group fader)",
                  [(b["kind"], (b.get("control") or {}).get("mode") or b.get("fx")) for b in tiles]
                  == [("fader", "speed"), ("strobe", None), ("fader", "strobe")]
                  and all(b["target"] == {"group": g.get("n", 1)} for b in tiles), str(gc))
            check("...each fader knows where its back-to-default button puts it", tiles[0].get("default") == 50 and tiles[2].get("default") == 31,
                  str([t.get("default") for t in tiles]))
            sp, strobe, rate = tiles[0]["id"], tiles[1]["id"], tiles[2]["id"]
            e.act("run_fx", name="pulse", heads=[1, 3])
            pr = next((f for f in e.fx if f.get("lib") == "pulse"), None)
            e.act("quick_fader", id=sp, level=100)
            t = time.monotonic()
            e._fx_values(t)
            v0 = pr["_v"]
            e._fx_values(t + 1.0)
            check("...and the Speed fader speeds the group's pulse up (twice as fast)", round(pr["_v"] - v0, 2) == 2.0, str(pr["_v"] - v0))
            e.act("stop_fx", heads=[1, 3])
            e.act("quick_fader", id=sp, level=50)
            e.act("run_fx", name="breathe", heads=[1, 3])
            e.act("run_fx", name="breathe", heads=[2])
            rows = list(e.fx[-2:])
            t = time.monotonic()
            e._fx_values(t)
            v0 = [r["_v"] for r in rows]
            e.act("quick_fader", id=sp, level=100)
            e._fx_values(t + 1.0)
            grew = [round(r["_v"] - a, 2) for r, a in zip(rows, v0)]
            check("its speed fader: the group's effects twice as fast, the others as set", grew == [2.0, 1.0], str(grew))
            e.act("quick_press", id=strobe, down=True)
            ov = e._override_vals()
            check("...its strobe button flashes at the button's speed", (ov.get(1) or {}).get("strobe") == 10, str(ov.get(1)))
            e.act("quick_fader", id=rate, level=100)
            ov = e._override_vals()
            check("...and its strobe speed fader makes it faster (20 a second)", (ov.get(1) or {}).get("strobe") == 20.0
                  and not (ov.get(2) or {}).get("strobe"), str(ov.get(1)))
            # a light in two groups: the group fader moved last decides (not both multiplied)
            g2 = e.act("group_create", name="All", heads=[1, 2, 3])
            e.act("select_heads", heads=[1, 2, 3])
            e.act("set_intensity", level=100)
            e.act("quick_fader", id=m["id"], level=100)             # (the Sides master tile back to full)
            e.act("group_master", group=g.get("n", 1), level=50)
            e.act("group_master", group=g2.get("n", 2), level=80)
            check("a light in two groups follows the group fader moved last (80%, not 50% x 80%)",
                  abs(a(1) - 0.8) < 0.02 and abs(a(3) - 0.8) < 0.02, f"{a(1)} {a(3)}")
            two = a(2)                                              # in All only
            e.act("group_master", group=g.get("n", 1), level=30)
            check("...move the other and it takes over the lights they share; a light only in the first stays",
                  abs(a(1) - 0.3) < 0.02 and abs(a(3) - 0.3) < 0.02 and a(2) == two, f"{a(1)} {a(2)} {a(3)}")
            check("the live feed carries the group faders (every screen's faders stay current)",
                  e.lite().get("group_masters", {}).get(str(g.get("n", 1))) == 30, str(e.lite().get("group_masters")))
            e.act("group_master", group=g.get("n", 1), level=100)
            e.act("group_master", group=g2.get("n", 2), level=100)
            # a bigger button makes room: the buttons in its way move to the next free places
            for k in (1, 2, 9, 10):
                e.act("quick_set", page=4, slot=k, button={"kind": "flash", "label": f"B{k}"})
            e.act("quick_fader", id=e.act("quick_set", page=4, slot=3, button={"kind": "fader", "label": "F",
                                                                             "control": {"what": "master"}})["id"], level=40)
            big = e.act("quick_set", page=4, slot=1, button={"kind": "flash", "label": "Big", "w": 2, "h": 2})
            at = {b["label"]: b["slot"] for b in e.quick if b["page"] == 4}
            check("a bigger button takes its space: the ones in the way move over (none lost)",
                  big["button"].get("w") == 2 and at.get("Big") == 1 and len(big.get("moved") or []) == 3
                  and len(at) == 5 and not {at["B2"], at["B9"], at["B10"]} & {1, 2, 9, 10} and at["F"] == 3, str(at))
            # a new button never lands inside a big one; a full page gets a new row
            e.act("quick_layout", page=5, cols=4, rows=2)
            e.act("quick_set", page=5, slot=1, button={"kind": "flash", "label": "Wide", "w": 2, "h": 2})
            free = [e.act("quick_set", page=5, slot="free", button={"kind": "flash", "label": f"N{k}"})["id"] for k in range(5)]
            check("new buttons take the next free place, never inside a big button, then a new row",
                  free == ["q5-3", "q5-4", "q5-7", "q5-8", "q5-9"] and e._quick_public()["layout"]["5"]["rows"] == 3, str(free))
            lay = e.act("quick_layout", page=4, height="xl")
            check("row height: Small..Extra large, and Fill (the rows share the space)", lay.get("ok", True)
                  and e.act("quick_layout", page=4, height="fit").get("ok", True) and "fit" in e.QUICK_HEIGHTS, str(lay))
            nb = e.act("quick_set", page=3, slot=1, button={"kind": "flash", "label": "Confetti fire", "note": "  both cannons  "})
            nb2 = e.act("quick_set", page=3, slot=2, button={"kind": "flash", "label": "Plain"})
            check("a button's description is the operator's own (kept, trimmed), none until written",
                  nb["button"].get("note") == "both cannons" and "note" not in nb2["button"], str(nb["button"].get("note")))
            e.act("quick_set", page=2, slot=tiles[0]["slot"], button={**tiles[0], "label": "Movers FX speed", "default": 70})
            mine = next(b for b in e.quick if b["id"] == sp)
            check("...renamed like any button, and its default set by the operator",
                  mine["label"] == "Movers FX speed" and mine.get("default") == 70, str(mine))
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the screen: Effect speed and Strobe speed faders; a group's menu puts its faders on the page",
          '"Effect speed"' in qb and '"Strobe speed"' in qb and "faderHome" in qb and "qmini" in qb
          and "state.lite.master" in (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8")
          and 'h("small", b.note ||' in qb and '"Second line"' in qb and 'id="grp-dock"' in (ROOT / "web" / "index.html").read_text(encoding="utf-8")
          and "quick_group_controls" in (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8"), "")
    css = desk_css()
    sl = (ROOT / "web" / "app" / "buttons" / "qbslide.js").read_text(encoding="utf-8")
    check("a fader tile shows its name beside its value; the whole tile is the fader, standing up when it is taller than wide",
          'h("span.qfader-top", h("b.qfader-name"' in qb and "slide(el," in qb and "--tall" in sl and "onHome" in sl
          and ".qctl.qfader {" in css, "")
    check("the screen: Fader -> Some lights (their brightness / a master), with Which lights",
          '"Some lights"' in qb and '"Their brightness"' in qb and 'what === "lights"' in qb, "")


@suite("A phone that goes quiet can't leave a button held")
def test_phone_hold_lease() -> None:
    """A phone holding a hold button checks in every second (quick_alive); the desk lets go of it
    by itself after LEASE_S without one - a light never stays on because a phone went quiet.  The
    desk's own screens (no lease) hold as long as they like."""
    from app.engine import core as eng_mod
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR", qty=2)
            e.act("quick_set", page=1, slot=1, button={"kind": "flash", "label": "FLASH", "mode": "hold", "target": {"all": True}})
            e.act("quick_set", page=1, slot=2, button={"kind": "flash", "label": "DESK", "mode": "hold", "target": {"all": True}})
            t0 = time.monotonic()
            e.act("quick_press", id="q1-1", down=True, client="ph1", lease=True, seq=1)
            e.act("quick_press", id="q1-2", down=True)                          # (the desk's own screen)
            e._quick_pending_tick(t0 + 2.0)
            check("a phone's hold stays on while it's within its 3 s", "q1-1" in e.quick_active, e.quick_active)
            e.act("quick_alive", client="ph1")
            e._quick_pending_tick(time.monotonic() + 2.5)
            check("...checking in keeps it on", "q1-1" in e.quick_active, e.quick_active)
            e._quick_pending_tick(time.monotonic() + 3.5)
            check("...silent for 3 s: the desk lets go of it", "q1-1" not in e.quick_active, e.quick_active)
            check("...the desk's own held button stays held", "q1-2" in e.quick_active, e.quick_active)
            e.act("quick_press", id="q1-1", down=True, client="ph1", lease=True, seq=2)
            e.act("quick_press", id="q1-1", down=False, client="ph1", seq=3)
            check("...a normal let-go ends the lease", not e.__dict__.get("quick_leases"), e.__dict__.get("quick_leases"))
        finally:
            e.shutdown()


@suite("Touch: a control surface, not a web page")
def test_touch_surface() -> None:
    """A touch screen is the desk's control surface: no swipe "back", no
    pinch or double-tap zoom, no page bounce; one finger per button, fader
    and knob; a finger held on a button opens no menu; the desktop app can
    turn off Windows' edge swipes and three/four-finger gestures.  (Real
    fingers: tests/checks/touchcheck.mjs, run in CI's screen check.)"""
    print("Touch: a control surface, not a web page")
    css = desk_css()
    check("the page: no overscroll, pan only (no zoom), no tap flash",
          "html, body { overscroll-behavior: none; touch-action: pan-x pan-y; -webkit-tap-highlight-color: transparent; }" in css, "")
    mj = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    check("the desktop app: swipe-back and pinch off, no page history to go back to",
          '"overscroll-history-navigation", "0"' in mj and '"disable-pinch"' in mj
          and "OverscrollHistoryNavigation" in mj and "setVisualZoomLevelLimits(1, 1)" in mj
          and "navigationHistory.clear()" in mj, "")
    check("Lock touch swipes also turns off three- and four-finger gestures (per user)",
          "TouchGestureSetting" in mj and "setFingers(!lock)" in mj and "AllowEdgeSwipe" in mj, "")
    check("full screen locks every touch gesture: the window's edge switch set from the app itself, "
          "three/four fingers off while full screen and put back after (and at the next start after a crash)",
          'require("koffi")' in mj and "SHGetPropertyStoreForWindow" in mj and "edgeSwitch(win, true)" in mj
          and "lockGestures(any)" in mj and '"enter-html-full-screen"' in mj and "lockGestures(false)" in mj
          and '"_fingersWere" in saved' in mj and '"swipes:set"' in mj and "Off while Haze fills the screen" in (ROOT / "web" / "app" / "shell" / "screens.js").read_text(encoding="utf-8")
          and '"Left_Edgy_Enabled"' in mj and '"Right_Edgy_Enabled"' in mj and "putTouchBack()" in mj, "")
    dc = (ROOT / "tests" / "checks" / "desktopcheck.mjs").read_text(encoding="utf-8")
    check("the Windows desktop check reads back what Windows took",
          "no edge swipes while full screen" in dc and "three- and four-finger gestures off" in dc, "")
    ui = (ROOT / "web" / "app" / "core" / "ui.js").read_text(encoding="utf-8")
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("one finger per fader, button, pad, Flash and knob",
          "if (dragging !== null) return;" in ui and "if (finger !== null || sameTip(e)) return;" in qb
          and "|| held || " in (ROOT / "web" / "app" / "buttons" / "qbslide.js").read_text(encoding="utf-8")
          and "if (down !== null) return;" in qb
          and "if (finger !== null) return;" in (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8")
          and "if (finger !== null || e.button !== 0) return;" in (ROOT / "web" / "app" / "program" / "wheels.js").read_text(encoding="utf-8"), "")
    check("a tap that got no click (another finger down, a fader just let go) is given one, once",
          "const fingers = new Map(), served = new Set();" in ui and "if (served.delete(e.pointerId))" in ui, "")
    check("a finger held on a live button opens no menu (the mouse's right-click still does)",
          "if (!byTouch(e)) speedMenu(el, b)" in qb and "export const byTouch" in ui, "")
    tc = (ROOT / "tests" / "checks" / "touchcheck.mjs").read_text(encoding="utf-8")
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    check("the real-finger check runs in CI", "Input.dispatchTouchEvent" in tc and "node tests/checks/touchcheck.mjs" in ci, "")
    sc = (ROOT / "tests" / "checks" / "surfacecheck.mjs").read_text(encoding="utf-8")
    check("and the show surface's: played and arranged by finger", "Input.dispatchTouchEvent" in sc and "node tests/checks/surfacecheck.mjs" in ci, "")
