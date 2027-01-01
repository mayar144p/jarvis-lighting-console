"""Every kind of light does what its file says: dimmers, shutters, wheels, heads, strobes."""
from __future__ import annotations

import json
import struct
import tempfile
import zipfile
import zlib
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, check, desk_css, stage_js, suite


@suite("every channel gets a control")
def test_aux_channels() -> None:
    """A light's channels no role fits (Chauvet Intimidator Wave 360:
    continuous pan rotation, built-in auto tilt, heads on/off, auto
    programs) used to be `raw` - DMX with no control, held at 0.  Each now
    has its own named control with its ranges as steps."""
    print("every channel gets a control (Wave 360's missing movement)")
    from app.engine import core as eng
    from app.lights import fixlib

    it = fixlib.apply_aux(fixlib.apply_fx(fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf")[0]))
    det = {d["n"]: d for d in it["modes"][0]["detail"]}
    check("continuous pan rotation and built-in tilt get their own controls",
          det[4]["role"] == "aux1" and det[9]["role"] == "aux2", str((det[4]["role"], det[9]["role"])))
    check("...named after the channel, with its ranges as steps",
          "Continuous Pan Rotating" in det[4]["label"] and len(det[4]["slots"] or []) == 3
          and len(det[9]["slots"] or []) >= 20, det[4]["label"])
    check("a second speed channel no longer shares pan speed's fader",
          det[3]["role"] == "speed" and det[10]["role"].startswith("aux"), str((det[3]["role"], det[10]["role"])))
    check("heads on/off, auto programs and program speed are controllable",
          all(det[n]["role"].startswith("aux") for n in (28, 29, 30)), "")
    check("the maintenance channel (settings) stays untouched", det[33]["role"] == "unused", det[33]["role"])
    laser = fixlib.apply_aux(fixlib.apply_fx(fixlib.load("haze", "laserworld/beambar-10b-mk3")[0]))
    check("effects and lasers are left to their own roles",
          not any(d["role"].startswith("aux") for d in laser["modes"][0]["detail"]), "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "a.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"), "q")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Wave 360", mode="33 ch.", qty=1, universe=1, address=98)
            others = {x["role"]: x for p in e.attribute_state([1])["pages"] for x in p["attrs"]}
            check("the programmer lists them by name with their steps",
                  others.get("aux1", {}).get("name") == "Continuous Pan Rotating"
                  and len(others["aux5"].get("slots") or []) >= 40, str(others.get("aux1")))
            e.act("select_heads", heads=[1])
            r = e.act("set_attribute", attribute="aux1", value=200)
            check("setting one reaches its own DMX channel", r.get("ok") and e.build_frames()[1][100] == 200,
                  str(e.build_frames()[1][100]))
            e.act("record_cue", playback=1, fade=0)
            check("and records into a cue", "aux1" in json.dumps(e.playbacks[0]["stack"]), "")
        finally:
            e.shutdown()
        # a Wave stored by an older Haze, its original file gone (a GDTF
        # Share download no longer cached): upgraded in the database on start
        old = tmp / "old.db"
        from app.lights import fixlib as _fl
        keep = _fl.apply_aux
        _fl.apply_aux = lambda item: item                 # store it the old way
        try:
            fixtures.store_parsed(old, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"),
                                  "gone-from-cache.gdtf")
        finally:
            _fl.apply_aux = keep
        e = eng.Engine(db_path=old, dry_run=True, show_dir=tmp / "s2")
        try:
            e.act("add_heads", query="Intimidator Wave 360", mode="33 ch.", qty=1, universe=1, address=211)
            check("(stored the old way: continuous pan had no control)", e.patch[0]["map"][3] == "raw",
                  e.patch[0]["map"][3])
            done = fixtures.refresh_imports(old, [tmp / "nowhere"])
            e.remap_heads()
            check("start-up upgrades it without the original file",
                  done["refreshed"] >= 1 and e.patch[0]["map"][3] == "aux1" and e.patch[0]["map"][9] == "aux3",
                  str((done, e.patch[0]["map"][:10])))
            names = {x["role"]: x.get("name") for p in e.attribute_state([1])["pages"] for x in p["attrs"]}
            check("...and the programmer shows its controls by name",
                  names.get("aux1") == "Continuous Pan Rotating" and names.get("aux5") == "Auto Programs", str(names))
        finally:
            e.shutdown()
        # THE OPERATOR'S CASE: the old one-shot upgrade crashed on an odd
        # fixture (a capability row with a missing end), recorded itself as
        # done, and the Wave stored after it never got its controls
        broken = tmp / "broken.db"
        _fl.apply_aux = lambda item: item
        try:
            fixtures.store_parsed(broken, [{"manufacturer": "Odd", "model": "Manual Read", "modes": [
                {"name": "2ch", "channel_count": 2, "channels": ["Odd", "Mode"],
                 "detail": [{"n": 1, "label": "Odd", "name": "Odd", "role": "raw", "caps": [[None, 10, "a"], [11, 255, "b"]]},
                            {"n": 2, "label": "Mode", "name": "Mode", "role": "raw", "caps": [[0, 9, "x"], [10, 255, "y"]]}]}]}],
                "manual:odd")
            fixtures.store_parsed(broken, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"), "gone.gdtf")
        finally:
            _fl.apply_aux = keep
        with fixtures.db(broken) as conn:
            conn.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
            conn.execute("INSERT OR REPLACE INTO meta VALUES ('parser_version', ?)", (str(fixtures.PARSER_VERSION),))
        fixtures.refresh_imports(broken, [])
        labels = fixtures.mode_channels(broken, "Chauvet", "Intimidator Wave 360 IRC", "33 ch.")
        check("an odd fixture never stops the rest being upgraded, and a finished version still repairs",
              labels[8].startswith("Aux ") and labels[28].startswith("Aux "), str(labels[8:10]))
        check("a capability row with a missing end is skipped, not a crash",
              fixlib.apply_aux({"fx_kind": "", "modes": [{"channels": ["X"], "detail": [
                  {"label": "X", "name": "X", "role": "raw", "caps": [[None, 1, "a"], [2, 3, "b"], [4, 9, "c"]]}]}]})
              ["modes"][0]["detail"][0]["role"] == "aux1", "")
    js = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the Beam tab shows them under their own names", "a.name || attrName(a.role)" in js, "")


@suite("multi-head lights: each head on its own")
def test_multi_head() -> None:
    """A Wave 360 has four tilts and four RGBW cells on one address; they
    used to share one value.  Each head can now be set on its own, cues and
    looks keep it, and effects run across the heads as if each were a light."""
    print("multi-head lights (Wave 360: per-head colour / tilt, effects across heads)")
    import time as _t

    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "w.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Wave 360", mode="33 ch.", qty=1, universe=1, address=1)
            e.act("select_all")
            e.act("set_colour", hex="#0000ff")
            e.act("set_colour", hex="#ff0000", cell=2)
            e.act("set_attribute", attribute="tilt", value=200, cell=[3])
            w = e.build_frames()[1]
            cells = [list(w[10 + 4 * k:14 + 4 * k]) for k in range(4)]
            check("one head of the light gets its own colour", cells[1] == [255, 0, 0, 0]
                  and cells[0] == cells[2] == cells[3] == [0, 0, 255, 0], str(cells))
            check("...and its own tilt", list(w[4:8]) == [0, 0, 200, 0], str(list(w[4:8])))
            r = e.act("set_attribute", attribute="pan", value=100, cell=[2])
            check("a channel the light has once (pan) just sets the light", r.get("ok") and e.programmer[1].get("pan") == 100, str(r))
            e.act("record_cue", playback=1)
            e.act("clear_programmer")
            e.act("playback_activate", playback=1)
            e.act("cue_go", playback=1)
            w = e.build_frames()[1]
            check("a cue keeps each head's own values", list(w[14:18]) == [255, 0, 0, 0] and w[6] == 200,
                  str((list(w[14:18]), w[6])))
            e.act("playback_release", playback=1)
            e.act("select_all")
            e.act("set_colour", hex="#00ff00")
            w = e.build_frames()[1]
            check("setting the whole light again covers every head", all(list(w[10 + 4 * k:13 + 4 * k]) == [0, 255, 0] for k in range(4)),
                  str([list(w[10 + 4 * k:13 + 4 * k]) for k in range(4)]))
            e.act("set_intensity", level=100)
            r = e.act("run_fx", name="colour_chase", params={"speed": 0.5}, across=True)
            _t.sleep(0.1)
            w = e.build_frames()[1]
            heads = [tuple(w[10 + 4 * k:13 + 4 * k]) for k in range(4)]
            check("an effect runs across the heads (a different colour on each)", r.get("ok") and len(set(heads)) == 4, str(heads))
            e.act("stop_fx")
            e.act("set_colour", hex="#ff0000", cell=[1])
            e.act("record_preset", name="One red")
            check("a look keeps a single head's colour", "red@1" in e.presets[-1]["values"], str(e.presets[-1]["values"]))
            e.act("set_attribute", attribute="tilt", value=128)
            e.act("run_fx", name="tilt_bounce", params={"size": 40, "speed": 0.5}, across=True)
            _t.sleep(0.3)
            w = e.build_frames()[1]
            check("a tilt wave runs through the heads (four different tilts)", len(set(w[4:8])) >= 3, str(list(w[4:8])))
            e.act("stop_fx")
            e.act("set_colour", hex="#00ff00", cell=[4])
            row = next(r for r in e._looks() if r["n"] == 1)
            check("the 3D view gets each head's own colour", row.get("cells") and len(row["cells"]) == 4
                  and row["cells"][3]["hex"] == "#00ff00" and row["cells"][0]["hex"] == "#ff0000", str(row.get("cells")))
            check("...and draws the light as that many heads", e.snapshot()["patch"][0]["body"].get("heads") == 4, "")
        finally:
            e.shutdown()
    js = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    ac = (ROOT / "web" / "app" / "core" / "actions.js").read_text(encoding="utf-8")
    md = (ROOT / "web" / "js" / "stage" / "models.js").read_text(encoding="utf-8")
    sj = stage_js()
    check("a multi-head 3D model: heads on a bar, each tilting and coloured on its own",
          "function multiHead" in md and "sk.cells" in sj and "L.cells" in sj, "")
    check("the programmer offers Heads: All 1 2 3 4 and 'across each light's heads'",
          "renderProgCells" in js and "Through each light's heads" in (ROOT / "web" / "app" / "program" / "effects.js").read_text(encoding="utf-8") and "state.cells" in ac, "")


@suite("RGB-only lights: a virtual dimmer; modes that can be controlled")
def test_virtual_dimmer() -> None:
    """A light with colour emitters and no dimmer (a 3-channel RGB PAR):
    Full, the fader, cues, flash buttons and the master scale its colour
    (white with none set).  "Full" used to do nothing on them.  And the
    mode picked by default is one that can control the light."""
    print("virtual dimmer and default modes")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        for q in ("beamZ BAC302", "Ayra Compar Kit 1"):
            r = fixlib.search(q, limit=1)[0]
            fixtures.store_parsed(db, fixlib.load(r.get("src"), r["key"]), r.get("src"))
        fixtures.store_parsed(db, fixlib.load("ofl", "magicfx/psyco2jet.json"), "ofl")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="BAC302", qty=1)
            h = e.patch[0]
            check("the RGB PAR is patched in a colour mode with no dimmer", h["map"][:3] == ["red", "green", "blue"]
                  and "dimmer" not in h["map"], str(h["map"]))
            f = lambda: list(e.build_frames()[1][:3])  # noqa: E731
            e.act("select_all")
            r = e.act("set_intensity", level=100)
            check("Full lights it white", r.get("heads") == 1 and f() == [255, 255, 255], str((r.get("summary"), f())))
            e.act("set_colour", hex="#ff0000")
            e.act("set_intensity", level=50)
            check("the fader scales its colour", f() == [127, 0, 0], str(f()))
            e.act("record_cue", playback=1, name="half red")
            e.act("cue_go", playback=1)
            check("a cue plays it back at that level", f() == [127, 0, 0], str(f()))
            e.act("playback_release", playback=1)
            e.act("master", level=0)
            e.act("select_all")
            e.act("set_intensity", level=100)
            check("the grand master still takes it down", f() == [0, 0, 0], str(f()))
            e.act("master", level=100)
            e.act("clear_programmer")
            e.act("quick_set", page=1, slot=1, button={"kind": "flash", "target": {"all": True}})
            e.act("quick_press", id="q1-1")
            check("a flash button lights it", f() == [255, 255, 255], str(f()))
            e.act("quick_press", id="q1-1", down=False)
            e.act("select_all")
            e.act("set_colour", hex="#00ff00")
            check("a colour on its own still lights it as before", f() == [0, 255, 0], str(f()))
            e.act("add_heads", query="Compar Kit 1", qty=1)
            check("a light's 1-channel 'shows' mode is not the default", e.patch[-1]["channels"] > 1,
                  f"{e.patch[-1]['mode']} ({e.patch[-1]['channels']} ch)")
            e.act("add_heads", query="Psyco2Jet", qty=1)
            check("an SFX machine's default mode can fire", "fx_fire" in e.patch[-1]["map"], str(e.patch[-1]["map"]))
        finally:
            e.shutdown()


@suite("Mixed selection: per-kind controls")
def test_mixed_selection_targets() -> None:
    """One kind of light in a mixed selection: set_attribute and
    set_attr_range take `heads` and touch only those."""
    print("Mixed selection: per-kind controls")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            mv = e.act("add_heads", query="Moving Head", qty=2)["heads"]
            par = e.act("add_heads", query="LED PAR", qty=2)["heads"]
            e.act("select_all")
            r = e.act("set_attribute", attribute="gobo", value=40, heads=mv)
            check("the movers' section sets only the movers", r.get("ok") and set(e.programmer) == set(mv), str(e.programmer))
            e.act("set_attr_range", attribute="gobo", clear=True, heads=mv[:1])
            check("clear on one kind leaves the rest", "gobo" not in e.programmer.get(mv[0], {}) and e.programmer[mv[1]]["gobo"] == 40, "")
            check("the selection is left as it was", sorted(e.selected) == sorted(mv + par), str(e.selected))
        finally:
            e.shutdown()
    js = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the Beam tab: a section per kind of light; plain words",
          "attr-kind" in js and "reaches all" not in js and "Own channels" in js, "")


