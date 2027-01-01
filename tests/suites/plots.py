"""Plots and shows from other programs: MVR and QLC+."""
from __future__ import annotations

import io
import math
import tempfile
import zipfile
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, SPEC_GDTF, check, suite


def _mvr_file(gdtf: bytes, extra: str = "", with_gdtf: bool = True) -> bytes:
    hang, stand = "{1,0,0}{0,1,0}{0,0,1}", "{1,0,0}{0,-1,0}{0,0,-1}"

    def fx(name, x, y, z, addr, mode="6 Channel", spec="Acme@Beam900.gdtf", rot=hang):
        return (f'<Fixture name="{name}" uuid="{name}"><Matrix>{rot}{{{x},{y},{z}}}</Matrix><GDTFSpec>{spec}</GDTFSpec>'
                f'<GDTFMode>{mode}</GDTFMode><FixtureID>1</FixtureID><Addresses><Address break="0">{addr}</Address></Addresses></Fixture>')
    row = "".join(fx(f"Beam {i + 1}", -3000 + i * 2000, 4000, 6000, f"1.{1 + i * 6}") for i in range(4))
    grp = ('<GroupObject name="Floor" uuid="g1"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,-2000,0}</Matrix><ChildList>'
           + fx("Floor L", -2000, 1000, 0, 513, rot=stand) + fx("Floor R", 2000, 1000, 0, "2.7", mode="99 Channel", rot=stand)
           + "</ChildList></GroupObject>")
    ghost = fx("Ghost", 0, 0, 5000, "3.1", spec="Nobody@Nothing.gdtf")
    xml = ('<?xml version="1.0"?><GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers>'
           f'<Layer name="Lights" uuid="L1"><ChildList>{row}{grp}{ghost}{extra}</ChildList></Layer></Layers></Scene></GeneralSceneDescription>')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("GeneralSceneDescription.xml", xml)
        if with_gdtf:
            z.writestr("Acme@Beam900.gdtf", gdtf)
    return buf.getvalue()


def _zip(files: dict) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for n, b in files.items():
            z.writestr(n, b)
    return buf.getvalue()


