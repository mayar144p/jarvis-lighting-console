"""Colour: on the wire, on every kind of light, matched across brands."""
from __future__ import annotations

import random
import re
import subprocess
import tempfile
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, check, engine_source, suite


    # `style.css` and `viz.js` are SHARED.  The assistant page loaded them
    # too, which is exactly why they look like part of it and must not be
    # deleted with it - style.css carries the design system and the global
    # `.hidden` rule the help dialog depends on.

    # The console must not have grown a second front end.

    # # A MISSING </div> MADE THE WHOLE AI PANEL UNREACHABLE.
    #
    # `#add-dialog` was never closed, so the HTML parser nested the channel
    # sheet AND the AI slide-over inside it - and `#add-dialog` carries the
    # `hidden` class, so `display: none` hid the console's entire AI. The
    # `AI` button toggled a class on a panel inside a closed subtree, which
    # is why it did nothing an operator could see. Show-from-a-prompt
    # generated three concepts and put them in a `<select>` with zero
    # height, and the DMX channel sheet could not be opened either.
    #
    # Nothing about that was visible in the source by eye and nothing about
    # it was covered by a test, so the check is structural: walk the tags
    # and require the top-level overlays to sit at depth 0, which is what
    # "a child of <body>" means.  A missing close tag cannot hide from a
    # depth counter.
    # Note what this does and does NOT prove.  A stray `</div>` or an
    # element left open at the end is caught here - but a missing `</div>`
    # in the MIDDLE is not, because the stack recovers by construction.  The
    # check that catches the real bug is the ancestor one below, and it was
    # verified by putting the missing tag back: three checks fail and name
    # #ai-panel and #ch-dialog as being inside #add-dialog.  Both are here
    # because a balance error and a nesting error are different faults.
    # The invariant that actually matters: a top-level overlay must not have
    # a hidden modal in its ancestry, because that is what makes it
    # unreachable with no error and nothing on screen to explain it.


