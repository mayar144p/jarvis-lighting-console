"""What could hurt or go dark: lasers, CO2, sparks, blackout, going live, stray presses."""
from __future__ import annotations

import json
import math
import re
import tempfile
import time
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, check, desk_css, stage_js, suite


@suite("lasers and special effects")
def test_fx_safety() -> None:
    """Lasers and special effects never answer a light's controls, fire
    only while armed and within their limits, and stop on blackout."""
    print("lasers and special effects (classes, ARM, limits, kill)")
    import time as _t

    from app.ai import console_ai
    from app.lights import fixlib
    from app.engine import core as eng

    kinds = {k: fixlib.fx_kind(*k.split("|"), "", []) for k in (
        "Chauvet DJ|Funfetti Shot", "MagicFX|Psyco2Jet", "Pro-Lights|Jet Wash19",
        "Ayrton|Mistral", "American DJ|Galaxian 3D Laser", "Antari|Z-1000 Fog")}
    check("confetti, CO2, lasers and fog are recognised; a wash and a Mistral stay lights",
          list(kinds.values()) == ["confetti", "co2", "", "", "laser", "fog"], str(kinds))
    co2 = fixlib.apply_fx(fixlib.load("qlc", "MagicFX/MagicFX-Psyco2Jet.qxf")[0])["modes"][0]["detail"]
    arm = next(r for r in co2 if r["role"] == "fx_arm")
    fire = next(r for r in co2 if r["role"] == "fx_fire")
    check("the CO2 jet arms at 'Device enabled' (100-155), never at 'Test Mode' (156-255)",
          100 <= arm["on_value"] <= 155 and arm["off_value"] == 0, str(arm))
    check("and fires with its valve open (200-255)", 200 <= fire["on_value"] <= 255, str(fire))
    flame = fixlib.apply_fx(fixlib.load("ofl", "magicfx/stage-flame.json")[0])["modes"][0]["detail"]
    farm = next(r for r in flame if r["role"] == "fx_arm")
    check("a flame unit's 'Safety OFF' range is its armed state", 140 <= farm["on_value"] <= 153, str(farm))
    geyser = fixlib.apply_fx(fixlib.load("ofl", "chauvet-dj/geyser-rgb.json")[0])["modes"][0]["detail"]
    check("a fog machine's LEDs stay lights, its output becomes fog",
          [r["role"] for r in geyser][:4] == ["fog", "red", "green", "blue"]
          and geyser[-1]["role"] == "dimmer", str([r["role"] for r in geyser]))
    check("the copilot is denied every FX action",
          {"fx_arm", "fx_fire", "fx_fog", "fx_laser", "fx_kill"} <= console_ai.DENY_ACTIONS, "")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "fx.db"
        for src, key in (("ofl", "chauvet-dj/intimidator-spot-260.json"), ("qlc", "MagicFX/MagicFX-Psyco2Jet.qxf"),
                         ("ofl", "american-dj/galaxian-3d.json"), ("ofl", "chauvet-dj/geyser-rgb.json"),
                         ("haze", "chauvet-dj/funfetti-shot")):
            fixtures.store_parsed(db, fixlib.load(src, key), f"{src}:{key}")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=1, universe=1, address=1)
            e.act("add_heads", query="Psyco2Jet", qty=1, universe=1, address=20)
            e.act("add_heads", query="Galaxian 3D", mode="5-channel", qty=1, universe=1, address=30)
            e.act("add_heads", query="Geyser RGB", mode="8-channel", qty=1, universe=1, address=40)
            e.act("add_heads", query="Funfetti Shot", qty=1, universe=1, address=50)

            def f():
                return list(e.build_frames()[1][:52])
            check("classes", [e._head_class(h) for h in e.patch] == ["light", "sfx", "laser", "sfx", "sfx"], "")
            e.act("quick_defaults")
            e.act("select_all")
            check("select all selects only lights", e.selected == [1], str(e.selected))
            e.act("set_intensity", level=100)
            e.act("quick_press", id="q1-1", down=True)
            fr = f()
            check("Flash all flashes the spot and never touches CO2, laser, fog or confetti",
                  fr[10] == 255 and fr[19] == fr[22] == 0 and fr[29:31] == [0, 0]
                  and fr[39] == 0 and fr[49] == 0, str(fr))
            e.act("quick_press", id="q1-1", down=False)
            e.act("select_heads", heads=[2, 3, 5])
            check("the programmer cannot drive an effect's output",
                  not e.act("set_attribute", attribute="fx_fire", value=255).get("ok"), "")
            check("nor can an effect generator",
                  not e.act("run_fx", attribute="laser_on", wave="square").get("ok"), "")
            check("fire needs ARM", not e.act("fx_fire", heads=[2]).get("ok"), "")
            check("so does a laser", not e.act("fx_laser", heads=[3]).get("ok"), "")
            fx_btn = next(b for b in e.quick if b["kind"] == "sfx")
            check("and an FX button", not e.act("quick_press", id=fx_btn["id"], down=True).get("ok"), "")
            e.act("fx_arm", state=True)
            check("armed: the CO2 jet's safety goes to its enabled value", f()[19] == 127, str(f()[19]))
            e.act("fx_fire", heads=[2], owner="t")
            check("fire opens the valve", f()[22] >= 200, str(f()[22]))
            e.act("fx_fire", heads=[2], owner="t", down=False)
            check("release closes it", f()[22] == 0, "")
            e.act("fx_fire", heads=[2], owner="cap", seconds=0.2)
            _t.sleep(0.3)
            check("every burst stops at its limit, even if a button sticks", f()[22] == 0, "")
            e.act("fx_laser", heads=[3], owner="l")
            check("laser output on (its 'Open' value)", f()[29:31] == [11, 11], str(f()[29:31]))
            e.act("fx_fire", heads=[2, 5], owner="b")
            e.act("blackout", state=1)
            fr = f()
            check("blackout stops fire and laser and disarms",
                  fr[22] == 0 and fr[29:31] == [0, 0] and fr[19] == 0 and not e._sfx_armed(), str(fr))
            e.act("blackout", state=0)
            e.act("fx_fog", heads=[4], level=50, seconds=5)
            check("fog runs without arming", f()[39] == 128, str(f()[39]))
            e.act("fx_kill")
            check("KILL FX stops fog too", f()[39] == 0, "")
            e.act("fx_arm", state=True)
            e.act("fx_fire", heads=[5], owner="c")
            e.fx_runs["fire:c"]["since"] -= 10
            e.act("fx_fire", heads=[5], owner="c", down=False)
            loads = e._sfx_public()["loads"]
            check("a confetti tank counts down (25 s Funfetti)", loads[5]["left"] <= 15.1 and loads[5]["full"] == 25,
                  str(loads))
            e.fx_loads[5] = 0
            check("an empty tank will not fire", not e.act("fx_fire", heads=[5], owner="d").get("ok"), "")
            e.act("fx_reload", heads=[5])
            check("until it is reloaded", e.act("fx_fire", heads=[5], owner="d").get("ok"), "")
            e.act("fx_kill")
            pages = {b["page"] for b in e.quick if b["kind"] in ("sfx", "fog", "laser", "arm", "fxkill")}
            check("an FX page of buttons is made for the rig", pages == {2}, str(pages))
            e.act("load_show", name="nope")
            check("the desk starts (and a show loads) disarmed", not e._sfx_armed(), "")
        finally:
            e.shutdown()