@suite("MVR: a plot in (patched, placed, trusses), the rig out")
def test_mvr() -> None:
    """MVR in and out (A10 item 3): a plot from Vectorworks / Capture /
    grandMA3 comes in with every light installed from its own GDTF, patched
    at its address in its mode and placed - hanging or standing, inside
    nested groups - and lights hung in a row get a truss they're mounted
    on.  What can't come in is said, never guessed.  One undo step.  Ours
    goes back out with the GDTF files and reads back the same."""
    print("MVR: a plot in (patched, placed, trusses), the rig out")

    from app.engine import core as eng
    from app.lights import mvr
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("description.xml", SPEC_GDTF)
    gdtf = buf.getvalue()
    data = _mvr_file(gdtf)
    plot = mvr.read(data)
    by = {lt["name"]: lt for lt in plot["lights"]}
    check("the plot: 7 lights, the version", len(plot["lights"]) == 7 and plot["version"] == "1.6", str(len(plot["lights"])))
    check("addresses as 1.007 and as one number (513 = universe 2, 1)",
          by["Beam 2"]["address"] == (1, 7) and by["Floor L"]["address"] == (2, 1), str(by["Floor L"]["address"]))
    check("a light inside a group is placed by the group's matrix too", by["Floor L"]["pos"][1] == -1.0, str(by["Floor L"]["pos"]))
    check("turned over = standing; as drawn in GDTF = hanging", by["Floor L"]["stance"] == "stand" and by["Beam 1"]["stance"] == "hang")
    check("millimetres to metres", by["Beam 1"]["pos"] == [-3.0, 4.0, 6.0], str(by["Beam 1"]["pos"]))
    for bad, why in ((b"not a zip", "not a zip"), (_zip({"x.txt": b"hi"}), "no plot inside"),
                     (_zip({"GeneralSceneDescription.xml": b'<!DOCTYPE x [<!ENTITY a "b">]><GeneralSceneDescription/>'}), "XML entities"),
                     (_zip({"GeneralSceneDescription.xml": b"<GeneralSceneDescription><Scene/></GeneralSceneDescription>"}), "no lights")):
        try:
            got = mvr.read(bad)
            ok = why == "no lights" and not got["lights"]
        except ValueError:
            ok = why != "no lights"
        check(f"refused / empty: {why}", ok)
    check("a GDTF name with a path in it can't leave the folder", mvr.safe_name("../../evil.gdtf") == "evil.gdtf"
          and mvr.safe_name("a.exe") is None and mvr.safe_name("..gdtf") is None)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            rigs_before = len(e.venue["rigging"])
            undo_before = len(e._undo)
            r = mvr.import_into(e, data, tmp / "gdtf")
            heads = {h["name"]: h for h in e.patch}
            check("6 lights patched and placed, the one with no GDTF named", r["ok"] and len(heads) == 6 and r["skipped"] == 1
                  and "Nobody Nothing" in r["problems"][0], str(r))
            check("each at its own address, in its own mode", (heads["Beam 2"]["universe"], heads["Beam 2"]["address"]) == (1, 7)
                  and (heads["Floor L"]["universe"], heads["Floor L"]["address"]) == (2, 1) and heads["Beam 1"]["mode"] == "6 Channel")
            check("a mode its file doesn't have: the first mode, and said", heads["Floor R"]["mode"] == "6 Channel"
                  and any("99 Channel" in n for n in r["notes"]), str(r["notes"]))
            rig = (heads["Beam 1"].get("mount") or {}).get("rig")
            check("the 4 in a row hang on one new truss, left to right", r["trusses"] == 1 and len(e.venue["rigging"]) == rigs_before + 1
                  and all((heads[f"Beam {i}"].get("mount") or {}).get("rig") == rig for i in range(1, 5))
                  and heads["Beam 1"]["mount"]["t"] < heads["Beam 4"]["mount"]["t"], str([heads[f"Beam {i}"].get("mount") for i in range(1, 5)]))
            check("at the plot's height", abs(heads["Beam 1"]["y"] - 6.0) < 0.3, str(heads["Beam 1"]["y"]))
            check("the floor lights stand, nearer the audience than the truss",
                  heads["Floor L"]["stance"] == "stand" and heads["Floor L"]["z"] > heads["Beam 1"]["z"] + 4
                  and abs(heads["Floor L"]["x"] - heads["Floor R"]["x"] + 4) < 0.01, f"{heads['Floor L']} {heads['Beam 1']['z']}")
            check("its GDTF is kept (its 3D body works too)", (tmp / "gdtf" / "Acme@Beam900.gdtf").read_bytes() == gdtf)
            check("the whole import is one undo step", len(e._undo) == undo_before + 1 and e._undo[-1].get("label", "Import MVR") is not None)
            out = mvr.export_from(e, [tmp / "gdtf"], "t")
            back = mvr.read(out)
            byb = {lt["name"]: lt for lt in back["lights"]}
            check("out again: every light, its GDTF inside, the same address and mode",
                  len(back["lights"]) == 6 and "Acme@Beam900.gdtf" in back["gdtf"] and byb["Beam 2"]["address"] == (1, 7)
                  and byb["Floor L"]["mode"] == "6 Channel", str(byb.get("Beam 2")))
            check("...hanging and standing as they were, the trusses with them",
                  byb["Floor L"]["stance"] == "stand" and byb["Beam 1"]["stance"] == "hang" and len(back["trusses"]) >= 1)
            again = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s2")
            try:
                r2 = mvr.import_into(again, out, tmp / "gdtf2", replace=True)
                h2 = {h["name"]: h for h in again.patch}
                check("our own MVR reads back into a new desk: the same lights, addresses and spacing",
                      r2["ok"] and len(h2) == 6 and (h2["Beam 2"]["universe"], h2["Beam 2"]["address"]) == (1, 7)
                      and abs((h2["Beam 4"]["x"] - h2["Beam 1"]["x"]) - (heads["Beam 4"]["x"] - heads["Beam 1"]["x"])) < 0.05, str(r2))
            finally:
                again.shutdown()
            r = mvr.import_into(e, data, tmp / "gdtf", replace=True)
            check("start from the plot: the old lights and trusses go, the room fits the plot",
                  r["ok"] and len(e.patch) == 6 and len(e.venue["rigging"]) == 1, f"{len(e.patch)} {len(e.venue['rigging'])}")
            e.act("undo")
            check("...and one Ctrl+Z puts the show back", len(e.patch) == 6 and len(e.venue["rigging"]) == rigs_before + 1,
                  f"{len(e.patch)} {len(e.venue['rigging'])}")
            n = len(e.patch)
            r = mvr.import_into(e, _mvr_file(gdtf, with_gdtf=False), tmp / "gdtf3")
            check("a plot whose GDTF files are missing: the lights the desk already has come in from its own fixtures, and it says so",
                  r["ok"] and len(e.patch) > n and any("your own file for it is used" in x for x in r["notes"])
                  and any("Nobody Nothing" in p and "no library has it" in p for p in r["problems"]), str(r.get("notes"))[:200])
            # lights with no file anywhere go out and come in again whole
            plain = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s4")
            back2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s5")
            try:
                plain.act("add_heads", query="LED PAR 4ch", qty=3, universe=1, address=1)
                plain.act("add_heads", query="Moving Head Spot 16ch", qty=2, universe=2, address=101)
                plain.act("add_heads", own_type={"manufacturer": "Home", "model": "Made 5ch", "mode": "mine", "map": ["dimmer", "raw", "amber", "uv", "strobe"]})
                keys = ("name", "manufacturer", "model", "mode", "channels", "universe", "address", "map", "mapped", "unverified")
                was = [{k: h.get(k) for k in keys} for h in plain.patch]
                r = mvr.import_into(back2, mvr.export_from(plain, [tmp / "none"], "p"), tmp / "gdtf4", replace=True)
                now = [{k: h.get(k) for k in keys} for h in back2.patch]
                check("plain lights with no file go out in a plot and come in again: every one, its channels and address",
                      len(was) == 6 and now == was and not r["problems"] and not r["skipped"], f"{r} {now}"[:300])
                bad = plain.act("add_heads", own_type={"model": "x", "map": ["dimmer", "<b>"]})
                check("a light told whole with channels that can't be read is refused", not bad["ok"], str(bad)[:120])
            finally:
                plain.shutdown()
                back2.shutdown()
        finally:
            e.shutdown()