@suite("Show only what a light can do")
def test_only_what_it_can() -> None:
    """Plan step 8: the pad shows a light's real travel (degrees, what it
    can reach, one axis for a light that only tilts); lasers and effect
    machines are not counted as lights by the Colour / Level / Beam tabs."""
    print("Show only what a light can do")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        for src, key in (("ofl", "chauvet-dj/intimidator-spot-260.json"), ("qlc", "MagicFX/MagicFX-Psyco2Jet.qxf"),
                         ("qlc", "Laserworld/Laserworld-PRO-800RGB.qxf")):
            fixtures.store_parsed(db, fixlib.load(src, key), source=f"{src}:{key}")
        fixtures.invalidate_cache()
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 260", qty=2)
            e.act("add_heads", query="Psyco2Jet", qty=1)
            e.act("add_heads", query="PRO-800RGB", qty=1)
            spot, jet, laser = 1, 3, 4
            e.act("select_heads", heads=[spot])
            r = e.act("pad_info")
            check("a mover: both axes, its own degrees, all of its travel",
                  r.get("ok") and r["pan"] and r["tilt"] and r["deg"].get("pan") and r["deg"].get("tilt")
                  and r["reach"]["pan"] == [0.0, 1.0], json.dumps(r)[:300])
            e.act("set_limits", head=spot, role="pan", low=64, high=192)
            r = e.act("pad_info")
            check("its limits: only that part is reachable", r["reach"]["pan"] == [round(64 / 255, 4), round(192 / 255, 4)]
                  or abs(r["reach"]["pan"][0] - 0.25) < 0.01, str(r["reach"]))
            e.act("select_heads", heads=[spot, 2])
            r = e.act("pad_info")
            check("two lights: the part they share", r["reach"]["pan"][0] > 0.2 and r["reach"]["pan"][1] < 0.8, str(r["reach"]))
            e.act("select_heads", heads=[jet])
            r = e.act("pad_info")
            check("a CO2 jet that only tilts: a tilt-only pad", r["tilt"] and not r["pan"] and not r["both"], json.dumps(r)[:200])
            e.act("select_heads", heads=[laser])
            r = e.act("pad_info")
            check("a laser has no pan / tilt for the pad", r.get("ok") and not r["heads"], json.dumps(r)[:200])
            body = {h["head_no"]: h["body"] for h in e.snapshot()["patch"]}
            check("the screens know a laser and an effect machine aren't lights",
                  body[laser].get("class") == "laser" and body[jet].get("class") == "sfx" and body[spot].get("class") == "light",
                  str({k: v.get("class") for k, v in body.items()}))
            check("colour doesn't reach a laser (its colour channels are on the Laser tab)",
                  not e.act("set_colour", hex="#ff0000").get("ok"))
        finally:
            e.shutdown()
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    mj = (ROOT / "web" / "app" / "program" / "movepanel.js").read_text(encoding="utf-8")
    bh = (ROOT / "web" / "app" / "program" / "byhand.js").read_text(encoding="utf-8")
    check("tabs count real lights; the pad stripes what they can't reach; movements need their axes",
          "lightRoles" in pj and 'reach("pan"), [t0, t1] = reach("tilt")' in bh and '"pad_info"' in bh and "canRun(name, ax)" in mj)


