"""Trusses: shapes, curves, turning, lining up."""
from __future__ import annotations

import json
import math
import tempfile
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, _node_stage, check, stage_js, suite


@suite("rigging: turn, length, stand up, ceiling, stays inside the room")
def test_rig_tools() -> None:
    """Bars can be turned, resized, stood up and hung from the ceiling; a
    rig is never left outside the walls or through the ceiling; a resized
    room's zones scale with it; a light dragged up high hangs."""
    print("rig tools")
    from app.engine import core as eng
    from app.room import venue as V

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_room", width=4, depth=4, height=3)
            r = e.act("venue_add", item={"type": "rigging", "kind": "truss", "a": [-3, 2.8, 2], "b": [3, 2.8, 2]})
            rid = r["item"]["id"]

            def g():
                return next(x for x in e.venue["rigging"] if x["id"] == rid)
            b = V.bounds(e.venue)
            inside = lambda rr: all(b["x0"] <= p[0] <= b["x1"] and b["z0"] <= p[2] <= b["z1"] and p[1] <= b["h"]  # noqa: E731
                                    for p in (rr["a"], rr["b"]))
            check("a 6 m bar added to a 4 m room stays inside it", inside(g()), str(g()))
            e.act("venue_update", id=rid, changes={"a": [4, 6, 9], "b": [8, 6, 9]})
            check("dragged out through the wall and ceiling, it stays in", inside(g()), str(g()))
            e.act("venue_rig", id=rid, length=2)
            ln = lambda rr: sum((rr["b"][i] - rr["a"][i]) ** 2 for i in range(3)) ** 0.5  # noqa: E731
            check("its length can be set", abs(ln(g()) - 2) < 0.01, str(g()))
            before = g()
            e.act("venue_rig", id=rid, turn=90)
            now = g()
            check("it turns about its middle", abs(now["a"][0] - now["b"][0]) < 0.01 and abs(now["a"][2] - now["b"][2]) > 1.9
                  and abs((now["a"][0] + now["b"][0]) / 2 - (before["a"][0] + before["b"][0]) / 2) < 0.01, str(now))
            e.act("venue_rig", id=rid, orient="vertical")
            check("it stands up as a pole on the floor", V.is_vertical(g()) and min(g()["a"][1], g()["b"][1]) == 0, str(g()))
            e.act("venue_rig", id=rid, orient="horizontal")
            e.act("venue_rig", id=rid, ceiling=True)
            check("it hangs just under the ceiling", abs(g()["a"][1] - (3 - 0.15 - 0.05)) < 0.06, str(g()))
            e.act("venue_template", name="club")
            e.act("venue_room", width=5, depth=5, height=3)
            b = V.bounds(e.venue)
            zs = e.venue["zones"]
            check("a smaller room: its zones scale into it, not squashed",
                  zs and all(b["x0"] - 0.01 <= q[0] <= b["x1"] + 0.01 and b["z0"] - 0.01 <= q[1] <= b["z1"] + 0.01
                             for z in zs for q in z["points"])
                  and all(max(q[1] for q in z["points"]) - min(q[1] for q in z["points"]) > 0.2 for z in zs), str(zs))
            e.act("add_heads", query="LED PAR 4ch", qty=1)
            n = e.patch[-1]["head_no"]
            e.act("set_place", head=n, x=0, y=0, z=1)
            e.act("set_place", head=n, x=0, y=2.6, z=1)
            h = e._head(n)
            check("a light dragged up high hangs", (h.get("stance") == "hang") or (not h.get("stance") and h.get("kind") == "truss"),
                  str((h.get("stance"), h.get("kind"))))
        finally:
            e.shutdown()
    ed = (ROOT / "web" / "js" / "stage" / "editor.js").read_text(encoding="utf-8")
    check("the editor turns rigs, keeps them in the room and frames them", 's.type === "rig")' in ed
          and "_rigDelta" in ed and "_frameRig" in ed, "")