@suite("CO2 preset mode never fires on its own")
def test_co2_preset() -> None:
    """MagicFX Psyco2Jet, Preset mode: its GO channel (200-249 continuous)
    was filed as a plain setting - sharing Direction's control before, its
    own setting after - so a Direction of "Right" (192-255), a cue or a
    fader fired the jet over and over whenever it was armed.  GO is its fire
    output now: armed + held only, capped, released when the finger lifts."""
    print("CO2 jet preset mode (GO is the fire channel)")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.engine.support import channel_role

    check("'Preset' is not a reset/maintenance channel", channel_role("Preset") != "unused"
          and channel_role("FixtureGlobalReset") == "unused", channel_role("Preset"))
    for src, key in (("ofl", "magicfx/psyco2jet.json"), ("qlc", "MagicFX/MagicFX-Psyco2Jet.qxf")):
        it = fixlib.apply_fx(fixlib.load(src, key)[0])
        pre = next(m for m in it["modes"] if m["name"].lower() == "preset")
        roles = {d["name"].lower(): d for d in pre["detail"]}
        check(f"{src}: GO is the jet's fire output (continuous while held), Preset its mode",
              roles["go"]["role"] == "fx_fire" and roles["go"]["on_value"] == 224
              and roles["go"]["off_value"] == 0 and roles["preset"]["role"] == "fx_mode",
              str({k: v["role"] for k, v in roles.items()}))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "c.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "MagicFX/MagicFX-Psyco2Jet.qxf"), "qlc:MagicFX/MagicFX-Psyco2Jet.qxf")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Psyco2Jet", mode="Preset", qty=1, universe=1, address=1)
            e.act("select_heads", heads=[1])
            e.act("set_attribute", attribute="fx_param", value=230)       # Direction: Right
            e.act("fx_arm", state=True)

            def go():
                return e.build_frames()[1][4]
            check("Direction 'Right' + armed does NOT fire it", go() == 0, str(list(e.build_frames()[1][:5])))
            check("GO can't be set from the programmer",
                  not e.act("set_attribute", attribute="fx_fire", value=224).get("ok"), "")
            e.act("record_cue", playback=1, fade=0)
            e.act("cue_go", playback=1)
            check("...nor from a cue", go() == 0, str(go()))
            e.act("fx_fire", heads=[1], down=True, owner="t")
            check("armed + held: it sprays (continuous)", go() == 224, str(go()))
            e.act("fx_fire", heads=[1], down=False, owner="t")
            check("released: it stops", go() == 0, str(go()))
        finally:
            e.shutdown()
    js = (ROOT / "web" / "app" / "program" / "fxpanel.js").read_text(encoding="utf-8")
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("a hold is released by any pointer release; stop waits for start (a button: numbered presses)",
          'addEventListener("pointerup", releaseAll, true)' in js and "started.then(() => stop())" in js
          and "seq: ++pressSeq, client: CLIENT" in qb, "")


@suite("ARM for the whole set; lasers stay on")
def test_arm_for_set() -> None:
    """ARM used to switch itself off after 10 minutes, and a laser had a
    600 s cap of its own: at a gig the lasers went dark mid-set.  Now ARM
    can last until you disarm, and a laser stays on while armed."""
    print("ARM until disarmed, lasers without a time cap")

    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "a.db"
        fixtures.store_parsed(db, fixlib.load("haze", "laserworld/beambar-10b-mk3"), "haze:laserworld/beambar-10b-mk3")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="BeamBar 10B MK3", qty=1, universe=1, address=25)
            r = e.act("fx_arm", state=True, minutes="until")
            st = e._sfx_public()
            check("ARM can last until you disarm", r.get("ok") and st["armed"] and st["armed_forever"]
                  and math.isinf(e.fx_armed_until), str(st))
            e.act("fx_arm", state=True, minutes=60)
            check("...or an hour", 3500 < e._sfx_public()["armed_left"] <= 3600, str(e._sfx_public()["armed_left"]))
            e.act("fx_arm", state=True, minutes="until")
            e.act("fx_laser", heads=[1], down=True)
            run = next(iter(e.fx_runs.values()))
            check("a laser switched on has no time cap of its own", math.isinf(run["until"]), str(run["until"]))
            check("...and the live feed still reads (no infinite numbers in JSON)",
                  __import__("json").dumps(e._sfx_public()) and e._sfx_public()["runs"][0]["left"] is None, "")
            e.act("fx_arm", state=False)
            check("disarming still stops it at once", not e.fx_runs, str(e.fx_runs))
        finally:
            e.shutdown()
    js = (ROOT / "web" / "app" / "program" / "fxpanel.js").read_text(encoding="utf-8")
    check("ARM stays armed until a disarm (no timer to pick)", 'minutes: "until"' in js and "until you disarm" in js, "")
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("tab dots use the same kinds as the programmer bar", "GROUP_OF[r.replace" in pj, "")
    check("a light with no dimmer gets big On / Off, not a fader that does nothing",
          "gateOnly" in pj and '$(".big-fader-row").hidden = gateOnly' in pj, "")
    check("a colour-wheel light leads with its own wheel colours", "wheel-only" in pj and "pickerAnyway" in pj, "")


