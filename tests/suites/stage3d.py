"""The 3D view: bodies, beams, gobos, shadows, its toolbar and films."""
from __future__ import annotations

import contextlib
import copy
import io
import json
import math
import re
import shutil
import subprocess
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from app import config
from tests import fakes
from app.lights import fixtures
from tests.common import ROOT, _node_three, _rig, _share_login_ok, app_js, check, desk_css, dialogs_js, stage_js, suite


@suite("3D detail: focus, frost, prism, gobo shafts, reflections")
def test_3d_detail() -> None:
    """The 3D's detail (A9 step 2): gobos soften out of focus and with
    frost, a prism splits the pool and the gobo into three, gobo shafts in
    the haze, shiny floors mirror the lenses (per floor type), one quality
    (the best, the detail always drawn); a light whose file names gobo slots
    but has no pictures gets a drawn gobo per slot."""
    print("3D detail: focus, frost, prism, gobo shafts, reflections")
    from app.engine import core as eng
    from app.lights import fixlib

    st = ROOT / "web" / "js" / "stage"
    mj = (st / "materials.js").read_text(encoding="utf-8")
    sj = stage_js()
    vj = (st / "venue.js").read_text(encoding="utf-8")
    dj = dialogs_js()
    lg = (st / "lightgrid.js").read_text(encoding="utf-8")
    check("each light carries blur (focus, frost) and prism to the shaders",
          "uLook" in mj + (st / "beams.js").read_text(encoding="utf-8") and "L[o + 13] = l.blur || 0; L[o + 14] = l.prism || 0" in lg and "L.beam.focus" in sj and "L.beam.prism" in sj, "")
    check("gobos soften, a prism makes its copies (one look at the picture a pixel)",
          "const goboMask = (id, uv0, look)" in mj and "mix(goboShape(id, uv), 0.55" in mj and "float(6.2831853).div(n)" in mj, "")
    bj = (st / "beams.js").read_text(encoding="utf-8")
    check("gobo shafts in the haze: the beam shader shows the same picture",
          "lit.mulAssign(goboMask(u.uGobo, uv, vec4(u.uLook.xyz, 0)))" in bj and "v.uGobo.value = goboId" in sj, "")
    check("shiny floors mirror the lenses, by floor type",
          "reflect(normalize(wp.sub(cameraPosition)), N)" in mj and "FLOOR_SHEEN" in vj and "black: 1" in vj and "grass: 0" in vj, "")
    check("one quality: the detail always drawn, nothing left to switch it off (no simpler beams)",
          "DETAIL" not in mj and "setDetail" not in sj and "userData.detail" not in mj + bj
          and "beamMaterial" not in mj + sj and "_adapt(" not in sj, "")
    stage_dir = ROOT / "web" / "js" / "stage"
    check("the 3D runs on three.js's WebGPU renderer, no WebGL renderer or GLSL left",
          "new THREE.WebGPURenderer(rendererOpts(" in sj and "new THREE.RenderPipeline(this.renderer)" in sj
          and not any("WebGLRenderer" in f.read_text(encoding="utf-8") or "ShaderMaterial(" in f.read_text(encoding="utf-8")
                      for f in stage_dir.glob("*.js")), "")
    check("a browser whose WebGPU can't run it (or has none) gets the same renderer on WebGL 2",
          'tex.createView({ swizzle: "rgba" })' in sj and "forceWebGL: true" in sj and "export const GPU_DEVICE = await probeWebGPU()" in sj, "")
    check("fog, CO2, flame and confetti are sprites (WebGPU points are one pixel)",
          "new THREE.Sprite(m)" in (stage_dir / "sfx.js").read_text(encoding="utf-8"), "")
    check("no quality to choose: the 3D always draws at its best, an older desk's choice is dropped",
          "haze.quality" not in dj and "Medium:" not in dj
          and "quality" not in (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
          and "delete this.options.quality" in sj, "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            done = fixtures.store_parsed(db, fixlib.load("qlc", "Robe/Robe-Pointe.qxf"), "qlc:Robe/Robe-Pointe.qxf")
            fixtures.invalidate_cache()
            fid = ((done.get("imported") or [{}])[0]).get("fixture_id")
            h = e.act("add_heads", fixture_id=fid, qty=1)["heads"][0]
            rows = e._gobo_images(next(x for x in e.patch if x["head_no"] == h)) or []
            opens = [r for r in rows if r[2] == ""]
            drawn = [r for r in rows if r[2] == "-"]
            check("named gobo slots with no picture: Open stays open, each gobo drawn",
                  opens and opens[0][0] == 0 and len(drawn) >= 7 and drawn[0][0] == 4, str(rows[:4]))
        finally:
            e.shutdown()


_REAL_SPOT = """<?xml version="1.0" encoding="UTF-8"?>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Manufacturer>Selftest</Manufacturer><Model>Real Spot</Model><Type>Moving Head</Type>
 <Channel Name="Pan" Preset="PositionPan"/>
 <Channel Name="Tilt" Preset="PositionTilt"/>
 <Channel Name="Dimmer" Preset="IntensityDimmer"/>
 <Channel Name="Shutter"><Group Byte="0">Shutter</Group>
  <Capability Min="0" Max="7">Closed</Capability><Capability Min="8" Max="15">Open</Capability>
  <Capability Min="16" Max="131">Strobe slow to fast</Capability><Capability Min="132" Max="139">Open</Capability>
  <Capability Min="140" Max="181">Pulse slow to fast</Capability><Capability Min="182" Max="189">Open</Capability>
  <Capability Min="190" Max="255">Random strobe slow to fast</Capability></Channel>
 <Channel Name="Color Wheel"><Group Byte="0">Colour</Group>
  <Capability Min="0" Max="9">Open</Capability><Capability Min="10" Max="19">Red</Capability>
  <Capability Min="20" Max="29">Red + Blue</Capability><Capability Min="30" Max="39">Blue</Capability>
  <Capability Min="40" Max="49">Green</Capability>
  <Capability Min="200" Max="255">Rainbow CW slow to fast</Capability></Channel>
 <Channel Name="Gobo Wheel"><Group Byte="0">Gobo</Group>
  <Capability Min="0" Max="9">Open</Capability><Capability Min="10" Max="19">Gobo 1</Capability>
  <Capability Min="20" Max="29">Gobo 1 shake slow to fast</Capability>
  <Capability Min="200" Max="255">Gobo wheel rotation CW slow to fast</Capability></Channel>
 <Channel Name="Gobo Rotation"><Group Byte="0">Gobo</Group>
  <Capability Min="0" Max="127">Gobo indexing 0° - 360°</Capability>
  <Capability Min="128" Max="255">Gobo rotation CCW slow to fast</Capability></Channel>
 <Channel Name="Prism"><Group Byte="0">Prism</Group>
  <Capability Min="0" Max="127">Prism out</Capability>
  <Capability Min="128" Max="191">8-facet prism into the beam</Capability>
  <Capability Min="192" Max="255">Linear 4-facet prism</Capability></Channel>
 <Channel Name="Prism Rotation"><Group Byte="0">Prism</Group>
  <Capability Min="0" Max="127">Prism indexing 0° - 360°</Capability>
  <Capability Min="128" Max="255">Continuous prism CW rotation slow to fast</Capability></Channel>
 <Mode Name="Std"><Channel Number="0">Pan</Channel><Channel Number="1">Tilt</Channel>
  <Channel Number="2">Dimmer</Channel><Channel Number="3">Shutter</Channel><Channel Number="4">Color Wheel</Channel>
  <Channel Number="5">Gobo Wheel</Channel><Channel Number="6">Gobo Rotation</Channel>
  <Channel Number="7">Prism</Channel><Channel Number="8">Prism Rotation</Channel></Mode>
</FixtureDefinition>"""


_REAL_TRIO = """<?xml version="1.0" encoding="UTF-8"?>
<FixtureDefinition xmlns="http://www.qlcplus.org/FixtureDefinition">
 <Manufacturer>Selftest</Manufacturer><Model>Trio Bar</Model><Type>Moving Head</Type>
 <Channel Name="Dimmer" Preset="IntensityDimmer"/>
 <Channel Name="Pan" Preset="PositionPan"/>
 <Channel Name="Tilt" Preset="PositionTilt"/>
 <Channel Name="Red" Preset="IntensityRed"/><Channel Name="Green" Preset="IntensityGreen"/>
 <Channel Name="Blue" Preset="IntensityBlue"/>
 <Channel Name="Zoom" Preset="BeamZoomSmallBig"/>
 <Mode Name="Per head">
  <Channel Number="0">Dimmer</Channel>
  <Channel Number="1">Pan</Channel><Channel Number="2">Tilt</Channel><Channel Number="3">Red</Channel>
  <Channel Number="4">Green</Channel><Channel Number="5">Blue</Channel><Channel Number="6">Zoom</Channel>
  <Channel Number="7">Pan</Channel><Channel Number="8">Tilt</Channel><Channel Number="9">Red</Channel>
  <Channel Number="10">Green</Channel><Channel Number="11">Blue</Channel><Channel Number="12">Zoom</Channel>
  <Channel Number="13">Pan</Channel><Channel Number="14">Tilt</Channel><Channel Number="15">Red</Channel>
  <Channel Number="16">Green</Channel><Channel Number="17">Blue</Channel><Channel Number="18">Zoom</Channel>
 </Mode>
</FixtureDefinition>"""


@suite("Real-light 3D: the file's words, every head on its own")
def test_real_light_look() -> None:
    """The 3D shows what the light is really doing: each channel's range
    read in the fixture file's own words (prism facets and turning, gobo
    shake / turn / scroll, split colours, a turning colour wheel, pulse
    and random strobes), also on a light's extra (Aux) channels, and each
    head of a multi-head light its own pan, tilt and colour."""
    print("Real-light 3D: the file's words, every head on its own")
    from app.lights import beamlook, fixlib
    from app.engine import core as eng

    rot = [[0, 127, "Prism indexing 0° - 360°"], [128, 255, "Continuous prism CW rotation slow to fast"]]
    ins = [[0, 127, "Prism out"], [128, 255, "4-facet prism into the light beam"]]
    R = {"prism": {"caps_each": [ins, rot]}}
    check("a prism rotation channel is not read as a prism going in",
          beamlook.describe(R, {"prism": 0, "prism@2": 200}) == {"prot": {"spin": round(0.05 + 1.45 * 72 / 127, 3)}},
          str(beamlook.describe(R, {"prism": 0, "prism@2": 200})))
    check("words with no meaning add nothing", beamlook.describe({"gobo": {"caps": [[0, 255, "Gobo 1"]]}}, {"gobo": 9}) == {}, "")
    check("'LEE 790 - Moroccan pink' is one filter, not a split",
          "split" not in beamlook.describe({"wheel": {"caps": [[0, 255, "LEE 790 - Moroccan pink"]]}}, {"wheel": 9}), "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        fixtures.store_parsed(db, fixlib.parse_qxf(_REAL_SPOT) + fixlib.parse_qxf(_REAL_TRIO), "selftest")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            spot = e.act("add_heads", query="Real Spot", qty=1)["heads"]
            trio = e.act("add_heads", query="Trio Bar", qty=1)["heads"]
            check("both test lights patch", len(spot) == 1 and len(trio) == 1, f"{spot} {trio}")
            e.act("select_heads", heads=spot)
            e.act("set_intensity", level=100)

            def look(**vals):
                for k, v in vals.items():
                    e.act("set_attribute", attribute=k, value=v, heads=spot)
                row = next(r for r in e._looks() if r["n"] == spot[0])
                return row.get("look") or {}
            lk = look(prism=150, gobo_rot=200)
            check("8-facet prism: the 3D gets 8 facets", lk.get("prism") == 8 and not lk.get("plin"), str(lk))
            check("the gobo turning the other way (CCW)", (lk.get("grot") or {}).get("spin", 0) < 0, str(lk))
            aux = next((r for r in e._head(spot[0])["map"] if r.startswith("aux")), None)
            lk = look(**{aux: 200}) if aux else {}
            check("the prism turning, from its rotation channel (stored as an Aux channel)",
                  (lk.get("prot") or {}).get("spin", 0) > 0, f"{aux} {lk}")
            lk = look(prism=220, gobo_rot=64)
            check("linear prism", lk.get("prism") == 4 and lk.get("plin") is True, str(lk))
            check("gobo indexed to about 180 degrees", abs((lk.get("grot") or {}).get("at", -1) - 181.4) < 2, str(lk))
            lk = look(prism=0, gobo=25, wheel=25, shutter=160)
            check("prism out: no prism", "prism" not in lk, str(lk))
            check("gobo 1 shaking", lk.get("gshake", 0) > 0, str(lk))
            check("half red, half blue", len(lk.get("split") or []) == 2, str(lk))
            check("a pulse, at a speed", lk.get("smode") == "pulse" and lk.get("shz", 0) > 0, str(lk))
            lk = look(gobo=230, wheel=230, shutter=230)
            check("the gobo wheel scrolling", lk.get("gscroll", 0) > 0, str(lk))
            check("the colour wheel turning through its colours",
                  (lk.get("cscroll") or {}).get("v", 0) > 0 and len(lk["cscroll"]["cols"]) >= 2, str(lk))
            check("a random strobe", lk.get("smode") == "random", str(lk))

            e.act("select_heads", heads=trio)
            e.act("set_intensity", level=100)
            for k, (pan, tilt) in enumerate([(10, 20), (128, 128), (250, 240)], 1):
                e.act("set_attribute", attribute="pan", value=pan, cell=k, heads=trio)
                e.act("set_attribute", attribute="tilt", value=tilt, cell=k, heads=trio)
            row = next(r for r in e._looks() if r["n"] == trio[0])
            cells = row.get("cells") or []
            check("three heads, each its own", len(cells) == 3, str(row))
            if len(cells) == 3:
                check("each head its own pan", [round(c.get("pan", -1), 2) for c in cells] == [round(10 / 255, 2), round(128 / 255, 2), round(250 / 255, 2)], str(cells))
                check("each head its own tilt", cells[0].get("tilt", 0) < cells[2].get("tilt", 0), str(cells))
            e.act("select_heads", heads=spot)
            row = next(r for r in e._looks() if r["n"] == spot[0])
            check("a one-head light sends no per-head list", "cells" not in row, str(row.get("cells")))
        finally:
            e.shutdown()

    sj = stage_js()
    mj = (ROOT / "web" / "js" / "stage" / "materials.js").read_text(encoding="utf-8")
    mo = (ROOT / "web" / "js" / "stage" / "models.js").read_text(encoding="utf-8")
    check("the 3D reads the look: facets, turns, shake, scroll, split, strobe kinds",
          all(k in sj for k in ("lk.prism", "lk.prot", "lk.grot", "lk.gshake", "lk.gscroll", "lk.cscroll", "lk.split", "lk.smode")), "")
    check("prisms of any facet count, linear prisms, and half beams in the shader",
          "float(6.2831853).div(n)" in mj and "a linear prism" in mj and "look.w.greaterThan(0.5)" in mj
          and "uColor2" in (ROOT / "web" / "js" / "stage" / "beams.js").read_text(encoding="utf-8"), "")
    check("each head of a multi-head model can pan", "sk.cells.push({ pan, tilt: t, lens })" in mo and "sk.ownPan" in mo and "c.pan.rotation.y" in sj and "sk.ownPan ? 0 : pan" in sj, "")


@suite("Real 3D bodies from GDTF Share (the profile stays)")
def test_real_bodies() -> None:
    """The makers' 3D bodies from GDTF Share, for the 3D only: the same
    model by the same maker (spelled the Share's way), kept only when its
    file has a 3D model, and the light's own profile left alone."""
    print("Real 3D bodies from GDTF Share (the profile stays)")
    import json as _json

    from app.lights import gdtfshare as gs

    def gdtf(models: bool) -> bytes:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("description.xml", "<GDTF/>")
            if models:
                z.writestr("models/3ds/Body.3ds", b"3ds\x00" + b"\x00" * 32)
        return buf.getvalue()
    files = {21: gdtf(True), 22: gdtf(False)}
    catalogue = _json.dumps({"result": True, "list": [
        {"rid": 20, "fixture": "Sharpy Plus Wash", "manufacturer": "Clay Paky", "revision": "r1", "modes": []},
        {"rid": 21, "fixture": "Sharpy Plus", "manufacturer": "Clay Paky", "revision": "r1", "modes": []},
        {"rid": 22, "fixture": "Rogue R2 Wash", "manufacturer": "Chauvet Professional", "revision": "r1", "modes": []},
    ]}).encode("utf-8")

    def transport(method, url, *, body=None, headers=None, timeout=20.0):
        if "login.php" in url:
            return _share_login_ok()
        if "getList.php" in url:
            return (200, {"content-type": "application/json"}, catalogue)
        rid = int(url.rsplit("=", 1)[-1])
        return (200, {"content-type": "application/octet-stream"}, files[rid])
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        c = gs.GdtfShare(db, tmp / "cache", user="me", password="pw", transport=transport)
        before = fixtures.model_sources(db, "Claypaky", "Sharpy Plus", loose=True)
        r = c.fetch_body("Claypaky", "Sharpy Plus")
        check("the same model by the same maker, spelled the Share's way (not 'Sharpy Plus Wash')",
              r.get("ok") and r.get("file") == "body-rev21.gdtf", str(r))
        check("its file is kept for the 3D", c.body_file("Claypaky", "Sharpy Plus") == "body-rev21.gdtf"
              and (tmp / "cache" / "body-rev21.gdtf").is_file(), "")
        check("the light's own profile is left alone (nothing installed or replaced)",
              fixtures.model_sources(db, "Claypaky", "Sharpy Plus", loose=True) == before, "")
        r = c.fetch_body("Chauvet", "Rogue R2 Wash")
        check("a Share file with no 3D model is not used", not r.get("ok") and "no 3D model" in r.get("reason", "")
              and c.body_file("Chauvet", "Rogue R2 Wash") is None, str(r))
        r = c.fetch_body("Acme", "Nothing 9000")
        check("a light that isn't on the Share says so", not r.get("ok") and "not on GDTF Share" in r.get("reason", ""), str(r))
        anon = gs.GdtfShare(db, tmp / "cache2", transport=transport)
        try:
            anon.fetch_body("Claypaky", "Sharpy Plus")
            refused = False
        except gs.GdtfShareError as exc:
            refused = exc.code == "no_session"
        check("signed out: it asks for a sign-in, it doesn't half-work", refused, "")
    mj = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    check("the 3D model list uses a fetched body when the profile has none",
          'bodies.body_file(x.get("manufacturer") or "", x.get("model") or "")' in mj and '"/api/gdtf/bodies"' in mj, "")
    check("Show ▾ -> Standard models… / The makers' 3D and gobos… fetches them and reloads the models",
          "Standard models (" in sp and "The makers' 3D and gobos…" in sp and 'post("/api/gdtf/bodies"' in sp and 'modelSig = "";' in sp, "")


@suite("Every model, every range: the 3D shows what the file says")
def test_lookcheck() -> None:
    """Every range of every channel of the test rig's lights: the 3D shows
    what the fixture file's words say (tests/checks/lookcheck.py, no misses), and
    a QLC+ strobe range is known by its tag even when misspelled."""
    print("Every model, every range: the 3D shows what the file says")

    from app.lights import fixlib
    from tests.checks import lookcheck
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = lookcheck.main([])
    text = out.getvalue()
    check("no range of the test rig's lights is MISSED in the 3D", code == 0 and "    MISSED" not in text,
          "\n".join(x for x in text.splitlines() if "MISSED" in x)[:600])
    check("the check really ran over the rig", "Sharpy Plus" in text and "MAC Aura" in text, text[-200:])
    sharpy = fixlib.load("qlc", "Clay_Paky/Clay-Paky-Sharpy-Plus.qxf")[0]
    rng = next(d for d in sharpy["modes"][0]["detail"] if d.get("role") == "strobe").get("strobe_ranges") or []
    check("a Sharpy's 'Stobe (slow to fast)' and 'Pulsation' are strobe ranges (it strobes in 3D too)",
          [4, 103] in rng and [108, 207] in rng, str(rng))


@suite("scanners, derbies and more get their own 3D model")
def test_more_models() -> None:
    """Lights that used to fall back to the generic model: mirror
    scanners and flower / derby effects have models of their own, and
    lasers, hazers and studio lights are recognised by name."""
    print("more 3D models")
    from app.lights import fixture_kind as fk

    def kind(man, model, roles):
        return fk.describe({"manufacturer": man, "model": model, "map": roles})["type"]
    check("a mirror scanner", kind("Chauvet", "Intimidator Scan LED 300", ["pan", "tilt", "gobo", "shutter"]) == "scanner", "")
    check("a derby / flower effect", kind("American DJ", "Quad Gem DMX", ["red", "green", "blue", "white", "raw"]) == "effect", "")
    check("a laser by name", kind("Laserworld", "EL-400RGB MK2", ["raw", "raw", "raw"]) == "laser", "")
    check("a hazer by name", kind("American DJ", "Entour Faze", ["raw", "raw"]) == "atmos", "")
    check("a studio COB light", kind("Aputure", "LS 600D Pro", ["dimmer", "raw"]) == "fresnel", "")
    check("a moving head called Acrobat is still a moving head",
          kind("Showtec", "Acrobat", ["pan", "tilt", "gobo", "dimmer"]) == "moving_spot", "")
    check("a scanning laser is a laser", kind("Shehds", "Constellaser 12W Scan Laser", ["raw"]) != "scanner", "")
    js = (ROOT / "web" / "js" / "stage" / "models.js").read_text(encoding="utf-8")
    block = js[js.index("const BUILDERS = {"):]
    block = block[:block.index("};")]
    keys = set(re.findall(r"^\s+([a-z_0-9]+)(?::|,)", block, re.M))
    missing = sorted(set(fk.TYPES) - keys)
    check("every light type has a 3D builder", not missing, str(missing))
    st = stage_js()
    check("a derby turns while it is lit", "sk.spin" in st, "")


@suite("The stand-in lights in the 3D")
def test_stand_in_lights() -> None:
    """The stand-in lights: every kind builds, its lens is the first thing you
    see from the front (a blinder's bulbs and a boxy head's lens used to sit
    inside their own housings), the desk aims from where the 3D has the tilt
    axis, and the most used lights each have their own shape."""
    from app.lights import fixture_kind
    models = (ROOT / "web" / "js" / "stage" / "models.js").as_uri()
    kinds = sorted(fixture_kind.TYPES)
    looks = {"par": ["Slim Par 64", "COB PAR 100", "Outdoor PAR IP65", "Battery Uplight", "LED PAR 18x10W"],
             "moving_wash": ["Aura", "Spiider", "MagicPanel", "Wash 7x40W", "Magic Dot"],
             "blinder": ["Blinder 1 lite", "Blinder 2 lite", "Molefay 8 lite", "Blinder"],
             "strobe": ["JDC1", "Atomic 3000"], "atmos": ["Hazer", "Fogger 1500", "Geyser"],
             "bar": ["Pixel Bar", "Wash Bar"], "tube": ["Titan Tube"]}
    got = _node_three(
        "const T=await import('three');"
        f"const{{buildFixture}}=await import({json.dumps(models)});"
        f"const kinds={json.dumps(kinds)},looks={json.dumps(looks)};"
        "const style={body:'#1b1c1f',accent:'#9aa4b2',finish:'satin'};"
        "const make=(type,f,cells=1)=>{const sk=buildFixture({type,style,cells},f);sk.root.updateMatrixWorld(true);return sk};"
        "const ray=new T.Raycaster();"
        # looking at the light from the front, straight at each lens: is it the first thing hit?
        "const seen=(sk)=>{const L=[];sk.root.traverse(o=>{if(!o.isMesh)return;const lens=sk.lenses.includes(o.material);if(!lens&&o!==sk.pixels)return;"
        "const n=o.isInstancedMesh?o.count:1;const m=new T.Matrix4(),v=new T.Vector3();"
        "for(let i=0;i<n;i++){v.set(0,0,0);if(o.isInstancedMesh){o.getMatrixAt(i,m);v.applyMatrix4(m)}v.applyMatrix4(o.matrixWorld);L.push([o,v.clone()])}});"
        "let ok=0;for(const [o,v] of L){const d=sk.emitters[0].dir;ray.set(v.clone().addScaledVector(d,2),d.clone().negate());"
        "const h=ray.intersectObject(sk.root,true).find(x=>x.object.visible&&!(x.object.parent&&!x.object.parent.visible));"
        "if(h&&(sk.lenses.includes(h.object.material)||h.object===sk.pixels))ok++}return [ok,L.length]};"
        "const out={};for(const k of kinds)for(const f of ['','Test A 200','Test B 350','Test C','Test D 9']){try{const sk=make(k,f,k==='matrix'||k==='bar'?12:1);"
        "const s=new T.Box3().setFromObject(sk.root).getSize(new T.Vector3());"
        "(out[k]=out[k]||[]).push({seen:sk.emitters.length?seen(sk):null,size:Math.max(s.x,s.y,s.z),noz:!!sk.nozzle,axis:sk.pan.position.y+sk.tilt.position.y,flips:sk.flips.length})}"
        "catch(e){(out[k]=out[k]||[]).push({err:String(e)})}}"
        "const tris=(sk)=>{let v=0;sk.root.traverse(o=>{if(o.isMesh)v+=(o.geometry.index?o.geometry.index.count:o.geometry.attributes.position.count)*(o.isInstancedMesh?o.count:1)});return v};"
        "const shapes={};for(const[k,fs]of Object.entries(looks))shapes[k]=fs.map(f=>tris(make(k,f)));"
        # twenty of the same light share their shapes, and a hung one gets its clamps
        "const a=make('moving_spot','Same'),b=make('moving_spot','Same');const g=x=>{const r=[];x.root.traverse(o=>{if(o.isMesh&&o.userData.wireFrom)r.push(o.geometry.uuid)});return r.join()};"
        "a.setHung(true);const hung=[a.clamps.visible,b.clamps.visible,+a.flips[0].rotation.z.toFixed(2),+b.flips[0].rotation.z.toFixed(2)];"
        "console.log(JSON.stringify({out,shapes,same:g(a)===g(b)&&g(a).length>30,hung,plain:make('moving_spot','').root.children.length}))")
    if got.get("_skip"):
        print("   (no Node.js here: the stand-in lights are not built)")
        return
    out = got.get("out") or {}
    bad = [k for k in kinds if any(r.get("err") for r in out.get(k, [{"err": "?"}]))]
    check("every kind of light has a stand-in that builds", not bad, str(bad) + str(got.get("_error", ""))[:300])
    dark = {k: [r.get("seen") for r in rows] for k, rows in out.items() if k != "scanner"
            for r in rows if r.get("seen") and r["seen"][0] < max(1, r["seen"][1] * 0.6)}
    check("from the front, every stand-in shows its lens (none buried in its own housing)", not dark, str(dark)[:300])
    check("a stand-in is the size of a light, not a wall", all(0.1 < r["size"] < 2.4 for rows in out.values() for r in rows if "size" in r), "")
    from app.lights import fixture_kind
    pivots = {k: (round(out[k][0]["axis"], 3), v) for k, v in fixture_kind._PIVOT.items() if k in out}
    check("the desk aims from where the 3D has the tilt axis", all(abs(a - v) < 0.012 for a, v in pivots.values()), str(pivots))
    check("fog, haze and effects have a nozzle to leave from",
          all(r.get("noz") for k in ("atmos", "confetti", "co2", "flame", "spark", "sfx") for r in out.get(k, [])), "")
    same = {k: v for k, v in (got.get("shapes") or {}).items() if len(set(v)) != len(v)}
    check("the most used lights each have their own shape (slim, one-lens, weatherproof, battery PARs; 1, 2, 4, 8 blinders...)",
          bool(got.get("shapes")) and not same, str(same))
    check("lights of the same model share one set of shapes", got.get("same") is True, "")
    check("a hung light shows its clamps and its screen turns the right way up; a standing one doesn't",
          got.get("hung") == [True, False, 3.14, 0], str(got.get("hung")))


@suite("Placeholder 3D variety")
def test_placeholder_variety() -> None:
    """Lights with no maker's 3D are drawn from their kind; profiles,
    strobes, bars and panels now differ per model too (size, length, body,
    cells, fins, handles) - and the same model always looks the same."""
    print("Placeholder 3D: profiles, strobes, bars and panels differ per model")
    node = shutil.which("node")
    if not node:
        print("   (no Node.js here: the models are not built)")
        return
    vend = (ROOT / "web" / "vendor" / "three").as_uri() + "/"
    models = (ROOT / "web" / "js" / "stage" / "models.js").as_uri()
    hook = ("export async function resolve(s,c,n){"
            f"if(s==='three')return{{url:'{vend}three.module.js',shortCircuit:true}};"
            f"if(s.startsWith('three/addons/'))return{{url:'{vend}addons/'+s.slice(13),shortCircuit:true}};"
            "return n(s,c)}")
    js = ("import{register}from'node:module';"
          f"register('data:text/javascript,'+encodeURIComponent({json.dumps(hook)}));"
          "const T=await import('three');"
          f"const{{buildFixture}}=await import({json.dumps(models)});"
          "const sig=(t,f)=>{const sk=buildFixture({type:t,style:{body:'#222',accent:'#999',finish:'matte'},cells:t==='bar'?12:1},f);"
          "const s=new T.Box3().setFromObject(sk.root).getSize(new T.Vector3());let v=0;"
          "sk.root.traverse(o=>{if(o.isMesh)v+=o.geometry.attributes.position.count*(o.isInstancedMesh?o.count:1)});"
          "return [s.x.toFixed(3),s.y.toFixed(3),s.z.toFixed(3),v,sk.emitters.length].join('/')};"
          "const rows={profile:['ETC Source Four 26','Chauvet Ovation E-910FC','Robe ParFect','Martin ELP CL'],"
          "strobe:['Martin Atomic 3000','Chauvet Shocker','ADJ Freq 16','Showtec Sunstrip'],"
          "bar:['Chauvet COLORband PiX','ADJ Mega Bar','Elation Sixbar 1000','Showtec Pixel Bar 12'],"
          "wash_panel:['Chauvet COLORado Panel Q40','ADJ Flat Par','Elation SixPar 200','Robe Tetra']};"
          "const out={};for(const[t,fs]of Object.entries(rows)){out[t]={sigs:fs.map(f=>sig(t,f)),again:sig(t,fs[0])}}"
          "console.log(JSON.stringify(out))")
    r = subprocess.run([node, "--input-type=module", "-e", js], capture_output=True, text=True, timeout=60)
    try:
        out = json.loads(r.stdout)
    except ValueError:
        check("the placeholder models build under Node", False, (r.stderr or r.stdout)[-400:])
        return
    for kind, name in (("profile", "profiles"), ("strobe", "strobes"), ("bar", "bars"), ("wash_panel", "panels")):
        sigs = out[kind]["sigs"]
        check(f"four {name}: four different placeholders, each with its beam(s)",
              len(set(sigs)) == 4 and all(int(s.split("/")[-1]) >= 1 for s in sigs), sigs)
        check(f"... and the same {name[:-1]} always looks the same", out[kind]["again"] == sigs[0], "")


@suite("A GDTF's own 3D, and placeholders that say so")
def test_gdtf_own_3d_and_placeholders() -> None:
    """A .gdtf imported from fixtures_inbox/ showed the drawn stand-in, not
    its own 3D: the 3D only looked in the GDTF Share folder.  And a drawn
    stand-in now says so (stage tag, a chip, the fixture list, the Add
    preview), and differs from model to model."""
    print("A GDTF's own 3D, and placeholders that say so")
    import tempfile as _tf
    from app.lights import gdtf_geom
    from app import main as main_mod
    inbox, cache = Path(_tf.mkdtemp()), Path(_tf.mkdtemp())
    (inbox / "sub").mkdir()
    (inbox / "sub" / "Acme@Mover.gdtf").write_bytes(b"PK-not-really-a-zip")
    old = (config.INBOX, config.GDTF_SHARE_CACHE)
    config.INBOX, config.GDTF_SHARE_CACHE = inbox, cache / "share"
    try:
        check("a light imported from fixtures_inbox/ finds its .gdtf for the 3D (copied over once)",
              main_mod.gdtf_at_hand("Acme@Mover.gdtf") and (cache / "share" / "Acme@Mover.gdtf").is_file())
        check("...a second ask uses the copy", main_mod.gdtf_at_hand("Acme@Mover.gdtf"))
        check("...a light with no .gdtf anywhere: no (the placeholder)", not main_mod.gdtf_at_hand("Nope@Missing.gdtf")
              and not main_mod.gdtf_at_hand("built-in") and not main_mod.gdtf_at_hand(""))
        check("...only the file's own name is used (a path can't reach outside)",
              main_mod.gdtf_at_hand("../../elsewhere/Acme@Mover.gdtf") and not main_mod.gdtf_at_hand("../../etc/passwd.gdtf"))
    finally:
        config.INBOX, config.GDTF_SHARE_CACHE = old
        gdtf_geom.clear_manifest_cache()
    src = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    check("the Add preview and the stage both look the file up this way", src.count("gdtf_at_hand(src)") == 2)
    r3 = (ROOT / "web" / "app" / "lights" / "real3d.js").read_text(encoding="utf-8")
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    fx = (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8")
    dj = dialogs_js()
    sj = stage_js()
    check("one answer for which lights are drawn, shared by the 3D and the list", "state.drawn3d" in r3 and "modelDefs(" in sp and "isDrawn(" in fx)
    check("the stage says 'standard model' on the light's tag, and Show ▾ counts them (it fetches the makers' 3D)",
          "standard model" in sj and "setDrawn(" in sj and "Standard models (" in sp
          and "realBodies()" in sp)
    check("the fixture list marks a drawn light's icon, and the Add preview says when it is a stand-in",
          'classList.add("drawn")' in fx and "A stand-in: no 3D model came with this light" in dj)
    mj = (ROOT / "web" / "js" / "stage" / "models.js").read_text(encoding="utf-8")
    check("placeholders differ per model (shape, ribs, base, size from the name), the same model always the same",
          "export function variantOf" in mj and "v: variantOf(family)" in mj and '"square"' in mj and '"tapered"' in mj)


@suite("3D: pan and tilt turn the parts the channels name")
def test_gdtf_pan_tilt_parts() -> None:
    """A light that only tilted in 3D (asked 2026-10-08): its GDTF listed a
    handle and a display before the yoke, and pan / tilt were taken by the
    ORDER of the parts.  The DMX channels name the part they drive; that
    is used first, the order only when a file names none."""
    print("3D: pan and tilt turn the parts the file's channels name")
    from app.lights import gdtf_geom as g
    xml = b'''<GDTF><FixtureType Name="X" Manufacturer="LTS"><Geometries><Geometry Name="Base" Model="Base">
<Geometry Name="Handle" Model="Handle"/><Geometry Name="Display" Model="D"/>
<Axis Name="Yoke" Model="Yoke"><Axis Name="Head" Model="Head"><Beam Name="Beam"/></Axis></Axis></Geometry></Geometries>
<DMXModes><DMXMode Name="M" Geometry="Base"><DMXChannels>
<DMXChannel Geometry="Head" Offset="3"><LogicalChannel Attribute="Tilt"/></DMXChannel>
<DMXChannel Geometry="Yoke" Offset="1"><LogicalChannel Attribute="Pan"/></DMXChannel>
</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>'''
    geo = g.parse_geometry(xml)
    k = g.resolve_kinematics(geo, True, True)
    check("pan turns the yoke, tilt the head (not the handle and the display)",
          fakes.node_at(geo, k["pan"])["name"] == "Yoke" and fakes.node_at(geo, k["tilt"])["name"] == "Head" and k.get("by") == "channels", str(k))
    k = g.resolve_kinematics(geo, False, True)
    check("a light with tilt only: just the head", k["pan"] is None and fakes.node_at(geo, k["tilt"])["name"] == "Head", str(k))
    geo["moves"] = {}
    k = g.resolve_kinematics(geo, True, True)
    check("a file whose channels name no part: the order of the parts, as before", k["pan"] and "by" not in k, str(k))


@suite("Gobo pictures from the fixture files in the 3D")
def test_gobo_pictures() -> None:
    """The 3D shows each light's real gobos: the fixture file names the
    pictures (QLC+ Res1, OFL wheel slot resource), gobos.zip holds them,
    the snapshot carries [from, to, picture] and the desk serves them."""
    print("gobo pictures")
    import urllib.error
    import urllib.request
    from app.engine import core as eng
    from app.lights import fixlib
    from app import main as main_mod
    q = fixlib.gobo_slots("qlc:Chauvet/Chauvet-Intimidator-Spot-100-IRC.qxf", "6 Channel")
    check("a QLC+ file's gobo wheel names its pictures", len(q) == 7 and q[0] == [8, 15, "qlc:Chauvet/gobo00045.svg"], str(q[:2]))
    o = fixlib.gobo_slots("ofl:chauvet-dj/intimidator-spot-160.json")
    check("...and an OFL file's", o and o[0][2] == "ofl:10-circles", str(o[:2]))
    check("open and spin ranges are not pictures", all("open" not in r[2].lower() for r in q + o), "")
    pic = fixlib.gobo_picture(q[0][2])
    check("gobos.zip has the picture", pic is not None and pic[1] == "image/svg+xml" and pic[0].startswith(b"<svg"), "")
    check("...an OFL one by its name", (fixlib.gobo_picture("ofl:10-circles") or (b"", ""))[1] == "image/svg+xml", "")
    check("...and nothing outside it", fixlib.gobo_picture("qlc:../../etc/passwd") is None
          and fixlib.gobo_picture("qlc:/etc/passwd") is None and fixlib.gobo_picture("x:y") is None, "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        k = "Chauvet/Chauvet-Intimidator-Spot-100-IRC.qxf"
        fixtures.store_parsed(db, fixlib.load("qlc", k), "qlc:" + k)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 100 IRC", qty=1)
            e.act("add_heads", query="Moving Head", qty=1)
            rows = {h["head_no"]: h.get("gobos") for h in e.snapshot()["patch"]}
            check("the snapshot carries a light's gobo pictures", rows[1] and rows[1][0][2] == "qlc:Chauvet/gobo00045.svg", str(rows[1]))
            check("...and none for a light whose file names none", rows[2] is None, str(rows[2]))
        finally:
            e.shutdown()
    srv = main_mod.ThreadingHTTPServer(("127.0.0.1", 0), main_mod.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}/api/console/gobo?ref="
    try:
        with urllib.request.urlopen(base + "qlc:Chauvet/gobo00045.svg", timeout=15) as r:
            csp = r.headers.get_all("Content-Security-Policy") or []
            check("the desk serves it as a picture that runs nothing", r.status == 200
                  and any("sandbox" in c and "default-src 'none'" in c for c in csp), str(csp))
        try:
            urllib.request.urlopen(base + "qlc:../../app/main.py", timeout=15)
            code = 200
        except urllib.error.HTTPError as ex:
            code = ex.code
        check("...and 404s anything else", code == 404, str(code))
    finally:
        srv.shutdown()
        srv.server_close()
    mj = (ROOT / "web" / "js" / "stage" / "materials.js").read_text(encoding="utf-8")
    sj = stage_js()
    check("the 3D draws the pictures into an atlas the floor shader samples",
          "class GoboAtlas" in mj and "texture(LIGHTS.uGobos.value" in mj and "_goboId(inst" in sj, "")


@suite("Gobo pictures: a wheel listed twice")
def test_gobo_twin_repeated() -> None:
    """A light whose file has no gobo pictures takes them from the same
    light in the other library - also when that one lists the wheel twice
    (each gobo still, then shaking); never when the count is simply off
    (which slot is which can't be told, and a wrong gobo is worse)."""
    print("Gobo pictures from the other library: a wheel listed twice")
    from app.lights import fixlib
    fixlib._TWINS.clear()
    auro = fixlib.twin_gobos("Cameo", "Auro Spot 300", 6)
    check("Cameo Auro Spot 300: its 6 real gobos (the other library lists 12: each still, then shaking)",
          len(auro) == 6 and len(set(auro)) == 6 and all(a.startswith("qlc:") for a in auro), auro)
    viper = fixlib.twin_gobos("Martin", "MAC Viper AirFX", 5)
    check("Martin MAC Viper AirFX: its 5 (the first round of the wheel)", len(viper) == 5, viper)
    check("ADJ Inno Spot Pro: 7 slots here, 6 there - no guessing which is which",
          fixlib.twin_gobos("American DJ", "Inno Spot Pro", 7) == [], "")
    check("the pictures are in the bundle", all(fixlib.gobo_picture(p) for p in auro), "")


@suite("3D shadows from the crowd, objects and stage")
def test_shadows() -> None:
    """3D shadows: the brightest beams get a depth picture of the crowd,
    performers, objects and stage; the floor shader darkens what is behind
    them; a toggle (Crowd menu) turns it off."""
    print("3D shadows")
    st = ROOT / "web" / "js" / "stage"
    sh = (st / "shadows.js").read_text(encoding="utf-8")
    mj = (st / "materials.js").read_text(encoding="utf-8")
    vj = (st / "venue.js").read_text(encoding="utf-8")
    sj = stage_js()
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    # (what the shadows DO - 16 of them, not drawn again while nothing
    # moves, half a beam stopped by a balcony - is drawn and read
    # back by tests/checks/stagecheck.mjs; these only check the pieces are there)
    check("a depth atlas for the brightest beams, casters only, back faces",
          "SHADOW_SLOTS" in sh and "c.layers.set(CASTER_LAYER)" in sh and "THREE.BackSide" in sh
          and "DepthTexture" in sh, "")
    check("the surface shader darkens what a caster hides from a beam",
          "const shadowAt = Fn(([i, wp])" in mj and "slot.greaterThanEqual(0)" in mj
          and 'arrayOf(SHADOW_SLOTS, () => new THREE.Matrix4(), "mat4")' in mj and "SHADOW_SLOTS = 16" in mj, "")
    check("16 beams cast shadows, on any computer",
          "this.options.shadows === false ? 0 : SHADOW_SLOTS" in sj and "Math.min(SHADOW_SLOTS, slots, lights.length)" in sh, "")
    check("the crowd, performers, objects (not marks or haze areas) and the stage deck cast",
          "casts(buildCrowd(" in vj and "casts(buildPerformers(" in vj
          and 'if (o.kind !== "mark" && o.kind !== "haze") casts(g)' in vj
          and "skirt.layers.enable(CASTER_LAYER)" in vj, "")
    check("on by default, off with the toggle",
          "shadows: true" in sj and "this.shadows.off()" in sj
          and '"Shadows"' in sp and 'pref("shadows", "1")' in sp, "")


@suite("How bright a light is in the 3D: its file, an estimate, the operator's correction")
def test_light_output() -> None:
    """How bright a light is in the 3D: lumens and lens angles from its fixture file (QLC+ and OFL),
    an estimate from its wattage and kind when the file says nothing, the operator's correction per
    model (output_set - every head of it), back to the file (clear); the snapshot carries it to the 3D."""
    from app.engine import core as eng_mod
    from app.lights import fixlib
    aura = fixlib.physical("qlc:Martin/Martin-MAC-Aura.qxf")
    check("a QLC+ file's lumens and lens angles are read", aura.get("lm") == 3850 and aura.get("lens") == [11.0, 58.0], aura)
    par = fixlib.physical("ofl:eurolite/led-par-56-tcl.json")
    check("an OFL file's power and lens are read", par.get("watts") == 45 and par.get("lens") == [14.0, 14.0], par)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR", qty=2)
            p = e.snapshot()["patch"][0].get("photo") or {}
            check("every light tells the 3D its light output", p.get("lm", 0) > 0 and p.get("lm_from") in ("file", "estimate"), p)
            got = e.act("output_get", head=1)
            check("output_get says where its lumens come from", got.get("photo", {}).get("lm") == p.get("lm") and "lumens" in got.get("summary", ""), got)
            e.act("output_set", head=1, lumens=4200, beam=18)
            p2 = e.snapshot()["patch"][1]["photo"]
            check("a correction applies to every head of the model", p2.get("lm") == 4200 and p2.get("lm_from") == "yours" and p2.get("beam") == 18, p2)
            bad = e.act("output_set", head=1, lumens=5)
            check("lumens out of range are refused", not bad.get("ok", True) or "error" in bad, bad)
            e.act("output_set", head=1, clear=True)
            p3 = e.snapshot()["patch"][1]["photo"]
            check("cleared: back to the fixture file (or the estimate)", p3.get("lm") == p.get("lm") and p3.get("lm_from") == p.get("lm_from") and "beam" not in p3, p3)
        finally:
            e.shutdown()


@suite("3D toolbar: mouse modes, the views, line drawings, Pers/Orth, FPS")
def test_vis_toolbar() -> None:
    """The 3D's toolbar: 3D / Plan / Front / Side (the flat ones drawn as
    white lines on black), Select box, what it shows, then Camera, Show,
    Capture, Arrange and full screen; Blind / Live and BLACKOUT in the 3D's
    own window; the card of the light picked."""
    print("3D toolbar: the views, line drawings, Select box, the menus, the output keys, the light card")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    st = stage_js()
    pg = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    css = (ROOT / "web" / "app" / "css" / "stage.css").read_text(encoding="utf-8")
    bar = html[html.index('id="vis-bar"'):html.index('id="stage-look"')]
    check("the toolbar: 3D, Plan, Front, Side and one Select box",
          re.findall(r'data-cam="(\w+)"[^>]*>([^<]+)<', bar) == [("per", "3D"), ("top", "Plan"), ("front", "Front"), ("side", "Side")]
          and 'id="vis-box"' in bar and "data-mouse" not in html, "")
    check("...Camera, Show, Capture, Arrange and full screen, one place each",
          all(bar.count(f'id="{k}"') == 1 for k in ("vis-camera", "vis-show", "vis-capture", "arrange-btn", "fullscreen-btn"))
          and "&gt;&gt;" not in html, "")
    check("...every viewpoint is under Camera, what is drawn under Show (the frame rate too, off until asked for)",
          all(k in sp for k in ('"Fit the whole room"', '"Frame the selection"', '"DJ booth"', '"Save this view…"',
                                '"Lights only"', '"Frames per second"', 'pref("fps", "0")'))
          and re.search(r'id="vis-fps"[^>]*hidden', html) is not None, "")
    check("...BLACKOUT and Blind / Live in the 3D's own window, where a menu or a dialog can't cover them",
          'id="vis-bo"' in bar and 'id="vis-out"' in bar
          and '"vis-bo"' in (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8").replace("#vis-bo", "vis-bo")
          and '#vis-out' in (ROOT / "web" / "app" / "shell" / "topbar.js").read_text(encoding="utf-8"), "")
    check("...House, Haze and Exposure only with the shaded 3D (a plan has no use for them)",
          'id="stage-look"' in html and "dataset.cam" in sp and "#stage-look" in css, "")
    lc = (ROOT / "web" / "app" / "view3d" / "lightcard.js").read_text(encoding="utf-8")
    check("the card of the light picked: its name, address and level, Full, Out, Locate",
          'id="light-card"' in html and all(k in lc for k in ('"Full"', '"Out"', '"Locate"')), "")
    check("the stage: flat cameras framing the room, line drawings, a box to select, a head of a light under the pointer",
          all(k in st for k in ("OrthographicCamera", "setProjection(kind)", "fitRoom(", "_setWire(", "wireUp(",
                                "setBoxSelect(", "cellAt(", "this.fps", "onElement", "isOrthographicCamera")), "")
    check("the toolbar is wired: views, box, fit; a head picked in 3D reaches the programmer",
          all(k in sp for k in ("stage.setProjection(", "stage.setBoxSelect(", "stage.fitRoom()", 'BroadcastChannel("haze.cells")'))
          and 'BroadcastChannel("haze.cells")' in pg and "state.pendingCells" in pg, "")
    # the line drawing itself, run for real: a box becomes its 12 edges and back
    wire = (ROOT / "web" / "js" / "stage" / "wire.js").as_uri()
    got = _node_three(
        "const T=await import('three');"
        f"const W=await import({json.dumps(wire)});"
        "const g=new T.Group();const mat=new T.MeshStandardMaterial();"
        "const box=new T.Mesh(new T.BoxGeometry(1,2,3),mat);g.add(box);"
        "const hull=new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshBasicMaterial({visible:false}));g.add(hull);"
        "W.wireUp(g,true);const lines=box.children.find(c=>c.isLineSegments);"
        "const on={swapped:box.material!==mat,edges:lines?lines.geometry.attributes.position.count/2:0,"
        "hidesBehind:box.material.visible!==false&&box.material.depthWrite!==false&&(box.material.colorWrite===false||box.material.isMeshBasicMaterial),hull:hull.children.length};"
        "W.wireUp(g,true);const twice=box.children.filter(c=>c.isLineSegments).length;"
        "W.wireTint(g,W.WIRE_SEL);const tint=lines.material===W.WIRE_SEL;"
        "W.wireUp(g,false);"
        "console.log(JSON.stringify({...on,twice,tint,back:box.material===mat,hidden:!lines.visible}))")
    if got.get("_skip"):
        print("   (no Node.js here: the line drawing is not run)")
    else:
        check("a line drawing: a box's surface hides what is behind it and its 12 edges are drawn",
              got.get("swapped") and got.get("edges") == 12 and got.get("hidesBehind") and got.get("hull") == 0, str(got))
        check("...drawn once however often it is asked, a selected light's lines in the accent, and back to solid",
              got.get("twice") == 1 and got.get("tint") and got.get("back") and got.get("hidden"), str(got))


@suite("3D source: output, programmer only, next GO - the DMX untouched")
def test_vis_source() -> None:
    """What the 3D draws (the toolbar's Output / Programmer only / Next
    GO): the 3D's feed follows it, the DMX never does."""
    print("3D source: output, programmer only, next GO - the DMX untouched")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "a.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2, universe=1, address=1)
            e.act("select_heads", heads=[1, 2])
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ff0000")
            e.act("record_cue", playback=1)                   # cue 1: red
            e.act("set_colour", hex="#0000ff")
            e.act("record_cue", playback=1)                   # cue 2: blue
            e.act("clear_programmer")
            e.act("cue_go", playback=1)                       # live: cue 1, red
            e.act("select_heads", heads=[2])
            e.act("set_colour", hex="#00ff00")                # the programmer: head 2 green
            e.act("set_intensity", level=100)

            def feed():
                return {r["n"]: r for r in e.look_rows()}

            def wire():
                return bytes(e.build_frames(time.monotonic())[1][:8])

            out_feed, out_wire = feed(), wire()
            check("Output: the 3D shows what the lights do (head 1 red from the cue, head 2 green from the programmer)",
                  out_feed[1]["hex"].lower() == "#ff0000" and out_feed[2]["hex"].lower() == "#00ff00", str(out_feed))
            r = e.act("vis_source", source="programmer")
            pf = feed()
            check("Programmer only: head 1 (only in the cue) is dark, head 2 shows the programmer's green",
                  r["ok"] and 1 not in pf and pf[2]["hex"].lower() == "#00ff00", str(pf))
            check("...and the DMX is exactly as it was", wire() == out_wire, f"{out_wire.hex()} -> {wire().hex()}")
            check("...the lamps that follow the desk still get the output", e._looks()[0]["hex"].lower() == "#ff0000", "")
            r = e.act("vis_source", source="next")
            nf = feed()
            check("Next GO: the 3D shows cue 2 (blue) on head 1, the programmer still on top of head 2",
                  r["ok"] and nf[1]["hex"].lower() == "#0000ff" and nf[2]["hex"].lower() == "#00ff00"
                  and "cue list 1" in r["summary"] and "cue 2" in r["summary"], str(nf) + r.get("summary", ""))
            check("...the DMX still the output", wire() == out_wire, "")
            e.act("cue_go", playback=1)                       # now on cue 2: next GO is the top again? no loop: stays on 2
            check("after GO the preview moves on with it", feed()[1]["hex"].lower() == "#0000ff", "")
            e.act("playback_level", playback=1, level=0)
            check("a fader down still previews its next cue (at full)", feed()[1]["hex"].lower() == "#0000ff", "")
            r = e.act("vis_source", source="next", playback=999)
            check("a playback that isn't there is refused", not r["ok"], str(r))
            r = e.act("vis_source", source="sideways")
            check("an unknown source is refused, in plain words", not r["ok"] and "output" in (r.get("error") or ""), str(r))
            before = e._undo_public() if hasattr(e, "_undo_public") else None
            e.act("vis_source", source="output")
            check("back to Output; not an undo step; in the snapshot for every window",
                  e.vis_source["source"] == "output" and (e._undo_public() == before if before is not None else True)
                  and e.snapshot()["vis_source"]["source"] == "output", "")
        finally:
            e.shutdown()
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    check("the toolbar's source list: Output / Programmer only / Next GO",
          all(k in html for k in ('id="vis-source"', '"output">Output<', '"programmer">Programmer only<', '"next">Next GO<'))
          and 'run("vis_source"' in sp, "")


@suite("The plans: line drawings that slide and zoom")
def test_plan_lines() -> None:
    """The plans (Plan, Front, Side) are flat line drawings: they slide and
    zoom, only the 3D is shaded and turns with the mouse."""
    print("The plans: line drawings that slide and zoom")
    st = stage_js()
    check("every plan is drawn as lines; the 3D alone is shaded",
          'this._setWire(kind !== "per")' in st, "")
    check("only the 3D turns with the mouse; there is no other kind of view",
          'this.controls.enableRotate = kind === "per"' in st and '"free"' not in st, "")


@suite("Programming straight from the 3D")
def test_program_in_3d() -> None:
    """Programming straight from the 3D: each light aimed at a spot of its
    own (the rings), a colour on one light whatever is selected; and what
    most desks never have stays off the screen until it is there."""
    print("Programming straight from the 3D; Hue, NDI, timecode and lasers only when they are there")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        db = Path(td) / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=Path(td) / "s")
        try:
            e.act("add_heads", query="Moving Head Spot", qty=3)
            e.act("add_heads", query="LED PAR", qty=1)
            mv = [x["head_no"] for x in e.patch if "pan" in x["map"]]
            par = next(x["head_no"] for x in e.patch if "pan" not in x["map"])
            e.act("select_heads", heads=mv[:2])
            r = e.act("aim_at", points={str(mv[0]): [-2, 0, 5], str(mv[1]): [2, 0, 6]})
            one = e.programmer[mv[0]].get("pan"), e.programmer[mv[0]].get("tilt")
            check("each light goes to a spot of its own, the others stay", r["ok"] and r["heads"] == mv[:2] and mv[2] not in e.programmer, str(r))
            e.act("aim_at", x=-2, y=0, z=5, heads=[mv[0]])
            check("...the same place an aim at that one spot gives", (e.programmer[mv[0]].get("pan"), e.programmer[mv[0]].get("tilt")) == one, "")
            before = {n: dict(v) for n, v in e.programmer.items()}
            bad = [e.act("aim_at", points=p) for p in ({str(mv[0]): [1, 2]}, {str(mv[0]): [1, float("nan"), 2]}, {"999": [0, 0, 0]}, {"x": [0, 0, 0]}, {str(par): [0, 0, 3]})]
            check("...a wrong list moves nothing and says why", not any(b["ok"] for b in bad) and all(b["error"] for b in bad)
                  and {n: dict(v) for n, v in e.programmer.items()} == before, str([b.get("error") for b in bad]))
            e.act("set_intensity", level=100)                  # (something else in between: a drag of its own)
            before = {n: dict(v) for n, v in e.programmer.items()}
            e.act("aim_at", points={str(mv[0]): [0, 0, 5], str(mv[1]): [1, 0, 5]})
            e.act("aim_at", points={str(mv[0]): [1, 0, 5], str(mv[1]): [2, 0, 5]})
            e.act("undo")
            check("...a drag is one Undo", {n: dict(v) for n, v in e.programmer.items()} == before, str(e.programmer))
            r = e.act("set_colour", hex="#00ff00", heads=[par])
            check("a colour dropped on a light: that one alone, the selection as it was", r["ok"] and e.programmer[par].get("green") == 255
                  and "green" not in e.programmer.get(mv[0], {}) and set(e.selected) == set(mv[:2]), str(r))
            check("...on a light that isn't there: an error", not e.act("set_colour", hex="#00ff00", heads=[99])["ok"], "")
        finally:
            e.shutdown()
    web = ROOT / "web" / "app"
    st = (ROOT / "web" / "js" / "stage" / "stage.js").read_text(encoding="utf-8")
    lc = (web / "view3d" / "lightcard.js").read_text(encoding="utf-8")
    sp = (web / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    check("a ring where each selected light's beam lands, lit or not; never in a photo, a film or a recording",
          all(k in st for k in ("_drawAim()", "landing(inst)", "this.filming || this.recording", "this._aimLines.visible = false")) and "onAim: (points, final)" in sp, "")
    check("the light card: level, colour (tapped or dropped on a light), aim, Save",
          all(k in lc for k in ("lc-fader", "colourKey(", "stage.headAt(", '"Aim at ▾"', '"To one spot"', '"Save ▾"')), "")
    check("one line for the crowd in Show", sp.count('show("The crowd"') == 1 and sp.count("crowdItems(") >= 2, "")
    ex = (web / "shell" / "extras.js").read_text(encoding="utf-8")
    su = (web / "shell" / "setuppages.js").read_text(encoding="utf-8")
    check("Hue, NDI and timecode stand in Connect once they are there or asked for", all(k in ex for k in ("hue:", "video:", "timecode:"))
          and su.count("extra: true") == 3 and '"Something else… ▾"' in su, "")
    check("...and nowhere else before: the screens' content, the pixel panel, the timeline's menu",
          all('hasExtra("' in app_js(f).read_text(encoding="utf-8") for f in ("venuepanel.js", "pixpanel.js", "timeline.js")), "")
    check("a laser's button needs a laser in the rig (or is one already)", (web / "buttons" / "quickbuttons.js").read_text(encoding="utf-8").count("hasLaser()") >= 2, "")


@suite("The rig as a picture")
def test_rig_picture() -> None:
    """The live picture (rigpic.js): every light in its place, and its beam
    the way the desk says it points."""
    print("The rig as a picture: places and beams agree with the desk")
    with tempfile.TemporaryDirectory() as td:
        e = _rig(Path(td))
        try:
            snap = e.snapshot()
            movers = [h for h in e.patch if "pan" in h["map"]]
            cases = []
            for h in movers:
                for hang in ("hung", "standing", "side_left"):
                    m = {**copy.deepcopy(h), "hang": hang, "stance": hang}
                    a = e._aim_span(m)
                    for p, t in ((0.2, 0.7), (0.5, 0.5), (0.9, 0.3)):
                        want = e._beam_ray(m, a[0] + (a[1] - a[0]) * p, a[2] + (a[3] - a[2]) * t)[1]
                        pub = next(x for x in snap["patch"] if x["head_no"] == h["head_no"])
                        cases.append({"hd": {**pub, "hang": hang, "stance": hang, "yaw": math.degrees(math.radians(e._head_yaw(m)))},
                                      "pan": p, "tilt": t, "span": list(a), "want": list(want)})
            src = (ROOT / "web" / "app" / "rig" / "rigpic.js").as_uri()
            got = _node_three(
                f"const m=await import('{src}');const C={json.dumps(cases)};const P={json.dumps(snap['patch'])};"
                "const d=C.map(c=>{const a=m.aimOf(c.hd,c.pan,c.tilt,c.span,{front:0,height:5});return Math.hypot(...a.map((x,i)=>x-c.want[i]))});"
                f"const s=m.rigScene(P,{json.dumps(snap.get('venue') or {})},900,220);const t=m.rigScene(P,{{}},120,50,{{mini:true}});"
                "const hit=(q)=>q.heads.some((a,i)=>q.heads.some((b,j)=>j>i&&Math.abs(a.y-b.y)<a.s*0.5&&Math.abs(a.x-b.x)<a.s*0.8));"
                "console.log(JSON.stringify({worst:Math.max(...d),n:s.heads.length,inside:s.heads.concat(t.heads).every(o=>o.x>0&&o.y>0)"
                "&&s.heads.every(o=>o.x<900&&o.y<220)&&t.heads.every(o=>o.x<120&&o.y<50),over:hit(s)}))")
            if got.get("_skip"):
                check("node isn't here: skipped", True, "")
                return
            check("a moving light's beam points where the desk points it, however it hangs", got.get("worst", 9) < 0.02, str(got))
            check("every light is on the picture, big or small, none on top of another",
                  got.get("n") == len(e.patch) and got.get("inside") and not got.get("over"), str(got))
        finally:
            e.shutdown()
    app = ROOT / "web" / "app"
    peek, view = (app / "rig" / "peek.js").read_text(encoding="utf-8"), (app / "rig" / "rigview.js").read_text(encoding="utf-8")
    check("a press, a scroll or leaving the window ends a preview", all(k in peek for k in ('"pointerdown"', '"wheel"', '"pointerleave"', '"blur"')), "")
    check("the preview only asks (/api/console/peek), it never runs an action", "/api/console/peek" in peek and "run(" not in peek and "act(" not in peek, "")
    check("the live picture says that the lights don't change while it shows a preview", "the lights don't change" in view, "")
    check("cues, looks, buttons and positions carry what to show",
          all("peek:" in app_js(f).read_text(encoding="utf-8") for f in ("cuedialogs.js", "playbacks.js", "programmer.js", "palettes.js", "quickbuttons.js")), "")
    check("it can be turned off in Settings", "setPeek(" in (app / "shell" / "settings.js").read_text(encoding="utf-8"), "")


@suite("Video render: the 3D view as a video")
def test_video_render() -> None:
    """Offline programming with a video render (A10 item 7): the 3D view
    recorded as a video for the client - MP4 where the browser makes it,
    named after the show, the timeline's length when it plays the timeline."""
    print("Video render: the 3D view as a video")
    web = ROOT / "web"
    panel = (web / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    stage = stage_js()
    check("View -> Record a video", "Record a video" in panel and "openVideoDialog" in panel)
    check("the 3D holds its quality while it records (no auto-lowering)", "this.recording ||" in stage and "startRecording(" in stage)
    node = shutil.which("node")
    if not node:
        check("(node not installed: the video choices not checked)", True, "")
        return
    js = """
const V = await import(process.argv[1]);
console.log(JSON.stringify({
  mp4: V.pickFormat((m) => m.startsWith("video/mp4")).ext, webm: V.pickFormat((m) => m === "video/webm").ext,
  none: V.pickFormat(() => false), throws: V.pickFormat((m) => { if (m.includes("avc1")) throw new Error("x"); return m === "video/mp4"; }).ext,
  tl: V.plannedSeconds("timeline", 30, 161.2), live: [V.plannedSeconds("live", 2), V.plannedSeconds("live", 9999), V.plannedSeconds("live", "x")],
  name: V.fileName("shows/Club night.json", new Date(2026, 9, 8, 21, 5).getTime(), "mp4"),
  odd: V.fileName('a<>:"/\\\\|?*b', 0, "webm").includes("<"), blank: V.fileName("", 0, "mp4").startsWith("haze-"),
  clock: V.clock(125) }));
"""
    r = subprocess.run([node, "--input-type=module", "-e", js, (web / "app" / "view3d" / "videoplan.js").as_uri()],
                       capture_output=True, text=True, timeout=30)
    got = json.loads(r.stdout or "{}") if r.returncode == 0 else {}
    check("the video choices load in node", r.returncode == 0, r.stderr[-300:])
    if not got:
        return
    check("MP4 first (a client's phone plays it), WebM where MP4 can't be made, nothing when neither",
          got["mp4"] == "mp4" and got["webm"] == "webm" and got["none"] is None and got["throws"] == "mp4", str(got))
    check("playing the timeline records its whole length (+1 s)", got["tl"] == 163, str(got["tl"]))
    check("recording by hand: 5 s to 10 min", got["live"] == [5, 600, 30], str(got["live"]))
    check("the file is named after the show and the time", got["name"] == "Club night-2026-10-08-21-05.mp4", got["name"])
    check("no characters a disk refuses; no name: haze-...", not got["odd"] and got["blank"])
    check("the clock reads m:ss", got["clock"] == "2:05")


@suite("Sweep 3: untested actions, loopback, rebuilt rooms, slow 3D")
def test_sweep3_fixes() -> None:
    """Sweep 3: the actions that had no test of their own, and its fixes -
    127.0.0.1 is this computer (no false network warning), a rebuilt room
    keeps the lights on its new rigging, the 3D never lowers its quality on
    a slow computer, the Output choices aren't cut off, the groups fold."""
    print("Sweep 3: the untested actions; loopback, rebuilt rooms, slow 3D")
    from app.engine import core as eng
    from app.connect import netif
    lan = [{"name": "eth", "ip": "192.0.2.2", "mask": "255.255.255.0"}]
    check("127.0.0.1 is this computer: reachable, no 'plug into the network' warning",
          netif.check("127.0.0.1", lan)["ok"] and netif.check("127.0.0.5", lan)["ok"])
    check("...a node on another network still warns", not netif.check("2.0.0.10", lan)["ok"])
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("show_template", name="club")
            heads = [h["head_no"] for h in e.patch]
            # the actions with no test of their own
            e.act("select_heads", heads=heads[:3])
            e.act("set_intensity", level=80)
            r = e.act("clear_heads", heads=[heads[0]])
            check("clear_heads: one light released, the others keep their values",
                  r.get("ok") and heads[0] not in e.programmer and heads[1] in e.programmer, str(r))
            check("clear_heads with nothing on it says so", not e.act("clear_heads", heads=[heads[-1]]).get("ok"))
            r = e.act("record_preset", name="Test look")
            num = r.get("n") or (r.get("preset") or {}).get("n")
            check("delete_preset: gone", e.act("delete_preset", n=num).get("ok") and not any(p["n"] == num for p in e.presets), str(r))
            check("delete_preset: an unknown one is refused", not e.act("delete_preset", n=999).get("ok"))
            check("remap_heads runs", e.act("remap_heads").get("ok"))
            check("get_limits lists the heads", len(e.act("get_limits", heads=heads[:2]).get("heads") or []) == 2)
            r = e.act("venue_stage", width=6, depth=3)
            check("venue_stage: the stage's size", r.get("ok") and e.venue["stage"]["width"] == 6, str(e.venue.get("stage")))
            check("venue_stage remove", e.act("venue_stage", remove=True).get("ok") and not e.venue.get("stage"))
            check("venue_underlay with no plan uploaded says so", "upload" in (e.act("venue_underlay", x=1).get("error") or ""))
            mover = next(h for h in e.patch if "pan" in h["map"])
            check("motion_get: the axes", set(e.act("motion_get", head=mover["head_no"]).get("axes") or []) == {"pan", "tilt"})
            check("fx_status: armed or not", "sfx" in e.act("fx_status"))
            check("quick_fx_defaults: a page that has buttons isn't overwritten unasked",
                  "already has buttons" in (e.act("quick_fx_defaults", page=4).get("error") or ""))
            check("quick_fx_defaults: no effects patched, says so",
                  "no lasers or special effects" in (e.act("quick_fx_defaults", page=4, replace=True).get("error") or ""))
            from app.lights import fixlib
            fog = fixlib.search("Antari Z-1000")
            if fog:
                got = fixtures.store_parsed(db, fixlib.load(fog[0]["src"], fog[0]["key"]), f"{fog[0]['src']}:{fog[0]['key']}")
                e.act("add_heads", fixture_id=got["imported"][0]["fixture_id"], qty=1)
            r = e.act("quick_fx_defaults", page=4, replace=True)
            check("quick_fx_defaults: the effect buttons (the club has haze and a laser)",
                  r.get("ok") and any(b["page"] == 4 and b.get("kind") == "arm" for b in e.quick), str(r.get("error")))
            bpm0 = e._tempo().bpm
            check("tempo_nudge: +2 BPM", e.act("tempo_nudge", bpm=2).get("ok") and abs(e._tempo().bpm - bpm0 - 2) < 0.01)
            check("tempo_sync: now is beat 1", e.act("tempo_sync").get("ok"))
            check("media_delete: an unknown picture is refused", not e.act("media_delete", id="nope").get("ok"))
            check("rig_pieces: the library", len(e.act("rig_pieces").get("pieces") or []) > 3)
            # a rebuilt room: the lights go onto its new rigging
            e.act("clear_programmer")
            r = e.act("venue_shape", shape="L", layout=True)
            new_ids = {x["id"] for x in e.venue["rigging"]}
            on = [h for h in e.patch if (h.get("mount") or {}).get("rig") in new_ids]
            was = sum(1 for _ in heads)
            check("venue_build: the lights move onto the new trusses (not left floating)",
                  len(on) >= was - 2 and "moved onto the new rigging" in r.get("summary", ""), r.get("summary"))
            check("...one undo puts the old room and mounts back", e.act("undo").get("ok")
                  and all((h.get("mount") or {}).get("rig") not in new_ids for h in e.patch if h.get("mount")))
        finally:
            e.shutdown()
    st = stage_js()
    check("the 3D never lowers its quality by itself (a slow computer shows fewer pictures, not simpler ones)",
          "_adapt" not in st and "q.lite" not in st and "screenRatio()" in st)
    check("...and a computer slow over every picture leaves the page time between them (the desk's buttons answer)",
          "this._slow = took > 250 ? this._slow + 1 : 0;" in st and "if (t < this._restUntil) return;" in st
          and "this._slow >= 3 ? performance.now() + Math.min(took, 2000) : 0" in st)
    dialogs_js()
    css = desk_css()
    check("Output's choices have room (not cut off)", "ow-ways" in (ROOT / "web" / "app" / "connect" / "connectpanes.js").read_text(encoding="utf-8") and ".ow-ways" in css)
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    fx = (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8")
    check("no Groups strip above the fixture list (groups are its folders)", 'id="group-chips"' not in html and "#group-chips" not in fx)
    dv = (ROOT / "web" / "app" / "program" / "palettes.js").read_text(encoding="utf-8")
    gi = (ROOT / "web" / "app" / "program" / "goboicon.js").read_text(encoding="utf-8")
    pg = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("each gobo button shows its gobo (its picture, as the light throws it)", "/api/console/gobo?ref=" in gi
          and "export function goboIcon" in gi and ": goboRef(a.role, s)), goboName(s)" in pg and ".map((s) => beamTile(goboIcon(" in pg
          and "goboIcon(ref)" in dv, "")
    check("a group held in the side panel flashes (a tap still selects it)", "function holdToFlash(list)" in fx
          and '"group_flash", { group, down: true }' in fx and "holdToFlash(list);" in fx and 'closest(".grp-row")' in fx, "")


@suite("Sweep 3 adds: AI pack, MVR match, hue/sat, video sound, OSC out")
def test_sweep3_adds() -> None:
    """Sweep 3's additions: an AI pack picked in the page (streamed, checked),
    MVR lights whose GDTF isn't in the file matched from the library, lights
    that mix by hue + saturation (and white-only ones) shown in their colour,
    the timeline's music in the video, and OSC out (cues send it; GO, master,
    blackout reported; saved with the show)."""
    print("Sweep 3 adds: AI pack upload, MVR library match, hue/sat lights, video sound, OSC out")
    import json as _json
    import socket as _socket

    from app import config as cfg
    from app.engine import core as eng
    from app.lights import fixlib, mvr
    from app.ai import localai
    from app.connect import osc
    # -- an AI pack, streamed in
    saved = cfg.DATA
    with tempfile.TemporaryDirectory() as td:
        cfg.DATA = Path(td)
        try:
            blob = b"GGUF" + b"\1" * 5000
            st = localai.receive_pack(io.BytesIO(blob), len(blob), "C:\\\\USB\\\\my-pack.gguf")
            check("an AI pack picked in the page arrives whole, under its own name",
                  [m["file"] for m in st["models"]] == ["my-pack.gguf"] and (cfg.DATA / "ai" / "my-pack.gguf").read_bytes() == blob)
            for data, name, why in ((b"NOPE" + b"\0" * 20, "x.gguf", "not a model"), (blob, "x.exe", "not .gguf"),
                                    (blob[:2000], "cut.gguf", "cut short")):
                try:
                    localai.receive_pack(io.BytesIO(data), len(blob) if why == "cut short" else len(data), name)
                    ok = False
                except ValueError:
                    ok = True
                check(f"an AI pack is refused: {why} - and nothing half-copied is left", ok
                      and not list((cfg.DATA / "ai").glob("*.part")) and not (cfg.DATA / "ai" / "cut.gguf").exists())
        finally:
            cfg.DATA = saved
    main = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    ai = (ROOT / "web" / "app" / "copilot" / "aisettings.js").read_text(encoding="utf-8")
    check("Settings -> AI: Choose an AI pack… streams it to the desk", '"/api/ai/pack"' in main and "Choose an AI pack" in ai and "x.send(f)" in ai)
    # -- MVR, a light whose GDTF isn't inside
    check("an MVR's GDTF name gives the maker and the model",
          mvr._spec_words("Chauvet@Intimidator Spot 260@rev2.gdtf") == ("Chauvet", "Intimidator Spot 260"))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            hit = fixlib.search("Intimidator Spot 260")
            if hit:
                maker = hit[0]["manufacturer"]
                fx = (f'<Fixture name="Spot" uuid="s1"><Matrix>{{1,0,0}}{{0,1,0}}{{0,0,1}}{{0,2000,5000}}</Matrix>'
                      f'<GDTFSpec>{maker}@{hit[0]["model"]}.gdtf</GDTFSpec><GDTFMode>x</GDTFMode>'
                      f'<Addresses><Address break="0">1.1</Address></Addresses></Fixture>')
                xml = ('<?xml version="1.0"?><GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers><Layer name="L" uuid="L">'
                       f'<ChildList>{fx}</ChildList></Layer></Layers></Scene></GeneralSceneDescription>')
                b = io.BytesIO()
                with zipfile.ZipFile(b, "w") as z:
                    z.writestr("GeneralSceneDescription.xml", xml)
                r = mvr.import_into(e, b.getvalue(), tmp / "gdtf")
                check("an MVR light whose GDTF isn't in the file: matched from the library, and said",
                      r["ok"] and len(e.patch) == 1 and any("from the" in n for n in r["notes"]), str(r))
            # -- hue + saturation lights
            src = fixlib.search("Source Four LED Series 2 Lustr")
            if src:
                got = fixtures.store_parsed(db, fixlib.load(src[0]["src"], src[0]["key"]), f"{src[0]['src']}:{src[0]['key']}")
                fid = got["imported"][0]["fixture_id"]
                h = e._head(e.act("add_heads", fixture_id=fid, qty=1, mode="HSI")["heads"][0])
                look = lambda: next(x for x in e._looks() if x["n"] == h["head_no"])["hex"]   # noqa: E731
                e.act("select_heads", heads=[h["head_no"]])
                e.act("set_intensity", level=100)
                white = look()
                e.act("set_colour", hex="#ff0000")
                red = look()
                e.act("set_colour", hex="#0000ff")
                blue = look()
                check("a hue + saturation light: white, red and blue in the 3D (not 'unknown' grey)",
                      (white, red, blue) == ("#ffffff", "#ff0000", "#0000ff"), f"{white} {red} {blue}")
                e.act("clear_programmer")
                e.act("locate")
                check("...and Locate is white", look() == "#ffffff", look())
                e.act("clear_programmer")
                s = e._head(e.act("add_heads", fixture_id=fid, qty=1, mode="Studio")["heads"][0])
                hx = next(x for x in e._looks() if x["n"] == s["head_no"])["hex"]
                check("a white-only light with a colour temperature: warm-to-cool white, not grey", hx != "#cbd5e1" and e._cct_role(s), hx)
            # -- OSC out
            rx = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
            rx.bind(("127.0.0.1", 0))
            rx.settimeout(2)
            port = rx.getsockname()[1]
            try:
                check("OSC out: an address that isn't one is refused", not e.act("osc_send", address="go").get("ok"))
                check("...with nowhere set, says where to set it", "Tell another program" in (e.act("osc_send", address="/go").get("error") or ""))
                e.act("osc_out", host="127.0.0.1", port=port, feedback=True)
                e.act("osc_send", address="/go", value=1)
                check("a message arrives where OSC out points", osc.parse(rx.recvfrom(2048)[0]) == [("/go", [1])])
                e.act("select_heads", heads=[e.patch[0]["head_no"]])
                e.act("set_intensity", level=100)
                e.act("record_cue", playback=1)
                e.act("cue_set", playback=1, cue=1, actions=[{"action": "osc_send", "args": {"address": "/cue/5/start"}}])
                e.act("cue_go", playback=1, cue=1)
                got = [osc.parse(rx.recvfrom(2048)[0])[0] for _ in range(2)]
                check("a cue's Send OSC action goes out, and GO is reported (/haze/go list cue)",
                      ("/cue/5/start", []) in got and any(a == "/haze/go" and args[:1] == [1] for a, args in got), str(got))
                e.act("master", level=50)
                check("the master is reported 0-1", osc.parse(rx.recvfrom(2048)[0]) == [("/haze/master", [0.5])])
                saved_show = _json.loads(e._autosave_payload())
                check("OSC out is saved with the show", (saved_show.get("osc_out") or {}).get("port") == port, str(saved_show.get("osc_out")))
            finally:
                rx.close()
        finally:
            e.shutdown()
    # -- the video with the timeline's music
    node = shutil.which("node")
    if node:
        js = r"""
const V = await import(process.argv[1]);
console.log(JSON.stringify({ av: V.pickFormat((m) => true, true), plain: V.pickFormat((m) => true),
  noav: V.pickFormat((m) => !m.includes(","), true) }));
"""
        r = subprocess.run([node, "--input-type=module", "-e", js, (ROOT / "web" / "app" / "view3d" / "videoplan.js").as_uri()],
                           capture_output=True, text=True, timeout=30)
        got = _json.loads(r.stdout or "{}") if r.returncode == 0 else {}
        check("the video picks a format with sound when the timeline has music (and picture-only when the browser can't)",
              (got.get("av") or {}).get("audio") and not (got.get("plain") or {}).get("audio")
              and not (got.get("noav") or {}).get("audio"), str(got))
    vr = (ROOT / "web" / "app" / "view3d" / "videorec.js").read_text(encoding="utf-8")
    check("...the timeline's music is added to the recording", "timelineAudioStream" in vr and "addTrack" in vr)
    # the best quality: noted while it plays, drawn frame by frame (stagecheck plays a film back)
    mr = (ROOT / "web" / "app" / "view3d" / "movierender.js").read_text(encoding="utf-8")
    check("...or the best: noted while it plays, then drawn frame by frame and encoded with the music",
          '["best", "camera", "Best"' in vr and "new ShowNotes(stage)" in vr and "renderFilm(stage, notes" in vr and "timelineMusic()" in vr
          and "stage.beginFilm(W, H)" in mr and "stage.filmFrame(base + t)" in mr and "new VideoEncoder(" in mr
          and "new AudioEncoder(" in mr and "stage.endFilm()" in mr, "")
    vend = ROOT / "web" / "vendor" / "muxers"
    check("...its muxers kept with their licences", all((vend / f).exists() for f in
          ("mp4-muxer.mjs", "webm-muxer.mjs", "LICENSE-mp4-muxer.txt", "LICENSE-webm-muxer.txt", "README.txt")), "")
    # VR (stagecheck walks it with an emulated headset)
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    vr = (ROOT / "web" / "js" / "stage" / "vr.js").read_text(encoding="utf-8")
    check("The 3D's >> menu walks round in VR when there's a headset (and says what it needs when not)",
          '"Walk round in VR"' in sp and "vrSupported()" in sp and "stage.enterVR(" in sp and "haze.renderer" in sp
          and 'requestSession("immersive-vr"' in vr and 'setReferenceSpaceType("local-floor")' in vr, "")
    # step 8: the stand-ins' lenses, the makers' bodies signed in right there
    mo = (ROOT / "web" / "js" / "stage" / "models.js").read_text(encoding="utf-8")
    lg = (ROOT / "web" / "js" / "stage" / "lensglass.js").read_text(encoding="utf-8")
    check("A stand-in's lens is coated glass (an LED cell its die, a Fresnel its rings), lit brightest at its source",
          'lensMaterial("cell")' in mo and 'lensMaterial("fresnel")' in mo and "emissiveMap: look.emissiveMap" in mo
          and 'kind === "cell"' in lg and 'kind === "fresnel"' in lg, "")
    check("...and the makers' own bodies ask for the GDTF Share sign-in right there",
          'import("../lights/gdtfsignin.js")' in sp and "realBodies(true)" in sp, "")
    iw = ROOT / "tests" / "checks" / "vendor" / "iwer"
    check("...the headset the checks emulate is kept with its licence, for the checks only (not in the desk's web folder)",
          all((iw / f).exists() for f in ("iwer.module.min.js", "LICENSE.txt", "README.txt"))
          and not (ROOT / "web" / "vendor" / "iwer").exists(), "")


@suite("Sweep 3 adds (2): LTC, gobo wheel 2, animation wheel, free panels")
def test_sweep3_adds_c() -> None:
    """Sweep 3, more additions: audio timecode (LTC) decoded from sound and
    followed by the timeline, a second gobo wheel and an animation wheel in
    the 3D, and side panels / the dock placed freely per workspace."""
    print("Sweep 3 adds (2): LTC in, gobo wheel 2 / animation wheel, free panel places")
    import json as _json

    from app.engine import core as eng
    from app.lights import fixlib
    node = shutil.which("node")
    if node:
        js = r"""
const L = await import(process.argv[1]);
const out = {};
for (const fps of [24, 25, 30]) {
  const got = []; const d = new L.LtcDecoder(48000, (f) => got.push(f));
  const s = L.encodeLtc(3723.4, 30, fps, 48000);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.06;
  for (let i = 0; i < s.length; i += 512) d.feed(s.subarray(i, i + 512).map((x) => x * 0.6 + rnd()));
  out[fps] = { n: got.length, first: got[0] && got[0].text, fps: got.at(-1) && got.at(-1).fps, last: got.at(-1) && got.at(-1).seconds };
}
const quiet = []; const q = new L.LtcDecoder(48000, (f) => quiet.push(f));
q.feed(Float32Array.from({ length: 48000 }, (_, i) => Math.sin(i / 7) * 0.4));
out.music = quiet.length;
console.log(JSON.stringify(out));
"""
        r = subprocess.run([node, "--input-type=module", "-e", js, (ROOT / "web" / "app" / "music" / "ltc.js").as_uri()],
                           capture_output=True, text=True, timeout=60)
        got = _json.loads(r.stdout or "{}") if r.returncode == 0 else {}
        check("LTC decodes at 24, 25 and 30 fps, through noise, and knows the rate",
              all(got.get(str(f), {}).get("n", 0) >= 25 and got[str(f)]["fps"] == f and got[str(f)]["first"].startswith("01:02:03")
                  for f in (24, 25, 30)), str(got)[:300])
        check("...music isn't read as timecode", got.get("music") == 0, str(got.get("music")))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("timeline_set", length=120)
            e.act("timecode", state=True, offset=10)
            r = e.act("timecode_ltc", t=40.0, fps=25)
            check("the timeline follows audio timecode: jumps to it and plays", r.get("ok") and e.tl["playing"]
                  and abs(e._tl_now() - 30.0) < 0.3, f"{r} {e._tl_now()}")
            check("...the transport says LTC", e.timecode_public()["source"] == "LTC")
            check("out-of-range timecode is refused", not e.act("timecode_ltc", t=-5).get("ok"))
            e.act("timecode", state=False)
            for words, want in (("Martin MAC 2000 Profile", "gobo2"), ("Sharpy Plus", "anim")):
                rows = fixlib.search(words)
                if not rows:
                    continue
                got_f = fixtures.store_parsed(db, fixlib.load(rows[0]["src"], rows[0]["key"]), f"{rows[0]['src']}:{rows[0]['key']}")
                h = e._head(e.act("add_heads", fixture_id=got_f["imported"][0]["fixture_id"], qty=1)["heads"][0])
                n = h["head_no"]
                if want == "gobo2":
                    role = e._gobo2_role(h)
                    check("MAC 2000: its second gobo wheel is found (not its position channel)",
                          role and "Gobo & Function" in e.head_ranges(h)[role]["name"] and e._gobo2_images(h), str(role))
                    e.programmer.setdefault(n, {})[role] = 12
                else:
                    ins, rot = e._anim_roles(h)
                    check("Sharpy Plus: its animation disk and its rotation", ins and rot, f"{ins} {rot}")
                    e.programmer.setdefault(n, {}).update({ins: 200, rot: 128})
                beam = next(x for x in e._looks() if x["n"] == n).get("beam") or {}
                check(f"...the 3D is told ({want})", want in beam, str(beam))
                snap_row = next(x for x in e.snapshot()["patch"] if x["head_no"] == n)
                if want == "gobo2":
                    check("...with the wheel's slots", bool(snap_row.get("gobos2")))
                e.act("clear_programmer")
        finally:
            e.shutdown()
    css = desk_css()
    ws = (ROOT / "web" / "app" / "shell" / "workspaces.js").read_text(encoding="utf-8")
    pbj = (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8")
    check("the master rail goes on the left or the right of the screen (kept on this computer)",
          "body.rail-left .workspace" in css and '"haze.mastersSide"' in pbj)
    check("the side panel (and, with the 3D, the work area) sizes by its inner edge",
          'wireGrip($("#fixtures-panel"), "--side-w", 1)' in ws and '"--work-w"' in ws)