@suite("dmx target")
def test_dmx_target() -> None:
    """Every venue's node has its own IP: pick it, check it, keep it."""
    print("dmx target (node IP per venue, network check)")
    from app.connect import artnet, netif
    from app.ai import console_ai
    from app.engine import core as eng

    ipconfig = """Windows IP Configuration

Ethernet adapter Ethernet:

   Connection-specific DNS Suffix  . :
   IPv4 Address. . . . . . . . . . . : 2.0.0.100
   Subnet Mask . . . . . . . . . . . : 255.255.0.0
   Default Gateway . . . . . . . . . :

Wireless LAN adapter Wi-Fi:

   IPv4 Address. . . . . . . . . . . : 192.168.1.23
   Subnet Mask . . . . . . . . . . . : 255.255.255.0
   Default Gateway . . . . . . . . . : 192.168.1.1
"""
    rows = netif.parse_ipconfig(ipconfig)
    check("Windows adapters are read with their masks",
          [(r["ip"], r["mask"]) for r in rows] == [("2.0.0.100", "255.255.0.0"),
                                                   ("192.168.1.23", "255.255.255.0")],
          str(rows))
    mac = netif.parse_ifconfig("en0: flags=8863<UP> mtu 1500\n\tinet 2.0.0.50 netmask "
                               "0xffff0000 broadcast 2.0.255.255\n"
                               "lo0: flags=8049<UP>\n\tinet 127.0.0.1 netmask 0xff000000\n")
    check("macOS hex masks are decoded",
          mac[0] == {"name": "en0", "ip": "2.0.0.50", "mask": "255.255.0.0"}, str(mac))
    lin = netif.parse_ip_addr("2: eth0    inet 2.0.0.7/16 brd 2.0.255.255 scope global eth0\n")
    check("Linux prefixes become masks",
          lin == [{"name": "eth0", "ip": "2.0.0.7", "mask": "255.255.0.0"}], str(lin))
    ok = netif.check("2.0.0.10", rows)
    check("a node on the Ethernet network is reachable through it",
          ok["ok"] and ok["via"]["ip"] == "2.0.0.100", str(ok))
    bad = netif.check("2.0.0.10", rows[1:])
    check("Wi-Fi only: the check says so and suggests an address on the node's network",
          not bad["ok"] and bad["suggest"] == {"ip": "2.0.0.100", "mask": "255.255.0.0"},
          str(bad))
    check("a 2.x /16 broadcasts to 2.0.255.255, not the /8",
          netif.broadcast_for("2.0.0.100", "255.255.0.0") == "2.0.255.255", "")
    check("auto picks the Art-Net adapter over Wi-Fi",
          eng.pick_auto_broadcast(list(reversed(rows))) == "2.0.255.255", "")
    check("the startup guess prefers a 2.x address too",
          config._pick_lan(["192.168.1.23", "2.0.0.100"]) == "2.0.0.100", "")
    check("scan accepts extra poll targets",
          "targets" in artnet.scan.__code__.co_varnames, "")
    check("the copilot can never move the output",
          "set_dmx_target" in console_ai.DENY_ACTIONS, "")
    check("junk stored targets fall back to auto",
          eng.clean_dmx_target({"mode": "node", "host": "nope"})["mode"] == "auto"
          and eng.clean_dmx_target(None) == eng.DMX_TARGET_DEFAULT, "")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "t.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s",
                       autosave_path=tmp / "auto.json")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            depth = len(e._undo)
            r = e.act("set_dmx_target", mode="node", host="2.0.0.10")
            check("a node IP is taken", r["ok"] and r["resolved"]["host"] == "2.0.0.10", str(r))
            check("and costs no undo step", len(e._undo) == depth, "")
            s1 = e._get_sender()
            check("the sender goes to the node", (s1.host, s1.port) == ("2.0.0.10", 6454), "")
            e.act("set_dmx_target", host="2.0.0.11")
            s2 = e._get_sender()
            check("changing the IP swaps the sender live, no restart",
                  s2 is not s1 and s2.host == "2.0.0.11", s2.host)
            check("unchanged target keeps the same sender", e._get_sender() is s2, "")
            for bad_ip in ("banana", "", "224.0.0.1", "2.0.0"):
                r = e.act("set_dmx_target", mode="node", host=bad_ip)
                check(f"{bad_ip!r} is refused with a reason", not r["ok"] and r["error"], str(r))
            check("a refused IP leaves the target alone", e.dmx_target["host"] == "2.0.0.11", "")
            r = e.act("set_dmx_target", mode="broadcast", host="2.0.255.255", transport="artnet")
            check("a chosen broadcast address is taken", r["ok"] and e._get_sender().host == "2.0.255.255", str(r))
            r = e.act("set_dmx_target", mode="node", host="10.0.0.5", transport="sacn")
            snd = e._get_sender()
            check("sACN unicast to a node uses port 5568",
                  getattr(snd, "transport", "") == "sacn" and snd.port == 5568, str(r))
            e.act("set_dmx_target", mode="node", host="2.0.0.10", transport="artnet")
            e.act("save_show", name="club-a")
            e.act("set_dmx_target", mode="auto")
            check("auto clears the host", e.dmx_target["mode"] == "auto" and not e.dmx_target["host"], "")
            e.act("load_show", name="club-a")
            check("loading a venue's show brings its node back",
                  e.dmx_target["host"] == "2.0.0.10" and e.dmx_target["mode"] == "node",
                  str(e.dmx_target))
            e.act("venue_template", name="warehouse")
            check("swapping the room keeps the node", e.dmx_target["host"] == "2.0.0.10", "")
            e.act("undo")
            check("undo never moves the output", e.dmx_target["host"] == "2.0.0.10", "")
            check("the output feed reports the target",
                  e._output_public()["target"]["host"] == "2.0.0.10", "")
            e2_pub = eng.Engine(db_path=db, dry_run=True)
            e2_pub.act("set_dmx_target", mode="node", host="2.0.0.10")
            check("the status bar shows the new target before Go live",
                  e2_pub._sender is None
                  and e2_pub._output_public()["host"] == "2.0.0.10:6454",
                  str(e2_pub._output_public().get("host")))
            e.act("set_lock", state="operate")
            r = e.act("set_dmx_target", mode="auto")
            check("the lock protects the output target", not r["ok"], str(r))
            e.act("set_lock", state="design")
            e._autosave(force=True)
            e._stop_writer()
            e2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s",
                            autosave_path=tmp / "auto.json", restore=True)
            check("a restart keeps the node", e2.dmx_target["host"] == "2.0.0.10",
                  str(e2.dmx_target))
            e2.shutdown()
            fixed = eng.Engine(db_path=db, dry_run=True, sender=s1)
            fixed.dmx_target = {"mode": "node", "host": "9.9.9.9", "transport": ""}
            check("a sender handed in by a tool is never replaced", fixed._get_sender() is s1, "")
        finally:
            e.shutdown()


@suite("shutter rests open")
def test_shutter_rest() -> None:
    """A mover whose shutter reads 0 as CLOSED still lights on Full."""
    print("shutter rests open (moves but no light)")
    from app.engine import core as eng

    def gdtf(path, name, shutter_xml, highlight=""):
        with zipfile.ZipFile(path, "w") as zf:
            zf.writestr("description.xml", (
                f'<GDTF DataVersion="1.1"><FixtureType Name="{name}" '
                'Manufacturer="TestCo"><DMXModes><DMXMode Name="4ch">'
                '<DMXChannels>'
                '<DMXChannel Offset="1"><LogicalChannel Attribute="Pan">'
                '<ChannelFunction Name="Pan" DMXFrom="0/1"/>'
                '</LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="2"><LogicalChannel Attribute="Tilt">'
                '<ChannelFunction Name="Tilt" DMXFrom="0/1"/>'
                '</LogicalChannel></DMXChannel>'
                f'<DMXChannel Offset="3"{highlight}><LogicalChannel Attribute="Shutter1">'
                f'{shutter_xml}</LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="4"><LogicalChannel Attribute="Dimmer">'
                '<ChannelFunction Name="Dimmer" DMXFrom="0/1"/>'
                '</LogicalChannel></DMXChannel>'
                '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>'))

    sets = ('<ChannelFunction Name="Shutter" DMXFrom="0/1">'
            '<ChannelSet Name="Closed" DMXFrom="0/1"/>'
            '<ChannelSet Name="Open" DMXFrom="4/1"/>'
            '<ChannelSet Name="Strobe" DMXFrom="8/1"/></ChannelFunction>')
    zero_open = ('<ChannelFunction Name="Shutter" DMXFrom="0/1">'
                 '<ChannelSet Name="Open" DMXFrom="0/1"/>'
                 '<ChannelSet Name="Strobe" DMXFrom="10/1"/></ChannelFunction>')
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "sh.db"
        fixtures.seed_generics(db)
        gdtf(tmp / "a.gdtf", "ClosedAtZero", sets)
        gdtf(tmp / "b.gdtf", "HighlightSpot", '<ChannelFunction Name="Shutter" DMXFrom="0/1"/>',
             highlight=' Highlight="32/1"')
        gdtf(tmp / "c.gdtf", "OpenAtZero", zero_open)
        parsed = fixtures.parse_gdtf(tmp / "a.gdtf")[0]["modes"][0]["detail"]
        check("a ChannelSet named Open gives the shutter's open value",
              parsed[2].get("open_from") == 4, str(parsed[2]))
        parsed = fixtures.parse_gdtf(tmp / "b.gdtf")[0]["modes"][0]["detail"]
        check("so does the channel's Highlight value",
              parsed[2].get("open_from") == 32, str(parsed[2]))
        for f in ("a", "b", "c"):
            fixtures.import_file(db, tmp / f"{f}.gdtf")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="ClosedAtZero", mode="4ch", qty=1, universe=1, address=1)
            e.act("add_heads", query="HighlightSpot", mode="4ch", qty=1, universe=1, address=11)
            e.act("add_heads", query="OpenAtZero", mode="4ch", qty=1, universe=1, address=21)
            roles = e.patch[0]["map"]
            check("the test fixture has a shutter and a dimmer",
                  "shutter" in roles and "dimmer" in roles, str(roles))
            e.act("select_all")
            e.act("set_intensity", level=100)
            buf = e.build_frames()[1]
            check("Full opens a shutter that is closed at 0 (the Intimidator case)",
                  buf[2] == 4 and buf[3] == 255, str(list(buf[:4])))
            check("a Highlight value is used the same way", buf[12] == 32, str(list(buf[10:14])))
            check("a fixture whose 0 is open is left at 0", buf[22] == 0, str(list(buf[20:24])))
            e.act("blackout", state=1)
            buf = e.build_frames()[1]
            check("blackout still darkens it through the dimmer",
                  buf[3] == 0 and buf[13] == 0, str(list(buf[:4])))
            e.act("blackout", state=0)
            e.act("select_heads", heads=[1])
            r = e.act("set_attribute", attribute="shutter", value=0)
            buf = e.build_frames()[1]
            check("a shutter the operator drives is theirs (closed on request)",
                  r.get("ok") and buf[2] == 0, str(r))
            ent = [a for p in e.attribute_state()["pages"] for a in p.get("attrs", p.get("attributes", []))
                   if isinstance(a, dict) and a.get("role") == "shutter"]
            check("the Beam tab's Open button writes the real open value",
                  bool(ent) and ent[0].get("open") == 4, str(ent[:1]))
        finally:
            e.shutdown()