@suite("beam bar lasers")
def test_beam_bar() -> None:
    """A laser beam bar (Laserworld BeamBar 10B MK3, from its manual's
    chart): every beam is its own programmable channel, but nothing lights
    unless the laser is armed and fired; its output channel's mode (own
    beams / built-in programs) is a per-laser setting."""
    print("beam bar lasers (per-beam channels, output only when armed)")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.engine.support import channel_role

    item = {"manufacturer": "Acme", "model": "Laser Bar 6G", "type": "", "modes": [{"name": "8ch", "channels": [], "detail": []}]}
    for i, n in enumerate(["Mode", "Motor position"] + [f"Laser {k}" for k in range(1, 7)]):
        item["modes"][0]["channels"].append(n)
        item["modes"][0]["detail"].append({"n": i + 1, "label": n, "name": n, "role": channel_role(n)})
    fixlib.apply_fx(item)
    roles = [d["role"] for d in item["modes"][0]["detail"]]
    check("a laser's numbered outputs become its own beams, the motor its tilt",
          roles[1] == "laser_y" and roles[2:] == [f"laser_beam{k}" for k in range(1, 7)], str(roles))
    dup = {"manufacturer": "Acme", "model": "Laser X", "type": "", "modes": [{"name": "m", "channels": [], "detail": []}]}
    for i, n in enumerate(["Mode", "Sound", "Auto program"]):
        dup["modes"][0]["channels"].append(n)
        dup["modes"][0]["detail"].append({"n": i + 1, "label": n, "name": n, "role": "raw"})
    fixlib.apply_fx(dup)
    r = [d["role"] for d in dup["modes"][0]["detail"]]
    check("channels that would share one role each get their own control",
          len(set(r)) == 3, str(r))
    # the same bar from its manual: a chart with no name column ("1 0-49
    # laser off"), a rear-panel list and a German copy of the chart around it
    from app.lights import manual
    chart = ["1 0-49 laser off", "50-99 sound mode", "100-149 automatic mode",
             "150-199 DMX mode (Channel 2 --> Channel 3 valid)", "200-255 DMX mode (Channel 4 --> Channel 13 valid)",
             "2 0-255 program / effect selection", "3 0-255 Speed (slow to fast, 21 levels) WEEE-Reg.-No. (G",
             "Each of the following channels corresponds with one laser output (from left to right, front view)"] + \
        [f"{k} 0-255 brightness adjustment (weak to bright)" for k in range(4, 14)]
    german = ["1 0-49 Laser aus", "50-99 Sound-Modus", "100-149 Automatik-Modus", "150-199 DMX-Modus (Kanal 2-3)",
              "200-255 DMX-Modus (Kanal 4-13)", "2 0-255 Programmauswahl", "3 0-255 Geschwindigkeit"] + \
        [f"{k} 0-255 Helligkeit" for k in range(4, 14)]
    text = "\n".join(["Laserworld BeamBar MK3 laser", "1 Power", "2 Key Switch", "3 Modes / Functions",
                      "DMX Control Chart", "Channel Value Function", *chart,
                      "1 Stromversorgung", "2 Schlüsselschalter", "3 Modi / Funktionen", *german])
    d = manual.read(text, "Laserworld", "BeamBar 10B MK3", offline=True)
    check("a manual's chart with no name column is read as one 13-channel mode (not the rear-panel list)",
          [len(m["channels"]) for m in d["modes"]] == [13], str([(m["name"], len(m["channels"])) for m in d["modes"]]))
    if d["modes"]:
        ch = d["modes"][0]["channels"]
        check("channel 1 keeps all its modes as the laser output",
              ch[0]["function"] == "laser output" and len(ch[0]["ranges"]) == 5, str(ch[0]))
        check("the ten 'brightness' rows become Laser 1..10",
              [c["name"] for c in ch[3:]] == [f"Laser {k}" for k in range(1, 11)], str([c["name"] for c in ch[3:]]))
        check("...and say 'laser beam' in the review table",
              {c["function"] for c in ch[3:]} == {"laser beam"}, str({c["function"] for c in ch[3:]}))
        check("a page footer glued onto a row is not part of the name",
              ch[2]["name"] == "Speed (slow to fast, 21 levels)", ch[2]["name"])
        it = fixlib.apply_fx(manual.to_parsed(d)[0])
        det = it["modes"][0]["detail"]
        check("saved: output fires in its DMX beam mode, each beam its own control",
              det[0]["role"] == "laser_on" and det[0]["on_value"] == 227
              and [r["role"] for r in det[3:]] == [f"laser_beam{k}" for k in range(1, 11)],
              str([(r["role"], r.get("on_value")) for r in det[:4]]))
    hits = fixlib.search("laserworld beambar 10b")
    check("the BeamBar 10B MK3 is in the Haze library", hits and hits[0]["model"] == "BeamBar 10B MK3", str(hits[:1]))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "b.db"
        fixtures.store_parsed(db, fixlib.load("haze", "laserworld/beambar-10b-mk3"), "haze:laserworld/beambar-10b-mk3")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="BeamBar 10B MK3", qty=1, universe=1, address=25)
            h = e.patch[0]
            check("patched at 25 with its 13 channels", h["address"] == 25 and len(h["map"]) == 13
                  and h["map"][0] == "laser_on" and h["map"][12] == "laser_beam10", str(h["map"]))

            def wire():
                return list(e.build_frames()[1][24:37])
            check("dark by default (channel 1 in 'laser off')", wire()[0] == 0 and not any(wire()[3:]), str(wire()))
            e.act("select_all", include_fx=True)
            e.act("set_intensity", level=100)
            check("Full never lights a laser", wire()[0] == 0 and not any(wire()[3:]), str(wire()))
            check("(Select all leaves lasers out: they're picked on purpose)",
                  e.act("select_all").get("ok") is False or 1 not in e.selected, "")
            e.act("select_heads", heads=[1])
            r = e.act("set_attribute", attribute="laser_beam1", value=255)
            e.act("set_attribute", attribute="laser_beam3", value=200)
            check("beams are programmable (and recorded like any attribute)", r.get("ok"), str(r))
            check("but a programmed beam stays dark until the laser is fired", not any(wire()[3:]) and wire()[0] == 0, str(wire()))
            bad = e.act("set_attribute", attribute="laser_on", value=0)
            check("the output channel is never switched off/on from the programmer", not bad.get("ok"), "")
            r = e.act("fx_laser", heads=[1], down=True, owner="t")
            check("firing needs ARM", not r.get("ok"), str(r))
            e.act("fx_arm", state=True)
            e.act("fx_laser", heads=[1], down=True, owner="t")
            w = wire()
            check("armed + fired: beam-control mode, the programmed beams only",
                  200 <= w[0] <= 255 and w[3] == 255 and w[5] == 200 and w[4] == 0 and w[6] == 0, str(w))
            look = e._fx_look(h, dict(zip(h["map"], w)))
            check("the 3D view gets which beams are lit, in blue",
                  look and look.get("beams", [])[:4] == [1, 0, 1, 0] and look.get("hex") == "#3355ff", str(look))
            e.act("blackout", state=True) if "blackout" in eng.ACTIONS else None
            check("blackout puts it out", e.build_frames()[1][24] == 0 and not any(e.build_frames()[1][27:37]), "")
            e.act("blackout", state=False)
            e.act("clear_programmer")
            check("blackout also disarmed it", not e.act("fx_laser", heads=[1], down=True, owner="t").get("ok"), "")
            e.act("fx_arm", state=True)
            e.act("fx_laser", heads=[1], down=True, owner="t")
            w = wire()
            check("fired with no beams programmed: every beam on", all(v == 255 for v in w[3:]), str(w))
            r = e.act("set_attribute", attribute="laser_on", value=175)
            check("the output mode is programmable (built-in programs)", r.get("ok") and wire()[0] == 175, str((r, wire()[0])))
            r = e.act("set_attribute", attribute="laser_on", value=10)
            check("but never 'laser off' from the programmer", not r.get("ok"), str(r))
            e.act("record_cue", playback=1, fade=0)
            check("the mode records into a cue", "laser_on" in json.dumps(e.playbacks[0]["stack"]), "")
            e.act("clear_programmer")
            check("cleared: back to the fixture's own on value", wire()[0] == 227, str(wire()[0]))
            e.act("cue_go", playback=1)
            check("the cue brings its mode back", wire()[0] == 175, str(wire()[0]))
            e.act("playback_release", playback=1) if "playback_release" in eng.ACTIONS else None
            e.act("select_heads", heads=[1])
            e.act("set_attribute", attribute="laser_on", value=175)
            e.act("fx_laser", heads=[1], down=False, owner="t")
            check("a programmed mode never lights it on its own", wire()[0] == 0, str(wire()[0]))
            e.act("clear_programmer")
            e.act("fx_laser", heads=[1], down=False, owner="t")
            check("released: off again", wire()[0] == 0 and not any(wire()[3:]), str(wire()))
            e.act("fx_laser", heads=[1], down=True, owner="t2", values={"laser_on": 75})
            check("a laser button can carry its own mode (sound)", wire()[0] == 75, str(wire()[0]))
            e.act("fx_kill")
            check("KILL FX stops it", wire()[0] == 0, "")
        finally:
            e.shutdown()
    js = (ROOT / "web" / "app" / "program" / "fxpanel.js").read_text(encoding="utf-8")
    check("the Laser tab has beams, patterns, output mode and every other channel",
          all(k in js for k in ("function beamsBlock", "BEAM_PATTERNS", "function modeBlock", "function otherBlock")), "")