@suite("colour on the wire")
def test_colour_picker() -> None:
    print("colour picker")
    from app.engine import core as eng

    # The pick goes out through a 45 ms throttle, so for up to three feed
    # ticks the engine still holds the PREVIOUS colour.  Writing that into
    # the hex box unconditionally clobbered the colour the operator had just
    # chosen and it snapped back - so nudging brightness appeared to do
    # nothing at all.  The engine may only touch the box when it holds a
    # genuinely DIFFERENT colour.

    # What the ENGINE does, which is what the picker has to predict.
    rgb_head = {"head_no": 1, "map": ["dimmer", "red", "green", "blue"]}
    wheel_head = {"head_no": 2, "map": ["pan", "tilt", "wheel", "gobo"]}
    cmy_head = {"head_no": 3, "map": ["cyan", "magenta", "yellow"]}
    e = eng.Engine.__new__(eng.Engine)
    check("the engine writes RGB to an RGB head",
          e._colour_values(rgb_head, "#ff8800")
          == {"red": 255, "green": 136, "blue": 0},
          str(e._colour_values(rgb_head, "#ff8800")))
    check("and CMY to a CMY head, inverted",
          e._colour_values(cmy_head, "#ff0000")
          == {"cyan": 0, "magenta": 255, "yellow": 255},
          str(e._colour_values(cmy_head, "#ff0000")))
    # THE CASE THE PICKER EXISTS TO WARN ABOUT.  A wheel fixture has no
    # red/green/blue, so `set_colour` writes nothing to it and raises if
    # nothing else was written.  There are two of these in the rig, so this
    # is not hypothetical.
    rgbwa = {"head_no": 99, "map": ["red", "green", "blue", "white", "amber", "uv", "dimmer"]}
    check("a picked colour is the whole colour: pink has no white/amber/UV in it",
          e._colour_values(rgbwa, "#ff0080") == {"red": 255, "green": 0, "blue": 128,
                                                 "white": 0, "amber": 0, "uv": 0},
          str(e._colour_values(rgbwa, "#ff0080")))
    check("...and a white pick uses the white LED",
          e._colour_values(rgbwa, "#ffffff")["white"] == 255, "")
    check("a colour WHEEL head gets nothing, which is why the picker warns",
          e._colour_values(wheel_head, "#ff8800") == {},
          str(e._colour_values(wheel_head, "#ff8800")))

    src_eng = engine_source()
    ev = src_eng[src_eng.index("def _colour_values"):]
    ev = ev[:ev.index("def _white_values")]
    check("and the engine itself still tests RGB, then CMY, then white",
          [ev.index('if roles & {"red"') < ev.index('elif roles & {"cyan"'),
           ev.index('elif roles & {"cyan"') < ev.index('elif "white" in roles')] == [True, True], "")
    check("the engine's three-digit hex really does expand, which is why "
          "the client has to",
          eng._parse_hex("#f80") == (255, 136, 0), "")

    # The pick has to reach the BYTES, not just the programmer.  That is the
    # whole claim: a colour chosen with a pointer on a canvas ends up in a
    # 512-slot buffer at the head's own address.  Measured through
    # `build_frames` - the same call the 40 Hz output thread makes - because
    # a passing HTTP call proves the API worked, not the output.
    import os as _os
    import shutil as _shutil
    import tempfile as _tempfile

    from app.lights import fixtures as _fx
    _tmp = _tempfile.mkdtemp()
    try:
        _db = _os.path.join(_tmp, "pick.db")
        _fx.seed_generics(_db)
        e2 = eng.Engine(db_path=_db, dry_run=True,
                        show_dir=_os.path.join(_tmp, "shows"))
        r = e2.act("add_heads", query="LED PAR 4ch", qty=1,
                   mode="4ch RGBW", address=1)
        check("a 4ch RGBW PAR patches for the wire test", bool(r.get("ok")),
              str(r))
        par = e2.patch[0]
        check("and its map is dimmer,red,green,blue in channel order, so the "
              "four bytes at its address ARE the picked colour",
              par["map"] == ["dimmer", "red", "green", "blue"], str(par["map"]))
        hn = par["head_no"]
        for hexcol, want in {
            "#ff0000": (255, 255, 0, 0),      # the ring at 0 degrees
            "#00ff00": (255, 0, 255, 0),      # 120
            "#0000ff": (255, 0, 0, 255),      # 240
            "#ff8800": (255, 255, 136, 0),    # an amber off the ring
            "#f80":    (255, 255, 136, 0),    # three digits
            "#000000": (255, 0, 0, 0),        # the square's bottom-left corner
        }.items():
            e2.act("clear_programmer")
            e2.act("select_heads", heads=[hn])
            e2.act("set_intensity", level=100)
            e2.act("set_colour", hex=hexcol)
            data = e2.build_frames()[par["universe"]]
            a = par["address"] - 1
            got = tuple(data[a:a + 4])
            check(f"a colour picked as {hexcol} is on the wire as {want}",
                  got == want, str(got))
        check("and the universe is a real 512-slot frame",
              len(e2.build_frames()[par["universe"]]) == 512, "")

        # A drag across the ring is ~6 set_colour calls.  If each cost an
        # undo step, Ctrl+Z would walk back through the drag a frame at a
        # time - technically an undo, useless in practice.  So the whole drag
        # must be ONE step, and because coalescing keeps the ORIGINAL state,
        # that one step returns to "no colour", not to the drag's first frame.
        e2.act("clear_programmer")
        e2.act("select_heads", heads=[hn])
        e2.act("set_intensity", level=100)
        e2.act("set_colour", hex="#ff0000")
        for step in range(6):
            h = step * 30
            e2.act("set_colour", hex="#%02x00%02x" % (h, 255 - h))
        mid = dict(e2.programmer.get(hn, {}))
        check("the drag's last colour is what the programmer holds",
              (mid.get("red"), mid.get("blue")) == (150, 105), str(mid))
        u = e2.act("undo")
        after = dict(e2.programmer.get(hn, {}))
        check("one Ctrl+Z clears the WHOLE drag, landing on no colour at all "
              "rather than on the drag's first frame",
              u.get("label") == "set_colour"
              and "red" not in after and "blue" not in after,
              "label=%s after=%s" % (u.get("label"), after))
        u2 = e2.act("undo")
        check("and the intensity underneath is still its own separate step",
              u2.get("label") == "set_intensity"
              and not e2.programmer.get(hn), str(u2.get("label")))
    finally:
        _shutil.rmtree(_tmp, ignore_errors=True)

    # No check may touch the operator's rig: an Engine is always built on a
    # library and an autosave of its own, never on data/.
    for tool in sorted([*(ROOT / "tools").glob("*.py"), *(ROOT / "tests" / "checks").glob("*.py")]):
        hands = re.findall(r"Engine\([^)]*config\.(?:DB_PATH|CONSOLE_AUTOSAVE)", tool.read_text(encoding="utf-8"), re.S)
        check(f"{tool.name} never builds an Engine on your own library or autosave", not hands, str(hands)[:120])