@suite("MVR: the plot's own trusses and objects")
def test_mvr_trusses_objects() -> None:
    """MVR's own trusses and scene objects (asked: "MVR trusses / objects"):
    a truss comes in at its place, angle and length (from its GDTF model, or
    the length in its name), the lights hung along it go ON it - turned with
    it - and the PA, the LED wall, the bar come in as objects.  Ours go back
    out with their length and angle."""
    print("MVR: the plot's own trusses (angle, length) and objects")

    from app.engine import core as eng
    from app.lights import mvr
    from app.room import venue as venue_mod

    def zipped(files):
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w") as z:
            for n, d in files.items():
                z.writestr(n, d)
        return b.getvalue()
    light = zipped({"description.xml": SPEC_GDTF})
    truss = zipped({"description.xml": b'<GDTF><FixtureType Name="Box" Manufacturer="Prolyte"><Models>'
                                       b'<Model Name="Box30" Length="6" Width="0.29" Height="0.29" PrimitiveType="Cube"/>'
                                       b'</Models></FixtureType></GDTF>'})
    c, s = math.cos(math.radians(30)), math.sin(math.radians(30))
    turned = f"{{{c},{s},0}}{{{-s},{c},0}}{{0,0,1}}"

    def fx(name, x, y, z):
        return (f'<Fixture name="{name}" uuid="{name}"><Matrix>{turned}{{{x},{y},{z}}}</Matrix>'
                f'<GDTFSpec>Acme@Beam900.gdtf</GDTFSpec><GDTFMode>6 Channel</GDTFMode>'
                f'<Addresses><Address break="0">1.{1 + len(name) * 0}</Address></Addresses></Fixture>')
    beams = "".join(fx(f"T{i}", round(d * c), round(4000 + d * s), 5700) for i, d in enumerate((-2000, 0, 2000)))
    xml = ('<?xml version="1.0"?><GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers><Layer name="Rig" uuid="L"><ChildList>'
           f'<Truss name="Upstage truss" uuid="t1"><Matrix>{turned}{{0,4000,6000}}</Matrix><GDTFSpec>Prolyte@Box30.gdtf</GDTFSpec></Truss>'
           '<Truss name="Pipe 4m" uuid="t2"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,5000}</Matrix></Truss>'
           f'{beams}'
           '<SceneObject name="PA Left" uuid="o1"><Matrix>{1,0,0}{0,1,0}{0,0,1}{-5000,1000,0}</Matrix></SceneObject>'
           '<VideoScreen name="LED Wall" uuid="o2"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,7000,2000}</Matrix></VideoScreen>'
           '<SceneObject name="Chair 12" uuid="o3"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix></SceneObject>'
           '</ChildList></Layer></Layers></Scene></GeneralSceneDescription>')
    data = zipped({"GeneralSceneDescription.xml": xml, "Acme@Beam900.gdtf": light, "Prolyte@Box30.gdtf": truss})
    plot = mvr.read(data)
    check("the plot's trusses and the objects the desk knows (a chair is left out)",
          len(plot["trusses"]) == 2 and sorted(o["kind"] for o in plot["objects"]) == ["screen", "speaker"] and plot["others"] == 1,
          f"{plot['trusses']} {plot['objects']}")
    check("a truss's length from its GDTF model, or from its name",
          plot["trusses"][0]["size"][0] == 6.0 and mvr.length_in_name("Pipe 4m") == 4.0 and mvr.length_in_name("10ft truss") == 3.048
          and mvr.length_in_name("Truss 1") is None)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = mvr.import_into(e, data, tmp / "gdtf", replace=True)
            rigs = {x["name"]: x for x in e.venue["rigging"]}
            up = rigs.get("Upstage truss")
            check("both trusses in, and the 2 objects", r["ok"] and r["trusses"] == 2 and r["objects"] == 2 and up and "Pipe 4m" in rigs, str(r))
            if up:
                ln = math.dist((up["a"][0], up["a"][2]), (up["b"][0], up["b"][2]))
                check("the truss at its angle (30 deg) and length (6 m)",
                      abs(venue_mod.fold90(venue_mod.rig_angle(up)) - 30) < 0.5 and abs(ln - 6) < 0.05, f"{venue_mod.rig_angle(up)} {ln}")
                pipe = rigs["Pipe 4m"]
                check("the pipe: 4 m from its name", abs(math.dist((pipe["a"][0], pipe["a"][2]), (pipe["b"][0], pipe["b"][2])) - 4) < 0.05)
                on = [h for h in e.patch if (h.get("mount") or {}).get("rig") == up["id"]]
                check("the 3 lights along it hang ON it, in order", len(on) == 3
                      and sorted(on, key=lambda h: h["mount"]["t"])[0]["name"] == "T0", str([(h["name"], h.get("mount")) for h in e.patch]))
                check("...turned with it", all(abs(abs(e._head_yaw(h)) - 30) < 1 or abs(abs(e._head_yaw(h)) - 150) < 1 for h in on),
                      str([e._head_yaw(h) for h in on]))
            objs = {o["kind"]: o for o in e.venue["objects"]}
            check("the PA and the LED wall as objects, the screen at its height",
                  "speaker" in objs and "screen" in objs and abs(objs["screen"]["y"] - 2.0) < 0.01, str(objs))
            back = mvr.read(mvr.export_from(e, [tmp / "gdtf"], "t"))
            bt = {t["name"].split(" (")[0]: t for t in back["trusses"]}
            check("out again: the truss with its length in its name and its angle",
                  "Upstage truss" in bt and abs(mvr.length_in_name(bt["Upstage truss"]["name"]) - 6) < 0.05
                  and abs(math.degrees(math.atan2(bt["Upstage truss"]["u"][1], bt["Upstage truss"]["u"][0])) % 180 - 30) < 0.5,
                  str(bt.get("Upstage truss")))
            check("...and the objects", sorted(o["kind"] for o in back["objects"]) == ["screen", "speaker"], str(back["objects"]))
        finally:
            e.shutdown()