@suite("Lasers switched by a colour channel")
def test_beam_switch_lasers() -> None:
    """A laser with no output channel (Laserworld RS400G: its Colour
    channel's "No beam" is its off) stays dark disarmed whatever the
    programmer says, fires armed, and the 3D agrees; an Antari Fazer's
    "Volume control" is its fog output (it was filed as a mode)."""
    print("lasers switched by a colour / mode channel; fog 'volume control'")
    from app.engine import core as eng
    from app.lights import fixlib
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        for k in ("Laserworld/Laserworld-RS400G.qxf", "Antari/Antari-X-310-Pro-Fazer.qxf",
                  "Robe/Robe-Fog-1500-FT.qxf"):
            fixtures.store_parsed(db, fixlib.load("qlc", k), "qlc:" + k)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Laserworld RS400G", qty=1, universe=1, address=1)
            h = e.patch[0]
            col = h["map"].index("laser_colour")

            def wire():
                return list(e.build_frames()[1][:len(h["map"])])

            def drawn():
                return bool((next(x for x in e._looks() if x["n"] == 1).get("fx") or {}).get("laser"))
            check("it has no output channel, its colour channel switches the beam",
                  "laser_on" not in h["map"] and e._laser_switch(h).get("laser_colour"), str(h["map"]))
            e.act("select_heads", heads=[1])
            e.act("set_attribute", attribute="fx_mode", value=255)       # Manual mode
            e.act("set_attribute", attribute="laser_colour", value=255)  # "On"
            check("disarmed, Manual mode + colour 'On' programmed: still 'No beam'",
                  wire()[col] <= 63 and not drawn(), str(wire()))
            check("...not without ARM", not e.act("fx_laser", heads=[1], down=True).get("ok"), "")
            e.act("fx_arm", state=True)
            r = e.act("fx_laser", heads=[1], down=True)
            check("armed and fired: the programmed colour, and the 3D draws it",
                  r.get("ok") and wire()[col] == 255 and drawn(), f"{r.get('error')} {wire()}")
            e.act("clear_programmer")
            check("...with nothing programmed: its 'On'", 193 <= wire()[col] <= 255 and drawn(), str(wire()))
            e.act("blackout", state=1)
            check("Blackout: 'No beam' (still armed)", wire()[col] <= 63 and not drawn(), str(wire()))
            e.act("blackout", state=0)
            check("...and the Laser tab may say it is locked", next(x for x in e.snapshot()["patch"] if x["head_no"] == 1)["laser_unlocked"] is False, "")
            # the same laser from a file that names nothing: the desk can't hold it dark, and says so
            e.act("fx_arm", state=True)
            named, e.head_ranges = e.head_ranges, lambda _h: {}
            r = e.act("fx_laser", heads=[1], down=True)
            check("a laser whose file doesn't say what switches it on: flagged, and the key says why it can't fire",
                  e._laser_unlocked(h) and not r.get("ok") and "what switches this laser on" in str(r.get("error")), str(r))
            e.patch_rev += 1
            e.act("select_heads", heads=[1])
            e.act("set_attribute", attribute="laser_colour", value=255)
            e.act("set_attribute", attribute="fx_mode", value=255)
            check("...armed, what it is set to goes out", wire()[col] == 255, str(wire()))
            e.act("park", heads=[1], mode="hold")
            e.act("record_cue", name="laser")
            e.act("fx_arm", state=False)
            check("...disarmed, nothing at all is sent to it: not the programmer, not a parked look", not any(wire()), str(wire()))
            e.act("go")
            check("...nor from a cue", not any(wire()), str(wire()))
            e.act("fx_arm", state=True)
            e.act("blackout", state=1)
            check("...and nothing in a blackout, armed or not", not any(wire()), str(wire()))
            e.act("blackout", state=0)
            check("...a blackout disarms: still nothing until it is armed again", not any(wire()), str(wire()))
            e.act("fx_arm", state=True)
            check("...then it is back", wire()[col] == 255, str(wire()))
            e.act("fx_kill")
            check("...Kill FX: nothing", not any(wire()), str(wire()))
            e.act("unpark")
            e.act("clear_programmer")
            e.patch_rev += 1
            e.head_ranges = named
            e.act("fx_kill")
            check("killed: 'No beam' again", wire()[col] <= 63 and not drawn(), str(wire()))
            for q in ("Antari X-310 Pro Fazer", "Robe Fog 1500 FT"):
                e.act("patch_clear")
                e.act("add_heads", query=q, qty=1, universe=1, address=1)
                h = e.patch[0]
                check(f"{q}: its volume channel is the fog output", "fog" in h["map"], str(h["map"]))
                at = h["map"].index("fog")
                rest = e.build_frames()[1][at]
                r = e.act("fx_fog", heads=[h["head_no"]], level=80, seconds=5)
                check(f"{q}: the fog button drives it (no ARM needed)",
                      r.get("ok") and e.build_frames()[1][at] > rest, f"{r.get('error')} {rest}")
                e.act("fx_fog", heads=[h["head_no"]], level=80, seconds=5)
                e.act("park", heads=[h["head_no"]], mode="hold")
                e.act("fx_kill")
                check(f"{q}: frozen as it is while it sprays, and still Kill FX stops it",
                      e.build_frames()[1][at] == rest, str(e.build_frames()[1][at]))
        finally:
            e.shutdown()


