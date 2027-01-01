"""The room: shapes, sets, furniture, zones, sky, where the DJ stands."""
from __future__ import annotations

import base64
import io
import json
import math
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, _node_stage, _node_three, _which, aitools_more, check, stage_js, suite


@suite("venue")
def test_venue() -> None:
    """The room: templates, rigging, mounting, placement and the feeds."""
    print("venue (templates, rigging, mounts, placement)")

    from app.engine import core as eng
    from app.connect import merge
    from app.room import venue as V

    # --- the model on its own ------------------------------------------
    junk = V.normalise({"version": 2, "room": {"width": "x", "depth": -3},
                        "rigging": [{"kind": "nope"}, "junk", {"kind": "truss", "a": [0, 5, 1]}],
                        "zones": [{"kind": "dancefloor", "points": [[0, 0]]}]})
    check("junk normalises to a valid, auto venue",
          junk["auto"] and junk["room"]["width"] == 0
          and [r["kind"] for r in junk["rigging"]] == ["truss"] and junk["zones"] == [],
          json.dumps(junk)[:200])
    for key in V.TEMPLATES:
        t = V.template(key)
        w, d, h = V.dims(t)
        ids = [x["id"] for k in ("rigging", "objects", "zones") for x in t[k]]
        check(f"template {key} is a real room with unique ids",
              w > 0 and d > 0 and h > 0 and not t["auto"] and len(ids) == len(set(ids))
              and V.normalise(t) == t, f"{w}x{d}x{h} {len(ids)}")
    club = V.template("club")
    check("a club has trusses, a dance floor and a DJ booth",
          sum(r["kind"] == "truss" for r in club["rigging"]) >= 3
          and any(z["kind"] == "dancefloor" for z in club["zones"])
          and any(o["kind"] == "dj_booth" for o in club["objects"]), "")
    truss = {"id": "r1", "kind": "truss", "a": [-4, 5, 3], "b": [4, 5, 3], "size": 0.3}
    hung = V.mount_position(truss, 0.5)
    check("a light hangs under a horizontal truss",
          hung["orient"] == "hang" and hung["y"] < 5 and hung["x"] == 0, json.dumps(hung))
    over = V.mount_position(truss, 0.25, "stand")
    check("or stands on top of it when asked", over["y"] > 5 and over["x"] == -2, json.dumps(over))
    tower = {"id": "r2", "kind": "tower", "a": [2, 0, 3], "b": [2, 4, 3], "size": 0.3}
    check("a light high on a tower hangs (so it can tilt down to the floor)",
          V.mount_position(tower, 1)["orient"] == "hang", "")
    check("...and one low on it stands", V.mount_position(tower, 0.25)["orient"] == "stand", "")
    slots = V.free_slots(truss, [0.5], 3, 1.0)
    check("free slots keep their spacing and avoid a taken one",
          len(slots) == 3 and all(abs(a - 0.5) * 8 >= 0.79 for a in slots)
          and all(abs(a - b) * 8 >= 0.79 for a in slots for b in slots if a != b), str(slots))
    near = V.nearest_rig({"rigging": [truss, tower]}, 1.0, 4.8, 3.2)
    check("nearest rig finds the truss under a point",
          near and near[0]["id"] == "r1" and abs(near[1] - 0.625) < 1e-6, str(near and near[1]))
    check("nothing is near a point in mid-air",
          V.nearest_rig({"rigging": [truss]}, 0, 1, 12) is None, "")
    old = V.normalise({"width_m": 12, "depth_m": 8, "height_m": 6,
                       "surfaces": [{"kind": "truss", "x1": -5, "y1": 5, "z1": 2,
                                     "x2": 5, "y2": 5, "z2": 2}]})
    check("an old show's room converts, keeping its truss",
          old["version"] == 2 and old["stage"]["width"] == 12
          and old["rigging"][0]["a"] == [-5.0, 5.0, 2.0], json.dumps(old)[:200])

    # --- BLACKOUT reaches lights with no dimmer ---------------------------
    head = {"head_no": 1, "map": ["pan", "tilt", "strobe", "red", "green", "blue"]}
    prog = {1: {"strobe": 255, "red": 200, "green": 100}}
    out = merge.resolve_head(head, prog, [], blackout=True)
    check("blackout closes the gate of a dimmer-less head",
          out["strobe"] == 0 and out["red"] == 0 and out["green"] == 0, str(out))
    half = merge.resolve_head(head, prog, [], master=50)
    check("the grand master scales its colour instead",
          half["red"] == 100 and half["strobe"] == 255, str(half))

    # --- the engine --------------------------------------------------------
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "v.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            check("a new engine has no drawn room", e.venue["auto"] is True, "")
            check("ensure_venue gives an empty desk a club",
                  e.ensure_venue() and e.venue["template"] == "club", "")
            check("but never replaces one", e.ensure_venue() is False, "")
            r = e.act("add_heads", query="Moving Head Spot 16ch", qty=6)
            movers = [h for h in e.patch if h["model"].startswith("Moving")]
            check("new moving heads are mounted on trusses",
                  r["ok"] and all(h.get("mount") and h["stance"] == "hang" for h in movers),
                  json.dumps([h.get("mount") for h in movers]))
            check("spread apart, not piled up",
                  len({(h["x"], h["z"]) for h in movers}) == 6, "")
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            pars = [h for h in e.patch if h["model"].startswith("LED PAR")]
            stage = e.venue["stage"]
            check("PARs stand on the stage deck",
                  all(h["stance"] == "stand" and h["y"] == stage["height"] for h in pars),
                  json.dumps([(h["y"], h.get("stance")) for h in pars]))
            rig_id = movers[0]["mount"]["rig"]
            riders = [h["head_no"] for h in e.patch if (h.get("mount") or {}).get("rig") == rig_id]
            rig = V.rig(e.venue, rig_id)
            before = {n: e._head(n)["z"] for n in riders}
            r = e.act("venue_update", id=rig_id, changes={
                "a": [rig["a"][0], rig["a"][1], rig["a"][2] + 1.5],
                "b": [rig["b"][0], rig["b"][1], rig["b"][2] + 1.5]})
            check("moving a truss carries its lights",
                  r["ok"] and all(abs(e._head(n)["z"] - before[n] - 1.5) < 1e-6 for n in riders),
                  r.get("error") or "")
            e.act("undo")
            check("and undo puts truss and lights back",
                  all(abs(e._head(n)["z"] - before[n]) < 1e-6 for n in riders)
                  and V.rig(e.venue, rig_id)["a"] == rig["a"], "")
            n = riders[0]
            e.act("set_place", head=n, x=0, y=0, z=9)
            h = e._head(n)
            check("dragging a light off its truss frees it and it stands",
                  not h.get("mount") and h["kind"] == "floor", json.dumps(h.get("mount")))
            pos = V.mount_position(V.rig(e.venue, rig_id), 0.5)
            r = e.act("set_place", head=n, x=pos["x"] + 0.2, y=pos["y"] + 0.1,
                      z=pos["z"], snap=True)
            check("snap puts it back on the nearest truss",
                  r["ok"] and (r["mount"] or {}).get("rig") == rig_id, json.dumps(r)[:200])
            r = e.act("attach_heads", heads=[p["head_no"] for p in pars], rig=rig_id)
            check("attach_heads hangs a set of lights along one rig",
                  r["ok"] and all((e._head(p["head_no"]).get("mount") or {}).get("rig") == rig_id
                                  for p in pars), r.get("error") or r.get("summary"))
            r = e.act("venue_remove", id=rig_id)
            check("removing a rig frees its lights in place",
                  r["ok"] and len(r["freed"]) >= 4
                  and not any((h.get("mount") or {}).get("rig") == rig_id for h in e.patch), "")
            e.act("undo")
            r = e.act("venue_add", item={"kind": "truss", "name": "Side",
                                         "a": [-3, 4, 9], "b": [3, 4, 9]})
            check("venue_add returns the new item's id",
                  r["ok"] and V.rig(e.venue, r["id"]) is not None, json.dumps(r)[:200])
            side = r["id"]
            floor = [h for h in e.patch if h["model"].startswith("LED PAR")][:3]
            for h in floor:                          # start them on the floor
                e.act("set_place", head=h["head_no"], rig="", x=0, y=0, z=10)
            r = e.act("place_many", rig=side, moves=[
                {"head": h["head_no"], "x": -1 + i, "y": 3.7, "z": 9.1}
                for i, h in enumerate(floor)])
            placed = [e._head(h["head_no"]) for h in floor]
            check("dropping a selection on a truss hangs every light on it",
                  r["ok"] and all((h.get("mount") or {}).get("rig") == side for h in placed),
                  r.get("error") or json.dumps([h.get("mount") for h in placed]))
            check("floor lights dropped on a truss hang under it",
                  all(h["stance"] == "hang" and h["y"] < 4 for h in placed),
                  json.dumps([(h.get("stance"), h["y"]) for h in placed]))
            check("each at the point nearest where it landed",
                  sorted(round(h["x"]) for h in placed) == [-1, 0, 1],
                  str([h["x"] for h in placed]))
            e.act("undo")
            check("the whole drop is one undo step",
                  not any((e._head(h["head_no"]).get("mount") or {}).get("rig") == side
                          for h in floor), "")
            check("an unknown kind is refused",
                  e.act("venue_add", item={"kind": "spaceship"})["ok"] is False, "")
            r = e.act("venue_template", name="warehouse")
            rigs = {x["id"]: x for x in e.venue["rigging"]}
            check("a template swap hangs the lights in the new room: each on a truss there, none in mid air",
                  r["ok"] and all(h["mount"]["rig"] in rigs for h in e.patch if h.get("mount"))
                  and e._floating() == ([], []), str([(h["head_no"], h["x"], h["y"], h["z"]) for h in e.patch]))
            check("an unknown template is refused, listing the real ones",
                  "club" in (e.act("venue_template", name="moon")["error"] or ""), "")
            r = e.act("venue_crowd", density=0.2, style="simple")
            check("the crowd is a venue setting",
                  e.venue["crowd"] == {"style": "simple", "density": 0.2, "show": True}, "")
            r = e.act("venue_camera", name="FOH", pos=[0, 3, 20], target=[0, 2, 3])
            check("a saved view is kept", e.venue["cameras"][0]["name"] == "FOH", "")
            info = e.act("venue_info")
            check("venue_info summarises for the AI",
                  info["ok"] and info["venue"]["rigging"] and info["templates"], "")
            check("venue_info is read-only (no undo step)",
                  "venue_info" in eng._READ_ONLY, "")
            e.act("set_lock", state="locked")
            check("the patch lock also freezes the venue",
                  e.act("venue_add", item={"kind": "pillar"})["ok"] is False, "")
            e.act("set_lock", state="design")
            e.act("save_show", name="room")
            e2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
            try:
                e2.act("load_show", name="room")
                check("the venue travels with the show file",
                      e2.venue["template"] == "warehouse"
                      and e2.venue["cameras"][0]["name"] == "FOH", "")
            finally:
                e2.shutdown()
        finally:
            e.shutdown()

    # --- floor plans ----------------------------------------------------------
    from app import main as main_mod
    png = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 64).decode()
    old_data = main_mod.config.DATA
    with tempfile.TemporaryDirectory() as td:
        main_mod.config.DATA = Path(td)
        try:
            got = main_mod.save_underlay({"data": "data:image/png;base64," + png})
            check("a PNG floor plan is stored by content",
                  len(got["id"]) == 32 and main_mod.underlay_path(got["id"]) is not None, str(got))
            check("a path in the id finds nothing",
                  main_mod.underlay_path("../" + got["id"]) is not None
                  and main_mod.underlay_path("../../etc/passwd") is None, "")
            try:
                main_mod.save_underlay({"data": base64.b64encode(b"%PDF-1.4 junk").decode()})
                refused = False
            except ValueError:
                refused = True
            check("a non-image is refused (PDFs are rendered in the browser)", refused, "")
        finally:
            main_mod.config.DATA = old_data