@suite("MVR: curved truss and hang types out and back; hang in the paperwork")
def test_mvr_curves_hangs() -> None:
    """MVR out and back in keeps curved truss (other programs get short
    straight trusses along the curve, grouped; the desk reads the curve
    back exactly) and each light's hang type and facing (in its matrix, so
    other programs draw it the right way up); the paperwork and the
    rigging report say how each light hangs."""
    print("MVR: curved truss and hang types out and back; hang in the paperwork")

    from app.engine import core as eng
    from app.lights import mvr
    from app.room import venue as venue_mod

    bad = [(hg, y) for hg in venue_mod.HANGS for y in (0.0, 30.0, -75.0)
           if mvr._pose(*mvr.pose_from_rows(mvr.light_rows(hg, y))) != mvr._pose(hg, y)
           and max(abs(a - b) for ra, rb in zip(mvr._pose(*mvr.pose_from_rows(mvr.light_rows(hg, y))), mvr._pose(hg, y))
                   for a, b in zip(ra, rb)) > 1e-6]
    check("every hang and facing reads back from its MVR matrix as the same turn", not bad, str(bad))
    check("a hung light is GDTF's own way up (no turn); a standing one turned over",
          mvr.light_rows("hung", 0) == [[1, 0, 0], [0, 1, 0], [0, 0, 1]] and mvr.light_rows("standing", 0)[2][2] == -1,
          str(mvr.light_rows("hung", 0)))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("description.xml", SPEC_GDTF)
    gdtf = buf.getvalue()
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        again = None
        try:
            e.act("venue_shape", shape="rectangle", width=20, depth=20, height=9, layout=False)
            mvr.import_into(e, _mvr_file(gdtf), tmp / "gdtf")
            heads = {h["name"]: h["head_no"] for h in e.patch}
            a = e.act("rig_add", preset="arc", radius=5, start=200, end=340, x=0, z=6, trim=6)
            e.act("attach_heads", heads=[heads[f"Beam {i}"] for i in range(1, 5)], rig=a["ids"][0])
            e.act("set_place", head=heads["Beam 1"], hang="bottom_front", rig=e._head(heads["Beam 1"])["mount"]["rig"],
                  t=e._head(heads["Beam 1"])["mount"]["t"])
            e.act("set_place", head=heads["Floor L"], x=-6, y=2.5, z=9, hang="boom_left")
            e.act("keep_facing", heads={heads["Floor L"]: 30.0})
            want = {n: (venue_mod.hang_of(e._head(h)), round(e._head_yaw(e._head(h)), 1)) for n, h in heads.items()}
            pw = {r["name"]: r for r in e.act("paperwork")["lights"]}
            check("the paperwork says how each light hangs",
                  pw["Beam 1"]["hang_label"] == "Bottom front" and pw["Floor L"]["hang_label"] == "Boom left"
                  and pw["Beam 2"]["hang_label"] == "Hung", str({k: v.get("hang_label") for k, v in pw.items()}))
            rep = e.act("rig_report")["report"]
            arc = next(x for x in rep["rigs"] if x["name"].startswith("Arc"))
            check("...and the rigging report, for each light on a piece", any(lt["hang"] == "Bottom front" for lt in arc["lights"]), str(arc["lights"]))
            out = mvr.export_from(e, [tmp / "gdtf"], "c")
            xml = zipfile.ZipFile(io.BytesIO(out)).read("GeneralSceneDescription.xml").decode()
            pieces = len([x for x in e.venue["rigging"] if x.get("group") == a["group"]])
            check("out: the curve as short straight trusses in a group (other programs see its shape), and the curve itself in UserData",
                  "<GroupObject" in xml and xml.count("<Truss") > pieces * 2 and 'provider="Haze"' in xml and '"bend"' in xml, "")
            back = mvr.read(out)
            byb = {lt["name"]: lt for lt in back["lights"]}
            check("read back: the curve whole (its pieces and bends), its little straight bits skipped",
                  len(back["curves"]) == pieces and all(c.get("bend") for c in back["curves"])
                  and not any("(0." in t["name"] for t in back["trusses"]), f"{len(back['curves'])} {[t['name'] for t in back['trusses']][:4]}")
            check("...and each light's hang and facing from its matrix",
                  byb["Beam 1"]["hang"] == "bottom_front" and byb["Floor L"]["hang"] == "boom_left"
                  and abs(byb["Floor L"]["yaw"] - 30) < 0.5 and byb["Beam 2"]["hang"] == "hung", str({k: (v["hang"], v["yaw"]) for k, v in byb.items()}))
            again = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s2")
            r = mvr.import_into(again, out, tmp / "gdtf2", replace=True)
            curved = [x for x in again.venue["rigging"] if x.get("bend")]
            h2 = {h["name"]: h for h in again.patch}
            got = {n: (venue_mod.hang_of(h), round(again._head_yaw(h), 1)) for n, h in h2.items()}
            check("into a new desk: the curved truss as it was (same pieces, bends, one shape)",
                  r["ok"] and len(curved) == pieces and len({x["group"] for x in curved}) == 1, str(r.get("summary")))
            check("...the lights on it hang on the curve again",
                  all((h2[f"Beam {i}"].get("mount") or {}).get("rig") in {x["id"] for x in curved} for i in range(1, 5)),
                  str([h2[f"Beam {i}"].get("mount") for i in range(1, 5)]))
            check("...every light's hang type and facing as it was",
                  all(got[n][0] == want[n][0] and abs(((got[n][1] - want[n][1] + 180) % 360) - 180) < 1.0 for n in want if n in got),
                  f"{want} {got}")
        finally:
            e.shutdown()
            if again:
                again.shutdown()
    pp = (ROOT / "web" / "plot" / "plot.js").read_text(encoding="utf-8")
    check("the printed patch sheet shows how each light hangs", "L.hang_label" in pp and "Hangs on · how" in pp, "")