@suite("Rigging library: shapes, trim, loads")
def test_rigging_library() -> None:
    """Rigging library: shapes from real pieces, lights round a shape, a
    shape moves and trims as one, the report's loads and parts."""
    print("Rigging library")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.room import riglib

    check("a straight 7 m run is 4 + 3", riglib.sections(7) == [4.0, 3.0], str(riglib.sections(7)))
    check("6.2 m rounds up to 6.5 (4 + 2.5)", riglib.sections(6.2) == [4.0, 2.5], str(riglib.sections(6.2)))
    circ = riglib.build("circle", diameter=6)
    check("a 6 m circle is 12 pieces, closed", len(circ) == 12 and circ[0]["a"] == circ[-1]["b"], str(len(circ)))
    gp = riglib.build("goalpost", width=5, height=3)
    check("a goal post: two poles and a truss on top", [x["kind"] for x in gp] == ["tower", "tower", "truss"], "")
    ph = fixlib.physical("qlc:Chauvet/Chauvet-Intimidator-Scan-360.qxf")
    check("a light's weight from its library file", ph.get("kg") == 5.7, str(ph))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_shape", shape="rectangle", width=14, depth=16, height=6, layout=False)
            r = e.act("rig_add", preset="circle", diameter=4, x=0, z=6, trim=4)
            check("a circle truss added as one shape", r.get("ok") and len(r["ids"]) == 8 and r["group"], str(r.get("error")))
            e.act("add_heads", query="Moving Head", qty=6)
            a = e.act("attach_heads", heads=[1, 2, 3, 4, 5, 6], rig=r["ids"][0])
            rigs = {h["mount"]["rig"] for h in e.patch}
            check("six lights spread round the circle", a.get("ok") and len(rigs) == 6 and rigs <= set(r["ids"]), str(rigs))
            first = dict(e.venue["rigging"][0])
            before = [dict(x) for x in e.venue["rigging"]]
            e.act("venue_update", id=first["id"], a=[first["a"][0] + 1, first["a"][1], first["a"][2]],
                  b=[first["b"][0] + 1, first["b"][1], first["b"][2]])
            check("moving one piece moves the shape", all(abs(n["a"][0] - o["a"][0] - 1) < 1e-6
                                                          for n, o in zip(e.venue["rigging"], before)), "")
            e.act("rig_trim", id=r["ids"][3], trim=3)
            check("trim: the shape hangs at 3 m, its lights too",
                  all(abs(x["a"][1] - 3.145) < 1e-3 for x in e.venue["rigging"]) and max(h["y"] for h in e.patch) < 3.2,
                  str([h["y"] for h in e.patch]))
            bad = e.act("rig_trim", id=r["ids"][0], trim=9)
            check("a trim above the ceiling is refused", not bad.get("ok"), "")
            e.act("rig_add", preset="straight", length=7, piece="box30", z=10, trim=4.5)
            rep = e.act("rig_report", csv=True)
            rows = {x["name"]: x for x in rep["report"]["rigs"]}
            c = rows["Circle 4 m"]
            check("circle: 8 pieces, 6 lights, 4 points, the load shared",
                  c["pieces"] == 8 and len(c["lights"]) == 6 and c["points"] == 4
                  and abs(c["per_point_kg"] - c["total_kg"] / 4) < 0.1, str(c))
            s = rows["Box truss 29 cm (F34 type)"]
            check("a 7 m truss: 35 kg, 3 points, at 4.5 m", s["self_kg"] == 35.0 and s["points"] == 3 and s["trim"] == 4.5, str(s))
            parts = {(p["model"], str(p["length"])): p["count"] for p in rep["report"]["parts"]}
            check("parts: 8 arcs, a 4 m and a 3 m", parts.get(("box30", "arc 1/8 of Ø4.0 m")) == 8
                  and parts.get(("box30", "4.0")) == 1 and parts.get(("box30", "3.0")) == 1, str(parts))
            check("the report as CSV", rep["csv"].startswith("piece,") and "Circle 4 m" in rep["csv"], "")
            check("guessed weights are said", any("guessed" in w for w in c["warnings"]), str(c["warnings"]))
            sc = e.act("venue_add", item={"kind": "screen", "x": 0, "z": 0, "w": 4, "h": 2, "d": 0.1})["item"]
            check("an LED screen mirrors the lights by default", sc["content"] == "rig", str(sc))
            e.act("venue_update", id=sc["id"], changes={"content": "clip:/media/loop.mp4"})
            e.act("venue_update", id=[o for o in e.venue["objects"] if o["kind"] == "screen"][0]["id"], changes={"content": "javascript:x"})
            check("a clip link is kept, anything else falls back to the lights",
                  [o for o in e.venue["objects"] if o["kind"] == "screen"][0]["content"] == "rig", "")
            js = stage_js()
            check("the 3D view: photo, walk, live screens", "photo(longSide" in js and "walk(on" in js and "_drawScreens" in js, "")
            pw = e.act("paperwork")
            L = pw["lights"][0]
            check("paperwork: every light with its address, kind, rig and weight",
                  pw.get("ok") and len(pw["lights"]) == 6 and L["universe"] == 1 and L["address"] == 1
                  and L["rig"] == "Circle 4 m" and L["kg"] > 0 and L["channels"] > 0, str(L))
            page = (ROOT / "web" / "plot" / "plot.js").read_text(encoding="utf-8")
            check("the plot page prints the plot, the patch sheet and the rigging",
                  '"paperwork"' in page and "function patchSheet" in page and "function rigSheet" in page
                  and "window.print" in page, "")
        finally:
            e.shutdown()