@suite("Lasers: control modes, mode-switch output, 3D aim")
def test_laser_fixes() -> None:
    """Lasers: patched in the mode that controls them (not the 1-channel
    auto mode), a laser with no power channel fires through its mode switch
    (Blackout ... DMX mode) - armed only - and a standing laser shoots over
    the crowd in the 3D, a hung one down onto the floor."""
    print("lasers: modes, mode-switch output, 3D aim")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.engine.base import default_mode

    def pick(src, key):
        it = fixlib.apply_fx(fixlib.load(src, key)[0])
        return default_mode([{"name": m["name"], "channel_count": m["channel_count"], "channels": m["channels"]}
                             for m in it["modes"]])["name"]
    check("a laser is patched in the mode that controls it, not its 1-channel auto mode",
          pick("qlc", "JB_Systems/JB-Systems-Space-4-Laser.qxf") == "8 Channel"
          and pick("qlc", "Briteq/Briteq-Spectra-3D-Laser.qxf") == "19CH without ILDA", "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        k = "Showtec/Showtec-Dominator.qxf"
        fixtures.store_parsed(db, fixlib.load("qlc", k), "qlc:" + k)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Showtec Dominator", qty=1)
            h = e.patch[0]
            check("its mode switch is its output", "laser_on" in h["map"], str(h["map"]))
            at = h["address"] - 1 + h["map"].index("laser_on")
            check("...at rest: Blackout", e.build_frames()[h["universe"]][at] <= 9, str(e.build_frames()[h["universe"]][at]))
            check("...not without ARM", not e.act("fx_laser", heads=[1], down=True).get("ok"), "")
            e.act("fx_arm", state=True)
            r = e.act("fx_laser", heads=[1], down=True)
            v = e.build_frames()[h["universe"]][at]
            check("...armed and fired: DMX mode, and the 3D draws it", r.get("ok") and 220 <= v <= 255
                  and (e._looks()[0].get("fx") or {}).get("laser"), f"{r.get('error')} {v}")
            e.act("fx_kill")
            check("...killed: Blackout again", e.build_frames()[h["universe"]][at] <= 9, "")
        finally:
            e.shutdown()
    sj = stage_js()
    check("the 3D aims a standing laser out over the crowd, a hung one down",
          'body.type === "laser"' in sj and "a laser shoots over the crowd" in sj, "")


@suite("An LED CO2 jet: its LEDs take colour")
def test_led_sfx() -> None:
    """An effects machine with LEDs of its own (an LED CO2 jet): colour and
    level reach its LEDs - in the programmer and from colour buttons - and
    never its valve."""
    print("An LED CO2 jet: its LEDs take colour")
    from app.engine import core as eng
    from app.lights import fixlib
    ofl = {"name": "LED CO2 Jet 20", "categories": ["Smoke"],
           "availableChannels": {
               "CO2 Valve": {"capability": {"type": "Effect", "effectName": "CO2 shot"}},
               "LED Red": {"capability": {"type": "ColorIntensity", "color": "Red"}},
               "LED Green": {"capability": {"type": "ColorIntensity", "color": "Green"}},
               "LED Blue": {"capability": {"type": "ColorIntensity", "color": "Blue"}},
               "LED Dimmer": {"capability": {"type": "Intensity"}}},
           "modes": [{"name": "5ch", "channels": ["CO2 Valve", "LED Red", "LED Green", "LED Blue", "LED Dimmer"]}]}
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("button presses go out at once, numbered (not each waiting for the last answer)",
          "seq: ++pressSeq" in qb and "inflight" not in qb, "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "c.db"
        fixtures.store_parsed(db, fixlib.parse_ofl(ofl, "Generic", "generic/led-co2-jet-20.json"), "ofl:generic/led-co2-jet-20.json")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED CO2 Jet 20", qty=1)
            h = e.patch[0]
            check("an LED CO2 jet: its valve is the FX output, its LEDs are colours",
                  h["map"][0] == "fx_fire" and {"red", "green", "blue"} <= set(h["map"]), str(h["map"]))
            e.act("select_heads", heads=[1])
            r = e.act("set_colour", colour="#ff0000")
            e.act("set_intensity", level=100)
            u = e.build_frames(time.monotonic())
            u = u[min(u)]
            check("colour and level reach its LEDs (red, LED dimmer up) - the valve stays shut",
                  r.get("ok", True) and list(u[:5]) == [0, 255, 0, 0, 255], f"{r.get('error')} {list(u[:5])}")
            b = e.act("quick_set", page=1, slot=1, button={"kind": "colour", "label": "Blue", "colour": "#0000ff",
                                                           "mode": "latch", "target": {"heads": [1]}})
            e.act("clear_programmer")
            e.act("quick_press", id=b["id"], down=True)
            u = e.build_frames(time.monotonic())
            check("...a colour button colours its LEDs too", list(u[min(u)][1:4]) == [0, 0, 255], str(list(u[min(u)][:5])))
            # its CO2 button: says why when it can't fire, fires while held when armed
            fire = e.act("quick_set", page=1, slot=2, button={"kind": "sfx", "label": "CO2 FIRE", "mode": "hold", "target": {"all": True}})
            r = e.act("quick_press", id=fire["id"], down=True)
            check("an effect button that can't fire says why (not armed)", not r.get("ok") and "Press Arm FX first" in (r.get("error") or ""), str(r))
            e.act("fx_arm", state=True)
            r = e.act("quick_press", id=fire["id"], down=True)
            check("...armed, it fires while held", r.get("active") and fire["id"] in e.fx_runs, str(r))
            e.act("quick_press", id=fire["id"], down=False)
            check("...and stops when let go", fire["id"] not in e.fx_runs, str(e.fx_runs))
            # CO2 on every beat: presses go out at once, numbered; a tap whose
            # release arrives first can't leave it firing
            e.act("quick_press", id=fire["id"], down=False, seq=2, client="a")
            r = e.act("quick_press", id=fire["id"], down=True, seq=1, client="a")
            check("a press that arrives after its own release is dropped (no stuck CO2)",
                  r.get("stale") and fire["id"] not in e.fx_runs, str(r))
            for i in range(3, 13, 2):
                e.act("quick_press", id=fire["id"], down=True, seq=i, client="a")
                on = fire["id"] in e.fx_runs
                e.act("quick_press", id=fire["id"], down=False, seq=i + 1, client="a")
                if not on or fire["id"] in e.fx_runs:
                    break
            check("...fast taps in order each fire and stop", on and fire["id"] not in e.fx_runs, str(e.fx_runs))
            r = e.act("quick_press", id=fire["id"], down=True, seq=1, client="b")
            check("...another screen counts its own presses", r.get("active") and not r.get("stale"), str(r))
            e.act("quick_press", id=fire["id"], down=False, seq=2, client="b")
        finally:
            e.shutdown()
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the programmer shows Colour and Level for an effects machine with LEDs",
          'hd.body.class === "sfx" && (hd.map || []).some((r) => LED_ROLES.has(r))' in pj, "")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("Arm FX and Kill FX: always in the output column (no screen hides it any more)",
          'id="fx-arm"' in html and 'id="fx-kill"' in html and 'id="qb-arm"' not in html
          and "export function toggleArm" in (ROOT / "web" / "app" / "program" / "fxpanel.js").read_text(encoding="utf-8"), "")


@suite("Sparkle machine heights")
def test_spark_heights() -> None:
    """A sparkle machine (Showven Sparkular): its own Sparks section, named heights as its file numbers
    them (not "Height" ten times), and a shot fires at the height picked, not always the lowest."""
    from app.lights import fixlib
    from app.engine import core as eng_mod
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        db = Path(td) / "f.db"
        fixtures.store_parsed(db, fixlib.load("ofl", "showven/sparkular-fall.json"), "ofl:showven/sparkular-fall.json")
        fixtures.store_parsed(db, fixlib.load("ofl", "showven/sparkular.json"), "ofl:showven/sparkular.json")
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=Path(td) / "s")
        try:
            with fixtures.db(db) as c:
                fall = c.execute("SELECT id FROM fixtures WHERE model LIKE 'Sparkular Fall%'").fetchone()["id"]
                plain = c.execute("SELECT id FROM fixtures WHERE model='Sparkular (BT01)'").fetchone()["id"]
            e.act("add_heads", fixture_id=plain, qty=1)          # ten heights
            e.act("add_heads", fixture_id=fall, qty=1)           # low / high
            a, b = e.patch[0], e.patch[1]
            st = e.act("fx_status")["sfx"]["fire"]
            check("it is known as sparks", st[a["head_no"]]["kind"] == "spark", str(st))
            check("its ten heights are named as its file numbers them",
                  st[a["head_no"]]["heights"] == [f"Height {i}" for i in range(1, 11)], str(st[a["head_no"]]))
            check("...and a two-step one shows its own words", st[b["head_no"]]["heights"] == ["Fountain level low", "Fountain level high"],
                  str(st[b["head_no"]]))
            ch = a["address"] - 1 + a["map"].index("fx_fire")
            uni = a["universe"]

            def out():
                return e.build_frames()[uni][ch]
            check("at rest the fountain is off", out() <= 15, str(out()))
            e.act("fx_arm", state=True)
            arm = e.build_frames()[uni][a["address"] - 1 + a["map"].index("fx_arm")]
            check("ARM switches its heater on (Pre-Heat ON)", arm >= 240, str(arm))
            e.act("fx_fire", heads=[a["head_no"]], height=100, owner="t")
            check("a shot at the top height fires at Height 10", 232 <= out() <= 255, str(out()))
            e.act("fx_fire", heads=[a["head_no"]], down=False, owner="t")
            e.act("fx_fire", heads=[a["head_no"]], height=50, owner="t")
            check("...in the middle, a middle height", 112 <= out() <= 159, str(out()))
            e.act("fx_fire", heads=[a["head_no"]], down=False, owner="t")
            e.act("fx_fire", heads=[a["head_no"]], owner="t")
            check("...none picked: the lowest (safe under a low ceiling)", 16 <= out() <= 39, str(out()))
            e.act("fx_fire", heads=[a["head_no"]], down=False, owner="t")
            r = e.act("quick_set", page=1, slot="free", button={"kind": "sfx", "mode": "hold", "label": "Sparks high",
                                                                  "target": {"heads": [a["head_no"]]}, "height": 90})
            bid = r.get("id") or next(x["id"] for x in e.quick if x["label"] == "Sparks high")
            check("a button keeps its height", next(x for x in e.quick if x["id"] == bid).get("height") == 90, "")
            e.act("quick_press", id=bid, down=True)
            check("...and fires at it", 208 <= out() <= 255, str(out()))
            e.act("quick_press", id=bid, down=False)
            e.act("fx_kill")
            check("KILL FX: off again", out() <= 15, str(out()))
            from app.engine.base import _fallback_fixture
            check("a name the desk doesn't know is never made a PAR because 'par' is inside it ('Sparkular')",
                  _fallback_fixture("Sparkular") is None and _fallback_fixture("LED par 64") is not None, "")
        finally:
            e.stop() if hasattr(e, "stop") else None
            config.DATA = old