@suite("Colour matching across brands")
def test_colour_match() -> None:
    """Colour matching: a model's gain per emitter scales what goes out on
    the wire (not the 3D look), for every light of the model; reset."""
    print("Colour matching across brands")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("select_all")
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ffffff")
            h = e.patch[0]
            a = h["address"] - 1
            ri, bi = h["map"].index("red"), h["map"].index("blue")
            r = e.act("colour_cal", red=80, blue=50)
            f = e.build_frames()
            b = e.patch[1]["address"] - 1
            check("red 80%, blue 50% on the wire - both lights of the model",
                  r.get("ok") and f[1][a + ri] == 204 and f[1][a + bi] == 127 and f[1][b + ri] == 204,
                  str([f[1][a + i] for i in range(len(h["map"]))]))
            check("the 3D look still shows white", e._looks()[0]["hex"] == "#ffffff", e._looks()[0]["hex"])
            check("read back", e.act("colour_cal_get", head=1)["cal"] == {"red": 80, "green": 100, "blue": 50}, "")
            check("not an undo step (it is the fixture's)", "colour_cal" not in [u["action"] for u in e._undo], "")
            e.act("colour_cal", head=1, reset=True)
            f = e.build_frames()
            check("reset: as it comes", f[1][a + ri] == 255 and f[1][a + bi] == 255, "")
        finally:
            e.shutdown()


@suite("saved colours on every kind of light")
def test_colours_fit_every_light() -> None:
    """A colour saved on red / green / blue lights, given to lights that
    make colours with cyan / magenta / yellow or a wheel - by hand, in a
    look, and when a light becomes another type."""
    print("Saved colours on lights that mix another way")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("select_heads", heads=[1, 2])
            e.act("set_colour", hex="#ff4000")
            e.act("record_palette", kind="colour", name="Fire")
            e.act("record_preset", name="Look")
            e.act("record_cue", playback=1, name="One")
            cmy = {"head_no": 9, "map": ["dimmer", "cyan", "magenta", "yellow"], "channels": 4, "name": "Spot", "model": "Spot", "manufacturer": "Test",
                   "mode": "4ch", "mapped": True, "universe": 2, "address": 1, "role": "moving", "x": 0, "y": 3, "z": 0}
            e.patch.append(cmy)
            e.patch_rev += 1
            e.act("clear_programmer")
            e.act("select_heads", heads=[1, 9])
            r = e.act("include_palette", kind="colour", palette="Fire")
            got = {k: e.programmer.get(9, {}).get(k) for k in ("cyan", "magenta", "yellow")}
            check("a saved RGB colour on a CMY light: the same colour, the other way round", r.get("ok") and got == {"cyan": 0, "magenta": 191, "yellow": 255}, f"{r} {got}")
            check("...its tile is lit on a mixed selection", ["colour", 1] in e.snapshot()["palettes_on"], str(e.snapshot()["palettes_on"]))
            e.act("set_colour", hex="#00ff00", heads=[9])
            check("...and not any more once the colour is changed", ["colour", 1] not in e.snapshot()["palettes_on"], "")
            e.act("clear_programmer")
            e.act("select_heads", heads=[9])
            r = e.act("include_preset", preset="Look")
            check("a look's colour too", r.get("ok") and e.programmer[9].get("magenta") == 191, str(e.programmer.get(9)))
            was = next(h for h in e.patch if h["head_no"] == 1)
            turned = e._recolour(was, {**cmy, "head_no": 1})
            row = e.playbacks[0]["stack"][0]["values"][1]
            check("a light that becomes a CMY light keeps its colours in the cues", {"red", "green", "blue"} <= turned and row.get("magenta") == 191 and "red" not in row
                  and "dimmer" in row or "magenta" in row, str(row))
            check("white stays white on a CMY light: every flag out", e._fit_colour(cmy, {"red": 255, "green": 255, "blue": 255}) == {"cyan": 0, "magenta": 0, "yellow": 0}, "")
            check("...and a CMY colour goes back to red, green and blue", {k: v for k, v in e._fit_colour(was, {"cyan": 0, "magenta": 191, "yellow": 255}).items() if k in ("red", "green", "blue")} == {"red": 255, "green": 64, "blue": 0}, "")
            check("a light that takes the colour as it is gets it as it is", e._fit_colour(was, {"red": 1, "green": 2, "blue": 3}) == {}, "")
        finally:
            e.shutdown()