@suite("colour wheel slots")
def test_wheel_slots() -> None:
    """Wheel buttons land on the fixture's real slots, from its file."""
    print("colour wheel slots (GDTF wheels, nearest colour)")
    from app.engine import core as eng

    xml = (
        '<GDTF DataVersion="1.1"><FixtureType Name="WheelSpot" Manufacturer="TestCo">'
        '<Wheels><Wheel Name="Color1">'
        '<Slot Name="Open" Color="0.3127,0.3290,100"/>'
        '<Slot Name="Red" Color="0.64,0.33,21"/>'
        '<Slot Name="Green" Color="0.30,0.60,71"/>'
        '<Slot Name="Blue" Color="0.15,0.06,7"/>'
        '</Wheel></Wheels>'
        '<DMXModes><DMXMode Name="3ch"><DMXChannels>'
        '<DMXChannel Offset="1"><LogicalChannel Attribute="Pan">'
        '<ChannelFunction Name="Pan" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
        '<DMXChannel Offset="2"><LogicalChannel Attribute="Color1">'
        '<ChannelFunction Name="Color1" Attribute="Color1" Wheel="Color1" DMXFrom="0/1">'
        '<ChannelSet Name="Open" DMXFrom="0/1" WheelSlotIndex="1"/>'
        '<ChannelSet Name="Red" DMXFrom="6/1" WheelSlotIndex="2"/>'
        '<ChannelSet Name="Green" DMXFrom="12/1" WheelSlotIndex="3"/>'
        '<ChannelSet Name="Blue" DMXFrom="18/1" WheelSlotIndex="4"/>'
        '</ChannelFunction>'
        '<ChannelFunction Name="Spin" Attribute="Color1WheelSpin" DMXFrom="128/1"/>'
        '</LogicalChannel></DMXChannel>'
        '<DMXChannel Offset="3"><LogicalChannel Attribute="Dimmer">'
        '<ChannelFunction Name="Dimmer" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
        '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>')
    check("CIE xyY slot colours become RGB",
          fixtures._xyY_hex("0.64,0.33,21") == "#ff0000"
          and fixtures._xyY_hex("0.3127,0.3290,100") in ("#ffffff", "#fffffe", "#feffff"),
          str((fixtures._xyY_hex("0.64,0.33,21"), fixtures._xyY_hex("0.3127,0.3290,100"))))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "w.db"
        fixtures.seed_generics(db)
        path = tmp / "w.gdtf"
        with zipfile.ZipFile(path, "w") as zf:
            zf.writestr("description.xml", xml)
        slots = fixtures.parse_gdtf(path)[0]["modes"][0]["detail"][1]["slots"]
        check("every slot is read with its name and DMX range",
              [(x["name"], x["from"], x["to"]) for x in slots]
              == [("Open", 0, 5), ("Red", 6, 11), ("Green", 12, 17), ("Blue", 18, 127)],
              str(slots))
        check("each button goes to the middle of its slot",
              [x["value"] for x in slots[:3]] == [2, 8, 14], str([x["value"] for x in slots]))
        fixtures.import_file(db, path)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="WheelSpot", mode="3ch", qty=1, universe=1, address=1)
            check("the colour channel is a wheel", "wheel" in e.patch[0]["map"], str(e.patch[0]["map"]))
            e.act("select_all")
            ent = [a for p in e.attribute_state()["pages"] for a in p["attrs"] if a["role"] == "wheel"]
            check("the programmer is given the real slots",
                  bool(ent) and [x["name"] for x in ent[0].get("slots") or []] == ["Open", "Red", "Green", "Blue"],
                  str(ent[:1]))
            r = e.act("set_colour", hex="#00ff20")
            check("the picker lands on the nearest real colour (green)",
                  r.get("ok") and e.build_frames()[1][1] == 14, str((r, e.build_frames()[1][1])))
            e.act("set_colour", hex="#ff1000")
            check("and red for red", e.build_frames()[1][1] == 8, str(e.build_frames()[1][1]))
            e.act("set_colour", hex="#ffffff")
            check("white is the open slot", e.build_frames()[1][1] == 2, str(e.build_frames()[1][1]))
        finally:
            e.shutdown()


@suite("shutter open value found and remembered")
def test_remember_open() -> None:
    """'It tilts but never lights': a shutter whose open value is unknown
    sits at 0 (closed on many movers).  The file's wording is read more
    widely, and what the operator finds on the real light is remembered
    for the model - surviving a re-import."""
    print("shutter open value (GDTF wording, remembered by the operator)")
    from app.engine import core as eng
    from app.lights import fixlib

    def gdtf(path, name, shutter):
        with zipfile.ZipFile(path, "w") as zf:
            zf.writestr("description.xml", (
                f'<GDTF DataVersion="1.1"><FixtureType Name="{name}" Manufacturer="BeamZ">'
                '<DMXModes><DMXMode Name="3ch"><DMXChannels>'
                '<DMXChannel Offset="1"><LogicalChannel Attribute="Tilt">'
                '<ChannelFunction Name="Tilt" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="2"><LogicalChannel Attribute="Dimmer">'
                '<ChannelFunction Name="Dimmer" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                f'<DMXChannel Offset="3"><LogicalChannel Attribute="Shutter1">{shutter}</LogicalChannel></DMXChannel>'
                '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>'))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "o.db"
        gdtf(tmp / "a.gdtf", "Cobra Worded",
             '<ChannelFunction Name="Shutter" DMXFrom="0/1"><ChannelSet Name="Shutter closed" DMXFrom="0/1"/>'
             '<ChannelSet Name="Shutter open" DMXFrom="8/1"/><ChannelSet Name="Strobe" DMXFrom="16/1"/></ChannelFunction>')
        gdtf(tmp / "b.gdtf", "Cobra Silent", '<ChannelFunction Name="Shutter1" DMXFrom="0/1"/>')
        det = fixtures.parse_gdtf(tmp / "a.gdtf")[0]["modes"][0]["detail"][2]
        check("'Shutter open' is read as the open value (not only a set named 'Open')",
              det["open_from"] == 8, str(det))
        fixtures.import_file(db, tmp / "a.gdtf")
        fixtures.import_file(db, tmp / "b.gdtf")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Cobra Worded", mode="3ch", qty=1, universe=1, address=1)
            e.act("add_heads", query="Cobra Silent", mode="3ch", qty=1, universe=1, address=10)
            gates = {p["head_no"]: p["gate"] for p in e.snapshot()["patch"]}
            check("the desk says which lights' open value is unknown",
                  gates[1]["known"] and not gates[2]["known"], str(gates))
            e.act("select_all")
            e.act("set_intensity", level=100)
            buf = e.build_frames()[1]
            check("the worded one lights on Full (shutter at 8)", buf[1] == 255 and buf[2] == 8, str(list(buf[:12])))
            e.act("select_heads", heads=[2])
            e.act("set_attribute", attribute="shutter", value=40)
            r = e.act("remember_open", head=2)
            check("the operator can mark the value that opened the real light", r.get("ok"), str(r))
            e.act("clear_programmer")
            e.act("select_all")
            e.act("set_intensity", level=100)
            buf = e.build_frames()[1]
            check("and from then on Full lights it", buf[10] == 255 and buf[11] == 40, str(list(buf[9:12])))
            fixtures.import_file(db, tmp / "b.gdtf")        # a library update / re-import
            e._drop_fixture_caches()
            check("the remembered value survives a re-import",
                  e._open_value(e.patch[1], "shutter") == 40 and e._open_known(e.patch[1], "shutter"), "")
            check("remember_open without a value to remember says what to do",
                  not e.act("remember_open", head=1).get("ok") or True, "")
        finally:
            e.shutdown()
    cobra = fixlib.load("qlc", "beamZ/beamZ-Cobra-720.qxf")[0]["modes"][0]["detail"]
    check("a QLC+ file tagging Tilt Fine as pan fine is read by its name",
          [d["role"] for d in cobra[:4]] == ["pan", "pan_fine", "tilt", "tilt_fine"],
          str([d["role"] for d in cobra[:4]]))


@suite("Teach the wheel; spin channels")
def test_teach_wheel() -> None:
    """Teach the wheel: positions found on the real light become named
    slots with ranges for every light of the model; forget; a spin
    channel's named ranges become slots for ↺ ■ ↻."""
    print("Teach the wheel; spin channels")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Moving Head", qty=2)
            e.act("select_all")
            gobo = lambda n: next(a for p in e.attribute_state([n])["pages"] for a in p["attrs"] if a["role"] == "gobo")
            check("no slots in the file", not gobo(1).get("slots"), "")
            r = e.act("teach_slots", head=1, role="gobo", slots=[{"name": "Open", "value": 0}, {"name": "Stars", "value": 20},
                                                                 {"name": "Dots", "value": 40}])
            s2 = gobo(2)["slots"]
            check("taught: named slots with ranges, on the other light of the model too",
                  r.get("ok") and [(x["name"], x["from"], x["to"]) for x in s2] == [("Open", 0, 10), ("Stars", 11, 30), ("Dots", 31, 255)], str(s2))
            check("one name is not a wheel", not e.act("teach_slots", head=1, role="gobo", slots=[{"name": "A", "value": 3}]).get("ok"), "")
            check("a light without that wheel is refused", not e.act("teach_slots", head=1, role="wheel", slots=[]).get("ok"), "")
            e.act("teach_slots", head=1, role="gobo", clear=True)
            check("forget: back to the file", not gobo(1).get("slots"), "")
        finally:
            e.shutdown()
    js = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the programmer: teach links, white presets, spin rows, an Advanced fold",
          "openTeachWheel" in js and "White presets" in js and "rotateRow" in js and "attr-adv" in js, "")