@suite("Blackout buttons darken the lasers")
def test_blackout_buttons_lasers() -> None:
    """A BLACKOUT button (a group's, or Blackout all) darkens a fired laser
    while held, like its lights; let go, it shines again."""
    print("Blackout buttons darken the lasers")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "l.db"
        fixtures.store_parsed(db, fixlib.load("haze", "laserworld/beambar-10b-mk3"), "haze:laserworld/beambar-10b-mk3")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="BeamBar 10B MK3", qty=1, universe=1, address=1)
            m = e.patch[0]["map"]
            on_i, b1 = m.index("laser_on"), m.index("laser_beam1")
            e.act("group_create", name="Lazers", heads=[1])
            g = e.groups[-1]["n"]
            e.act("select_heads", heads=[1])
            e.act("set_attribute", attribute="laser_beam1", value=255)
            lb = e.act("quick_from_laser", heads=[1], label="L")["button"]["id"]
            e.act("clear")
            e.act("fx_arm", state=True, minutes="until")
            e.act("quick_press", id=lb, down=True)

            def lit():
                u = e.build_frames(time.monotonic())[1]
                return u[on_i] > 0 or u[b1] > 0
            check("the laser shines", lit(), "")
            for label, button in (("a group's BLACKOUT button", {"kind": "kill", "target": {"group": g}}),
                                  ("Blackout all", {"kind": "blackout"})):
                bid = e.act("quick_set", page=2, slot=1, button={"label": "BO", "mode": "hold", **button})["id"]
                e.act("quick_press", id=bid, down=True)
                dark = not lit()
                e.act("quick_press", id=bid, down=False)
                check(f"{label} darkens the laser while held; let go, it shines again", dark and lit(), "")
        finally:
            e.shutdown()