@suite("Curved rigging: arc, spiral, S curve; lights along the curve")
def test_curved_rigging() -> None:
    """Curved truss: an arc, a spiral and an S curve (and a smooth circle)
    from the rigging library - lights spread evenly along the curve, on it,
    facing along it; the 3D draws the same curve the desk places them on."""
    print("Curved rigging: arc, spiral, S curve; lights along the curve")
    from app.engine import core as eng
    from app.room import riglib
    from app.room import venue as venue_mod

    arc = riglib.build("arc", x=1, y=5, z=3, radius=5, start=20, end=160)
    mids = [venue_mod.curve_point(r, k / 4) for r in arc for k in range(5)]
    check("an arc: every point of every piece on the circle (to 1 cm), the pieces joined",
          max(abs(math.hypot(p[0] - 1, p[2] - 3) - 5) for p in mids) < 0.01
          and all(math.dist(arc[i]["b"], arc[i + 1]["a"]) < 1e-6 for i in range(len(arc) - 1)), "")
    sc = riglib.build("scurve", x=0, y=5, z=6, radius=3, start=0, end=90, rot=30)
    kink = max(abs(math.degrees((venue_mod.curve_heading(sc[i], 1) - venue_mod.curve_heading(sc[i + 1], 0) + math.pi)
                                % (2 * math.pi) - math.pi)) for i in range(len(sc) - 1))
    turns = sum(r["bend"] for r in sc[:len(sc) // 2]), sum(r["bend"] for r in sc[len(sc) // 2:])
    check("an S curve: one bend each way, smooth all along (no kink)",
          kink < 0.5 and turns[0] > 80 and turns[1] < -80, f"{kink:.2f} {turns}")
    sp = riglib.build("spiral", x=-6, y=3, z=5, radius=2, radius_end=1.2, turns=2.5, rise=1.4)
    check("a spiral: winds 2.5 times round, rising 3.5 m, narrowing to 1.2 m",
          abs(sum(r["bend"] for r in sp) - 900) < 3 and abs(sp[-1]["b"][1] - sp[0]["a"][1] - 3.5) < 0.01
          and abs(math.hypot(sp[-1]["b"][0] + 6, sp[-1]["b"][2] - 5) - 1.2) < 0.01, "")
    v = venue_mod.normalise({"version": 2, "rigging": [{"kind": "truss", "a": [0, 4, 0], "b": [2, 4, 0], "bend": 500},
                                         {"kind": "truss", "a": [0, 4, 2], "b": [2, 4, 2]}]})
    check("a piece keeps its bend (kept in range); a straight one has none",
          v["rigging"][0]["bend"] == 179 and "bend" not in v["rigging"][1], str(v["rigging"]))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_shape", shape="rectangle", width=24, depth=24, height=10, layout=False)
            s = e.act("rig_add", preset="spiral", radius=2, radius_end=1.2, turns=2.5, rise=1.4, x=-6, z=5, trim=3)
            a = e.act("rig_add", preset="arc", radius=5, start=200, end=340, x=0, z=4, trim=5)
            c = e.act("rig_add", preset="scurve", radius=3, start=0, end=90, x=0, z=12, trim=5.5)
            check("spiral, arc and S curve added, each one shape",
                  s.get("ok") and a.get("ok") and c.get("ok") and s["group"] and a["group"] and c["group"], str((s.get("error"), a.get("error"))))
            e.act("add_heads", query="Moving Head", qty=12)
            r = e.act("attach_heads", heads=list(range(1, 11)), rig=s["ids"][3])
            on = sorted((h for h in e.patch if h["head_no"] <= 10), key=lambda h: h["y"])
            rigs = {x["id"]: x for x in e.venue["rigging"]}
            where = []
            for h in on:
                m = h["mount"]
                p = venue_mod.curve_point(rigs[m["rig"]], m["t"])
                where.append(p)
            gaps = [venue_mod.length(x) for x in e.venue["rigging"] if x.get("group") == s["group"]]
            per = sum(gaps) / 10
            # how far along the curve each one is
            members = [x for x in e.venue["rigging"] if x.get("group") == s["group"]]
            along = []
            for h in on:
                k = next(i for i, x in enumerate(members) if x["id"] == h["mount"]["rig"])
                along.append(sum(venue_mod.length(x) for x in members[:k]) + venue_mod.length(members[k]) * h["mount"]["t"])
            steps = [along[i + 1] - along[i] for i in range(9)]
            check("ten lights spread evenly along the spiral (as far apart as each other)",
                  r.get("ok") and max(abs(x - per) for x in steps) < 0.05, f"{per:.2f} {[round(x, 2) for x in steps]}")
            check("...each hung under the truss, on the curve",
                  all(h["stance"] == "hang" and abs(h["x"] - p[0]) < 1e-3 and abs(h["z"] - p[2]) < 1e-3 and h["y"] < p[1]
                      for h, p in zip(on, where)), "")
            yaw_err = 0.0
            for h in on:
                m = h["mount"]
                want = math.degrees(-venue_mod.curve_heading(rigs[m["rig"]], m["t"]))
                d = ((e._head_yaw(h) - want + 90) % 180) - 90               # facing along it, either way round
                yaw_err = max(yaw_err, abs(d))
            check("...each facing along the curve where it hangs (as the 3D turns it)", yaw_err < 0.5, f"{yaw_err:.2f}")
            e.act("attach_heads", heads=[11, 12], rig=a["ids"][0])
            check("two lights on the arc sit on its circle",
                  all(abs(math.hypot(h["x"], h["z"] - 4) - 5) < 0.02 for h in e.patch if h["head_no"] in (11, 12)), "")
            t = e.act("rig_trim", id=s["ids"][0], trim=2.5)
            low = min(min(x["a"][1], x["b"][1]) - x["size"] / 2 for x in e.venue["rigging"] if x.get("group") == s["group"])
            high = max(x["b"][1] for x in e.venue["rigging"] if x.get("group") == s["group"])
            check("trimming a spiral moves it whole (its rise kept), its lights with it",
                  t.get("ok") and abs(low - 2.5) < 1e-3 and abs(high - low - 3.5 - 0.145) < 0.01, f"{low} {high}")
            rep = e.act("rig_report")["report"]
            parts = [p["length"] for p in rep["parts"] if isinstance(p["length"], str)]
            check("the rigging report lists curved sections by their radius",
                  any(p.startswith("curved, radius 5.0") for p in parts) and any(p.startswith("curved, radius 3.0") for p in parts), str(parts))
            pts = json.dumps([[x["a"], x["b"], x.get("bend", 0)] for x in e.venue["rigging"] if x.get("group") == a["group"]])
        finally:
            e.shutdown()
    venue_js = (ROOT / "web" / "js" / "stage" / "venue.js").as_uri()
    got = _node_stage(
        f"const V=await import({json.dumps(venue_js)});"
        f"const rs={pts}.map(([a,b,bend])=>({{id:'x',kind:'truss',size:0.29,a,b,bend}}));"
        "const out=rs.map(r=>[0,0.25,0.5,0.75,1].map(t=>V.curvePoint(r,t).toArray()));"
        "const built=V.buildVenue({room:{width:24,depth:24,height:10,back:-1,ceiling:'open',floor:'concrete',outline:[]},"
        "rigging:rs.map((r,i)=>({...r,id:'r'+i,group:'g'})),objects:[],zones:[],cameras:[],crowd:{show:false}},[],{people:false});"
        "const T=await import('three');const box=new T.Box3().setFromObject(built.items.get('r3'));"
        "console.log(JSON.stringify({out,box:[box.min.toArray(),box.max.toArray()]}))")
    if got.get("_skip"):
        print("   (no Node.js here: the 3D's curve is not checked)")
        return
    want = [[venue_mod.curve_point({"a": a_, "b": b_, "bend": bd}, t) for t in (0, 0.25, 0.5, 0.75, 1)]
            for a_, b_, bd in json.loads(pts)]
    worst = max((math.dist(p, q) for row, wrow in zip(got.get("out") or [], want) for p, q in zip(row, wrow)), default=9)
    check("the 3D's curve is the desk's (the same points to the mm)", bool(got.get("out")) and worst < 1e-3, str(got)[:300])
    b = got.get("box") or [[0, 0, 0], [0, 0, 0]]
    mid = venue_mod.curve_point({"a": json.loads(pts)[3][0], "b": json.loads(pts)[3][1], "bend": json.loads(pts)[3][2]}, 0.5)
    check("...and its truss is drawn round that curve (the lattice round the middle of the piece)",
          all(b[0][i] - 0.3 <= mid[i] <= b[1][i] + 0.3 for i in range(3)), str(b))
    rd = (ROOT / "web" / "app" / "room" / "rigdialog.js").read_text(encoding="utf-8")
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("Arc / Spiral / S curve in the rigging library, and as tiles under Arrange, Add",
          all(k in rd for k in ('["arc", "Arc"', '["spiral", "Spiral"', '["scurve", "S curve"'))
          and all(k in vp for k in ('rigShapes("arc")', 'rigShapes("spiral")', 'rigShapes("scurve")', 'rigShapes("circle")')), "")


@suite("Curved truss: snap to the curve, the shape changes as one")
def test_curve_snap_and_shape() -> None:
    """A light snaps onto a curved truss where the curve really is (not the
    straight line between a piece's ends), in the desk and in Arrange; and
    turning / resizing one piece of a curve changes the whole shape (or is
    refused in plain words) - the curve never breaks."""
    print("Curved truss: snap to the curve, the shape changes as one")
    from app.engine import core as eng
    from app.room import riglib
    from app.room import venue as venue_mod

    arc = riglib.build("arc", x=0, y=5, z=4, radius=5, start=200, end=340, segments=4)
    r = arc[1]
    want = 0.37
    on = venue_mod.curve_point(r, want)
    out = [on[0] * 1.06, on[1], 4 + (on[2] - 4) * 1.06]           # 30 cm outside the curve
    t, q = venue_mod.curve_nearest(r, out)
    chord_t, chord_q = venue_mod.curve_nearest({**r, "bend": 0}, out)
    check("the nearest point is on the curve, not on the straight line between the ends (over 10 cm off)",
          abs(t - want) < 0.01 and abs(math.dist(q, out) - 0.3) < 0.01 and math.dist(chord_q, q) > 0.1,
          f"{t:.3f} {math.dist(q, out):.3f} {math.dist(chord_q, q):.3f}")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_shape", shape="rectangle", width=24, depth=24, height=10, layout=False)
            a = e.act("rig_add", preset="arc", radius=5, start=200, end=340, x=0, z=8, trim=5, segments=4)
            pieces = [x for x in e.venue["rigging"] if x.get("group") == a["group"]]
            p1 = pieces[1]
            mid = venue_mod.curve_point(p1, 0.5)
            e.act("add_heads", query="Moving Head", qty=1)
            n = e.patch[-1]["head_no"]
            e.act("set_place", head=n, x=mid[0], y=mid[1] - 0.4, z=mid[2], snap=True)
            h = e._head(n)
            check("a light dropped under the middle of a curved piece snaps onto it, on the curve",
                  (h.get("mount") or {}).get("rig") == p1["id"] and abs(h["mount"]["t"] - 0.5) < 0.02
                  and math.hypot(h["x"] - mid[0], h["z"] - mid[2]) < 0.02, str((h.get("mount"), h["x"], h["z"])))
            before = {x["id"]: dict(x) for x in pieces}
            r = e.act("venue_rig", id=p1["id"], turn=90)
            after = [x for x in e.venue["rigging"] if x.get("group") == a["group"]]
            joined = all(math.dist(after[i]["b"], after[i + 1]["a"]) < 0.01 for i in range(len(after) - 1))
            check("turning one piece of a curve turns the whole shape: still joined, the same bends",
                  r.get("ok") and joined and all(x["bend"] == before[x["id"]]["bend"] for x in after)
                  and "whole shape" in r.get("summary", ""), str(r.get("error") or r.get("summary")))
            h = e._head(n)
            p1now = venue_mod.rig(e.venue, p1["id"])
            check("...its light goes round with it, still on the curve",
                  math.dist([h["x"], h["z"]], [venue_mod.curve_point(p1now, h["mount"]["t"])[i] for i in (0, 2)]) < 0.01, "")
            old_len = venue_mod.length(p1now)
            r = e.act("venue_rig", id=p1["id"], length=old_len * 1.5)
            after = [x for x in e.venue["rigging"] if x.get("group") == a["group"]]
            check("resizing one piece of a curve resizes the whole shape (half as big again), still joined",
                  r.get("ok") and abs(venue_mod.length(after[1]) - old_len * 1.5) < 0.02
                  and all(math.dist(after[i]["b"], after[i + 1]["a"]) < 0.01 for i in range(len(after) - 1)), str(r.get("error")))
            r = e.act("venue_rig", id=p1["id"], orient="vertical")
            check("standing a curved piece up is refused, in plain words",
                  not r["ok"] and "part of a curve" in (r.get("error") or ""), str(r))
            cur = venue_mod.rig(e.venue, p1["id"])
            r = e.act("venue_update", id=p1["id"], changes={"a": [cur["a"][0] + 1, cur["a"][1], cur["a"][2]]})
            check("moving one end of a curved piece on its own is refused (the curve would break)",
                  not r["ok"] and "part of a curve" in (r.get("error") or ""), str(r))
            r = e.act("venue_update", id=p1["id"], changes={"a": [cur["a"][0] + 1, cur["a"][1], cur["a"][2]],
                                                           "b": [cur["b"][0] + 1, cur["b"][1], cur["b"][2]]})
            moved = [x for x in e.venue["rigging"] if x.get("group") == a["group"]]
            check("...moving it whole still moves the whole shape", r["ok"] and all(math.dist(moved[i]["b"], moved[i + 1]["a"]) < 0.01
                                                                                    for i in range(len(moved) - 1)), str(r.get("error")))
        finally:
            e.shutdown()
    venue_js = (ROOT / "web" / "js" / "stage" / "venue.js").as_uri()
    got = _node_stage(
        f"const V=await import({json.dumps(venue_js)});const T=await import('three');"
        f"const r={json.dumps(r_ := {**arc[1], 'id': 'x'})};"
        f"const n=V.curveNearest(r,new T.Vector3(...{json.dumps(out)}));"
        "console.log(JSON.stringify({t:n.t,p:n.point.toArray()}))")
    if got.get("_skip"):
        print("   (no Node.js here: Arrange's snap is not checked)")
    else:
        check("Arrange's snap finds the same point as the desk", abs(got.get("t", 9) - t) < 1e-3, str(got))
    del r_
    ed = (ROOT / "web" / "js" / "stage" / "editor.js").read_text(encoding="utf-8")
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("Arrange: snaps on the curve, no end handles on a curve's piece, the inspector says the shape changes as one",
          "curveNearest(r, p)" in ed and "if (!it.bend)" in ed and "A piece of a curve: its length, height and turn change the whole shape." in vp, "")
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    check("Arrange works in every view: a flat view keeps Arrange on, and Arrange opens on the plan",
          "(Arrange works in every view)" in sp and 'if (stage.proj !== "top") stage.setProjection("top")' in vp, "")


@suite("Align / distribute rigging and objects")
def test_align_rigging() -> None:
    """Arrange: line up and spread rigging and objects; a shape moves as
    one, lights on a rig go with it, one undo step."""
    print("align / distribute rigging")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_shape", shape="rectangle", width=14, depth=16, height=6, layout=False)
            t = [e.act("rig_add", preset="straight", length=4, x=x, z=z, trim=tr)["id"]
                 for x, z, tr in ((-3, 2, 4.0), (1, 5, 4.5), (2, 11, 3.6))]
            e.act("add_heads", query="Moving Head", qty=1)
            e.act("attach_heads", heads=[1], rig=t[2])
            mid = lambda r: [(r["a"][k] + r["b"][k]) / 2 for k in range(3)]  # noqa: E731
            rig = lambda i: next(r for r in e.venue["rigging"] if r["id"] == i)  # noqa: E731
            n_undo = len(e._undo)
            r = e.act("venue_align", ids=t, how="spread-z")
            zs = [round(mid(rig(i))[2], 3) for i in t]
            check("spread in depth: evenly between the outermost", r.get("ok") and zs == [2.0, 6.5, 11.0], str(zs) + str(r.get("error")))
            check("...in one undo step", len(e._undo) == n_undo + 1, "")
            y0 = e.patch[0]["y"]
            e.act("venue_align", ids=t, how="height")
            ys = {round(mid(rig(i))[1], 3) for i in t}
            check("same height: all at the middle one", len(ys) == 1, str(ys))
            check("...the light on a rig goes with it", e.patch[0]["y"] != y0 and abs(e.patch[0]["y"] - list(ys)[0]) < 0.6, str(e.patch[0]["y"]))
            e.act("venue_align", ids=t[:2], how="left")
            check("left: the middles line up with the leftmost", abs(mid(rig(t[0]))[0] - mid(rig(t[1]))[0]) < 1e-6
                  and abs(mid(rig(t[0]))[0] + 3) < 1e-6, str(mid(rig(t[1]))))
            o = [e.act("venue_add", item={"kind": "speaker", "x": x, "z": 3})["id"] for x in (-4, 0.5, 4)]
            e.act("venue_align", ids=o, how="spread-x")
            xs = [next(q for q in e.venue["objects"] if q["id"] == i)["x"] for i in o]
            check("objects spread across too", xs == [-4, 0, 4], str(xs))
            c = e.act("rig_add", preset="circle", diameter=4, x=0, z=8, trim=4)
            before = [dict(x) for x in e.venue["rigging"] if x.get("group") == c["group"]]
            e.act("venue_align", ids=[c["ids"][0], c["ids"][3], t[0]], how="centre-x")
            after = [x for x in e.venue["rigging"] if x.get("group") == c["group"]]
            dx = after[0]["a"][0] - before[0]["a"][0]
            check("a shape moves as one (its pieces count once)",
                  all(abs(a["a"][0] - b["a"][0] - dx) < 1e-6 for a, b in zip(after, before)), str(dx))
            check("too few, a zone, or an unknown way are refused",
                  not e.act("venue_align", ids=t[:1], how="left").get("ok")
                  and not e.act("venue_align", ids=t[:2], how="spread-x").get("ok")
                  and not e.act("venue_align", ids=t, how="sideways").get("ok"), "")
        finally:
            e.shutdown()


@suite("Arrange: turning and moving trusses and objects")
def test_arrange_turn_and_move() -> None:
    """Arrange: a truss or object turned past 90 degrees kept a wrong angle
    (three.js reads .rotation in XYZ order, which wraps there), a turned
    truss jumped when the engine slid it back inside the room, a rebuild in
    the middle of a drag put the piece back, and a piece of a circle moved
    alone (its ends, rounded to the cm, differed by a few mm)."""
    print("Arrange: turning and moving trusses and objects")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "shows")
        try:
            e.act("show_template", name="club")
            e.act("rig_add", preset="circle", piece="box30", x=0, z=6, diameter=4)
            circle = [dict(r) for r in e.venue["rigging"] if r.get("group")]
            first = circle[0]
            # the editor rounds each end to the cm: 1.414 + 1 -> 2.41
            r2 = lambda v: round(v, 2)  # noqa: E731
            a = [r2(first["a"][0] + 1), first["a"][1], first["a"][2]]
            b = [r2(first["b"][0] + 1), first["b"][1], first["b"][2]]
            e.act("venue_update", id=first["id"], changes={"a": a, "b": b})
            moved = {r["id"]: r for r in e.venue["rigging"] if r.get("group")}
            check("a circle's piece moved 1 m: the whole circle comes along",
                  all(abs(moved[r["id"]]["a"][0] - r["a"][0] - 1) < 0.02 for r in circle),
                  str([round(moved[r["id"]]["a"][0] - r["a"][0], 3) for r in circle]))
            # the whole shape turned in one step (Arrange's rotate on a piece)
            now = [moved[r["id"]] for r in circle]
            mx = sum(p[0] for r in now for p in (r["a"], r["b"])) / (2 * len(now))
            mz = sum(p[2] for r in now for p in (r["a"], r["b"])) / (2 * len(now))
            turn = lambda p: [round(mx + (p[2] - mz), 3), p[1], round(mz - (p[0] - mx), 3)]  # noqa: E731 - 90 degrees
            n0 = len(e._undo)
            r = e.act("venue_update", id=now[0]["id"], changes={
                "a": turn(now[0]["a"]), "b": turn(now[0]["b"]),
                "pieces": [{"id": x["id"], "a": turn(x["a"]), "b": turn(x["b"])} for x in now[1:]]})
            after = {x["id"]: x for x in e.venue["rigging"] if x.get("group")}
            check("a shape turned as a whole: every piece where it was sent", r.get("ok") and all(
                abs(after[x["id"]]["a"][0] - turn(x["a"])[0]) < 0.02 and abs(after[x["id"]]["a"][2] - turn(x["a"])[2]) < 0.02
                for x in now), str(r.get("error")))
            check("...one undo step", len(e._undo) == n0 + 1, f"{n0} -> {len(e._undo)}")
            bad = e.act("venue_update", id=now[0]["id"], changes={"a": now[0]["a"], "b": now[0]["b"],
                                                                 "pieces": [{"id": "r1", "a": [0, 4, 0], "b": [1, 4, 0]}]})
            check("...only the same shape's pieces", not bad.get("ok") and "same shape" in (bad.get("error") or ""))
        finally:
            e.shutdown()
    ed = (ROOT / "web" / "js" / "stage" / "editor.js").read_text(encoding="utf-8")
    check("the editor reads a turn as a heading (YXZ), not .rotation.y (XYZ wraps past 90 degrees)",
          '"YXZ").y' in ed and "rotation.y - s.startRot.y" not in ed and "-this.proxy.rotation.y" not in ed)
    check("a turned truss is slid inside the room in the preview, as the engine does", "_turnRig(" in ed and "shift" in ed)
    check("a piece of a shape: the preview moves and turns the whole shape", "s.mates" in ed and "_turnShape(" in ed)
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    check("no rebuild in the middle of a drag", "stage.editor.busy" in sp)
    check("a truss slid sideways goes exactly where it's dragged: no ceiling snap, no joining ends",
          "const vertical = (ax !== \"XYZ\" && /Y/.test(ax))" in ed and "this._showJoint(null)" in ed)
    check("the gizmo stays on a piece the room stops, and goes back onto it after the update",
          "this.proxy.position.copy(s.start).add(dd)" in ed and 'return this.select({ type: "item", id: s.id, alone: s.alone }, { silent: true })' in ed)


@suite("Pods and copies with their lights")
def test_pods_and_copies() -> None:
    """Copies of lights, a truss copied with its lights, and pods: a truss
    with its lights saved and put into the room again, each one undo step."""
    print("pods, duplicate with lights, copy lights")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=3, universe=1, address=1)
            r = e.act("venue_add", item={"kind": "truss", "a": [-3, 4, 2], "b": [3, 4, 2], "name": "Front"})
            rig = r["id"]
            heads = [h["head_no"] for h in e.patch]
            e.act("attach_heads", heads=heads, rig=rig)
            r = e.act("duplicate_heads", heads=[heads[0]], dx=0.5)
            new = [h for h in e.patch if h["head_no"] not in heads]
            check("a light copied: a new light at the next free address, 50 cm along",
                  r["ok"] and len(new) == 1 and new[0]["model"] == e.patch[0]["model"] and new[0]["address"] != e.patch[0]["address"], str(r.get("error")))
            e.act("undo")
            r = e.act("venue_duplicate", id=rig, dx=0, dz=2)
            on = [h for h in e.patch if (h.get("mount") or {}).get("rig") == r.get("id")]
            check("a truss duplicated with its lights", r["ok"] and len(on) == 3, str(r.get("error")))
            e.act("undo")
            check("...one undo takes both away", len(e.patch) == 3 and len(e.venue["rigging"]) == 1, "")
            r = e.act("pod_save", id=rig, name="Front pod")
            got = e.act("pod_list")
            check("a truss saved as a pod, with its lights", r["ok"] and [p["lights"] for p in got["pods"]] == [3], str(got))
            r = e.act("pod_insert", key=got["pods"][0]["key"], x=0, z=6)
            it = next((x for x in e.venue["rigging"] if x["id"] == r.get("id")), None)
            on = [h for h in e.patch if (h.get("mount") or {}).get("rig") == r.get("id")]
            check("...put into the room again where it was asked, its lights hung on it",
                  r["ok"] and it and abs(it["a"][2] - 6) < 0.01 and len(on) == 3, str(r.get("error")))
            e.act("undo")
            check("...in one undo step", len(e.patch) == 3 and len(e.venue["rigging"]) == 1, "")
        finally:
            e.shutdown()
    pc = (ROOT / "web" / "app" / "room" / "plotcheck.js").read_text(encoding="utf-8")
    check("Check the plot finds lights outside, not hung, into walls, and trusses too low over the stage",
          all(k in pc for k in ('kind: "outside"', 'kind: "floating"', 'kind: "wall"', 'kind: "headroom"', "st.height + 2")), "")