@suite("My venues: saved per venue, any room shape, poles")
def test_my_venues() -> None:
    """A venue is saved on its own - room (any shape), rigging (horizontal
    truss, vertical poles), zones and, if wanted, the lights in it - and
    opened again at the next gig there, with or without its lights."""
    print("My venues (save / open / delete; room shape; poles; with or without lights)")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "v.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", key="club")
            e.act("venue_room", outline=[[-7, 0], [7, 0], [7, 6], [3, 6], [3, 12], [-7, 12]])
            r = e.act("venue_add", item={"kind": "pipe", "name": "Pole", "a": [2, 0, 4], "b": [2, 3, 4]})
            pole = next((x for x in e.venue["rigging"] if x["name"] == "Pole"), None)
            check("a vertical pole is a pipe standing up", r.get("ok") and pole and pole["a"][1] == 0 and pole["b"][1] == 3,
                  str(pole))
            e.act("add_heads", query="LED PARty RGBW", qty=6)
            r = e.act("venue_save", name="Tom's Bar")
            check("save the venue with its lights", r.get("ok") and (tmp / "s" / "venues" / "Toms Bar.json").exists(), str(r))
            lst = e.snapshot().get("venues") or []
            check("...it is listed (name, shape, rigging, lights)",
                  lst and lst[0]["name"] == "Tom's Bar" and lst[0]["lights"] == 6, str(lst))
            check("...and a saved venue is not listed as a show", "venues" not in e._show_names(), str(e._show_names()))
            e.act("venue_template", key="ballroom")
            e.act("patch_clear")
            r = e.act("venue_open", name="Tom's Bar", lights=False)
            check("open it again: the room comes back (room only keeps the patch)",
                  r.get("ok") and any(x["name"] == "Pole" for x in e.venue["rigging"]) and not e.patch, str(r))
            e.act("venue_open", name="tom's bar")
            check("...or with its lights (name in any case)", len(e.patch) == 6, str(len(e.patch)))
            check("the room shape survives the round trip", len((e.venue.get("room") or {}).get("outline") or []) == 6,
                  str((e.venue.get("room") or {}).get("outline")))
            check("an unknown venue is refused", not e.act("venue_open", name="Nowhere").get("ok"), "")
            e.act("venue_delete", name="Tom's Bar")
            check("delete a saved venue", not (e.snapshot().get("venues") or []), "")
        finally:
            e.shutdown()
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    pbj = (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8")
    stj = stage_js()
    tbj = (ROOT / "web" / "app" / "shell" / "topbar.js").read_text(encoding="utf-8")
    check("less clutter: every executor in its place (an empty one a quiet Record here), short 3D labels, a plain-words status bar",
          "Record here" in pbj and "firstEmpty" not in pbj and "placed.some(" in stj and "let clash = taken(sy)" in stj
          and "Safe to program: nothing reaches the lights" in tbj, "")
    fxj = (ROOT / "web" / "app" / "program" / "fxpanel.js").read_text(encoding="utf-8")
    check("SFX: CO2 hold + 0.5 / 1 / 3 s shots, confetti only after a 1 s hold, haze levels",
          "HOLD TO FIRE" in fxj and "[0.5, 1, 3]" in fxj and "confettiButton" in fxj
          and "}, 1000);" in fxj and '"prog-haze"' in fxj, "")
    check("Arrange is one panel beside the room: Add, Draw, Room, then the picked thing's settings",
          all(k in html for k in ('id="arrange-panel"', 'data-arr="add"', 'data-arr="draw"', 'data-arr="room"',
                                  'id="arr-item"', 'id="venue-inspector"', 'id="vt-done"'))
          and all(k in vp for k in ("function paintAdd(", "function paintDraw(", "function paintRoom("))
          and '"venue_save"' in vp and '"venue_open"' in vp, "")


@suite("a smaller room brings its rigging back inside")
def test_room_fit() -> None:
    """Shrinking or reshaping the room pulls rigging (and the lights hung
    on it) back inside; a truss keeps its length when it fits."""
    print("room reshape keeps rigging inside")
    from app.engine import core as eng
    from app.room import venue as venue_mod

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_room", width=20, depth=20, height=8)
            r = e.act("venue_add", item={"type": "rigging", "kind": "truss", "a": [4, 6, 15], "b": [8, 6, 15]})
            check("a truss near the back", r.get("ok"), str(r))
            rid = e.venue["rigging"][-1]["id"]
            e.act("add_heads", query="LED PAR 4ch", qty=1)
            r = e.act("attach_heads", heads=[1], rig=rid)
            check("a light hangs on it", r.get("ok"), str(r))
            r = e.act("venue_room", width=10, depth=10, height=5)
            rig = next(x for x in e.venue["rigging"] if x["id"] == rid)
            b = venue_mod.bounds(e.venue)
            ok_in = all(b["x0"] <= p[0] <= b["x1"] and b["z0"] <= p[2] <= b["z1"] and p[1] <= b["h"]
                        for p in (rig["a"], rig["b"]))
            check("the truss is back inside the smaller room", r.get("ok") and ok_in, str((rig, b)))
            check("...still 4 m long", abs(abs(rig["b"][0] - rig["a"][0]) - 4.0) < 0.01, str(rig))
            check("...and the summary says so", "rigging back inside" in r.get("summary", ""), r.get("summary"))
            h = e.patch[0]
            check("the light came with it", b["z0"] <= h["z"] <= b["z1"] and h["y"] <= b["h"], str((h["x"], h["y"], h["z"])))
            r = e.act("venue_room", width=10, depth=10)
            check("a resize that leaves it inside moves nothing", "rigging" not in r.get("summary", ""), r.get("summary"))
        finally:
            e.shutdown()
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("an empty desk asks which venue at start-up", "Where are you playing tonight?" in vp
          and "haze.venuepick" in vp, "")


@suite("making a room: shapes, words, starter layouts, drafting")
def test_room_making() -> None:
    """Rooms made without drawing: a shape with its sizes, words, a
    starter layout that fits the shape; and drawing walls like a plan
    (right angles, typed lengths)."""
    print("making a room")
    from app.engine import core as eng
    from app.room import roomshape as rs
    from app.room import venue as venue_mod

    def area(pts):
        return abs(sum(pts[i][0] * pts[i - 1][1] - pts[i - 1][0] * pts[i][1] for i in range(len(pts)))) / 2

    for shape, corners in (("rectangle", 4), ("l", 6), ("t", 8), ("u", 8), ("octagon", 8), ("round", 24), ("wedge", 4)):
        pts = rs.outline(shape, 12, 16)
        xs, zs = [p[0] for p in pts], [p[1] for p in pts]
        check(f"{shape}: {corners} corners, 12 x 16 m", len(pts) == corners
              and abs(max(xs) - min(xs) - 12) < 0.01 and abs(max(zs) - min(zs) - 16) < 0.01, str(pts))
    check("an L is the box less its cut-out", abs(area(rs.outline("l", 12, 16, cut_w=5, cut_d=6)) - (12 * 16 - 30)) < 0.01, "")
    check("an octagon has its corners cut", area(rs.outline("octagon", 12, 16)) < 12 * 16, "")

    bad = []
    for shape in rs.SHAPES:
        for kind in ("club", "warehouse", "theatre", "small_club"):
            v = rs.build({"shape": shape, "width": 14, "depth": 18, "height": 6, "kind": kind,
                          "bar": {"side": "left"}, "pillars": 3, "screen": True, "doors": ["front"]})
            pts = v["room"]["outline"]
            for o in v["objects"]:
                if o["kind"] not in ("door", "screen") and not rs.inside(o["x"], o["z"], pts):
                    bad.append(f"{shape}/{kind}: {o['name']} outside")
            for r in v["rigging"]:
                for end in (r["a"], r["b"]):
                    if not rs.inside(end[0], end[2], pts) or end[1] > 6:
                        bad.append(f"{shape}/{kind}: {r['name']} outside")
            for z in v["zones"]:
                cx, cz = venue_mod.zone_centroid(z)
                if not rs.inside(cx, cz, pts):
                    bad.append(f"{shape}/{kind}: zone {z['name']} outside")
    check("every starter layout stays inside its walls, in every shape", not bad, "; ".join(bad[:6]))

    r = rs.parse("a 12 x 8 m club, bar on the left, DJ booth on a 40 cm riser")
    s = r["spec"]
    check("words: size, bar side, DJ riser", s["width"] == 12 and s["depth"] == 8 and s["bar"]["side"] == "left"
          and s["dj"]["side"] == "back" and abs(s["dj"]["riser"] - 0.4) < 1e-6, str(s))
    check("...and it says what it guessed", "the ceiling height" in r["unsure"], str(r["unsure"]))
    s = rs.parse("small bar 40ft x 25ft, no truss, doors on the left and right")["spec"]
    check("feet, 'no truss', two doors", abs(s["width"] - 12.2) < 0.05 and s["trusses"] == 0
          and s["doors"] == ["left", "right"], str(s))
    s = rs.parse("L-shaped warehouse 30 by 20 m, 8 m ceiling, 4 pillars, stage at the back 10 x 5 m 1.2 m high")["spec"]
    check("shape, pillars, a stage with its size and height", s["shape"] == "l" and s["pillars"] == 4 and s["height"] == 8
          and s["stage"] == {"width": 10.0, "depth": 5.0, "height": 1.2}, str(s))
    check("an AI answer goes through the same checks", rs.clean_spec({"shape": "hexagon", "width": 9000, "kind": "x"})["shape"] == "rectangle"
          and rs.clean_spec({"width": 9000})["width"] == 120, "")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            rigs = len(e.venue["rigging"])
            rev = e.act_rev
            r = e.act("venue_preview", text="a round 20 x 20 m ballroom")
            check("a preview shows the room without making it", r.get("ok") and len(r["preview"]["room"]["outline"]) == 24
                  and len(e.venue["rigging"]) == rigs and e.act_rev == rev, str(r.get("error")))
            r = e.act("venue_shape", shape="l", width=16, depth=22, height=5.5)
            check("words: one length across a round room is both ways", [r2 := e.act("venue_preview", text="round ballroom 24 m across, tables")["spec"]]
                  and r2["width"] == r2["depth"] == 24, str(r2)[:200])
            drawn = [[2, 3], [14, 3], [14, 9], [8, 9], [8, 13], [2, 13]]
            r = e.act("venue_preview", spec={"outline": drawn, "height": 4.6, "kind": "club"})
            room = r["preview"]["room"]
            check("walls drawn by hand: kept as drawn, put where a room stands, and filled to fit",
                  [[round(x - 8, 2), round(z - 4, 2)] for x, z in drawn] == room["outline"] and room["height"] == 4.6
                  and all(rs.inside(o["x"], o["z"], room["outline"]) for o in r["preview"]["objects"] if o["kind"] != "door")
                  and r["preview"]["objects"], str(r)[:300])
            plan = {"id": "abc123", "x": 0, "z": 4, "width": 12, "aspect": 1.5, "opacity": 0.6}
            e.act("venue_build", spec={"outline": drawn, "height": 4.6}, plan=plan)
            check("...its floor plan comes with it, in the same step", e.venue["underlay"]["width"] == 12 and len(e.venue["room"]["outline"]) == 6, str(e.venue["underlay"]))
            e.act("undo")
            check("...and one undo takes both back", not e.venue.get("underlay") and len(e.venue["rigging"]) == rigs, str(e.venue.get("underlay")))
            r = e.act("venue_room", outline=drawn, height=5, plan=plan)
            check("...or only the walls, with what was in it", r.get("ok") and len(e.venue["rigging"]) == rigs and e.venue["underlay"]["id"] == "abc123", str(r.get("error")))
            e.act("undo")
            check("a room a hand wide is refused, in plain words", "too small" in str(e.act("venue_build", spec={"outline": [[0, 0], [0.4, 0], [0.4, 5]]}).get("error")), "")
            for name in venue_mod.TEMPLATES:
                for size in ((None, None), (12, 18), (24, 34)):
                    t = venue_mod.template(name, *size)
                    rr = t["room"]
                    out = [o["name"] for o in t["objects"] if o["z"] > rr["back"] + rr["depth"] - 0.1 and o["kind"] in ("bar", "table", "couch", "speaker")]
                    check(f"{name} {size}: nothing stands behind its back wall", not out, str(out))
            check("a new shape keeps the rigging (moved inside)", r.get("ok") and len(e.venue["rigging"]) == rigs
                  and len(e.venue["room"]["outline"]) == 6, str(r.get("error")))
            r = e.act("venue_describe", text="a 12 x 8 m club, bar on the left, DJ booth on a 40 cm riser")
            names = [o["name"] for o in e.venue["objects"]]
            check("words make the room", r.get("ok") and e.venue["name"] == "Club 12 x 8 m"
                  and "DJ riser" in names and "Bar" in names and r["understood"], str(r.get("error")))
            e.act("undo")
            check("...and one undo takes it back", len(e.venue["room"]["outline"]) == 6, "")
            tid = e.venue["rigging"][0]["id"]
            r = e.act("venue_array", id=tid, count=4, step=1.5)
            names = [x["name"] for x in e.venue["rigging"]]
            check("copies of a truss, numbered on", r.get("ok") and len(names) == rigs + 3 and len(set(names)) == len(names), str(names))
        finally:
            e.shutdown()
    # the drawing board's sums (web/app/room/roomgeo.js), run by node
    node = shutil.which("node")
    if node:
        js = (f"const G=await import('{(ROOT / 'web' / 'app' / 'room' / 'roomgeo.js').as_uri()}');"
              "const r=[[0,0],[10,0],[10,6],[0,6]],near=(a,b)=>Math.abs(a-b)<0.01;"
              "const ring=Array.from({length:24},(_,i)=>[8*Math.cos(i*Math.PI/12),8*Math.sin(i*Math.PI/12)]);"
              "const L=G.setLength(r,0,8),P=G.pushWall(r,1,1),R=G.roundCorner(r,2,2);"
              "console.log(JSON.stringify({square:near(G.lengthOf(L[2],L[3]),8)&&near(G.areaOf(L),48),push:near(Math.abs(G.areaOf(P)-60),6),"
              "round:Math.abs(G.areaOf(R)-59.14)<0.3,"
              "cross:!!G.crossing([[0,0],[4,4],[4,0],[0,4]])&&!G.crossing(r)&&!G.crossing(ring),tidy:G.tidy([[0,0],[5,0],[10,0],[10,6],[0,6]]).length===4,"
              "area:[G.areaOf(L),G.areaOf(P),G.areaOf(R)]}))")
        got = subprocess.run([node, "--input-type=module", "-e", js], capture_output=True, text=True, timeout=60)
        said = json.loads(got.stdout.strip() or "{}")
        for key, what in (("square", "a typed length keeps a square room square"), ("push", "a wall pushed in or out takes its neighbours along"),
                          ("round", "a corner made round"), ("cross", "walls that cross are found"),
                          ("tidy", "a corner in the middle of a straight wall is dropped")):
            check(f"the drawing board: {what}", said.get(key) is True, got.stderr[:300] or str(said))
    rd = (ROOT / "web" / "app" / "room" / "roomdialog.js").read_text(encoding="utf-8")
    ed = (ROOT / "web" / "js" / "stage" / "editor.js").read_text(encoding="utf-8")
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("the room dialog: a ready-made one, a drawing board, words - what stands in it drawn from the engine's preview",
          all(k in rd for k in ('"venue_preview"', '"/api/console/room"', '"venue_room"', '"venue_build"', '"venue_template"', "roomBoard(", "fileToImage")), "")
    check("walls are drawn like a plan: right angles, typed lengths",
          "_placeTyped" in ed and "d.typed" in ed and "openRoomDialog" in vp, "")


@suite("Rooms by picture, walls and sets")
def test_rooms_and_sets() -> None:
    """Rooms chosen by picture, the wall finishes, and the sets of furniture."""
    from app.engine import core as eng
    from app.room import roomsets as R, venue as V
    print("Rooms by picture, walls, and furniture in sets")
    pics = ROOT / "web" / "img" / "rooms"
    js = (ROOT / "web" / "app" / "room" / "finishes.js").read_text(encoding="utf-8")
    panel = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    names = [t["key"] for t in V.template_list()]
    check("every ready-made room is offered, each with its picture",
          names == list(V.TEMPLATES) and all((pics / f"{n}.webp").is_file() for n in names), str(names))
    check("every one says how big it is and what is in it", all(t["size"] and t["about"] for t in V.template_list()), "")
    check("every wall finish has its picture and its button",
          all((pics / f"wall-{w}.webp").is_file() and f'"{w}"' in js for w in V.WALLS), str(list(V.WALLS)))
    check("every set has its picture and its card",
          all((pics / f"set-{k}.webp").is_file() and f'["{k}", ' in panel for k in R.SETS), "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        r = e.act("venue_template", name="club", wall="brick")
        check("a room with the walls asked for", r["ok"] and e.venue["room"]["wall"] == "brick", str(e.venue["room"]))
        e.act("venue_room", wall="tiles")
        check("the walls changed by themselves, the room as it was",
              e.venue["room"]["wall"] == "tiles" and e.venue["room"]["width"] == V.TEMPLATES["club"][1][0], str(e.venue["room"]))
        bad = e.act("venue_room", wall="cheese")
        check("a finish there is none of: the walls stay", e.venue["room"]["wall"] == "tiles", str(bad)[:200])

        def box(objs):
            return R.extent(objs)

        for name in V.TEMPLATES:
            e.act("venue_template", name=name)
            for kind in R.SETS:
                had = [o["id"] for o in e.venue["objects"]]
                r = e.act("venue_set", kind=kind)
                new = [o for o in e.venue["objects"] if o["id"] not in had]
                b, x = V.bounds(e.venue), box(new)
                check(f"{name}: a {kind} set, whole and inside the room",
                      r["ok"] and len(new) == len(R.SETS[kind][2]()) - (kind == "dj" and new[0]["y"] > 0.5) and len({o["group"] for o in new}) == 1
                      and x[0] > b["x0"] - 0.3 and x[2] < b["x1"] + 0.3 and x[1] > b["z0"] - 0.3 and x[3] < b["z1"] + 0.3, str((x, b)))
        e.act("venue_template", name="warehouse")
        e.act("venue_set", kind="vip", x=2, z=20)
        one = e.venue["objects"][-1]
        tag = one["group"]

        def pieces():
            return [o for o in e.venue["objects"] if o.get("group") == tag]

        def gaps(objs):
            return [round(((p["x"] - q["x"]) ** 2 + (p["z"] - q["z"]) ** 2) ** 0.5, 2) for p in objs for q in objs]

        was, apart = [dict(o) for o in pieces()], gaps(pieces())
        r = e.act("venue_set_move", id=one["id"], dx=1.5, dz=-2)
        check("moved as one", r["ok"] and all(abs(n["x"] - o["x"] - 1.5) < 0.01 and abs(n["z"] - o["z"] + 2) < 0.01
                                             for n, o in zip(pieces(), was)), str(r))
        e.act("venue_set_move", id=one["id"], turn=90)
        check("turned as one, nothing pulled apart", max(abs(a - b) for a, b in zip(gaps(pieces()), apart)) < 0.03, "")
        check("...each piece facing round with it", all(abs((n["rot"] - o["rot"] - 90 + 540) % 360 - 180) < 0.1 for n, o in zip(pieces(), was)), "")
        e.act("undo")
        check("one Undo for the turn", [o["rot"] for o in pieces()] == [o["rot"] for o in was], "")
        e.act("venue_set_move", id=one["id"], dx=999)
        check("it can't leave the room", max(o["x"] for o in pieces()) < V.bounds(e.venue)["x1"] + 3, "")
        n = len(e.venue["objects"])
        r = e.act("venue_duplicate", id=one["id"], dz=4, whole=True)
        check("a copy is a set of its own", r["ok"] and r["group"] != tag and len(e.venue["objects"]) == n + 6 and len(pieces()) == 6, str(r)[:200])
        e.act("venue_duplicate", id=one["id"], dx=1)
        check("a copy of one piece is on its own", not e.venue["objects"][-1].get("group") and len(pieces()) == 6, "")
        n = len(e.venue["objects"])
        e.act("venue_remove", id=one["id"])
        check("one piece taken out, the rest stay a set", len(e.venue["objects"]) == n - 1 and len(pieces()) == 5, "")
        e.act("venue_remove", id=pieces()[0]["id"], whole=True)
        check("the whole set taken away", len(e.venue["objects"]) == n - 6 and not pieces(), "")
        left = next(o for o in e.venue["objects"] if o.get("group"))
        tag = left["group"]
        e.act("venue_set_apart", id=left["id"])
        check("taken apart: the pieces stay, each on its own", not pieces() and any(o["id"] == left["id"] for o in e.venue["objects"]), "")
        check("a set there is none of is refused", e.act("venue_set", kind="pool")["ok"] is False, "")


@suite("Lights that go with the room")
def test_rehang() -> None:
    """Another room under the same lights: each finds its place in it."""
    from app.engine import core as eng
    from app.room import venue as V
    print("Lights that go with the room")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e.act("venue_template", name="club")
        e.act("add_heads", query="LED PAR 4ch", qty=6)
        e.act("add_heads", query="Moving Head Spot", qty=4)
        strobes = e.act("add_heads", query="strobe", qty=2)["heads"]

        def rows():
            by: dict = {}
            for h in e.patch:
                if h.get("mount"):
                    by.setdefault(h["mount"]["rig"], []).append(h)
            return by
        def even(hs, r):
            t = sorted(h["mount"]["t"] for h in hs)
            return all(abs(b - a - 1 / len(t)) < 0.002 for a, b in zip(t, t[1:])) and abs(t[0] - 0.5 / len(t)) < 0.002
        check("lights just added share the truss out evenly, end to end",
              rows() and all(even(hs, None) for hs in rows().values()), str({k: [h["mount"]["t"] for h in v] for k, v in rows().items()}))
        movers = [h for h in e.patch if "Spot" in h["model"]]
        check("numbered from left to right", [h["x"] for h in movers] == sorted(h["x"] for h in movers), str([h["x"] for h in movers]))
        pars = [h["x"] for h in e.patch if "PAR" in h["model"]]
        check("...the ones on the stage too, as far left as right", abs(sum(pars)) < 0.05 and max(pars) > 2.5, str(pars))
        # a second row, further back in the room
        far = max((r for r in e.venue["rigging"] if not V.is_vertical(r)), key=lambda r: r["a"][2])
        e.act("attach_heads", heads=strobes, rig=far["id"])
        was_far = {h["head_no"] for h in rows()[far["id"]]}
        for name in V.TEMPLATES:
            r = e.act("venue_template", name=name)
            b = V.bounds(e.venue)
            inside = all(b["x0"] <= h["x"] <= b["x1"] and b["z0"] <= h["z"] <= b["z1"] and h["y"] <= b["h"] for h in e.patch)
            check(f"{name}: every light inside the room, on a truss, the stage or the floor",
                  r["ok"] and inside and e._floating() == ([], []), str([(h["head_no"], h["x"], h["y"], h["z"]) for h in e.patch])[:300])
            check(f"{name}: evenly along each truss", all(even(hs, None) for k, hs in rows().items()
                  if not V.is_vertical(V.rig(e.venue, k))), "")
        e.act("venue_template", name="warehouse")
        z = {h["head_no"]: h["z"] for h in e.patch if h.get("mount")}
        check("after all those rooms, the lights are still all there", len(e.patch) == 12 and len(z) == 6, str(z))
        e.act("venue_template", name="club")
        e.act("attach_heads", heads=sorted(was_far), rig=max((r for r in e.venue["rigging"] if not V.is_vertical(r)), key=lambda r: r["a"][2])["id"])
        e.act("venue_template", name="warehouse")
        z = {h["head_no"]: h["z"] for h in e.patch if h.get("mount")}
        check("the row at the back of the room is the one at the back of the new room",
              min(z[n] for n in was_far) > max(v for n, v in z.items() if n not in was_far), str(z))
        before = [(h["head_no"], h["x"], h["y"], h["z"]) for h in e.patch]
        e.act("venue_template", name="lounge")
        e.act("undo")
        check("one Undo: the old room, and every light where it was", [(h["head_no"], h["x"], h["y"], h["z"]) for h in e.patch] == before, "")
        # by hand is by hand
        n = movers[0]["head_no"]
        rid = next(h for h in e.patch if h["head_no"] == n)["mount"]["rig"]
        e.act("set_place", head=n, rig=rid, t=0.31)
        e.act("add_heads", query="Moving Head Spot", qty=1)
        check("a light placed by hand stays there when more are added",
              abs(next(h for h in e.patch if h["head_no"] == n)["mount"]["t"] - 0.31) < 0.001, "")
        # nothing patched, nothing to do
        e2 = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s2")
        check("a room chosen before there are lights", e2.act("venue_template", name="club")["ok"], "")


def V_mid(v) -> tuple:
    from app.room import venue as V
    b = V.bounds(v)
    return (b["x0"] + b["x1"]) / 2, (b["z0"] + b["z1"]) / 2


@suite("The DJ in a corner or anywhere")
def test_dj_anywhere() -> None:
    """The DJ at a wall, in a corner, turned any way: all of the booth inside the room, facing it, and
    the maps, the zone, the spots and the lights that point at the DJ go along."""
    from app.room import djplace as D, roomshape
    from app.engine import core as eng
    print("The DJ in a corner or anywhere else; the lights know where")
    with tempfile.TemporaryDirectory() as td:
        db = Path(td) / "r.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=Path(td) / "s")
        try:
            def dj():
                return D.booth(e.venue)

            def off(n):                                # how far the beam of light n passes from the DJ
                h = next(x for x in e.patch if x["head_no"] == n)
                row = e.programmer.get(n) or {}
                return miss(h, row)

            def miss(h, row):
                p0, p1, t0, t1 = e._aim_span(h)
                dom = [max(1, eng.attr_domain(h, k)) for k in ("pan", "tilt")]
                (x, y, z), (dx, dy, dz) = e._beam_ray(h, p0 + row["pan"] / dom[0] * (p1 - p0), t0 + row["tilt"] / dom[1] * (t1 - t0))
                b = dj()
                k = ((b["x"] - x) * dx + (b["z"] - z) * dz) / max(1e-6, dx * dx + dz * dz)
                return math.hypot(x + dx * k - b["x"], z + dz * k - b["z"])
            for name in ("club", "festival", "warehouse", "bar"):
                e.act("venue_template", name=name)
                if not dj():
                    e.act("venue_set", kind="dj")
                pts, b = D.outline(e.venue), D.booth(e.venue)
                bad = []
                for at in D.PLACES:
                    r = e.act("dj_place", at=at)
                    b = dj()
                    way = D.facing(b["rot"])
                    room = V_mid(e.venue)
                    toward = (room[0] - b["x"]) * way[0] + (room[1] - b["z"]) * way[1]
                    whole = D._inside(pts, b["x"], b["z"], b["rot"], D.box(D.unit(e.venue, b), b))
                    solid = [q for q in D.in_the_way(e.venue, {o["id"] for o in D.unit(e.venue, b)})]
                    clear = all(D._apart(D._corners(b["x"], b["z"], b["rot"], D.box(D.unit(e.venue, b), b)), q) for q in solid)
                    same = abs((r["orient"]["front"] + b["rot"] + 180) % 360 - 180) < 0.2
                    if not (r["ok"] and same and (at == "middle" or toward > 0) and (at == "middle" or (clear and whole) or name == "festival")):
                        bad.append((at, b["x"], b["z"], b["rot"], toward > 0, whole, clear, same))
                check(f"{name}: at every wall and corner the booth is whole in the room, clear of the stage, speakers and bar, and looks into it; every map says the same", not bad, str(bad))
            e.act("venue_template", name="club")
            e.act("add_heads", query="Moving Head", qty=4)
            heads = [h["head_no"] for h in e.patch if "pan" in h["map"]]
            for i, n in enumerate(heads):
                e.act("set_place", head=n, x=-3 + 2 * i, y=4.5, z=7)
            e.act("select_heads", heads=heads)
            r = e.act("move_to", spot="dj") if "move_to" in eng.ACTIONS else {}
            b = dj()
            r = e.act("aim_at", x=b["x"], y=b.get("y", 0) + 1.2, z=b["z"])
            check("four moving lights on the DJ", r.get("ok") and all(off(n) < 0.3 for n in heads), str([round(off(n), 2) for n in heads]) + str(r)[:200])
            e.act("record_palette", kind="position", name="On the DJ")
            e.act("record_cue", playback=1, name="DJ")
            e.act("aim_at", x=b["x"], y=b.get("y", 0) + 1.2, z=b["z"])
            pal = json.dumps(e.palettes["position"][-1])
            # ...a button that holds the aim, one that moves round it, one on another set, and a step effect
            q1 = e.act("quick_set", slot="free", button={"kind": "custom", "label": "DJ", "target": {"heads": heads}, "values": {str(n): {k: v for k, v in e.programmer[n].items() if k in ("pan", "tilt")} for n in heads},
                                             "fx_list": [{"name": "circle", "params": {}}], "mode": "latch"})["id"]
            e.act("quick_profile", new="Other", copy=True)
            st = {"values": {str(n): dict(e.programmer[n]) for n in heads}}
            e.act("step_fx_save", fx={"name": "DJ and out", "steps": [st, {"values": {str(n): {"dimmer": 0} for n in heads}}]})
            e.act("quick_press", id=q1, down=True)
            kept = lambda: json.dumps([e._steps(), e.quick, e._profiles_saved()["sets"]], sort_keys=True)  # noqa: E731
            was_kept, was_mid = kept(), repr([f.get("centre") for f in e.fx])
            before, was = dict(e.programmer), (dj()["x"], dj()["z"], dj()["rot"])
            r = e.act("dj_place", at="back-right")
            check("the DJ in the corner: the lights that pointed at the DJ point there again, and it says so",
                  all(off(n) < 0.35 for n in heads) and "4 light(s) that pointed at the DJ" in r["summary"], str([round(off(n), 2) for n in heads]) + r["summary"])
            hs = {h["head_no"]: h for h in e.patch}
            cue = e._playback(1)["stack"][-1]["values"]
            now = e.palettes["position"][-1]["per"]
            check("...in the saved position and in the cue too", all(miss(hs[int(n)], v) < 0.35 for vals in (now, cue) for n, v in vals.items() if "pan" in v), "")
            btn = next(b for b in e.quick if b["id"] == q1)
            check("...in the step effect and the button that hold it", all(miss(hs[int(n)], v) < 0.35 for vals in (e._steps()[-1]["steps"][0]["values"], btn["values"]) for n, v in vals.items())
                  and "dimmer" in e._steps()[-1]["steps"][1]["values"][str(heads[0])], str(btn)[:300])
            mids = [f["centre"] for f in e.fx if f.get("centre")]
            check("...the button's movement, running, goes round the new place", len(mids) == 1 and all(miss(hs[n], v) < 0.35 for n, v in mids[0].items()), str(mids)[:300])
            z = next(x for x in e.venue["zones"] if x["kind"] == "dj")
            from app.room import venue as V
            cx, cz = V.zone_centroid(z)
            check("...the DJ's zone and the DJ spot go along", math.hypot(cx - dj()["x"], cz - dj()["z"]) < 1.5
                  and any(s["key"] == "dj" and math.hypot(s["x"] - dj()["x"], s["z"] - dj()["z"]) < 0.8 for s in e._move_spots()), str((cx, cz)))
            pts = [[round(a * 0.999, 3), round(b * 0.999 + 0.001, 3)] for a, b in z["points"]]
            check("...the zone ends at the walls", all(V.point_in_polygon(a, b, D.outline(e.venue)) for a, b in pts), str(z["points"]))
            e.act("undo")
            check("...and one Undo puts all of it back", (dj()["x"], dj()["z"], dj()["rot"]) == was and e.programmer == before and json.dumps(e.palettes["position"][-1]) == pal, "")
            check("...buttons, step effects and what runs too", kept() == was_kept and repr([f.get("centre") for f in e.fx]) == was_mid, "")
            shared = e.act("quick_set", slot="free", button={"kind": "custom", "label": "One aim", "target": {"heads": heads[:1]}, "attrs": {k: v for k, v in e.programmer[heads[0]].items() if k in ("pan", "tilt")}})["id"]
            e.act("dj_place", at="left")
            btn = next(b for b in e.quick if b["id"] == shared)
            check("a button with one aim for all its lights: each its own now", miss(hs[heads[0]], (btn.get("values") or {}).get(str(heads[0])) or {"pan": 0, "tilt": 0}) < 0.35, str(btn)[:300])
            e.act("undo"); e.act("undo")
            e.act("quick_release_all")
            # by hand: dragged (its set as one), the same
            one = dj()
            r = e.act("venue_set_move", id=one["id"], dx=1.5, dz=0.5, turn=30) if one.get("group") else e.act("venue_update", id=one["id"], changes={"x": one["x"] + 1.5, "z": one["z"] + 0.5, "rot": 30})
            check("dragged in the 3D: the same", all(off(n) < 0.35 for n in heads) and "4 light(s)" in (r.get("followed") or ""), str(r)[:200])
            e.act("undo")
            e.act("aim_at", x=0, y=0.0, z=8)
            free = dict(e.programmer)
            e.act("dj_place", at="left")
            check("lights on the floor stay where they point", e.programmer == free, "")
            from app.ai import console_ai
            for words, where in (("move the DJ to the back left corner", "back-left"), ("put the dj booth at the entrance", "front"), ("put the DJ on the right", "right"), ("move the dj to the middle", "middle")):
                got = console_ai.plan(words, offline=True)["steps"]
                check(f"asked in words: {words}", len(got) == 1 and got[0]["action"] == "dj_place" and got[0]["attributes"] == {"at": where}, str(got))
            check("...pointing lights at the DJ moves no booth", not any(s["action"] == "dj_place" for s in console_ai.plan("move the spots to the dj", offline=True)["steps"]), "")
            for words, want in (("10 x 12 m club, DJ in the corner", -45.0), ("10 x 14 m club DJ booth on the left", -90.0), ("10 x 14 club, dj in the front right corner", 135.0), ("10x14 m club dj at the entrance", 180.0)):
                v = roomshape.build(roomshape.parse(words)["spec"])
                b = D.booth(v)
                check(f"in words: {words}", b["rot"] == want and D._inside(D.outline(v), b["x"], b["z"], b["rot"], D.box([b], b)) and b["w"] > b["d"], str(b))
        finally:
            e.shutdown()


@suite("B5 the room: DJ booth, middle, front; the map from the DJ")
def test_b5_room() -> None:
    """A15 B5: the room knows the DJ booth, the middle and the front (as
    set, else worked out), the lights have a Middle spot, the Move map can
    be turned to the DJ's side and redraws when the room changes, and the
    3D has a view from the booth."""
    print("B5 the room: DJ booth, middle, front; the map from the DJ")
    from app.engine import core as eng
    from app.room import venue as V
    o = V.orientation(V.template("club"))
    check("worked out from the room: the booth at the DJ booth, the middle on the dance floor, facing it",
          o["booth"][2] < o["centre"][1] and abs(o["front"]) < 1 and o["set"] == [], str(o))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "r.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("show_template", name="club")
            e.act("venue_orient", booth=[3, 12], centre=[0, 6], front="centre")
            now = e.snapshot()["venue_orient"]
            check("set by the operator: booth, middle, and the DJ facing the middle",
                  now["booth"][0] == 3 and now["booth"][2] == 12 and now["centre"] == [0.0, 6.0]
                  and 190 < now["front"] < 220 and now["set"] == ["centre"], str(now))
            dj = next(o for o in e.venue["objects"] if o["kind"] == "dj_booth")
            check("...the booth in the 3D is put there and turned with it, not only a mark on a map",
                  (dj["x"], dj["z"]) == (3, 12) and abs((dj["rot"] + now["front"] + 180) % 360 - 180) < 0.2, str(dj))
            spots = {s["key"]: s for s in e._move_spots()}
            check("the lights know where the middle is (a Middle spot, unless the floor's centre is it)",
                  "middle" in spots or any(abs(s["x"]) < 0.3 and abs(s["z"] - 6) < 0.3 for s in spots.values()), str(list(spots)))
            e.act("undo")
            dj = next(o for o in e.venue["objects"] if o["kind"] == "dj_booth")
            check("...one Ctrl+Z", not e.venue.get("orient") and dj["z"] < 6 and not dj["rot"], str((e.venue.get("orient"), dj)))
            e.act("venue_orient", front=90)
            e.act("venue_orient", clear="all")
            check("...and back to worked out", e.venue.get("orient") == {}, str(e.venue.get("orient")))
            check("the AI may set it (undoable) and it is locked with the rig",
                  "venue_orient" in aitools_more() and "venue_orient" in e.LOCK_PATCH, "")
            check("the room summary the AI reads names the booth and the middle",
                  {"dj_booth", "middle", "dj_faces_deg"} <= set(V.describe(e.venue)), "")
        finally:
            e.shutdown()
    af = (ROOT / "web" / "app" / "program" / "aimfollow.js").read_text(encoding="utf-8")
    mv = (ROOT / "web" / "app" / "program" / "movepanel.js").read_text(encoding="utf-8")
    st = (ROOT / "web" / "js" / "stage" / "stage.js").read_text(encoding="utf-8")
    sp = (ROOT / "web" / "app" / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
    ar = (ROOT / "web" / "app" / "program" / "aimroom.js").read_text(encoding="utf-8")
    check("the room to point on: from the audience / the DJ / above and turned, the spot moved as the picture lies",
          '["dj", "DJ"' in af and "openWhereDj()" in af and 'h("div.aim-spotpad"' in af and "photo.pick(px, py)" in ar
          and "roomphoto.js" in ar and "export function nudgeRoom" in ar, "")
    check("...it redraws when objects, trusses or lights move", "state.snap.venue.objects" in mv and "state.snap.venue.rigging" in mv
          and "x.yaw" in mv, "")
    check("the 3D: a DJ view from the booth (key 7)", '"From the DJ booth"' in sp and 'name === "dj"' in st and "this.djView" in st, "")


@suite("Ceiling height per area")
def test_ceiling_areas() -> None:
    """A ceiling height per area: lower under a mezzanine, higher over the
    floor; rigging under it comes down, snaps and trims to it, the report
    warns against it."""
    print("ceiling areas")
    from app.engine import core as eng
    from app.room import venue as venue_mod
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_shape", shape="rectangle", width=14, depth=16, height=6, layout=False)
            t = e.act("rig_add", preset="straight", length=4, x=0, z=12, trim=5)["id"]
            e.act("add_heads", query="Moving Head", qty=1)
            e.act("attach_heads", heads=[1], rig=t)
            y0 = e.patch[0]["y"]
            r = e.act("venue_ceiling", points=[[-7, 10], [7, 10], [7, 15], [-7, 15]], height=3.5, name="Under the mezzanine")
            check("a ceiling area is drawn with its height", r.get("ok") and e.venue["room"]["areas"][0]["height"] == 3.5
                  and e.venue["room"]["areas"][0]["name"] == "Under the mezzanine", str(r.get("error")))
            check("...the ceiling there is 3.5 m, elsewhere the room's 6",
                  venue_mod.ceiling_at(e.venue, 0, 12) == 3.5 and venue_mod.ceiling_at(e.venue, 0, 4) == 6.0, "")
            rr = venue_mod.rig(e.venue, t)
            check("...the truss under it came down below it, its light too",
                  max(rr["a"][1], rr["b"][1]) <= 3.4 + 1e-6 and e.patch[0]["y"] < y0, f"{rr['a']} {e.patch[0]['y']}")
            bad = e.act("rig_trim", id=t, trim=4.5)
            check("trim: above the area's ceiling is refused", not bad.get("ok"), str(bad))
            e.act("venue_rig", id=t, ceiling=True)
            rr = venue_mod.rig(e.venue, t)
            check("hang under the ceiling: under the area's, not the room's", 3.0 < rr["a"][1] < 3.5, str(rr["a"]))
            far = e.act("rig_add", preset="straight", length=20, x=0, z=9.8, trim=5.5)
            fr = venue_mod.rig(e.venue, far["id"])
            check("a truss on the edge of the area: the lowest ceiling over it counts",
                  fr["a"][1] <= 6 and venue_mod.ceiling_over(e.venue, [[-3, 0, 9.8], [3, 0, 10.2]]) == 3.5, str(fr["a"]))
            from app.room import riglib
            vv = venue_mod.normalise(e.venue)
            for x in vv["rigging"]:
                if x["id"] == t:
                    x["a"][1] = x["b"][1] = 3.45          # as if hung right at the area's ceiling
            rows = riglib.report(vv, [], lambda h: {})["rigs"]
            row = next(x for x in rows if t in x["ids"])
            check("the report counts the area's ceiling", any("ceiling" in w for w in row["warnings"]), str(row["warnings"]))
            e.act("venue_ceiling", id="c1", height=8)
            check("raise it: 8 m over that part", venue_mod.ceiling_at(e.venue, 0, 12) == 8.0, "")
            check("a height that isn't a ceiling is refused", not e.act("venue_ceiling", id="c1", height=1).get("ok")
                  and not e.act("venue_ceiling", points=[[0, 0], [1, 1]], height=3).get("ok"), "")
            e.act("venue_ceiling", id="c1", remove=True)
            check("take it away: the room's ceiling again", not e.venue["room"]["areas"]
                  and venue_mod.ceiling_at(e.venue, 0, 12) == 6.0, "")
            e.act("undo")
            check("undo brings it back", len(e.venue["room"]["areas"]) == 1, "")
        finally:
            e.shutdown()


_DRAFT_SIM = r"""
import { doorFrom, balconyFrom, pillarAt } from "MODULE";
const walls = [[-5, -1], [5, -1], [5, 9], [-5, 9]];
const L = [[0, 0], [8, 0], [8, 4], [4, 4], [4, 8], [0, 8]];
console.log(JSON.stringify({
  front: doorFrom([-1, 8.8], [0.6, 8.9], walls), side: doorFrom([4.8, 2], [4.9, 3.5], walls),
  corner: doorFrom([4.8, 8.95], [4.8, 8.95], walls), wide: doorFrom([-9, -1], [9, -1], walls),
  inner: doorFrom([6, 4.1], [7, 3.9], L),
  balc: balconyFrom([-5, 6], [5, 9], 7), low: balconyFrom([0, 0], [3, 3], 4.5), tiny: balconyFrom([0, 0], [0.2, 3], 7),
  pillar: pillarAt([1.234, 2.345], 6),
}));
"""


@suite("Drafting: doors, pillars and balconies drawn on the plan")
def test_drafting() -> None:
    """Drawing doors, pillars and balconies on the plan (web/app/room/drafting.js,
    run under node), and the editor / Add menu that use it."""
    print("drafting: doors, pillars, balconies")
    import subprocess as _sp
    web = ROOT / "web"
    ed = (web / "js" / "stage" / "editor.js").read_text(encoding="utf-8")
    vp = (web / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("the editor draws doors and balconies with two clicks, pillars one by one",
          "TWO_CLICK = { door: 1, balcony: 1," in ed and 'onDrawn("pillar"' in ed, "")
    check("Arrange -> Add has Draw a door / pillars / a balcony",
          all(f'drawDraft("{k}")' in vp for k in ("door", "pillar", "balcony")), "")
    node = _which("node")
    if node is None:
        print("  skip  node not found")
        return
    mod = (web / "app" / "room" / "drafting.js").as_uri()
    proc = _sp.run([node, "--input-type=module", "-e", _DRAFT_SIM.replace("MODULE", mod)], capture_output=True, text=True, timeout=30)
    try:
        g = json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        g = {}
    check("the drafting maths runs under node", bool(g), (proc.stderr or proc.stdout)[:200])
    if not g:
        return
    f = g["front"]
    check("a door goes in the nearest wall, as wide as drawn, just inside it",
          f["rot"] == 0 and abs(f["w"] - 1.6) < 0.01 and abs(f["x"] + 0.2) < 0.01 and 8.9 <= f["z"] < 9, str(f))
    s = g["side"]
    check("...on a side wall it turns along it", abs(s["rot"]) == 90 and abs(s["x"] - 4.94) < 0.01 and abs(s["z"] - 2.75) < 0.01, str(s))
    check("...a click is a 0.7 m door, kept inside its wall at a corner",
          g["corner"]["w"] == 0.7 and g["corner"]["x"] <= 5 - 0.35 + 0.01, str(g["corner"]))
    check("...never wider than the wall", g["wide"]["w"] == 10 and abs(g["wide"]["x"]) < 0.01, str(g["wide"]))
    check("...an L-shaped room's inside corner wall works too",
          g["inner"]["rot"] == 0 and abs(g["inner"]["z"] - 4) < 0.1 and 3.9 < g["inner"]["z"], str(g["inner"]))
    b = g["balc"]
    check("a balcony is the rectangle between two corners, its deck at most 3.2 m",
          b == {"x": 0, "z": 7.5, "w": 10, "d": 3, "h": 0.3, "y": 3.2}, str(b))
    check("...under a low ceiling at least 2.4 m to walk under; too thin is nothing",
          g["low"]["y"] == 2.4 and g["tiny"] is None, str(g["low"]))
    check("a pillar stands floor to ceiling where clicked",
          g["pillar"] == {"x": 1.23, "z": 2.35, "w": 0.5, "d": 0.5, "h": 6}, str(g["pillar"]))


@suite("Room look: pleated drapes, grey deck, LED panels")
def test_room_look() -> None:
    """The room as a pro visualiser draws it: a grey pleated drape (venue
    object "drape": width, height, fold), a grey stage deck, LED panels in a
    grid (object "panels": tile size and gap, each showing its part of the
    picture)."""
    print("Room look: pleated drapes, grey deck, LED panels")
    from app.room import venue as venue_mod

    v = venue_mod.normalise({"version": 2, "room": {"width": 20, "depth": 20, "height": 8},
                             "stage": {"width": 10, "depth": 6},
                             "objects": [{"kind": "drape", "x": 0, "z": 0.3, "w": 12, "h": 6, "d": 0.25, "fold": 9},
                                         {"kind": "panels", "x": 0, "z": 1, "y": 1, "w": 6, "h": 3, "tile": 0.5, "gap": 0.25,
                                          "content": "javascript:x"},
                                         {"kind": "drape", "x": 0, "z": 0, "w": 4, "h": 3}]})
    dr, pn, dr2 = v["objects"]
    check("a drape keeps its size and folds (kept in range), a default fold when none is given",
          dr["kind"] == "drape" and dr["w"] == 12 and dr["h"] == 6 and dr["fold"] == 2.0 and dr2["fold"] == 0.4, str(v["objects"]))
    check("LED panels keep their tile and gap; what they show is the lights unless it is a clip or picture",
          pn["tile"] == 0.5 and pn["gap"] == 0.25 and pn["content"] == "rig", str(pn))
    check("a new stage deck is grey", v["stage"]["colour"] == venue_mod.DECK_GREY, str(v["stage"]))
    t = venue_mod.template("concert")
    drapes = [o for o in t["objects"] if o["kind"] == "drape"]
    check("the concert template: a grey pleated drape across the back of a grey stage",
          len(drapes) == 1 and drapes[0]["w"] >= t["stage"]["width"] and drapes[0]["colour"] == venue_mod.DRAPE_GREY
          and drapes[0]["z"] < 1 and t["stage"]["colour"] == venue_mod.DECK_GREY, str(drapes))
    venue_js = (ROOT / "web" / "js" / "stage" / "venue.js").as_uri()
    got = _node_stage(
        # (a screen draws on a canvas: a stand-in for one, outside a browser)
        "globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>null,addEventListener(){}})};"
        f"const V=await import({json.dumps(venue_js)});"
        "const g=V.drapeGeo(4,3,0.5,0.3);const p=g.attributes.position;"
        "let zmin=9,zmax=-9,cross=0,prev=null;"
        "for(let i=0;i<p.count;i++){if(Math.abs(p.getY(i)-3)>1e-6)continue;const z=p.getZ(i);zmin=Math.min(zmin,z);zmax=Math.max(zmax,z);"
        "if(prev!==null&&Math.sign(z)!==Math.sign(prev)&&Math.abs(z)>1e-9)cross++;if(Math.abs(z)>1e-9)prev=z;}"
        "const P=V.panelGeo(6,3,0.1,0.5,0.25);const uv=P.faces.attributes.uv;let umin=9,umax=-9;"
        "for(let i=0;i<uv.count;i++){umin=Math.min(umin,uv.getX(i),uv.getY(i));umax=Math.max(umax,uv.getX(i),uv.getY(i));}"
        "const built=V.buildVenue({version:2,room:{width:20,depth:20,height:8,back:-1,ceiling:'open',floor:'concrete',outline:[]},"
        "stage:{x:0,z:0,width:10,depth:6,height:1,colour:'#55575d'},rigging:[],zones:[],cameras:[],crowd:{show:false},"
        "objects:[{id:'o1',kind:'drape',x:0,z:0.3,y:0,w:12,h:6,d:0.25,fold:0.4,rot:0},"
        "{id:'o2',kind:'panels',x:0,z:1,y:1,w:6,h:3,d:0.1,tile:0.5,gap:0.25,rot:0,content:'rig'}]},[],{people:false});"
        "console.log(JSON.stringify({zmin,zmax,cross,cols:P.cols,rows:P.rows,umin,umax,"
        "screens:built.screens.length,drape:!!built.items.get('o1').children.find(m=>m.userData.drape)}))")
    if got.get("_skip"):
        print("   (no Node.js here: the drawings are not checked)")
        return
    check("the drape is pleated: folds front and back by its depth, one every half metre (8 on 4 m)",
          abs(got.get("zmax", 0) - 0.15) < 0.01 and abs(got.get("zmin", 0) + 0.15) < 0.01 and 14 <= got.get("cross", 0) <= 16, str(got))
    check("LED panels: a grid of 8 x 4 on 6 x 3 m (0.5 m tiles, 0.25 m apart), the picture spread over all of them",
          got.get("cols") == 8 and got.get("rows") == 4 and got.get("umin", -1) >= -1e-6 and got.get("umax", 9) <= 1 + 1e-6, str(got))
    check("...and they show the rig's colours like a screen; the drape is drawn in the room",
          got.get("screens") == 1 and got.get("drape") is True, str(got))
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("Arrange's Add has a drape and LED panels", '["drape", "Drape (pleated curtain)"]' in vp and '["panels", "LED panels (a grid)"]' in vp, "")


@suite("A haze area: thicker haze in part of the room, nothing solid")
def test_haze_area() -> None:
    """A haze area (Arrange -> + More): a part of the room where the 3D's haze is thicker - nothing
    solid; its thickness kept between a hint and a cloud; not written into an MVR for another app."""
    from app.engine import core as eng_mod
    from app.lights import mvr
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            r = e.act("venue_add", item={"kind": "haze", "name": "By the DJ", "x": 0, "z": 3, "w": 4, "d": 4, "h": 3})
            hz = next((o for o in e.venue.get("objects") or [] if o.get("kind") == "haze"), None)
            check("a haze area can be added, thicker by 0.6 to start", bool(r.get("id")) and hz is not None and hz.get("density") == 0.6, hz)
            e.act("venue_update", id=hz["id"], changes={"density": 3})
            hz2 = next(o for o in e.venue["objects"] if o["kind"] == "haze")
            check("...its thickness stays between a hint and a cloud", hz2.get("density") == 1.0, hz2)
            data = mvr.write(e.patch, list(e.venue.get("rigging") or []), {}, "show", list(e.venue.get("objects") or []))
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                xml = zf.read("GeneralSceneDescription.xml").decode("utf-8")
            check("...and it isn't written into an MVR (nothing solid for another app to draw)",
                  "By the DJ" not in xml and "SceneObject" in xml, "the room's other objects go, the haze area doesn't")
        finally:
            e.shutdown()


@suite("The sky over an outdoor stage: kinds, your own picture, turned, set by the AI")
def test_venue_sky() -> None:
    """The sky over a venue with no roof: night by default, set to a city,
    sunset, overcast or daylight, or the operator's own 360-degree picture
    (kept on the desk, or a plain web link - nothing else), turned; the AI
    can set it; kept with the venue."""
    from app.ai import aitools
    from app.room import venue
    from app.engine import core as eng_mod
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="outdoor")
            room = e.venue["room"]
            check("an outdoor stage has no roof and a night sky to start", room["ceiling"] == "none" and room["sky"] == "night"
                  and room["sky_turn"] == 0, str(room))
            r = e.act("venue_room", sky="dusk", sky_turn=-30)
            check("...a sunset, turned (kept between 0 and 360)", r.get("ok") and e.venue["room"]["sky"] == "dusk"
                  and e.venue["room"]["sky_turn"] == 330 and r.get("summary") == "the sky: dusk", json.dumps(r.get("summary")))
            r = e.act("venue_room", sky="purple")
            check("...an unknown sky is refused, saying which there are", not r.get("ok") and "night" in (r.get("error") or "")
                  and e.venue["room"]["sky"] == "dusk", str(r.get("error")))
            r = e.act("venue_room", sky="picture:upload:a1B2_c3")
            check("...your own picture kept on the desk", r.get("ok") and e.venue["room"]["sky"] == "picture:upload:a1B2_c3", str(r.get("summary")))
            again = venue.normalise(json.loads(json.dumps(e.venue)))
            check("...and kept with the venue as it is", again["room"]["sky"] == "picture:upload:a1B2_c3" and again["room"]["sky_turn"] == 330, "")
            bad = [venue._clean_room({"sky": s, "width": 10, "depth": 10})["sky"] for s in
                   ("picture:javascript:alert(1)", "picture:upload:../../x", "picture:file:///etc/passwd", "DAY", 7)]
            check("nothing but the skies, a picture on the desk or a web link (else night)", bad == ["night"] * 5, str(bad))
            check("...a web link is kept", venue._clean_room({"sky": "picture:https://example.com/360.jpg", "width": 1, "depth": 1})["sky"]
                  == "picture:https://example.com/360.jpg", "")
            e.act("venue_template", name="club")
            r = e.act("venue_room", sky="day")
            check("a room with a roof keeps a sky for later, and says it shows only with no roof",
                  r.get("ok") and "no roof" in r.get("summary", ""), str(r.get("summary")))
        finally:
            e.shutdown()
    check("the AI can set the sky (venue_room takes it)", "sky" in aitools.params_of(eng_mod.Engine, "venue_room")
          and "sky_turn" in aitools.params_of(eng_mod.Engine, "venue_room"), "")
    sj = (ROOT / "web" / "app" / "shell" / "settings.js").read_text(encoding="utf-8")
    check("the Room page has the sky, a turn and your own picture",
          "skyRow(v)" in sj and "Your own 360° picture…" in sj and "sky_turn" in sj, "")


@suite("Club furniture: half-round bar, VIP booths, couches")
def test_club_furniture() -> None:
    """The room builder's club furniture: a half-round bar, high and
    half-round tables, VIP couches, curved VIP booths, armchairs, bar
    stools, a VIP rope and plants - in the 3D, on the plot, in Add, by the
    AI and from an MVR file - and a "Club with VIP lounge" room using them."""
    print("Club furniture: half-round bar, VIP booths, couches, high tables")
    from app.ai import aitools
    from app.lights import mvr
    from app.room import venue as V

    new = ("bar_curve", "high_table", "half_table", "couch", "vip_booth", "armchair", "stool", "rope", "plant")
    check("the new pieces are room objects", all(k in V.OBJECT_KINDS for k in new), "")
    v = V.template("lounge")
    kinds = {o["kind"] for o in v["objects"]}
    check("the VIP lounge room has a half-round bar, booths, couches, stools, high tables, ropes, plants",
          {"bar_curve", "vip_booth", "couch", "stool", "high_table", "rope", "plant", "half_table"} <= kinds, str(kinds))
    check("...and a VIP zone each side", sum(z["kind"] == "vip" for z in v["zones"]) == 2, "")
    booth = next(o for o in v["objects"] if o["kind"] == "vip_booth")
    v2, got = V.update_item(v, booth["id"], {"arc": 999, "d": 50, "colour": "#aa2233"})
    check("a curve is 60-300 degrees, its seat no deeper than half across, any colour",
          got["arc"] == 300 and got["d"] == round(got["w"] / 2, 3) and got["colour"] == "#aa2233", str(got))
    stools = [o for o in v["objects"] if o["kind"] == "stool"]
    bar = next(o for o in v["objects"] if o["kind"] == "bar_curve")
    check("the stools stand outside the bar's curve, on the dance floor side",
          all(math.hypot(s["x"] - bar["x"], s["z"] - bar["z"]) > bar["w"] / 2 and s["z"] < bar["z"] for s in stools), "")
    check("an MVR file's furniture comes in as it", [mvr.object_kind(n) for n in
          ("VIP Booth 2", "Bar table", "Round bar", "Bar stool", "Sofa", "Palm tree", "Stanchion", "Bar", "Table 3")]
          == ["vip_booth", "high_table", "bar_curve", "stool", "couch", "plant", "rope", "bar", "table"], "")
    check("added in words, each piece is its own size", V.OBJECT_SIZE["stool"][2] == 0.75
          and "OBJECT_SIZE" in (ROOT / "app" / "ai" / "aitools.py").read_text(encoding="utf-8") and aitools is not None, "")
    vj = (ROOT / "web" / "js" / "stage" / "venue.js").read_text(encoding="utf-8")
    fj = (ROOT / "web" / "js" / "stage" / "furniture.js").read_text(encoding="utf-8")
    check("the 3D draws each one", all(f'case "{k}"' in vj or f"  {k}(P, o, M, own)" in fj or f"PIECES.{k} = " in fj for k in new), "")
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("Add has them, with a curve and a colour to change",
          all(f'["{k}",' in vp for k in new) and 'field("Curve°"' in vp and 'field("Colour"' in vp, "")
    pj = (ROOT / "web" / "app" / "room" / "plot.js").read_text(encoding="utf-8")
    check("the plot draws the room's objects, half-rounds as half-rounds", "pl-obj" in pj and "CURVED.has(o.kind)" in pj, "")


@suite("The furniture and the people in the 3D")
def test_furniture_and_people() -> None:
    """The room's furniture and people: every piece builds, fits the size it
    was given (the plan and the beams go by that) and draws as its plain
    outline on paper; the figures stand on the floor at their own height."""
    from app.room import venue as V
    base = ROOT / "web" / "js" / "stage"
    sizes = {k: V.OBJECT_SIZE.get(k) or (1.0, 1.0, 1.0) for k in V.OBJECT_KINDS}
    got = _node_three(
        "const T=await import('three');"
        f"const{{furnish}}=await import({json.dumps((base / 'furniture.js').as_uri())});"
        f"const{{personGeo,chairGeo,DANCING,STANDING}}=await import({json.dumps((base / 'people.js').as_uri())});"
        f"const sizes={json.dumps(sizes)};"
        "const M=new Proxy({},{get:(t,k)=>t[k]||(t[k]=new T.MeshBasicMaterial({name:String(k)}))});"
        "const own=new T.MeshBasicMaterial();const out={};"
        "for(const[k,s]of Object.entries(sizes)){const[w,d,h]=Array.isArray(s)?s:[s.w,s.d,s.h];"
        "try{const ms=furnish({kind:k,w,d,h,x:1,z:2,arc:180},M,null);if(!ms)continue;const mine=furnish({kind:k,w,d,h,x:1,z:2,arc:180},M,own);"
        "const b=new T.Box3();let nan=0,n=0;for(const m of ms){b.expandByObject(m);const a=m.geometry.attributes.position.array;n+=a.length/9;for(const v of a)if(!Number.isFinite(v))nan++}"
        "out[k]={want:[w,d,h],min:b.min.toArray(),max:b.max.toArray(),nan,n:Math.round(n),wire:ms.filter(m=>m.userData.wireFrom).length,meshes:ms.length,own:mine.some(m=>m.material===own)}}"
        "catch(e){out[k]={err:String(e)}}}"
        "const people=[];for(let i=0;i<7;i++)for(const far of [false,true]){const g=personGeo(i,far);g.computeBoundingBox();const p=g.attributes.position,q=g.attributes.normal,x=g.index.array;"
        "const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),n=new T.Vector3();let good=0;"
        "for(let t=0;t<x.length;t+=3){a.fromBufferAttribute(p,x[t]);b.fromBufferAttribute(p,x[t+1]);c.fromBufferAttribute(p,x[t+2]);n.fromBufferAttribute(q,x[t]);if(b.sub(a).cross(c.sub(a)).dot(n)>=-1e-7)good++}"
        "people.push({lo:g.boundingBox.min.y,hi:g.boundingBox.max.y,tris:x.length/3,out:good/(x.length/3),ok:[...p.array,...q.array].every(Number.isFinite)})}"
        "console.log(JSON.stringify({out,people,mix:[DANCING,STANDING].map(l=>l.reduce((a,b)=>a+b)),chair:chairGeo().attributes.position.count}))")
    if got.get("_skip"):
        print("   (no Node.js here: the furniture is not built)")
        return
    out, people = got.get("out") or {}, got.get("people") or []
    bad = {k: r for k, r in out.items() if r.get("err") or r.get("nan")}
    check("every piece of furniture builds", len(out) >= 17 and not bad, str(bad)[:300] + str(got.get("_error", ""))[:300] + str(sorted(out)))
    # a foot rail, a counter's lip or a leaf may stand a hand proud of it, no more
    off = {}
    for k, r in out.items():
        if r.get("err") or k in ("half_table", "vip_booth", "bar_curve", "balcony"):
            continue
        w, d, h = r["want"]
        if (abs(r["max"][0] - r["min"][0] - w) > 0.36 or abs(r["max"][2] - r["min"][2] - d) > 0.42
                or abs(r["max"][1] - h) > 0.13 or r["min"][1] < -0.02):
            off[k] = r
    check("each fits the size it was given, standing on the floor", not off, str(off)[:400])
    check("each has one plain outline for the plan, and takes its own colour",
          all(r.get("wire") == 1 and r.get("own") for r in out.values() if not r.get("err")), str(out)[:300])
    check("the people build: smooth, the right way out, a sensible number of points",
          len(people) == 14 and all(p["ok"] and p["out"] > 0.9 and p["tris"] < 1500 for p in people)
          and all(b["tris"] < a["tris"] * 0.6 for a, b in zip(people[::2], people[1::2])), str(people)[:500])
    check("they stand on the floor at their own height, and sit lower",
          all(-0.02 < p["lo"] < 0.02 for p in people) and all(0.98 < p["hi"] < 1.2 for p in people[:12])
          and all(p["hi"] < 0.82 for p in people[12:]), str([(round(p["lo"], 3), round(p["hi"], 3)) for p in people]))
    check("the mixes of poses add up", got.get("mix") == [100, 100] and got.get("chair", 0) > 0, str(got.get("mix")))


@suite("A projector: what it shows, its lumens, throw and tilt kept real, in the MVR")
def test_projector_object() -> None:
    """A projector (Arrange -> + More): shows what an LED screen can, thrown
    onto the room - its lumens, throw, picture shape and tilt kept within
    what real ones do; a device in the MVR like any other."""
    from app.lights import mvr
    from app.engine import core as eng_mod
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            r = e.act("venue_add", item={"kind": "projector", "name": "FOH projector", "x": 0, "z": 9, "y": 3, "rot": 180})
            o = next((x for x in e.venue["objects"] if x["kind"] == "projector"), {})
            check("a projector can be added: the rig's colours, 10,000 lm, a throw of 1.6, 16:9, level",
                  r.get("ok") and o.get("content") == "rig" and o.get("lm") == 10000 and o.get("throw") == 1.6
                  and o.get("aspect") == 1.778 and o.get("tilt") == 0, str(o))
            e.act("venue_update", id=o["id"], changes={"lm": 999999, "throw": 0.01, "aspect": 9, "tilt": 120, "content": "javascript:x"})
            o2 = next(x for x in e.venue["objects"] if x["kind"] == "projector")
            check("...kept to what real ones do (300-60,000 lm, a throw of 0.3-8, tilt within 89 degrees), a bad source the rig's",
                  o2["lm"] == 60000 and o2["throw"] == 0.3 and o2["aspect"] == 3.0 and o2["tilt"] == 89 and o2["content"] == "rig", str(o2))
            e.act("venue_update", id=o["id"], changes={"content": "clip:upload:abc123", "tilt": -12})
            o3 = next(x for x in e.venue["objects"] if x["kind"] == "projector")
            check("...a clip kept on the desk, tipped down", o3["content"] == "clip:upload:abc123" and o3["tilt"] == -12, str(o3))
            data = mvr.write(e.patch, list(e.venue.get("rigging") or []), {}, "show", list(e.venue.get("objects") or []))
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                xml = zf.read("GeneralSceneDescription.xml").decode("utf-8")
            check("...and it goes into an MVR (a real device in the room)", "FOH projector" in xml, "")
        finally:
            e.shutdown()
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("Arrange -> Add has it, with its lumens, throw, tilt, picture shape and what it shows",
          '["projector", "Projector (throws a video or picture)"]' in vp and "projectorFields(o, upd)" in vp
          and 'o.kind === "projector" ? screenContent(o, upd)' in vp, "")


@suite("NDI sources kept with the venue and the show")
def test_ndi_kept() -> None:
    """NDI (the desktop app): a screen showing an NDI source and an NDI source in Paint the rig are
    kept by name - with the venue and the show, through a save and an open; frames come in like a
    video's.  (The video itself: tests/checks/ndicheck.mjs.)"""
    from app.engine import core as eng_mod
    from app.room import venue as venue_mod
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            v, made = venue_mod.add_item(e.venue, {"kind": "screen", "x": 0, "z": 0, "w": 4, "h": 2, "content": "ndi:OBS (Program)"})
            check("a screen keeps an NDI source by name", made["content"] == "ndi:OBS (Program)", made.get("content"))
            r = e.act("media_save", kind="ndi", source="MEDIA-PC (Resolume Arena)")
            check("Paint the rig keeps an NDI source by name",
                  any(m["kind"] == "ndi" and m.get("source") == "MEDIA-PC (Resolume Arena)" for m in r["media"]), r)
            check("...it needs the source's name", "error" in e.act("media_save", kind="ndi"), "")
            check("...its frames come in like a video's", e.media_frame(r["id"], 2, 1, __import__("base64").b64encode(bytes(6)).decode())["ok"], "")
            e.act("save_show", name="ndi")
            e.act("media_delete", id=r["id"])
            e.act("load_show", name="ndi")
            check("...and it's there again when the show opens",
                  any(m["kind"] == "ndi" and m.get("source") == "MEDIA-PC (Resolume Arena)" for m in e.media_public()), e.media_public())
        finally:
            e.shutdown()
    web = (ROOT / "web" / "js" / "stage" / "venue.js").read_text(encoding="utf-8")
    check("the 3D's screens show ndi: sources", 'content.startsWith("ndi:")' in web and "ndiFeed(" in web, "")


@suite("Zones: all at once, one Undo, found from the furniture")
def test_zones_window() -> None:
    """Zones as a whole: put in one go and taken back in one Undo, their ids
    kept so lights stay kept in them; what a zone is for can change; lights
    kept in one more zone or let out of just one; the zones a room asks for
    found from its furniture; the sums of the board."""
    print("Zones: all at once, one Undo, found from the furniture; the board's sums")
    from app.engine import core as eng
    from app.room import venue as vm
    from app.room import zonefinder
    from app.engine.roam import _inside
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        fixtures.seed_generics(tmp / "f.db")
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="lounge")
            e.act("add_heads", query="Moving Head", qty=2)
            was = json.loads(json.dumps(e.venue["zones"]))
            e.act("stay_in", heads=[1], zones=["dancefloor"])
            zs = json.loads(json.dumps(was))
            zs[0]["points"][0][0] -= 0.5
            zs.append({"kind": "keepout", "name": "Mirror", "points": [[-2, 20], [0, 20], [0, 22], [-2, 22]]})
            r = e.act("venue_zones", zones=zs)
            check("the zones go in as a whole, the ones there keep their ids", r.get("ok") and [z["id"] for z in e.venue["zones"]][:len(was)] == [z["id"] for z in was]
                  and len(e.venue["zones"]) == len(was) + 1 and "Mirror" in r["summary"], str(r.get("summary")))
            check("...a light kept in one stays kept in it", e.patch[0]["stay"] == [next(z["id"] for z in was if z["kind"] == "dancefloor")], "")
            e.act("undo")
            check("...one Undo takes it all back", e.venue["zones"] == was, "")
            bad = e.act("venue_zones", zones="all")
            check("...and nonsense is refused", not bad["ok"] and e.venue["zones"] == was, str(bad))
            bar = next(z for z in was if z["kind"] == "bar")
            e.act("venue_update", id=bar["id"], changes={"kind": "seating"})
            check("what a zone is for can be changed", next(z for z in e.venue["zones"] if z["id"] == bar["id"])["kind"] == "seating", "")
            e.act("venue_update", id=e.venue["objects"][0]["id"], changes={"kind": "plant"})
            check("...what a piece of furniture is can't", e.venue["objects"][0]["kind"] != "plant", "")
            e.act("stay_in", heads=[1], zones=[bar["id"]], add=True)
            two = list(e.patch[0]["stay"])
            e.act("stay_in", heads=[1], zones=[two[0]], clear=True)
            check("a light can be kept in one more zone, and let out of just one", len(two) == 2 and e.patch[0]["stay"] == [bar["id"]], str(two))
            e.act("stay_in", heads=[1], clear=True)
            check("...or let go anywhere", "stay" not in e.patch[0], "")
            n = len(e._undo)
            f = e.act("zones_suggest")
            check("asking what zones the room needs changes nothing", f["ok"] and n == len(e._undo), "")
        finally:
            e.shutdown()
    for name in vm.TEMPLATES:
        v = vm.template(name)
        b = vm.bounds(v)
        got = zonefinder.suggest({**v, "zones": []})
        kinds = [z["kind"] for z in got]
        inside = all(b["x0"] - .01 <= x <= b["x1"] + .01 and b["z0"] - .01 <= z <= b["z1"] + .01 for q in got for x, z in q["points"])
        floor = next((z for z in got if z["kind"] == "dancefloor"), None)
        clear = floor and not any(_inside(floor["points"], o["x"], o["z"]) for o in v["objects"] if o["kind"] in ("bar", "bar_curve", "dj_booth", "couch", "vip_booth", "table"))
        check(f"{name}: its zones are found from what stands in it, inside the walls, the dance floor clear of the furniture",
              inside and clear and all((k in kinds) == any(o["kind"] in w for o in v["objects"]) for k, w in (("dj", ("dj_booth",)), ("bar", ("bar", "bar_curve")), ("vip", ("couch", "vip_booth")))), f"{kinds} {inside} {clear}")
        for z in v["zones"]:
            if z["kind"] in ("bar", "dj"):
                thing = [o for o in v["objects"] if o["kind"] in (("bar", "bar_curve") if z["kind"] == "bar" else ("dj_booth",))]
                check(f"{name}: the ready-made {z['kind']} zone lies where it stands", not thing or any(_inside(z["points"], o["x"], o["z"]) for o in thing), "")
    check("an empty venue asks for none", zonefinder.suggest(vm.empty()) == [], "")
    node = shutil.which("node")
    if node:
        js = (f"const Z=await import('{(ROOT / 'web' / 'app' / 'room' / 'zoneshape.js').as_uri()}');"
              "const box=Z.boxPoints(0,0,4,3), oval=Z.ovalPoints({x0:0,x1:4,z0:0,z1:2});"
              "const xs=oval.map(p=>p[0]), zs=oval.map(p=>p[1]);"
              "console.log(JSON.stringify([Z.isBox(box),Z.isBox([[0,0],[4,1],[4,3],[0,3]]),Z.isBox(oval),"
              "Math.min(...xs)===0&&Math.max(...xs)===4&&Math.min(...zs)===0&&Math.max(...zs)===2,"
              "Z.rest([1.95],[2,9],0.1,0.5).line,Z.rest([1.6],[2,9],0.1,0.5).d.toFixed(2),Z.ZONES.map(z=>z[0]),"
              "Z.zoneOutline({kind:'keepout',wall:'left',points:[[0,0]]},{width:10,depth:8,cx:0,back:0})[1]]))")
        out = subprocess.run([node, "--input-type=module", "-e", js], capture_output=True, text=True, timeout=30)
        r = json.loads(out.stdout or "[]")
        check("the board's sums: boxes, ovals, resting on a line or on the grid, a wall as a band", r[:6] == [True, False, False, True, 2, "-0.10"] and r[7] == [-4.65, 0], str(r) + out.stderr[:200])
        check("...every kind the desk knows is on the board", sorted(r[6]) == sorted(vm.ZONE_KINDS), "")