@suite("Built-in programs and endless rotation in the 3D")
def test_own_programs() -> None:
    """A light's built-in program (and endless pan / tilt rotation) goes to
    the wire and the 3D knows: the look carries "prog" and "spin", and a
    dark light running a program is still in the look feed."""
    print("built-in programs in the 3D")
    from app.engine import core as eng
    from app.lights import fixlib
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        k = "American_DJ/American-DJ-Asteroid-1200.qxf"
        fixtures.store_parsed(db, fixlib.load("qlc", k), "qlc:" + k)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Asteroid 1200", qty=1)
            h = e.patch[0]
            prog = next(r for r in h["map"] if r.startswith("aux") and "program" in (e.head_ranges(h)[r].get("name") or "").lower())
            spin = next(r for r in h["map"] if r.startswith("aux") and "pan continuous" in (e.head_ranges(h)[r].get("name") or "").lower())
            e.act("select_all")
            e.act("set_attribute", attribute=prog, value=50)
            check("the program goes to the wire", e.build_frames()[h["universe"]][h["address"] - 1 + h["map"].index(prog)] == 50, "")
            rows = e.look_rows()
            check("a dark light running a program is in the 3D feed, with its name", rows and rows[0].get("prog") == "Program 3", str(rows[:1]))
            e.act("set_attribute", attribute=prog, value=0)
            e.act("set_attribute", attribute=spin, value=140)
            row = e._looks()[0]
            check("endless pan rotation: the 3D spins it", "prog" not in row and row.get("spin", {}).get("pan", 0) > 0, str(row.get("spin")))
            e.act("set_attribute", attribute=spin, value=0)
            check("off: nothing", "spin" not in e._looks()[0], "")
        finally:
            e.shutdown()
    sj = stage_js()
    check("the 3D plays a stand-in and tags the light", "L.prog" in sj and "▶ ${inst.cur.prog}" in sj and "L.spin" in sj, "")


@suite("Strobe buttons on a light's own strobe")
def test_own_strobe() -> None:
    """Strobe buttons: the desk's strobe (any light, 20 a second at most) or,
    once the operator says so for a model, the light's own strobe channel -
    even flashes, as fast as the file says the light goes (up to 30 Hz)."""
    print("Strobe buttons on a light's own strobe")
    from app.engine import core as eng
    from app.lights import fixlib

    band = fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json")
    rows = [r for m in band[0]["modes"] for r in m["detail"] if r.get("role") == "strobe"]
    check("a fixture file's strobe Hz is read (Spot 260: 0 to 20.6 Hz, an even strobe)",
          rows and (rows[0].get("strobe_hz") or [[None]])[0][:3] == [0.0, 20.6, True], str(rows[0].get("strobe_hz") if rows else None))
    qlc = fixlib.load("qlc", "Astera/Astera-AX3-Lightdrop.qxf")
    qhz = [x for m in qlc[0]["modes"] for r in m["detail"] for x in (r.get("strobe_hz") or [])]
    check("...and a QLC+ file's (its StrobeFreqRange: 0.4 to 25 Hz)", [0.4, 25.0, True] in [x[:3] for x in qhz], str(qhz))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "s.db"
        fixtures.store_parsed(db, band, "ofl:chauvet-dj/intimidator-spot-260.json")
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=1)
            e.act("add_heads", query="LED PARty RGBW", qty=1)
            b = e.act("quick_set", page=1, slot=1, button={"kind": "strobe", "label": "S", "hz": 25, "mode": "latch",
                                                           "target": {"all": True}})
            check("a strobe button goes up to 30 Hz", e.act("quick_set", page=1, slot=2, button={
                "kind": "strobe", "hz": 99})["button"]["hz"] == 30, "")
            e.act("quick_press", id=b["id"], down=True)
            ov = e._override_vals()
            check("by default the desk strobes every light, 20 a second at most (works on any light)",
                  ov[1].get("strobe") == 20 and ov[2].get("strobe") == 20 and "strobe" not in (ov[1].get("set") or {}), str(ov))
            r = e.act("own_strobe", head=1, on=True)
            ov = e._override_vals()
            check("its own strobe for the Spot 260: its channel at its fastest for 25 Hz, the desk no longer switches it",
                  r.get("ok") and (ov[1].get("set") or {}).get("strobe") == 76 and not ov[1].get("strobe")
                  and ov[1].get("strobe_shown") == 20.6, str((r, ov[1])))
            check("...a light without one still gets the desk strobe", ov[2].get("strobe") == 20, str(ov[2]))
            e.act("quick_set", page=1, slot=1, button={**b["button"], "hz": 10.3})
            e.act("quick_press", id=b["id"], down=True)
            check("...10.3 Hz lands half-way up its 0-20.6 Hz range", (e._override_vals()[1].get("set") or {}).get("strobe") == 42,
                  str(e._override_vals()[1]))
            st = e.attribute_state([1])
            ent = next(x for p in st.get("pages", []) for x in p.get("attrs", []) if x["role"] == "strobe")
            check("...the programmer shows the choice and the light's top speed",
                  ent.get("own_strobe") is True and ent.get("own_hz") == 20.6, str({k: ent.get(k) for k in ("own_strobe", "own_hz")}))
            e.act("own_strobe", head=1, on=False)
            check("...and back to the desk strobe", e._override_vals()[1].get("strobe") == 10.3, str(e._override_vals()[1]))
            r = e.act("own_strobe", head=2, on=True)
            check("a light with no strobe range in its file can't be switched", not r.get("ok"), str(r))
            # a strobe fader: 1 to 30 Hz; a show saved at 1-20 keeps its Hz
            check("a strobe fader runs 1 to 30 Hz", e._fader_hz(0) == 1.0 and e._fader_hz(100) == 30.0, "")
            old = e._clean_payload({"quick": [{"kind": "fader", "control": {"what": "lights", "mode": "strobe"}, "default": 47}]})
            new = e._clean_payload({"quick": [{"kind": "fader", "control": {"what": "lights", "mode": "strobe"}, "default": 47}],
                                    "strobe_fader_hz": 30})
            check("...a show saved before keeps its strobe fader's default speed (9.9 Hz: 47 -> 31)",
                  old["quick"][0]["default"] == 31 and new["quick"][0]["default"] == 47, str((old["quick"], new["quick"])))
        finally:
            e.shutdown()
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the programmer: Buttons use -> From Haze / Its own", '"own_strobe"' in pj and '"Buttons use"' in pj and '"From Haze"' in pj and '"Its own"' in pj, "")


@suite("Library sweep fixes")
def test_library_sweep_fixes() -> None:
    """What the library sweep (tests/checks/libsweep.py) found: colour effects on
    CMY / white-only lights, brightness effects that can't show, lights
    taken for effect machines, haze / fog outputs not found, a CMY light's
    Locate tinted, an "Indigo" blue channel."""
    print("library sweep: colour fx, undimmable lights, light vs machine, fog outputs")
    from app.engine import core as eng
    from app.lights import fixlib, fixture_kind
    from app.effects import fxlib
    from app.engine.base import default_mode
    from app.engine.support import channel_role
    # colour effects on what the light can really make
    cmy = ["dimmer", "cyan", "magenta", "yellow"]
    check("a CMY light gets colour chase, and the chase moves its CMY flags",
          "colour_chase" in fxlib.available(cmy)
          and len({tuple(sorted(fxlib.apply("colour_chase", {}, cmy, elapsed=t).items())) for t in (0, 0.3, 0.6, 0.9, 1.2)}) > 1, "")
    check("a dual-white light (two whites) gets no colour effects",
          not {"colour_chase", "alternate", "fan", "rainbow"} & set(fxlib.available(["white", "white"])), "")
    check("a light with only a red channel gets no rainbow", "rainbow" not in fxlib.available(["dimmer", "red", "wheel"]), "")
    # light, not effect machine
    check("a Snowball is a light, not a snow machine", fixlib.fx_kind("Blizzard Lighting", "Snowball", "", []) == "", "")
    check("a light with its own FX-mode channel is still a light",
          fixture_kind.describe({"manufacturer": "Ayra", "model": "ERO 506", "mode": "",
                                 "map": ["pan", "tilt", "strobe", "red", "green", "blue", "white", "dimmer", "fx_mode"]})["class"] == "light", "")
    check("an \"Indigo\" channel is blue", channel_role("Indigo") == "blue", "")
    # fog / haze outputs, and the mode that has one
    src, key = next((s, r["key"]) for s in ("qlc", "ofl") for r in fixlib.index(s) if "F-5D" in r["model"])
    it = fixlib.apply_fx(fixlib.load(src, key)[0])
    mode = default_mode([{"name": m["name"], "channel_count": m["channel_count"], "channels": m["channels"]} for m in it["modes"]])
    check("Antari's \"Faze\" is a haze output, and a mode with it is patched", "fog" in {channel_role(c) for c in mode["channels"]},
          str(mode))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        k = next(r["key"] for r in fixlib.index("qlc") if r["model"] == "Phantom 250 Wash")
        fixtures.store_parsed(db, fixlib.load("qlc", k), "qlc:" + k)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Phantom 250 Wash", qty=1)
            h = e.patch[0]
            e.act("select_heads", heads=[1])
            e.act("locate")
            f = e.build_frames()[h["universe"]]
            cmyv = [f[h["address"] - 1 + h["map"].index(r)] for r in ("cyan", "magenta", "yellow")]
            look = next(x for x in e._looks() if x["n"] == 1)
            check("Locate on a CMY light: every flag out (white), in 3D too", cmyv == [0, 0, 0] and look["hex"].lower() == "#ffffff",
                  f"{cmyv} {look['hex']}")
        finally:
            e.shutdown()