@suite("Colour: full-colour modes, slot names, named wheels, 3D colour")
def test_colour_fixes() -> None:
    """Colour picking on real library fixtures: the full-colour mode is the
    default, numbered wheel slots get colour names, wheels named "Red" with
    no colour in the file land on red, the 3D shows the wheel's colour, a
    lone "fine" channel is the channel."""
    print("colour: modes, names, wheels, 3D")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.engine.base import default_mode
    from app.effects.colournames import colour_name, hex_from_name

    def modes(src, key):
        it = fixlib.load(src, key)[0]
        return [{"name": m["name"], "channel_count": m["channel_count"], "channels": [d["label"] for d in m["detail"]]}
                for m in it["modes"]]
    mb = default_mode(modes("qlc", "American_DJ/American-DJ-Mega-Bar-50RGB.qxf"))
    check("an RGB bar is patched in a mode that mixes, not its colour-macro mode",
          mb["name"] in ("3 Channel", "4 Channel"), mb["name"])
    check("colour names from a colour", [colour_name(x) for x in ("#ff0000", "#00ffff", "#ffe9c9", "#000000")]
          == ["Deep red", "Cyan", "Warm white", "Off"], "")
    check("colour from a slot's name; none for a split", hex_from_name("Dark Blue (fast)") and hex_from_name("Red")
          and hex_from_name("Red / Blue") is None and hex_from_name("Color 3") is None, "")
    lx = fixlib.load("qlc", "Lixada/Lixada-Mini-Gobo-Moving-Head.qxf")[0]["modes"][1]
    roles = [d["role"] for d in lx["detail"]]
    check("a lone 'fine' channel is the channel (a gobo, dimmer, shutter that never moved)",
          {"gobo", "dimmer", "shutter"} <= set(roles) and not any(r.endswith("_fine") for r in roles), str(roles))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        for src, key in (("qlc", "American_DJ/American-DJ-Asteroid-1200.qxf"), ("qlc", "Eurolite/Eurolite-TC-200.qxf"),
                         ("qlc", "American_DJ/American-DJ-Mega-Bar-50RGB.qxf")):
            fixtures.store_parsed(db, fixlib.load(src, key), f"{src}:{key}")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Asteroid 1200", qty=1)
            e.act("add_heads", query="Eurolite TC-200", qty=1)
            e.act("add_heads", query="Mega Bar 50RGB", qty=1)
            names = [x["name"] for x in e._wheel_slots(e.patch[0])]
            check("a wheel the file numbers ('Color 1') shows colour names", "Aqua" in names and not any(n.startswith("Color ") for n in names), str(names[:6]))
            e.act("select_heads", heads=[2])
            e.act("set_intensity", level=100)
            e.act("set_colour", colour="#ff0000")
            red = e.programmer[2]["wheel"]
            e.act("set_colour", colour="#0000ff")
            blue = e.programmer[2]["wheel"]
            check("a wheel named 'Red', 'Blue' with no colours in the file: red lands on Red, blue on Blue",
                  17 <= red <= 33 and 102 <= blue <= 118, f"{red} {blue}")
            look = next(x for x in e._looks() if x["n"] == 2)
            check("...and the 3D shows the wheel's colour", look["hex"].lower() != "#cbd5e1" and look["hex"].lower().startswith("#2"), look["hex"])
            check("the RGB bar arrived in its colour-mixing mode", {"red", "green", "blue"} <= set(e.patch[2]["map"]), str(e.patch[2]["map"]))
            e.act("set_attribute", attribute="wheel", value=0, heads=[1])
            e.patch[2]["map"] = ["wheel", "dimmer"]
            e.patch[2]["mode"] = "2 Channel"
            e.__dict__.pop("_better_cache", None)
            check("a light left in its colour-macro mode is told its better mode",
                  e._better_mode(e.patch[2]) in ("3 Channel", "4 Channel"), str(e._better_mode(e.patch[2])))
        finally:
            e.shutdown()