@suite("Stopping output turns every effect off")
def test_stop_output_effects_off() -> None:
    """Hold to stop / closing the app: the last frame turns every effect off (a node holds the last
    frame - a spark heater kept heating, a spray or fog kept going); the lights keep their look."""
    from app.lights import manual
    from app.engine import core as eng_mod
    chart = ("CH1 0-255 0-99: Preheating Off\n100-255: Preheating On\nCH2 0-255 0-50: Stop Spraying Effect\n"
             "51-180: Low-Level Spraying\n181-255: High-Level Spraying\nCH3 0-255 0-99: No Function\n100-255: Remove Preheating Consumables")
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        db = Path(td) / "f.db"
        fixtures.store_parsed(db, manual.to_parsed(manual.read(chart, "Generic", "Spark machine", offline=True)), "manual:x")
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=Path(td) / "s")
        sent: list = []
        try:
            e.act("add_heads", query="Spark machine", qty=1)
            e.act("add_heads", query="LED PAR", qty=1)
            h, par = e.patch[0], e.patch[1]
            orig = e._dispatch
            e._dispatch = lambda frames: (sent.append({u: bytes(b) for u, b in frames.items()}), orig(frames))
            e.act("select_heads", heads=[par["head_no"]])
            e.act("set_intensity", level=80)
            e.act("set_output", state=1)
            e.act("fx_arm", state=True)
            e.act("fx_fire", heads=[h["head_no"]], seconds=5, owner="t")
            time.sleep(0.3)
            a, u = h["address"] - 1, h["universe"]
            check("live: heater on and spraying", sent and list(sent[-1][u][a:a + 2])[0] >= 100 and sent[-1][u][a + 1] > 50, "")
            e.act("set_output", state=0)
            last = sent[-1][u]
            dim = par["address"] - 1 + par["map"].index("dimmer")
            check("Hold to stop: the last frame turns the heater and the spray off", list(last[a:a + 3]) == [0, 0, 0], str(list(last[a:a + 3])))
            check("...the lights keep their look", last[dim] > 0, str(last[dim]))
            check("...and nothing set changes (live again: the heater comes back on)", e.patch[0].get("heater_on", True) is True, "")
        finally:
            e._dispatch = orig if "orig" in dir() else e._dispatch
            e.stop() if hasattr(e, "stop") else None
            config.DATA = old