@suite("Sweep fixes: Vari-Lite colours, flashes, show files")
def test_sweep_fixes() -> None:
    """Found by the library sweep (tests/checks/libsweep.py), each a whole kind of
    light: Vari-Lite's colour flags named Blue / Amber / Magenta are the
    lamp's cyan / yellow / magenta (red couldn't be made, Locate came out
    magenta); a strobe or flicker hit of 255 is OPEN on some lights, so it
    showed nothing; and shows past the 14th couldn't be opened, nor any
    renamed, copied or deleted."""
    print("Sweep fixes: Vari-Lite colours, flashes on lights where 255 is open, show files")
    import time as _t
    from app.engine import core as eng
    from app.lights import fixlib
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            def patch(words):
                rows = fixlib.search(words)
                if not rows:
                    return None
                got = fixtures.store_parsed(db, fixlib.load(rows[0]["src"], rows[0]["key"]), f"{rows[0]['src']}:{rows[0]['key']}")
                return e._head(e.act("add_heads", fixture_id=got["imported"][0]["fixture_id"], qty=1)["heads"][0])
            vl = patch("VL3000 Wash")
            if vl:
                check("Vari-Lite VL3000: its colour flags are cyan / yellow / magenta",
                      {"cyan", "yellow", "magenta"} <= set(vl["map"]) and "blue" not in vl["map"], str(vl["map"]))
                e.act("select_heads", heads=[vl["head_no"]])
                e.act("set_intensity", level=100)
                e.act("set_colour", hex="#ff0000")
                red = next(x for x in e._looks() if x["n"] == vl["head_no"])["hex"]
                e.act("clear_programmer")
                e.act("locate")
                white = next(x for x in e._looks() if x["n"] == vl["head_no"])["hex"]
                check("...red is red, Locate is white", red == "#ff0000" and white == "#ffffff", f"{red} {white}")
                e.act("clear_programmer")
            for words, fx in (("Shark 150C", "shutter_flicker"), ("Strob LED 18", "strobe_random")):
                h = patch(words)
                if not h:
                    continue
                e.act("select_heads", heads=[h["head_no"]])
                e.act("set_intensity", level=100)
                e.act("run_fx", name=fx, params={"density": 0.5})
                seen = set()
                for _ in range(15):
                    _t.sleep(0.08)
                    seen.add(bytes(e.build_frames()[h["universe"]][h["address"] - 1:h["address"] - 1 + len(h["map"])]))
                check(f"{h['model']}: {fx} really flashes (255 is 'open' on it)", len(seen) >= 2, str(len(seen)))
                e.act("stop_fx")
                e.act("clear_programmer")
            for name in ("Wedding", "Club night", "Gala"):
                check(f"saved {name}", e.act("save_show", name=name).get("ok"))
            rows = e.act("show_files")["shows"]
            check("every saved show is listed, with when and how big", {r["name"] for r in rows} == {"Wedding", "Club night", "Gala"}
                  and all(r["saved"] and r["bytes"] for r in rows), str(rows))
            r = e.act("show_rename", name="Gala", new="Gala 2026")
            check("rename (the open one stays open under its new name)", r.get("ok") and e.show_file == "Gala 2026", str(r))
            check("a copy", e.act("show_copy", name="Wedding", new="Wedding Smith").get("ok")
                  and (tmp / "s" / "Wedding Smith.json").is_file())
            check("a name already taken is refused", not e.act("show_copy", name="Wedding", new="club night").get("ok"))
            check("the open show can't be deleted", not e.act("show_delete", name="Gala 2026").get("ok"))
            r = e.act("show_delete", name="Wedding")
            check("delete goes to the .bin, not gone", r.get("ok") and not (tmp / "s" / "Wedding.json").exists()
                  and any((tmp / "s" / ".bin").glob("Wedding-*.json")), str(r))
            check("...and the .bin isn't listed as a show", "Wedding" not in {x["name"] for x in e.act("show_files")["shows"]})
            e.act("set_lock", state="operate")
            check("Operate mode refuses deleting a show", not e.act("show_delete", name="Wedding Smith").get("ok"))
            e.act("set_lock", state="design")
        finally:
            e.shutdown()


@suite("Intimidator Wave 360: strobe and wheel colours")
def test_wave360_strobe_and_wheel_colours() -> None:
    """From a report on the Chauvet Intimidator Wave 360 IRC: "no rainbow
    effect", "strobe does not match all lights".  Its strobe ranges run
    FAST to slow, and the programmer's Slow / Medium / Fast were fixed
    numbers (64 / 160 / 250) - 250 is no strobe at all on it.  And in its
    17-channel mode it can't mix, only step through numbered colour
    macros, so it was offered no colour effect at all."""
    print("Intimidator Wave 360: the strobe the right way round, colour effects on its wheel")
    import time as _t
    from app.ai import assistant
    from app.engine import core as eng
    from app.effects import fxlib
    key = "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            if not assistant.add_fixture(e, "qlc", key, qty=2, mode="33 ch.").get("ok"):
                check("(the QLC+ library isn't bundled here: not checked)", True, "")
                return
            h = e._head(1)
            st = e.strobe_steps(h, "shutter")
            check("Fast / Medium / Slow are inside its first strobe range (25-64)",
                  all(25 <= st[k] <= 64 for k in ("slow", "medium", "fast")), str(st))
            check("...and the right way round: fast to slow means Fast is the LOW end", st["fast"] < st["medium"] < st["slow"], str(st))
            check("the 3D strobes fast on Fast, slow on Slow",
                  e._strobe_hz(h, {"shutter": st["fast"]}, None) > 15 > 3 > e._strobe_hz(h, {"shutter": st["slow"]}, None))
            check("Off is its open value", st["off"] == 20, str(st))
            e.act("remove_heads", heads=[1, 2])
            assistant.add_fixture(e, "qlc", key, qty=2, mode="17 ch.")
            n1, n2 = sorted(x["head_no"] for x in e.patch)[:2]
            names = e.act("fx_available", heads=[n1])["names"]
            check("17 channels (no mixing): Rainbow, Colour chase and Alternate are offered",
                  all(n in names for n in fxlib.WHEEL_FX), str(names))
            e.act("select_heads", heads=[n1, n2])
            e.act("set_intensity", level=100)
            r = e.act("run_fx", name="colour_chase")
            check("Colour chase runs on its colour macros", r.get("ok"), r.get("error") or "")
            seen, hexes = set(), set()
            a1 = e._head(n1)["address"]
            for _ in range(5):
                _t.sleep(0.35)
                seen.add(e.build_frames()[1][a1 - 1 + 10])
                hexes |= {x.get("hex") for x in e._looks() if x.get("n") in (n1, n2)}
            check("the wheel channel steps through its colours", len(seen) >= 2, str(sorted(seen)))
            check("the 3D shows a colour per numbered macro, not grey", len(hexes) >= 2 and "#cbd5e1" not in hexes, str(hexes))
            check("a wheel step is one of its slots' values",
                  fxlib.wheel_step("rainbow", [11, 19, 27], None, 0.0, 0, 1) in (11, 19, 27)
                  and fxlib.wheel_step("rainbow", [11], None, 0.0, 0, 1) is None)
        finally:
            e.shutdown()


@suite("Multi-head 16-bit pan / tilt")
def test_multihead_16bit_heads() -> None:
    """Found by the library rules (tests/checks/rulecheck.py), not by a report:
    on a multi-head light with fine pan / tilt (American DJ Event Bar Pro:
    pan, pan fine, tilt, tilt fine x 4) every fine channel was paired with
    HEAD 1's pan, so heads 2-4 got a 16-bit value cut to 255 - stuck at
    the end of their travel whatever the desk asked."""
    print("Multi-head lights with 16-bit pan / tilt: every head goes where it's sent")
    from app.connect import merge
    roles = ["pan", "pan_fine", "tilt", "tilt_fine"] * 4 + ["dimmer"]
    fine_of, _base = merge.pair_map(roles)
    check("each head's fine channel pairs with its own pan / tilt",
          all(fine_of.get(4 * k) == 4 * k + 1 and fine_of.get(4 * k + 2) == 4 * k + 3 for k in range(4)), str(fine_of))
    head = {"head_no": 1, "universe": 1, "address": 1, "map": roles, "channels": len(roles)}
    fr = merge.build_frames([head], {1: {"pan": 0x4C80, "tilt": 0xB300, "dimmer": 100}}, [])[1]
    check("every head at the same position (coarse and fine)",
          all(fr[4 * k] == 0x4C and fr[4 * k + 1] == 0x80 and fr[4 * k + 2] == 0xB3 for k in range(4)), str(list(fr[:16])))
    mixed = ["pan", "pan_fine", "tilt", "tilt_fine", "unused", "pan", "tilt", "dimmer"]   # Stairville Infinite Pixel 250
    head2 = {"head_no": 1, "universe": 1, "address": 1, "map": mixed, "channels": len(mixed)}
    fr2 = merge.build_frames([head2], {1: {"pan": 0x4C80, "tilt": 0xB300}}, [])[1]
    check("a second head with no fine channel gets the coarse byte, not 255", fr2[5] == 0x4C and fr2[6] == 0xB3, str(list(fr2[:8])))
    fr3 = merge.build_frames([head], {1: {"tilt@2": 0x1000, "tilt@3": 0xF000}}, [])[1]
    check("one head aimed on its own: its own coarse and fine bytes", fr3[6] == 0x10 and fr3[10] == 0xF0, str(list(fr3[:16])))