QLC_SAMPLE = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE Workspace>
<Workspace xmlns="http://www.qlcplus.org/Workspace" CurrentWindow="FixtureManager">
 <Engine>
  <Fixture><Manufacturer>Generic</Manufacturer><Model>Generic RGB</Model><Mode>RGB</Mode><ID>0</ID><Name>Par L</Name><Universe>0</Universe><Address>0</Address><Channels>3</Channels></Fixture>
  <Fixture><Manufacturer>Generic</Manufacturer><Model>Generic RGB</Model><Mode>RGBW</Mode><ID>1</ID><Name>Par R</Name><Universe>0</Universe><Address>3</Address><Channels>4</Channels></Fixture>
  <Fixture><Manufacturer>Generic</Manufacturer><Model>Generic Dimmer</Model><Mode>4 Channel</Mode><ID>2</ID><Name>Pack</Name><Universe>0</Universe><Address>10</Address><Channels>4</Channels></Fixture>
  <Fixture><Manufacturer>Nobody</Manufacturer><Model>Mystery 9000</Model><Mode>2ch</Mode><ID>3</ID><Name>Odd</Name><Universe>1</Universe><Address>0</Address><Channels>2</Channels></Fixture>
  <Function ID="0" Type="Scene" Name="Red"><Speed FadeIn="2000" FadeOut="0" Duration="0"/><FixtureVal ID="0">0,255,1,0,2,0</FixtureVal><FixtureVal ID="1">0,255,1,0,2,0,3,0</FixtureVal><FixtureVal ID="2">0,255,2,128</FixtureVal></Function>
  <Function ID="1" Type="Scene" Name="Blue"><Speed FadeIn="0" FadeOut="0" Duration="0"/><Value Fixture="0" Channel="2">255</Value><Value Fixture="1" Channel="2">255</Value></Function>
  <Function ID="2" Type="Chaser" Name="Red Blue"><Speed FadeIn="500" FadeOut="0" Duration="1500"/><RunOrder>Loop</RunOrder><SpeedModes FadeIn="Common" FadeOut="Default" Duration="Common"/><Step Number="1" FadeIn="0" Hold="0" FadeOut="0">1</Step><Step Number="0" FadeIn="0" Hold="0" FadeOut="0">0</Step></Function>
  <Function ID="3" Type="Sequence" Name="Seq"><Speed FadeIn="0" FadeOut="0" Duration="0"/><RunOrder>SingleShot</RunOrder><SpeedModes FadeIn="PerStep" FadeOut="PerStep" Duration="PerStep"/><Sequence BoundScene="1"/><Step Number="0" FadeIn="100" Hold="4294967294" FadeOut="0" Values="3">0:0,10,1,20:1:3,200</Step></Function>
  <Function ID="4" Type="Script" Name="Macro"/>
 </Engine>