@suite("A saved colour's tile shows the colour it makes (Pink not magenta, UV not blue)")
def test_palette_tile_colour() -> None:
    """A saved colour's tile shows the colour it makes: recorded on a wheel light and LED lights
    together, its colour comes from a light that mixes (a wheel only gets near it: Pink read
    magenta, UV blue); the tile works it out from the values, white, amber and UV included."""
    from app.engine import core as eng_mod
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            fixtures.create_profile(db, "TestCo", "Wheel Spot", "6ch", ["Dimmer", "Shutter", "Color Wheel", "Gobo", "Pan", "Tilt"])
            e.act("add_heads", query="TestCo Wheel Spot", qty=1, universe=1, address=1)
            e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=2, universe=1, address=40)
            wheel_light = e.patch[0]
            check("(the first light picks its colour with a wheel)", "wheel" in (wheel_light.get("map") or []), wheel_light.get("map"))
            # the pars mix pink; the wheel light's nearest step is magenta
            e.act("select_heads", heads=[2, 3])
            e.act("set_colour", hex="#ff7fbf")
            e.act("select_heads", heads=[1])
            e.act("set_attribute", attribute="wheel", value=87)
            own = e._hex_for
            e._hex_for = lambda hd, vals: "#ff00ff" if hd["head_no"] == 1 else own(hd, vals)
            e.act("select_heads", heads=[1, 2, 3])
            e.act("record_palette", kind="colour", name="Pink")
            entry = e.snapshot()["palettes"]["colour"][0]
            hx = str(entry.get("hex") or "")
            g = int(hx[3:5], 16) if len(hx) == 7 else -1
            check("a pink recorded on a wheel light and LED pars keeps pink as its tile's colour (not the wheel's magenta)",
                  g >= 0x60, hx)
        finally:
            e.shutdown()
    pal = (ROOT / "web" / "app" / "program" / "palettes.js").read_text(encoding="utf-8")
    check("the tile works its colour out from the values (white, amber and UV on top), the stored colour only for a wheel's step",
          "mixedHex(p.values || {}) || p.hex" in pal and "export function mixedHex(v)" in pal and 'n("uv")' in pal, "")