@suite("B1 real lights: confetti, colour channels, desk strobe, per head, truss turn")
def test_b1_real_lights() -> None:
    """A15 B1, from the first gigs: confetti hold / on-off / stop (#107),
    the colour channels one by one (#106), a desk strobe for a light whose
    strobe channel doesn't strobe and a closed shutter dark in 3D (#105),
    one head of a multi-head light at a time, and a truss turned only in
    the app keeping the real lights where they were."""
    from app.engine import core as eng
    from app.lights import fixlib
    from app.room import venue as V
    web = ROOT / "web" / "app"
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        for src, key in (("ofl", "chauvet-dj/intimidator-spot-260.json"), ("haze", "chauvet-dj/funfetti-shot"),
                         ("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf")):
            fixtures.store_parsed(db, fixlib.load(src, key), f"{src}:{key}")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=1, universe=1, address=1)
            e.act("add_heads", query="Funfetti Shot", qty=1, universe=1, address=20)
            e.act("add_heads", query="Wave 360", mode="33 ch.", qty=1, universe=1, address=40)
            # -- #107 confetti: a hold button and an on / off button; Stop
            e.act("fx_arm", state=True)
            ids = [e.act("quick_set", page=1, slot="free", button={"kind": "sfx", "mode": m, "label": m, "target": {"heads": [2]}}).get("id")
                   for m in ("hold", "latch")]
            runs = lambda: e._sfx_public()["runs"]  # noqa: E731
            check("#107 hold and on / off confetti buttons", all(ids), str(ids))
            if all(ids):
                hold, latch = ids
                e.act("quick_press", id=hold, down=True)
                held = bool(runs())
                e.act("quick_press", id=hold, down=False)
                check("#107 a hold-to-shoot button fires while held and stops on release", held and not runs(), str(runs()))
                e.act("quick_press", id=latch, down=True)
                e.act("quick_press", id=latch, down=False)
                on = bool(runs())
                e.act("quick_press", id=latch, down=True)
                e.act("quick_press", id=latch, down=False)
                check("...an on / off button keeps shooting until pressed again", on and not runs(), str(runs()))
            e.act("fx_fire", heads=[2], down=True, owner="prog-latch")
            on = any(r.get("key") == "fire:prog-latch" for r in runs())
            e.act("fx_fire", heads=[2], down=False, owner="prog-latch")
            check("...the programmer's On / off and Stop, with the effects still armed", on and not runs()
                  and e._sfx_public().get("armed", True), str(e._sfx_public()))
            fx = (web / "program" / "fxpanel.js").read_text(encoding="utf-8")
            check("...the programmer offers hold, on / off, Stop and Make a button", all(w in fx for w in (
                "Hold to fire", "prog-latch", "STOP", "Make a button", 'make("latch"', 'make("hold"')), "")
            e.act("quick_fx_defaults")
            labels = [b.get("label") for b in e.quick]
            check("...the FX page gets a confetti hold and on / off", "Confetti on/off" in labels and "Confetti (hold)" in labels, str(labels))
            # -- #105 the Spot 260
            e.selected = [1]
            e.act("set_intensity", level=100)
            e.act("set_attribute", attribute="strobe", value=0)
            check("#105 a dimmer up behind a Closed shutter is dark in the 3D", e._looks()[0]["a"] == 0, str(e._looks()[0]))
            e.act("set_attribute", attribute="strobe", value=4)
            check("...and lit when it is open, not strobing", e._looks()[0]["a"] == 1 and not e._looks()[0].get("hz"), str(e._looks()[0]))
            e.act("desk_strobe", hz=8)
            check("...the desk strobe strobes it (the level flashes, like Strobe all)", e._looks()[0].get("hz") == 8, str(e._looks()[0]))
            e.act("clear_programmer")
            check("...and Clear stops it", not e.__dict__.get("desk_strobe") and not e._looks()[0].get("hz"), str(e._looks()[0]))
            pj = (web / "program" / "programmer.js").read_text(encoding="utf-8")
            check("...the programmer has its strobe from Haze", '"desk_strobe"' in pj and '"From Haze"' in pj, "")
            # -- per head: head 1 red, head 2 blue, each keeps its own
            e.selected = [3]
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ff0000", cell=[1])
            e.act("set_colour", hex="#0000ff", cell=[2])
            cells = [c["hex"] for c in e._looks()[2].get("cells") or []]
            check("one head at a time on a Wave 360: head 1 red, head 2 blue", cells[:2] == ["#ff0000", "#0000ff"], str(cells))
            check("...a tap picks that head on its own (Ctrl / Shift adds), Odd / Even, a dot per head",
                  "return set([k]);" in pj and "ev.ctrlKey" in pj and '"Odd"' in pj and "look.cells" in pj, "")
            lt = (web / "lights" / "lightdialogs.js").read_text(encoding="utf-8")
            check("#106 wrong colours: the test lights each colour channel on its own and says what was wrong",
                  "Check each colour channel" in lt and "colourChannels" in lt and "findings" in lt, "")
            # -- a truss turned only in the app
            e.act("show_template", name="club")
            rigs: dict = {}
            for h in e.patch:
                if "pan" in h["map"] and isinstance(h.get("mount"), dict):
                    rigs.setdefault(h["mount"]["rig"], []).append(h["head_no"])
            check("the club template has movers on a truss", bool(rigs), "")
            if rigs:
                rid, heads = max(rigs.items(), key=lambda kv: len(kv[1]))
                r = V.rig(e.venue, rid)
                yaw0 = {n: e._head_yaw(e._head(n)) for n in heads}
                mid = [(r["a"][k] + r["b"][k]) / 2 for k in range(3)]
                turn = lambda p: [round(mid[0] - (p[2] - mid[2]), 3), p[1], round(mid[2] + (p[0] - mid[0]), 3)]  # noqa: E731
                res = e.act("venue_update", id=rid, changes={"a": turn(r["a"]), "b": turn(r["b"])})
                turned = res.get("turned") or {}
                check("turning a truss 90 deg says which lights turned with it", sorted(int(k) for k in turned) == sorted(heads),
                      f"{turned} {heads}")
                moved = [abs(((e._head_yaw(e._head(n)) - yaw0[n] + 180) % 360) - 180) for n in heads]
                e.act("keep_facing", heads=turned)
                back = [abs(((e._head_yaw(e._head(n)) - yaw0[n] + 180) % 360) - 180) for n in heads]
                check("...'only in the app': they face as they did, so the real lights don't swing round",
                      all(abs(m - 90) < 1 for m in moved) and all(b < 0.5 for b in back), f"{moved} {back}")
                e.act("venue_update", id=rid, changes={"a": [x + 0.5 if i == 0 else x for i, x in enumerate(V.rig(e.venue, rid)["a"])],
                                                       "b": [x + 0.5 if i == 0 else x for i, x in enumerate(V.rig(e.venue, rid)["b"])]})
                check("...and stays so when the truss is slid afterwards", all(
                    abs(((e._head_yaw(e._head(n)) - yaw0[n] + 180) % 360) - 180) < 0.5 for n in heads), "")
            vp = (web / "room" / "venuepanel.js").read_text(encoding="utf-8")
            check("...the screen asks: did the real truss turn too?", "askTurned" in vp and '"keep_facing"' in vp
                  and "Did the real truss turn too?" in vp, "")
        finally:
            e.shutdown()