@suite("Show safety and speed: Release all, playback keys and MIDI")
def test_show_safety_speed() -> None:
    """Running playbacks counted on their page tabs, one Release all; the
    patch deletes say how many; Live offers the lock; a playback has its
    own key, GO and Flash pads and a fader CC (Flash can be Swop); a level
    number on each fader; Shift+Record records at once; [ ] step through
    the lights; F1-F3 are the modes."""
    print("Show safety and speed: Release all, playback keys and MIDI, Swop, [ ], F1-F3")
    from app.engine import core as eng
    from app.connect import midi
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        fixtures.seed_generics(tmp / "f.db")
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Moving Head", qty=3)
            e.act("select_all")
            e.act("set_intensity", level=80)
            for n in (1, 2, 12):
                e.act("record_cue", playback=n, keep=True)
            e.act("cue_go", playback=1)
            e.act("cue_go", playback=12)
            r = e.act("playback_release_all")
            check("Release all lets go of every running playback, on every page",
                  r.get("ok") and sorted(r.get("released")) == [1, 12] and not any(p["active"] for p in e.playbacks), str(r))
            check("...and still works when the desk is locked", (e.act("set_lock", state="locked"), e.act("playback_release_all").get("ok"), e.act("set_lock", state="design"))[1], "")
            r = e.act("playback_bind", playback=2, key="q", go=40, flash=41, fader=7, swop=True)
            check("a playback keeps its key, GO pad, Flash pad and fader CC", r.get("ok") and e.playbacks[1]["bind"] == {"key": "q", "go": 40, "flash": 41, "fader": 7, "swop": True}, str(r))
            e.act("playback_bind", playback=1, go=40)
            check("...one note, one job: given to another playback, it moves there",
                  e.playbacks[0]["bind"] == {"go": 40} and "go" not in e.playbacks[1]["bind"], str(e.playbacks[1]["bind"]))
            check("...shown on the playback and saved with the show",
                  e.snapshot()["playbacks"][1]["bind"]["fader"] == 7 and e._pb_saved(e.playbacks[1])["bind"]["key"] == "q", "")
            m = midi.MidiManager(e, devices=[])
            m.handle({"kind": "note", "channel": 1, "number": 40, "value": 100, "on": True})
            check("the desk's MIDI: the GO pad GOes its playback", e.playbacks[0]["active"], "")
            m.handle({"kind": "cc", "channel": 1, "number": 7, "value": 127 // 2})
            check("...the fader CC sets its level", e.playbacks[1]["level"] == 49, str(e.playbacks[1]["level"]))
            e.act("playback_level", playback=2, level=60)
            m.handle({"kind": "note", "channel": 1, "number": 41, "value": 100, "on": True})
            held = (e.playbacks[1]["active"], e.playbacks[1]["level"], e.playbacks[0]["level"])
            m.handle({"kind": "note", "channel": 1, "number": 41, "value": 0, "on": False})
            check("...Flash set to Swop: full and the others out while held, all back after",
                  held == (True, 100, 0) and not e.playbacks[1]["active"] and e.playbacks[1]["level"] == 60
                  and e.playbacks[0]["level"] == 100, str(held))
            e.act("select_heads", heads=[2])
            r = e.act("select_step", step="next")
            check("] from one light goes to the next light in the rig", e.selected == [3], str(r))
            e.act("select_step", step="next")
            check("...and round to the first", e.selected == [1], str(e.selected))
        finally:
            e.shutdown()
    web = ROOT / "web" / "app"
    pb = (web / "play" / "playbacks.js").read_text(encoding="utf-8")
    keys = (web / "core" / "keys.js").read_text(encoding="utf-8")
    fx = (web / "lights" / "fixtures.js").read_text(encoding="utf-8")
    ws = (web / "shell" / "workspaces.js").read_text(encoding="utf-8")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("the page tabs count their running playbacks; RELEASE ALL beside BLACKOUT",
          'h("span.pg-run", String(live))' in pb and 'id="pb-relall"' in html and 'run("playback_release_all"' in pb, "")
    check("each fader shows its level; the Flash button says Swop when it is one; Shift+Record records at once",
          "c.lvl.textContent = `${Math.round(pb.level ?? 100)}%`" in pb and 'swop ? "Swop" : "Flash"' in pb and "function quickRecord(e, n)" in pb, "")
    check("keys and MIDI from a controller on this device play the playbacks", "function wireBindings()" in pb and "onCC((ev)" in pb
          and "export function onCC" in (web / "connect" / "webmidi.js").read_text(encoding="utf-8"), "")
    check("F1-F3 switch the modes; [ and ] step through the lights",
          '{ F1: "setup", F2: "program", F3: "live" }' in keys and 'k === "[" || k === "]"' in keys, "")
    check("the patch deletes say how many lights, in red, last on the menu",
          "label: `Remove ${n} from the patch…`, danger: true" in fx and "Remove all ${lights(n)}" in fx and "...patchCleanup()," in (web / "lights" / "setupscreen.js").read_text(encoding="utf-8"), "")
    check("going Live offers the lock once a session (Don't ask again kept)", "async function offerLock()" in ws and '"haze.noLockAsk"' in ws, "")


@suite("UI/UX council: no stray GO, Update, Live playbacks, touch sizes")
def test_council_fixes() -> None:
    """What the UI/UX review council agreed must change: no stray GO (Enter,
    typed numbers, "go live"), O merges, X only blacks out, Hold to stop,
    Update in the programmer, recording can keep the programmer, Live
    keeps GO on screen, finger-sized faders, touch-friendly options and
    sliders, every programmer tab named, and the show-safety check in CI."""
    print("UI/UX council: no stray GO, Update, Live playbacks, touch sizes")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        fixtures.seed_generics(tmp / "f.db")
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Moving Head", qty=2)
            e.act("select_heads", heads=[1, 2])
            e.act("set_intensity", level=50)
            e.act("record_cue", playback=1)
            r = e.act("run_command", text="go live", dry=True)
            check("\"go live\" typed is refused, not a GO with a word dropped", not r.get("ok") and "Go live" in str(r.get("error")), str(r)[:200])
            check("...a bare go still fires", e.act("run_command", text="go", dry=True).get("ok"), "")
            e.act("set_intensity", level=70)
            e.act("record_cue", playback=1, keep=True)
            check("recording can keep the programmer (build the next cue from it)", bool(e.programmer), "")
        finally:
            e.shutdown()
    kj = (ROOT / "web" / "app" / "core" / "keys.js").read_text(encoding="utf-8")
    check("Enter never fires GO; a number starts a command; O merges; X only blacks out",
          'if (k === "Enter") { e.preventDefault(); openCmdbar(); return; }' in kj and "openCmdbar(k)" in kj
          and 'mode: replace ? "replace" : "merge"' in kj and "Shift+X or the BLACKOUT button" in kj, "")
    tb = (ROOT / "web" / "app" / "shell" / "topbar.js").read_text(encoding="utf-8")
    check("stopping the output takes a hold, not a tap", '"Hold to stop"' in tb and "}, 600);" in tb, "")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    pb = (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8")
    css = desk_css()
    check("Update next to Record cue; Live shows the playbacks with GO", 'id="prog-update"' in html and 'id="pb-mini"' in html
          and "function renderMini" in pb, "")
    check("finger-sized faders and options; sliders let a scrolling finger pass",
          ".pb .vfader { width: calc(46px * var(--ctl));" in css and ".pb-top .btn.icon { opacity: 1; }" in css and ".row-menu { opacity: 1; }" in css
          and "touch-action: pan-y;" in css, "")
    check("every programmer tab is named (Saved, not an icon); the Rig tab's tools live where they are used",
          ">Saved</button>" in html and 'data-tab="tools"' not in html
          and "#prog-tabs :is([data-tab=looks], [data-tab=tools]) span { display: none; }" not in css, "")
    rt = (ROOT / "web" / "app" / "lights" / "rigtools.js").read_text(encoding="utf-8")
    check("...Spread on the value bar, limits and orientation on a light's menu, arranging on the 3D's light card, select by kind under the Lights ⋯",
          'act("spread", {' in (ROOT / "web" / "app" / "program" / "wheels.js").read_text(encoding="utf-8")
          and all(f"m.{f}(" in (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8") for f in ("openLimits",))
          and (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8").count('run("select_query", { role }') == 1
          and all(k in rt for k in ('"set_limits"', '"clear_limits"', '"set_orient"'))
          and all(f'"{a}"' in (ROOT / "web" / "app" / "view3d" / "lightcard.js").read_text(encoding="utf-8") for a in ("align", "distribute", "mirror")), "")
    from app.engine.spread import SHAPES as spread_shapes
    wj = (ROOT / "web" / "app" / "program" / "wheels.js").read_text(encoding="utf-8")
    check("...and Spread offers just the shapes the desk does",
          re.findall(r'\["(\w+)", "[^"]+", "M', wj) == list(spread_shapes), str(re.findall(r'\["(\w+)", "[^"]+", "M', wj)))
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    check("the show-safety check runs in CI", "node tests/checks/safetycheck.mjs" in ci
          and (ROOT / "tests" / "checks" / "safetycheck.mjs").exists(), "")

    mn = (ROOT / "web" / "app" / "main.js").read_text(encoding="utf-8")
    check("one quality, the best: a quality an older desk saved (Low, Medium) goes",
          'localStorage.removeItem("haze.quality")' in mn and 'localStorage.removeItem("haze.qualityV")' in mn
          and "haze.quality" not in (ROOT / "web" / "app" / "shell" / "settings.js").read_text(encoding="utf-8"), "")


@suite("Safe start: going live fades up from black")
def test_safe_start() -> None:
    """Safe start (A19 5): going live fades the rig up from black over a few
    seconds instead of one frame; the same when a show is opened live.  Only
    on real output (blind is never slowed), kept for this desk beside the
    strobe limit, and the strobe limit no longer wipes it."""
    print("Safe start: going live fades up from black")
    from app.ai import aitools
    from app.engine import core as eng
    from app.engine.base import ACTIONS, UNDO_EXCLUDED

    check("the action is the desk's; the AI asks first", "safe_start" in ACTIONS
          and "safe_start" in aitools.CONFIRM and "safe_start" in UNDO_EXCLUDED, "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        old_data = config.DATA
        config.DATA = tmp / "data"
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            check("on by default: 3 seconds", e.safe_start_s == 3.0 and e.snapshot().get("safe_start") == 3.0, "")
            e.act("add_heads", query="LED PAR 4ch", qty=1)
            h = e.patch[0]
            dim = h["address"] - 1 + h["map"].index("dimmer")
            e.act("select_all")
            e.act("set_intensity", level=100)
            e.act("set_output", state=1)
            check("blind / dry run: nothing is slowed", e.__dict__.get("_ramp_t0") is None
                  and e.build_frames()[1][dim] == 255, "")
            e.act("set_output", state=0)
            e.dry_run = False                     # (as real output, without a socket)
            e._safe_start_go()
            t0 = e.__dict__["_ramp_t0"]
            check("real output: black at the start", e.build_frames(now=t0)[1][dim] == 0, "")
            mid = e.build_frames(now=t0 + 1.5)[1][dim]
            check("half way at 1.5 s", 110 <= mid <= 145, str(mid))
            check("full after 3 s, and the ramp is done", e.build_frames(now=t0 + 3.1)[1][dim] == 255
                  and e.__dict__.get("_ramp_t0") is None, "")
            e.dry_run = True
            r = e.act("safe_start", seconds=5)
            check("set to 5 s", r.get("ok") and e.safe_start_s == 5.0, str(r))
            check("a silly time is refused", not e.act("safe_start", seconds=60)["ok"], "")
            e.act("strobe_limit", safe=True)
            e2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s2")
            try:
                check("kept for this desk, and the strobe limit didn't wipe it",
                      e2.safe_start_s == 5.0 and e2.strobe_cap > 0, f"{e2.safe_start_s} {e2.strobe_cap}")
            finally:
                e2.shutdown()
            e.act("strobe_limit", hz=0)
            e.act("safe_start", seconds=0)
            e.dry_run = False
            e._safe_start_go()
            check("off: at once", e.__dict__.get("_ramp_t0") is None, "")
            e.dry_run = True
        finally:
            e.shutdown()
            config.DATA = old_data
    check("the screen: Connect -> Output has it",
          "function safeStartRow(" in (ROOT / "web" / "app" / "shell" / "settings.js").read_text(encoding="utf-8"), "")
    check("the guide tells it", "### Safe start" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")