</Workspace>"""


@suite("Open a QLC+ show: lights, scenes and chasers")
def test_open_qlc_show() -> None:
    """Moving over from QLC+ (A19 3): a .qxw file's lights, scenes and
    chasers come in - lights at their address, every scene a cue, every
    chaser its own cue list that steps by itself with the QLC+ times.  A
    dimmer pack is a light per channel; what doesn't come over is named;
    "Add to this show" reuses a light at the same address; one Undo."""
    print("Open a QLC+ show: lights, scenes and chasers")
    from app.ai import aitools, console_ai
    from app.engine import core as eng
    from app.engine import qlc
    from app.engine.base import ACTIONS

    show = qlc.parse(QLC_SAMPLE)
    check("the file is read: 4 lights, 2 scenes, a chaser and a sequence",
          len(show["fixtures"]) == 4 and len(show["scenes"]) == 2 and len(show["chasers"]) == 2, str(show)[:300])
    check("QLC+ counts from 0: universe 1 address 4 here", show["fixtures"][1]["universe"] == 1
          and show["fixtures"][1]["address"] == 4, str(show["fixtures"][1]))
    check("chaser steps in their number order", [s["fn"] for s in show["chasers"][0]["steps"]] == [0, 1], "")
    for bad, why in (("", "empty"), ("<html></html>", "not a QLC+"),
                     ('<!DOCTYPE x [<!ENTITY a "b">]><Workspace/>', "entities")):
        try:
            qlc.parse(bad)
            ok = False
        except ValueError as exc:
            ok = why in str(exc)
        check(f"a wrong file is refused in words ({why})", ok, bad[:30])
    check("the action is the desk's, never the AI's", "import_qlc" in ACTIONS and "import_qlc" in aitools.NEVER
          and "import_qlc" in console_ai.DENY_ACTIONS, "")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("import_qlc", xml=QLC_SAMPLE)
            check("an empty show: it comes in", r.get("ok") and r["lights"] == 7, str(r))
            by = {h["name"]: h for h in e.patch}
            check("a generic RGBW par: red, green, blue, white from its mode",
                  by["Par R"]["map"] == ["red", "green", "blue", "white"] and by["Par R"]["address"] == 4, str(by["Par R"]))
            check("a dimmer pack: one light per channel", all(f"Pack {i}" in by for i in range(1, 5))
                  and by["Pack 3"]["address"] == 13 and by["Pack 3"]["map"] == ["dimmer"], str(sorted(by)))
            check("a light the library doesn't know: plain channels, and named",
                  not by["Odd"]["mapped"] and any("Mystery 9000" in n for n in r["notes"]), str(r["notes"]))
            check("what doesn't come over is named (a script)", any("1 scripts" in n for n in r["notes"]), str(r["notes"]))
            pb1, pb2, pb3 = e.playbacks[0], e.playbacks[1], e.playbacks[2]
            red = pb1["stack"][0]
            check("the scenes: one cue list, a cue each, with the fade-in",
                  pb1["name"] == "QLC+ scenes" and [c["name"] for c in pb1["stack"]] == ["Red", "Blue"]
                  and red["fade_s"] == 2.0, str(pb1["stack"])[:200])
            pack = {h["name"]: h["head_no"] for h in e.patch}
            check("the values: colour as it was, a dimmer as a percentage, per pack channel",
                  red["values"][pack["Par L"]] == {"red": 255, "green": 0, "blue": 0}
                  and red["values"][pack["Pack 1"]] == {"dimmer": 100} and red["values"][pack["Pack 3"]] == {"dimmer": 50}
                  and pack["Pack 2"] not in red["values"], str(red["values"]))
            check("a chaser: its own cue list that steps by itself and loops, with the common times",
                  pb2["name"] == "Red Blue" and pb2["follow"]["on"] and pb2["follow"]["loop"]
                  and [(c["name"], c["fade_s"], c["hold_s"]) for c in pb2["stack"]] == [("Red", 0.5, 1.0), ("Blue", 0.5, 1.0)],
                  str(pb2["stack"])[:300])
            seq = pb3["stack"][0]
            check("a sequence: its scene plus the step, and a 'for ever' step waits for Go",
                  not pb3["follow"]["loop"] and seq.get("follow_s") == 0.0 and seq["fade_s"] == 0.1
                  and seq["values"][pack["Par L"]] == {"blue": 255, "red": 10, "green": 20}
                  and seq["values"][pack["Par R"]] == {"blue": 255, "white": 200}, str(seq))
            check("it plays", e.act("cue_go", playback=2).get("ok") and pb2["active"], "")
            e.act("playback_release_all")
            e.act("undo")
            check("one Undo takes it all back", not e.patch and not e.playbacks[0]["stack"]
                  and not e.playbacks[1]["stack"], str(len(e.patch)))
            # add to a show that has the first par patched already
            e.act("add_heads", query="LED PAR 4ch", qty=1)
            mine = e.patch[0]
            e.act("set_address", head=mine["head_no"], universe=1, address=1)
            e.act("select_all")
            e.act("set_intensity", level=50)
            e.act("record_cue", playback=1, name="Mine")
            r = e.act("import_qlc", xml=QLC_SAMPLE, replace=False)
            check("add: a QLC+ light at the same address is ours", r.get("ok") and r["matched"] == 1
                  and r["lights"] == 6 and len(e.patch) == 7, str(r))
            check("add: our cue list stays, the QLC+ ones go on free playbacks",
                  e.playbacks[0]["stack"][0]["name"] == "Mine" and [x["playback"] for x in r["lists"]] == [2, 3, 4], str(r["lists"]))
            r = e.act("import_qlc", xml=QLC_SAMPLE, replace=True)
            check("start over: our lights and cue lists go", r.get("ok") and len(e.patch) == 7
                  and e.playbacks[0]["name"] == "QLC+ scenes" and not e.playbacks[3]["stack"], str(r))
        finally:
            e.shutdown()
    web = ROOT / "web"
    check("the screen: the show's name, Set up's lights step and the command box open it",
          "function importQlc(" in (web / "app" / "shell" / "dialogs.js").read_text(encoding="utf-8")
          and "Open a QLC+ show…" in (web / "app" / "shell" / "modehub.js").read_text(encoding="utf-8")
          and "importQlc" in (web / "app" / "shell" / "cmdbar.js").read_text(encoding="utf-8"), "")
    check("the guide tells it", "## Moving over from QLC+" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")


QLC_FX_SAMPLE = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE Workspace>
<Workspace xmlns="http://www.qlcplus.org/Workspace">
 <Engine>
  <Fixture><Manufacturer>Generic</Manufacturer><Model>Moving Head Spot 16ch</Model><Mode>16ch Advanced</Mode><ID>0</ID><Name>Spot L</Name><Universe>0</Universe><Address>0</Address><Channels>16</Channels></Fixture>
  <Fixture><Manufacturer>Generic</Manufacturer><Model>Moving Head Spot 16ch</Model><Mode>16ch Advanced</Mode><ID>1</ID><Name>Spot R</Name><Universe>0</Universe><Address>16</Address><Channels>16</Channels></Fixture>
  <Fixture><Manufacturer>Generic</Manufacturer><Model>LED Matrix 5x5 RGB</Model><Mode>75ch Pixel</Mode><ID>2</ID><Name>Panel</Name><Universe>0</Universe><Address>100</Address><Channels>75</Channels></Fixture>
  <FixtureGroup ID="0"><Name>Panel group</Name><Size X="5" Y="5"/>%HEADS%</FixtureGroup>
  <Function ID="0" Type="EFX" Name="Big circle"><Speed FadeIn="0" FadeOut="0" Duration="4000"/><Direction>Forward</Direction><RunOrder>Loop</RunOrder><Algorithm>Circle</Algorithm><Width>64</Width><Height>64</Height><Rotation>0</Rotation><Axis Name="X"><Offset>100</Offset><Frequency>2</Frequency><Phase>90</Phase></Axis><Axis Name="Y"><Offset>140</Offset><Frequency>3</Frequency><Phase>0</Phase></Axis><Fixture><ID>0</ID><Head>0</Head></Fixture><Fixture><ID>1</ID><Head>0</Head></Fixture><PropagationMode>Serial</PropagationMode></Function>
  <Function ID="1" Type="EFX" Name="Box"><Speed FadeIn="0" FadeOut="0" Duration="2000"/><Algorithm>Square</Algorithm><Width>30</Width><Height>30</Height><Fixture><ID>0</ID><Head>0</Head></Fixture><Fixture><ID>1</ID><Head>0</Head></Fixture></Function>
  <Function ID="2" Type="RGBMatrix" Name="Plasma wall"><Speed FadeIn="0" FadeOut="0" Duration="100"/><Direction>Forward</Direction><RunOrder>Loop</RunOrder><Algorithm Type="Script">Plasma</Algorithm><MonoColor>4294901760</MonoColor><EndColor>4278190335</EndColor><FixtureGroup>0</FixtureGroup></Function>
  <Function ID="3" Type="RGBMatrix" Name="Hello"><Speed FadeIn="0" FadeOut="0" Duration="200"/><Algorithm Type="Text"><Content>HELLO</Content><Animation>Horizontal</Animation></Algorithm><MonoColor>4278255360</MonoColor><FixtureGroup>0</FixtureGroup></Function>
  <Function ID="4" Type="RGBMatrix" Name="Logo"><Speed FadeIn="0" FadeOut="0" Duration="200"/><Algorithm Type="Image"><Filename>logo.png</Filename></Algorithm><FixtureGroup>0</FixtureGroup></Function>
  <Function ID="5" Type="Chaser" Name="Moves"><Speed FadeIn="0" FadeOut="0" Duration="8000"/><RunOrder>Loop</RunOrder><SpeedModes FadeIn="Common" FadeOut="Common" Duration="Common"/><Step Number="0" FadeIn="0" Hold="0" FadeOut="0">0</Step><Step Number="1" FadeIn="0" Hold="0" FadeOut="0">1</Step></Function>
 </Engine>
</Workspace>"""