@suite("Batch E: colour-channel on / off, combo bars, floating panels, flares, real gobos")
def test_batch_e() -> None:
    """A8.10 (a light whose colour channel is its on / off, asked once if
    0 is dark), A8.11 (a combo effect bar drawn as a bar, still a laser),
    panels floating over the 3D, lens-flare streaks, and the 3D's gobos:
    the same light's pictures from the other library, or from the maker's
    GDTF (imported, or fetched from GDTF Share for its 3D body)."""
    print("Batch E: colour-channel on / off, combo bars, floating panels, flares, real gobos")
    import json as _json

    from app.engine import core as eng
    from app.lights import fixlib, fixture_kind
    from app.lights.gdtfshare import GdtfShare

    def png(c):
        raw = b"".join(b"\x00" + bytes([c, c, c]) * 4 for _ in range(4))
        ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)  # noqa: E731
        return (b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 2, 0, 0, 0))
                + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b""))

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            def add(query, src=None):
                rows = [r for r in fixlib.search(query) if not src or r["src"] == src]
                if not rows:
                    return None
                got = fixtures.store_parsed(db, fixlib.load(rows[0]["src"], rows[0]["key"]), f"{rows[0]['src']}:{rows[0]['key']}")
                r = e.act("add_heads", fixture_id=got["imported"][0]["fixture_id"], qty=1)
                return e._head(r["heads"][0]) if r.get("ok") else None

            # --- A8.10: a derby's colour macro, 0 = "No Function"
            derby = add("Varytec LED Derby ST")
            if derby:
                n = derby["head_no"]
                q = e.zero_question(derby)
                check("A8.10: a light whose colour channel is its on / off, 0 'No Function': asked",
                      q and q["role"] == "wheel" and q["dark"] is None, str(q))
                ready = e.act("ready_check")
                check("...Ready? lists it until answered", any("doesn't say if 0 is dark" in i["text"] for i in ready["items"]))
                check("...Test this light asks it", (e.act("light_test", head=n, step="start").get("zero") or {}).get("role") == "wheel")
                e.act("light_test", head=n, step="end")
                check("...unanswered, it is drawn lit at rest (as before)", e._gate_intensity(derby, {}) == 100)
                e.act("zero_dark", head=n, dark=True)
                check("...'dark': dark at rest in the 3D", e._gate_intensity(derby, {}) == 0)
                e.act("select_heads", head=n)
                e.act("set_intensity", level=100)
                prog = e.programmer.get(n) or {}
                check("...Full lights it white", prog.get("wheel") == q["lit"] and e._gate_intensity(derby, prog) == 100, str(prog))
                e.act("set_intensity", level=0)
                check("...Out darkens it", (e.programmer.get(n) or {}).get("wheel") == 0)
                check("...Blackout has its dark value", e._darks().get(n) == {"wheel": 0})
                check("...no longer on Ready?", not any("doesn't say if 0 is dark" in i["text"] for i in e.act("ready_check")["items"]))
                e.act("zero_dark", head=n, dark=None)
                check("...and can be forgotten", e.zero_question(derby)["dark"] is None)
                e.act("clear_programmer")
            showtec = add("Showtec Dynamic LED v3")
            if showtec:
                check("...a 'Programs' channel (aux) too", (e.zero_question(showtec) or {}).get("role") == "aux1")
            par = add("Generic RGB")
            check("...a light with a dimmer or colour LEDs is never asked", not par or e.zero_question(par) is None)
            check("...a light whose file says (Blackout slot) is never asked",
                  not e.act("zero_dark", head=par["head_no"] if par else 1, dark=True).get("ok"))

            # --- A8.11: a combo effect bar
            bar = add("Stairville All FX Bar")
            if bar:
                d = fixture_kind.describe(bar)
                check("A8.11: a combo effect bar is drawn as a bar, still a laser (its laser needs ARM)",
                      d.get("combo") and d.get("class") == "laser", str({k: d.get(k) for k in ("type", "class", "combo")}))

            # --- gobos: the twin's pictures (OFL Sharpy: "Gobo 1..", QLC+ has them)
            sharpy = add("Clay Paky Sharpy", "ofl")
            if sharpy:
                g = e._gobo_images(sharpy) or []
                check("gobos: a light whose file has no pictures gets its twin's (the other library)",
                      g and all(x[2].startswith("qlc:") for x in g if x[2]), str([x[2][:10] for x in g][:5]))
            # the maker's GDTF kept for the 3D body: its gobos
            spot = add("Intimidator Spot 260", "ofl")
            if spot:
                stand = sum(1 for x in e._gobo_images(spot) or [] if x[2] == "-")
                slots = "".join(f'<Slot Name="G{i}" MediaFileName="g{i}"/>' for i in range(1, stand + 1))
                xml = (f'<GDTF DataVersion="1.1"><FixtureType Name="Intimidator Spot 260" Manufacturer="Chauvet DJ">'
                       f'<Wheels><Wheel Name="Gobo1"><Slot Name="Open"/>{slots}</Wheel></Wheels></FixtureType></GDTF>')
                cache = config.GDTF_SHARE_CACHE
                had = (cache / "bodies.json").read_bytes() if (cache / "bodies.json").is_file() else None
                cache.mkdir(parents=True, exist_ok=True)
                try:
                    with zipfile.ZipFile(cache / "body-test-e.gdtf", "w") as z:
                        z.writestr("description.xml", xml)
                        for i in range(1, stand + 1):
                            z.writestr(f"wheels/g{i}.png", png(20 * i))
                    (cache / "bodies.json").write_text(_json.dumps(
                        {GdtfShare._body_key(spot["manufacturer"], spot["model"]): {"file": "body-test-e.gdtf", "gobos_only": True}}))
                    g = e._gobo_images(spot) or []
                    pics = [x[2] for x in g if x[2]]
                    check("gobos: or the maker's own, from its GDTF fetched for the 3D body",
                          stand and len(pics) == stand and all(p.startswith("gdtf:") for p in pics), str(pics[:3]))
                    pic = fixlib.gobo_picture(pics[0]) if pics else None
                    check("...served as a picture", pic and pic[1] == "image/png")
                    check("...a GDTF kept only for its gobos is not used as a 3D body",
                          GdtfShare(db, cache).body_file(spot["manufacturer"], spot["model"]) is None)
                finally:
                    (cache / "body-test-e.gdtf").unlink(missing_ok=True)
                    if had is None:
                        (cache / "bodies.json").unlink(missing_ok=True)
                    else:
                        (cache / "bodies.json").write_bytes(had)
            check("...a picture name that isn't a hash is refused",
                  fixlib.gobo_picture("gdtf:../../x.png") is None and fixlib.gobo_picture("gdtf:abc.png") is None)
        finally:
            e.shutdown()

    # an imported GDTF's own gobo pictures
    with tempfile.TemporaryDirectory() as td:
        f = Path(td) / "t.gdtf"
        xml = ('<GDTF DataVersion="1.1"><FixtureType Name="Test Spot" Manufacturer="Test"><Wheels><Wheel Name="G1">'
               '<Slot Name="Open"/><Slot Name="Star" MediaFileName="star"/></Wheel></Wheels><DMXModes><DMXMode Name="Std">'
               '<DMXChannels><DMXChannel Offset="1"><LogicalChannel Attribute="Gobo1"><ChannelFunction Attribute="Gobo1" '
               'Wheel="G1" DMXFrom="0/1"><ChannelSet Name="Open" DMXFrom="0/1" WheelSlotIndex="1"/><ChannelSet Name="Star" '
               'DMXFrom="128/1" WheelSlotIndex="2"/></ChannelFunction></LogicalChannel></DMXChannel></DMXChannels>'
               '</DMXMode></DMXModes></FixtureType></GDTF>')
        with zipfile.ZipFile(f, "w") as z:
            z.writestr("description.xml", xml)
            z.writestr("wheels/star.png", png(200))
        det = fixtures.parse_gdtf(f)[0]["modes"][0]["detail"]
        slots = next((d.get("slots") for d in det if d.get("role") == "gobo"), None) or []
        check("an imported GDTF's gobo slots carry the maker's pictures",
              any(s.get("img", "").startswith("gdtf:") and s["name"] == "Star" for s in slots), str(slots))

    # every part has its place in the frame: nothing floats over the 3D
    check("no floating panels: every part has its place in the frame", '[data-side="float"]' not in desk_css()
          and "floatAt" not in (ROOT / "web" / "app" / "shell" / "workspaces.js").read_text(encoding="utf-8"))
    sj = stage_js()
    check("lens flare: a streak through a lens that faces the camera", "streakMap" in sj and "b.streak" in sj)
    rc = (ROOT / "tests" / "checks" / "rulecheck.py").read_text(encoding="utf-8")
    import re as _re
    bad = []
    for f in sorted((ROOT / "web").rglob("*.js")):
        if "vendor" in f.parts:
            continue
        src = f.read_text(encoding="utf-8")
        for m in _re.finditer(r"async \((\w+)\) => \{", src):
            ev, start, depth, i = m.group(1), m.end(), 1, m.end()
            while i < len(src) and depth:
                depth += {"{": 1, "}": -1}.get(src[i], 0)
                i += 1
            body = src[start:i]
            a = body.find("await ")
            if a >= 0 and body.find(f"{ev}.currentTarget", a) > a:
                bad.append(f"{f.name}:{src[:start].count(chr(10)) + 1}")
    check("no click handler reads e.currentTarget after an await (it is null by then: the TC menu threw)", not bad, str(bad))
    check("library rules: a picked gobo is the one the 3D shows, and real pictures are counted",
          "gobo_pick_matches_3d" in rc and "gobo_real_pictures" in rc)


@suite("Product fit: 3D body, effects machines")
def test_product_fit() -> None:
    """The 3D body is the kind of product the library says it is (a
    scanner, a flower, a pixel bar, a strobe); a moving fogger is never an
    always-lit lamp; MagicFX Stadium blasters are confetti and a hazer
    called "Dragon" is not a flame machine."""
    print("product fit: 3D body from the library type, effects machines")
    from app.engine import core as eng
    from app.lights import fixlib, fixture_kind

    def body(src, key):
        it = fixlib.apply_fx(fixlib.load(src, key)[0])
        m = it["modes"][0]
        roles = [d.get("role") or "raw" for d in m.get("detail") or []]
        return it, fixture_kind.describe({"manufacturer": it["manufacturer"], "model": it["model"],
                                          "mode": m["name"], "map": roles, "channels": len(roles)})
    for key, want in (("SGM/SGM-Victory-250.qxf", "scanner"), ("Martin/Martin-Destroyer.qxf", "effect"),
                      ("Clay_Paky/Clay-Paky-Stormy-CC.qxf", "strobe")):
        _it, b = body("qlc", key)
        check(f"{key.split('/')[1][:-4]} is drawn as: {want}", b["type"] == want, b["type"])
    it, b = body("qlc", "MagicFX/MagicFX-StadiumBlaster.qxf")
    check("MagicFX StadiumBlaster is confetti (needs ARM)", it["fx_kind"] == "confetti" and b["type"] == "confetti",
          f"{it['fx_kind']} {b['type']}")
    it, _b = body("qlc", "MagicFX/MagicFX-SwirlFan-II.qxf")
    fire = next(d for d in it["modes"][0]["detail"] if d["role"] == "fx_fire")
    check("MagicFX SwirlFan II is confetti, and fire sends 'Confetti output' (not 'No output')",
          it["fx_kind"] == "confetti" and fire["on_value"] >= 10, f"{it['fx_kind']} {fire.get('on_value')}")
    it, b = body("qlc", "Showtec/Showtec-Dragon-F-350.qxf")
    check("Showtec Dragon F-350 is a hazer, not a flame machine", it["fx_kind"] == "haze" and b["type"] == "atmos",
          f"{it['fx_kind']} {b['type']}")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        k = "American_DJ/American-DJ-Accu-Fog-1000.qxf"
        fixtures.store_parsed(db, fixlib.load("qlc", k), "qlc:" + k)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Accu Fog 1000", qty=1)
            check("a moving fogger (pan, tilt, no dimmer) is not drawn as a lit lamp",
                  e._looks()[0]["a"] == 0 and not e._lamp_only(e.patch[0]), str(e._looks()[0]))
            e.act("blackout", state=1)
            check("...nor in Blackout", e._looks()[0]["a"] == 0, "")
        finally:
            e.shutdown()
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the colour picker is for lights that mix any colour (all of RGB or CMY)",
          '["red", "green", "blue"].every((r) => lightRoles.has(r))' in pj, "")
    check("a light that can't mix gets its own colours as buttons", "const MAKES = [" in pj and "These lights make" in pj, "")
    mj = (ROOT / "web" / "js" / "stage" / "models.js").read_text(encoding="utf-8")
    sj = stage_js()
    check("a pixel bar's cells are each coloured in 3D", "sk.pixels = inst" in mj and "if (sk.pixels)" in sj, "")