@suite("Buttons: a colour row in one go")
def test_colour_row() -> None:
    """Make a colour row: one colour button per colour for some lights, in
    one radio group - pressing one turns the other colours off."""
    print("Buttons: a colour row in one go")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "c.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            e.act("quick_set", page=1, slot=1, button={"kind": "flash", "label": "F"})
            r = e.act("quick_colour_row", heads=[2], colours=["#ff0000", "#0033ff", "#00ff40"], page=1)
            row = [b for b in e.quick if b["id"] in (r.get("ids") or [])]
            check("three colour buttons for light 2, side by side after what is there",
                  [b["slot"] for b in row] == [2, 3, 4] and [b["label"] for b in row] == ["Red", "Blue", "Green"]
                  and all(b["target"] == {"heads": [2]} and b["mode"] == "latch" for b in row), str(r))
            check("...all in one radio group", len({b.get("exclusive") for b in row}) == 1 and row[0].get("exclusive"), "")
            e.act("quick_press", id=row[0]["id"], down=True)
            e.act("quick_press", id=row[1]["id"], down=True)
            check("...pressing Blue turns Red off", row[1]["id"] in e.quick_active and row[0]["id"] not in e.quick_active, "")
            look = next(lk for lk in e._looks() if lk["n"] == 2)
            check("...and light 2 is blue", look["hex"].lower() in ("#0033ff", "#0000ff") or look["hex"][5:] > look["hex"][1:3], look["hex"])
            e.act("quick_press", id=row[1]["id"], down=True)       # off again (an edit to undo comes next)
            e.act("undo")
            check("the whole row is one Ctrl+Z", not any(b["id"] in r["ids"] for b in e.quick), "")
            # any two colour buttons on the same lights: one at a time, without a row
            gr = e.act("quick_set", page=2, slot=1, button={"kind": "colour", "label": "Colour", "colour": "#00ff00",
                                                            "mode": "latch", "target": {"all": True}})
            rd = e.act("quick_set", page=2, slot=2, button={"kind": "colour", "label": "Colour", "colour": "#ff0000",
                                                            "mode": "latch", "target": {"heads": [1, 2, 3]}})
            e.act("quick_set", page=2, slot=3, button={"kind": "colour", "label": "Blue 4", "colour": "#0000ff",
                                                            "mode": "latch", "target": {"heads": [4]}})
            mv = e.act("quick_set", page=2, slot=4, button={"kind": "fx", "fx": "rainbow", "label": "Rainbow",
                                                            "mode": "latch", "target": {"all": True}})
            rd2 = e.act("quick_set", page=2, slot=5, button={"kind": "colour", "label": "Red 1-3", "colour": "#ff00ff",
                                                             "mode": "latch", "target": {"heads": [1, 2, 3]}})
            for b in (gr, mv, rd):
                e.act("quick_press", id=b["id"], down=True)
            hexof = lambda n: next(lk["hex"] for lk in e._looks() if lk["n"] == n).lower()  # noqa: E731
            check("a colour button for some lights layers over one for all (both on, not an effect button off)",
                  rd["id"] in e.quick_active and gr["id"] in e.quick_active and mv["id"] in e.quick_active, str(sorted(e.quick_active)))
            e.act("quick_press", id=rd2["id"], down=True)
            check("...another colour for the SAME lights turns the first off (one at a time)",
                  rd2["id"] in e.quick_active and rd["id"] not in e.quick_active and gr["id"] in e.quick_active, str(sorted(e.quick_active)))
            e.act("quick_press", id=rd2["id"], down=True)              # the group colour off
            check("...and when it goes off, its lights go back to the colour underneath",
                  gr["id"] in e.quick_active and hexof(1) == hexof(4), f"{hexof(1)} {hexof(4)}")
            # held ones lie over the others: let go, what was there is back
            e.act("quick_release_all")
            H = {}
            for i, (nm, hx, md) in enumerate((("R", "#ff0000", "latch"), ("Y", "#ffff00", "latch"), ("b", "#0000ff", "hold"),
                                              ("g", "#00ff00", "hold"), ("w", "#ffffff", "hold"))):
                H[nm] = e.act("quick_set", page=3, slot=i + 1, button={"kind": "colour", "label": nm, "colour": hx, "mode": md, "target": {"all": True}})["id"]
            on = lambda: "".join(sorted(k for k, v in H.items() if v in e.quick_active))  # noqa: E731
            pr = lambda k, d=True: e.act("quick_press", id=H[k], down=d)  # noqa: E731
            pr("R"); pr("b"); mid = on(); pr("b", False)
            check("a colour held over a latched one: that one is back when it is let go", (mid, on()) == ("b", "R"), f"{mid} {on()}")
            pr("b"); pr("g"); pr("w"); seen = [on()]
            for k in "wgb":
                pr(k, False); seen.append(on())
            check("three held one after the other come back one by one", seen == ["w", "g", "b", "R"], str(seen))
            pr("b"); pr("g"); pr("b", False); a = on(); pr("g", False)
            check("...one let go while covered stays away", (a, on()) == ("g", "R"), f"{a} {on()}")
            pr("b"); pr("Y"); a = on(); pr("b", False); b2 = on(); pr("Y"); c = on()
            check("a latched one pressed while another is held takes over for good", (a, b2, c) == ("Y", "Y", ""), f"{a} {b2} {c}")
            rng, down, bad = random.Random(5), [], ""
            for _i in range(600):
                k = rng.choice("RYbgw")
                if k in "RY":
                    pr(k)
                elif k in down:
                    down.remove(k); pr(k, False)
                else:
                    down.append(k); pr(k)
                if len(on()) > 1 or (down and not on()):
                    bad = f"{_i} {k} {down} {on()}"
                    break
            for k in list(down):
                pr(k, False)
            check("600 presses in any order: always one on while a finger is down, none left held", not bad and on() in ("", "R", "Y"), bad or on())
        finally:
            e.shutdown()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    pjs = (ROOT / "web" / "app" / "program" / "effects.js").read_text(encoding="utf-8")
    check("FX -> Running: a button's / cue's effect has Stop only, no knobs (no changing a playing button by accident)",
          "isMine(f) ? h(\"button.fx-run-n\"" in pjs and "const list = all().filter(isMine);" in pjs, "")
    check("the screen: Colour row… on the Buttons page, and on a light's menu",
          "export function makeColourRow" in qb and "makeColourRow" in (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8"), "")


@suite("Make it look like this: colours from a photo, or the whole look by the AI")
def test_photo_look() -> None:
    """Make it look like this (A19 5): a photo's main colours are found in
    the browser (no AI needed) - the light, not the dark around it, shades
    of one colour as one - and put on or spread across the selected
    lights; a seeing AI can copy the whole look (the copilot is told how)."""
    print("Make it look like this: colours from a photo, or the whole look by the AI")
    import json as _json
    src = (ROOT / "web" / "app" / "program" / "photolook.js").read_text(encoding="utf-8")
    fn = src[src.index("export function mainColours("):src.index("async function pixels(")].replace("export function", "function")
    pre = src[src.index("const hex2"):src.index("/** The photo's main colours")]
    script = pre + fn + """
const px = [];
const put = (r, g, b, n) => { for (let i = 0; i < n; i++) px.push(r, g, b, 255); };
put(0, 0, 0, 600);           // the dark room
put(20, 40, 250, 200); put(40, 70, 255, 100);     // blue, two shades
put(250, 20, 230, 150);     // magenta
put(200, 200, 200, 30);     // a little white
console.log(JSON.stringify(mainColours(px)));
"""
    try:
        out = subprocess.run(["node", "-e", script], capture_output=True, text=True, timeout=30)
        cols = _json.loads(out.stdout.strip() or "[]")
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        cols = []
        print("   (node:", exc, ")")
    hexes = [c["hex"] for c in cols]
    check("the main colours: blue first (the most light), then magenta", len(cols) >= 2
          and hexes[0][5:7] == "ff" and hexes[1][1:3] == "ff" and hexes[1][5:7] != "00", str(cols))
    check("two shades of blue are one colour", sum(1 for x in hexes if x[5:7] == "ff" and x[1:3] != "ff") == 1, str(cols))
    check("the dark around the lights isn't a colour", "#000000" not in hexes, str(cols))
    check("each colour as a light makes it (full)", all(max(int(x[i:i + 2], 16) for i in (1, 3, 5)) == 255 for x in hexes), str(hexes))
    check("put on or spread across the selected lights", 'run("set_colour", { hex: c.hex }' in src
          and "Spread them over the selected lights" in src, "")
    check("a seeing AI copies the whole look, and the copilot is told how",
          "askWithPhoto(f, LOOK_ASK)" in src and "A PHOTO OF A SHOW'S LOOK" in (ROOT / "app" / "ai" / "aiprompt.py").read_text(encoding="utf-8"), "")
    check("the screen: Program's colour tab and the command box open it",
          'id="photo-look"' in (ROOT / "web" / "index.html").read_text(encoding="utf-8")
          and "openPhotoLook" in (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
          and "openPhotoLook" in (ROOT / "web" / "app" / "shell" / "cmdbar.js").read_text(encoding="utf-8"), "")
    check("the guide tells it", "### Make it look like this (a photo)" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")