@suite("Open a QLC+ show: EFX and RGB matrices")
def test_qlc_effects() -> None:
    """QLC+'s EFX and RGB matrices come over too (A19 3): an EFX is a cue
    that runs the movement round its centre (a square or diamond becomes a
    movement shape), an RGB matrix a cue that runs the nearest pixel
    pattern over its group, and the group's grid gives a panel its wiring
    (here snaking rows).  A chaser's steps that run an EFX run it."""
    print("Open a QLC+ show: EFX and RGB matrices")
    from app.engine import core as eng
    from app.engine import qlc

    heads = []
    for k in range(25):
        r, c = divmod(k, 5)
        if r % 2:
            c = 4 - c
        heads.append(f'<Head X="{c}" Y="{r}" Fixture="2">{k}</Head>')
    xml = QLC_FX_SAMPLE.replace("%HEADS%", "".join(heads))
    show = qlc.parse(xml)
    kinds = [(x["type"], x.get("kind") or x.get("effect")) for x in show["effects"]]
    check("the file's effects are read: a circle, a square, plasma and text",
          kinds == [("efx", "circle"), ("efx", "shape"), ("matrix", "plasma"), ("matrix", "text")], str(kinds))
    check("a matrix showing a picture is named, not hunted for",
          show["left_out"].get("RGB matrices showing a picture") == 1, str(show["left_out"]))
    check("QLC+'s colours (ARGB numbers) come as colours", show["effects"][2]["colours"] == ["#ff0000", "#0000ff"],
          str(show["effects"][2]["colours"]))
    check("the group: 5 x 5 with 25 heads", show["groups"][0]["cols"] == 5 and len(show["groups"][0]["heads"]) == 25, "")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e.__dict__["_clock_manual"] = True
        try:
            r = e.act("import_qlc", xml=xml)
            check("it comes in: 3 lights, 5 cue lists", r.get("ok") and r["lights"] == 3 and len(r["lists"]) == 5, str(r)[:400])
            by = {h["name"]: h for h in e.patch}
            panel = by["Panel"]
            check("the panel's wiring comes from the group: snaking rows from the top left",
                  panel.get("grid") == {"cols": 5, "rows": 5, "order": "snake", "start": "tl"}, str(panel.get("grid")))
            check("and that is said", any("pixel layout" in n for n in r["notes"]), str(r["notes"]))
            lists = {pb["name"]: pb for pb in e.playbacks if pb["stack"]}
            circ = lists["Big circle"]["stack"][0]
            item = circ["fx"][0]
            spot = by["Spot L"]["head_no"]
            check("the EFX: a cue running a circle on both spots, 4 s a round, one after the other (serial)",
                  item["name"] == "circle" and sorted(item["heads"]) == sorted([spot, by["Spot R"]["head_no"]])
                  and abs(item["params"]["speed"] - 0.25) < 1e-6 and item["params"]["spread"] == 360.0, str(item))
            check("round the EFX's centre", circ["values"][spot].get("pan") == 100 and circ["values"][spot].get("tilt") == 140,
                  str(circ["values"]))
            box = lists["Box"]["stack"][0]["fx"][0]
            shp = next((s for s in e._shapes() if s["id"] == box["params"].get("shape")), None)
            check("a square EFX: a movement shape made for it", box["name"] == "shape" and shp and shp["name"] == "Square"
                  and len(shp["points"]) == 4, str(box))
            pl = lists["Plasma wall"]["stack"][0]["fx"][0]
            check("the RGB matrix: plasma in its colours (black between) on the group's lights",
                  pl["pix"] == "matrix" and pl["params"]["effect"] == "plasma"
                  and pl["params"]["colours"] == ["#ff0000", "#000000", "#0000ff"] and pl["heads"] == [panel["head_no"]],
                  str(pl))
            txt = lists["Hello"]["stack"][0]["fx"][0]
            check("a text matrix scrolls its words to the left", txt["params"]["effect"] == "text"
                  and txt["params"]["text"] == "HELLO" and txt["params"]["direction"] == "left", str(txt))
            mv = lists["Moves"]["stack"]
            check("a chaser of EFX steps: each step runs its movement",
                  [c["fx"][0]["name"] for c in mv] == ["circle", "shape"] and lists["Moves"]["follow"]["on"], str(mv)[:300])
            n = lists["Plasma wall"]["n"]
            r = e.act("cue_go", playback=n)
            check("go: the pattern runs on the panel", r.get("ok") and any(f.get("pix") == "matrix" for f in e.fx), str(r)[:200])
            n = lists["Big circle"]["n"]
            r = e.act("cue_go", playback=n)
            check("go: the spots circle", r.get("ok") and any(f.get("lib") == "circle" for f in e.fx), str(e.fx)[:300])
            e.act("playback_release_all")
            e.act("undo")
            check("one Undo takes it all back, shapes too", not e.patch and not e._shapes(), str(e._shapes()))
        finally:
            e.shutdown()
