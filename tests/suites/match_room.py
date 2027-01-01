"""The desk against the real room: matching, pointing, photos, scans."""
from __future__ import annotations

import base64
import math
import random
import tempfile
import time
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, check, desk_css, suite


class _RealRig:
    """A pretend real rig: each light hung a bit off, leaning, its zero
    anywhere, some turned round or running backwards.  All it knows is the
    DMX on the cable, and all it tells is where each beam lands - what an
    operator sees."""

    def __init__(self, e, seed=5, off=0.3, tip=1.5):
        from app.room import match
        self.e, self.m, r = e, match, random.Random(seed)
        self.truth, rigs = {}, {}
        for h in e.patch:
            if "pan" not in h["map"]:
                continue
            rig = rigs.setdefault((h.get("mount") or {}).get("rig"), {
                "at": [r.uniform(-off, off) for _ in range(3)], "lean": [r.uniform(-tip, tip), r.uniform(-tip, tip)],
                "turn": r.choice([0, 180]), "back": r.random() < 0.4, "swap": r.random() < 0.3})
            self.truth[h["head_no"]] = {**match.START, "pan": rig["turn"] + r.uniform(-5, 5), "tilt": r.uniform(-2, 2),
                                        "at": tuple(c + r.uniform(-0.05, 0.05) for c in rig["at"]),
                                        "lean": tuple(c + r.uniform(-0.3, 0.3) for c in rig["lean"]),
                                        "swap": rig["swap"], "pan_back": rig["back"]}

    def wire(self, n, frames=None):
        h = self.e._head(n)
        buf = (frames or self.e.build_frames())[h["universe"]]
        out = []
        for role in ("pan", "tilt"):
            i = h["address"] - 1 + h["map"].index(role)
            if role + "_fine" in h["map"]:
                out.append((buf[i] * 256 + buf[h["address"] - 1 + h["map"].index(role + "_fine")]) / 65535)
            else:
                out.append(buf[i] / 255)
        return out

    def lands(self, n, y=0.0, frames=None):
        """(x, z) where the real light's beam meets the level y, or None."""
        o, d = self.m.Light.ray(self.e._match_light(self.e._head(n)), self.wire(n, frames), self.truth[n])
        k = (y - o[1]) / d[1] if d[1] < -1e-4 else -1
        return (o[0] + d[0] * k, o[2] + d[2] * k) if k > 0 else None

    def operator(self, n_max=400):
        """Someone who looks at the floor and presses what the window offers."""
        e, others, here = self.e, 0, 0
        for _ in range(n_max):
            s = e.matching_public()
            if not s or s["step"] != "aim":
                return {"others": others, "here": here}
            m = s["marks"][s["mark"]]

            def far():
                p = self.lands(s["head"])
                return math.hypot(p[0] - m["x"], p[1] - m["z"]) if p else 99

            for _way in range(17):                  # not near it, or the arrows send it away: another way round
                start = far()
                if start < 1.5 or not s["first"] or _way > 8:
                    for _k in range(12):            # the arrows, until it is on the cross
                        hit = self.lands(s["head"])
                        dx, dz = (m["x"] - hit[0], m["z"] - hit[1]) if hit else (0.5, 0.5)
                        if math.hypot(dx, dz) < 0.03 or _k > 1 and far() > start + 0.3:
                            break
                        e.act("match_room", step="move", right=round(dx, 2), away=round(dz, 2))
                    if far() < (0.4 if "pan_fine" in e._head(s["head"])["map"] else 0.8):
                        break
                e.act("match_room", step="other")
                others += 1
            e.act("match_here")
            here += 1
        return {"others": others, "here": here, "stuck": True}


@suite("Match the desk to the real room")
def test_match_room() -> None:
    """Match the real room: with a rig that hangs beside its drawing, leans,
    and has lights turned round, running backwards and swapped, the operator
    puts the beams on a few marks - and from then on what is put somewhere in
    the 3D lands there for real: aims, cues made before, effects; the 3D shows
    where the real beams are."""
    print("Match the desk to the real room")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "a.db"
        fixtures.seed_generics(db)
        fixtures.create_profile(db, "TestCo", "Mover2", "5ch",
                                ["Pan = -270..270", "Pan fine", "Tilt = -135..135", "Tilt fine", "Dimmer"])
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("add_heads", query="Mover2", mode="5ch", qty=8, universe=1, address=1)
            nums = [h["head_no"] for h in e.patch]
            e.act("select_heads", heads=nums)
            # a cue made at home, on the drawing
            e.act("aim_at", x=1.5, y=0, z=8)
            e.act("set_intensity", level=100)
            e.act("record_cue", playback=1, name="On the floor")
            e.act("clear_programmer")
            rig = _RealRig(e)
            before = e.build_frames()
            e.act("match_room", step="start", heads=nums)
            s = e.matching_public()
            check("it offers four marks, well apart, on the free floor", len(s["marks"]) == 4
                  and min(math.hypot(a["x"] - b["x"], a["z"] - b["z"]) for a in s["marks"] for b in s["marks"] if a is not b) > 2.5
                  and all(m["deep"] == "stage" and m["deep_m"] > 0 and m["side"].endswith("wall") for m in s["marks"]), str(s["marks"]))
            check("putting the marks down changes nothing the lights do", e.build_frames() == before, "")
            e.act("match_room", step="go")
            s = e.matching_public()
            e.act("select_heads", heads=[nums[-1]])
            vals = {h["head_no"]: e.build_frames()[h["universe"]][h["address"] - 1 + h["map"].index("dimmer")] for h in e.patch}
            check("the light at its mark is on, alone, whatever is selected", vals[s["head"]] == 255 and sum(vals.values()) == 255, str(vals))
            undo = len(e._undo)
            was = rig.wire(s["head"])
            e.act("match_room", step="move", right=0.3)
            check("an arrow moves the real light, and is no Ctrl+Z", rig.wire(s["head"]) != was and len(e._undo) == undo, "")
            did = rig.operator()
            s = e.matching_public()
            check("the lights are matched, one after the other, in a few marks each", s and s["step"] == "check" and not did.get("stuck")
                  and all(e._head(n).get("match") for n in nums) and did["here"] <= 4 * len(nums), str(did))
            check("a neighbour needs fewer: the desk knows how the truss hangs", did["here"] < 3.6 * len(nums), str(did))
            hits = [rig.lands(n) for n in nums]
            check("all at one spot, to see it: the real beams meet there",
                  all(math.dist(p, s["spot"]) < 0.15 for p in hits), f"{s['spot']} {hits}")
            check("it says what the truss does beside the drawing", all("than drawn" in x for x in s["news"]), str(s["news"]))
            e.act("match_room", step="stop")
            check("closed: the lights go back to the show", e.matching_public() is None, "")

            worst = {}
            e.act("select_heads", heads=nums)
            for x, z in ((0, 6), (2.5, 9), (-3, 7), (1, 11), (-2, 5)):
                e.act("aim_at", x=x, y=0, z=z)
                for n in nums:
                    worst[n] = max(worst.get(n, 0), math.dist(rig.lands(n), (x, z)))
            check("put somewhere in the 3D, the real beam lands there (within 25 cm, anywhere on the floor)",
                  max(worst.values()) < 0.25, str(worst))
            e.act("aim_at", x=1, y=0, z=8)
            look = {r["n"]: r for r in e._looks()}

            def drawn(n):
                h = e._head(n)
                a = e._aim_span(h)
                return e._beam_hit(h, a[0] + look[n]["pan"] * (a[1] - a[0]), a[2] + look[n]["tilt"] * (a[3] - a[2]))
            check("the 3D draws each beam where it was asked to be", all(math.dist(drawn(n), (1, 8)) < 0.03 for n in nums),
                  str([drawn(n) for n in nums]))
            check("the desk's own words for where a beam lands agree", math.dist((e.act("beam_spot", head=nums[0])["x"],
                  e.act("beam_spot", head=nums[0])["z"]), (1, 8)) < 0.03, "")
            e.act("clear_programmer")
            e.act("cue_go", playback=1)
            time.sleep(0.05)
            e.playbacks[0]["fade_start"] = 0
            f = e.build_frames(time.monotonic() + 30)
            check("a cue made on the drawing, before any of this, lands too",
                  all(math.dist(rig.lands(n, frames=f), (1.5, 8)) < 0.25 for n in nums), str([rig.lands(n, frames=f) for n in nums]))
            e.act("playback_release_all")
            e.act("save_show", name="matched")
            kept = [dict(h["match"]) for h in e.patch]
            e.act("show_new")
            e.act("load_show", name="matched")
            check("saved with the show, the marks with the room", [h.get("match") for h in e.patch] == kept
                  and len(e.venue.get("marks") or []) == 4, str(e.patch[0].get("match")))
            e.act("match_room", step="start", heads=nums[:1])
            check("the same marks next time", [[m["x"], m["z"]] for m in e.matching_public()["marks"]] == e.venue["marks"], "")
            e.act("match_room", step="stop")
            e.act("match_forget", heads=nums[:1])
            check("Forget: as drawn again, and Ctrl+Z brings it back", "match" not in e.patch[0]
                  and e.act("undo")["ok"] and e.patch[0].get("match") == kept[0], "")
            e.act("venue_template", name="warehouse")
            check("another room: the lights hang from another rig, to be matched again", not any(h.get("match") for h in e.patch), "")
        finally:
            e.shutdown()
        # a coarse light (8 bits: 2 degrees a step) and the small things
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s2")
        try:
            check("no moving lights: it says so", "no moving lights" in str(e.act("match_room").get("error")), "")
            e.act("venue_template", name="small_club")
            e.act("add_heads", query="Moving Head", qty=3)
            rig = _RealRig(e, seed=2)
            check("nothing waits at a mark yet: it says so", not e.act("match_here").get("ok"), "")
            e.act("match_room", step="start")
            e.act("match_room", step="marks", marks=[[-2, 4], [2, 4], [2, 7], [-2, 7]])
            e.act("match_room", step="go")
            n = e.matching_public()["head"]
            a = rig.wire(n)
            e.act("match_room", step="move", right=0.02)
            check("a coarse light: even the smallest arrow takes a step", rig.wire(n) != a, "")
            did = rig.operator()
            e.act("match_room", step="stop")
            e.act("select_all")
            e.act("aim_at", x=0.5, y=0, z=5)
            far = [math.dist(rig.lands(h["head_no"]), (0.5, 5)) for h in e.patch if "pan" in h["map"]]
            check("...and it lands within a step or two", max(far) < 0.45, f"{far} {did}")
            e.act("match_room", step="start")
            e.act("match_room", step="go")
            s = e.matching_public()
            e.act("match_here")
            e.act("match_room", step="back")
            check("Back: the mark before, again", e.matching_public()["mark"] == s["mark"], "")
            e.act("match_room", step="skip")
            check("Skip: the next mark", e.matching_public()["mark"] != s["mark"] or e.matching_public()["head"] != s["head"], "")
            e.matching["at"] -= 3600
            check("forgotten about for a while: the lights go back to the show", e.matching_public() is None, "")
        finally:
            e.shutdown()
    app_dir = ROOT / "web" / "app"
    fx = (app_dir / "lights" / "fixtures.js").read_text(encoding="utf-8")
    check("each moving light's own menu: Match and Invert", "Match with the real light" in fx
          and 'flip("invert_pan")' in fx and '"set_orient", { heads, [k]: v }' in fx and "Invert tilt" in fx, "")
    check("Match is on the Room page, the command bar and each moving light's menu",
          "matchroom.js" in (app_dir / "shell" / "modehub.js").read_text(encoding="utf-8")
          and "matchroom.js" in (app_dir / "shell" / "cmdbar.js").read_text(encoding="utf-8") and "matchroom.js" in fx, "")


@suite("Room zones by pointing; keep-out and stay-in")
def test_room_by_pointing() -> None:
    """The room the lights know, taught by pointing: where a beam lands is
    the exact reverse of aiming (every hang, with Line up); pointed corners
    make a zone; Not here keeps every light off a spot or a whole wall,
    whatever it plays; a light told to stay in a zone stays in it; the room
    grows to take in corners pointed outside it; all saved with the show."""
    print("Room zones taught by pointing; keep-out and stay-in hold every beam")
    from app.engine import core as eng
    from app.engine.roam import _inside
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        fixtures.seed_generics(tmp / "f.db")
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("add_heads", query="Moving Head", qty=2)
            h = e.patch[0]
            worst = 0.0
            for hang in ("hung", "standing", "bottom_front", "boom_left"):
                h["hang"] = hang
                for al in (None, {"pan": 4.0, "tilt": -2.0}):
                    if al:
                        h["align"] = al
                    else:
                        h.pop("align", None)
                    for x, z in ((0, 8), (3, 12), (-4, 6), (2, 15)):
                        s = e._aim_solve(h, x, 0, z, closest=True)
                        hit = e._beam_hit(h, s[2], s[3])
                        worst = max(worst, math.hypot(hit[0] - x, hit[1] - z))
            check("where a beam lands is the exact reverse of aiming (every hang, lined up or not)", worst < 1e-6, str(worst))
            h["hang"] = "hung"
            h.pop("align", None)
            e.patch_rev += 1

            def lands(n):
                e.build_frames()
                vals = e._tick_vals[2][n]
                hd = e._head(n)
                return e._beam_hit(hd, *e._head_deg(hd, vals))
            e.act("aim_at", x=0, y=0, z=10, heads=[1, 2], glide=0)
            box = [[-1.5, 8.5], [1.5, 8.5], [1.5, 11.5], [-1.5, 11.5]]
            e.act("venue_add", item={"kind": "keepout", "name": "DJ", "points": box})
            hit = lands(1)
            check("a keep-out holds the beam just off its edge (cues, aims, effects: at the merge)", not _inside(box, *hit), str(hit))
            check("...the programmer keeps what was asked", e.programmer[1].get("pan") is not None, "")
            e.act("aim_at", x=-30, y=0, z=10, heads=[2], glide=0)
            sp = e.act("beam_spot", head=2)
            check("a beam aimed past a wall is outside the room", sp.get("ok") and not sp["in_room"], str(sp))
            r = e.act("keep_out_here", head=2)
            check("Not here on a wall keeps the whole wall", r.get("ok") and "Left wall" in r["summary"], str(r))
            b = __import__("app.room.venue", fromlist=["bounds"]).bounds(e.venue)
            check("...the beam stays in the room", lands(2)[0] > b["x0"] - 0.1, str(lands(2)))
            e.act("aim_at", x=4, y=0, z=8, heads=[2], glide=0)
            e.act("keep_out_here", head=2)
            e.act("aim_at", x=5.5, y=0, z=8, heads=[2], glide=0)
            r2 = e.act("keep_out_here", head=2)
            check("Not here pointed again nearby grows that area", "grown" in r2.get("summary", ""), str(r2))
            r = e.act("stay_in", heads=[2], zones=["dancefloor"])
            fl = next(z for z in e.venue["zones"] if z["kind"] == "dancefloor")
            e.act("aim_at", x=7, y=0, z=21, heads=[2], glide=0)
            check("a light told to stay on the dance floor stays on it", r.get("ok") and _inside(fl["points"], *lands(2)), str(lands(2)))
            r = e.act("room_fit", points=[[0, 60]])
            check("corners pointed outside the room grow it", r.get("ok") and e.venue["room"]["depth"] >= 60, str(e.venue["room"]))
            e.act("save_show", name="taught")
            e.act("show_new")
            e.act("load_show", name="taught")
            check("zones, keep-outs and stay-in are saved with the show",
                  e.patch[1].get("stay") and sum(z["kind"] == "keepout" for z in e.venue["zones"]) >= 3, "")
        finally:
            e.shutdown()
    rt = (ROOT / "web" / "app" / "room" / "zones.js").read_text(encoding="utf-8")
    check("the Zones window: draw them, or point a light at the corners; keep beams off a place; keep lights in one", '"beam_spot"' in rt and '"keep_out_here"' in rt
          and '"stay_in"' in rt and '"room_fit"' in rt and "is here`" in rt and '"venue_zones"' in rt and '"zones_suggest"' in rt, "")
    check("...on the Room page and the command bar", "zones.js" in (ROOT / "web" / "app" / "shell" / "modehub.js").read_text(encoding="utf-8")
          and "zones.js" in (ROOT / "web" / "app" / "shell" / "cmdbar.js").read_text(encoding="utf-8") and not (ROOT / "web" / "app" / "roomteach.js").exists(), "")
    vj = (ROOT / "web" / "js" / "stage" / "venue.js").read_text(encoding="utf-8")
    check("keep-out zones always show in the 3D, a wall as a band along it", 'buildZones(v, (z) => z.kind === "keepout")' in vj
          and "zoneOutline" in vj, "")

    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    css = desk_css()
    pt = (ROOT / "web" / "app" / "program" / "palettes.js").read_text(encoding="utf-8")
    check("a palette tile is lit only while the selection holds it, and a second tap takes it off - the same tile on the Palettes page and in the tabs",
          "const on = paletteOn(kind, p);" in pt and 'if (on) run("clear_attrs"' in pt and ".pool-tile.on {" in css
          and "paletteTile(kind, p)" in pj, "")
    check("a wide programmer: the room (or pan and tilt) as big as fits with the places beside it, the quick colours in one row, taller on a tall panel (seven over six where narrow)",
          "overflow-y: auto; padding: var(--pad); container-type: inline-size; }" in css and ".aim-room { position: relative; flex: 1 1 0;" in css and ".pad { position: relative; flex: 1 1 0;" in css
          and ".swatches { display: grid; grid-template-columns: repeat(13, minmax(0, 1fr));" in css and "calc(var(--ph, 400px) * .1)" in css and "grid-column: span 7;" in css, "")

    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        fixtures.seed_generics(tmp / "f.db")
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("add_heads", query="Moving Head", qty=2)
            floor_rng = dict(e._floor_limits()[2])
            e.act("stay_in", heads=[2], zones=["bar"])
            bar_rng = e._floor_limits()[2]
            check("a light kept in a zone has its movements sized to that zone, not the dance floor",
                  bar_rng != floor_rng and 1 in e._floor_limits(), str((floor_rng, bar_rng)))
        finally:
            e.shutdown()
    mv = (ROOT / "web" / "app" / "program" / "movepanel.js").read_text(encoding="utf-8")
    check("Room: lights kept in a zone first, the old Cues & aims too only while a show has it on",
          "function zonesBlock" in mv and "[zonesBlock(), floorBlock()," in mv and "snap.floor_lock ? toggle(" in mv, "")

    css = desk_css()
    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("faders fill to their level, with a cap a finger can catch", "export function slide(tile" in (ROOT / "web" / "app" / "buttons" / "qbslide.js").read_text(encoding="utf-8")
          and ".qs-fill { position: absolute;" in css and "height: calc((100% - var(--cap-l)) * var(--v) + 3px)" in css and "--cap-l: calc(18px * var(--ctl))" in css, "")

    qb = (ROOT / "web" / "app" / "buttons" / "quickbuttons.js").read_text(encoding="utf-8")
    check("the button editor in three tabs (what it does / look / how it plays), Timing explained, Try it",
          '["does", "What it does"], ["look", "How it looks"], ["play", "How it plays"]' in qb and 'row("When it starts"' in qb
          and '[1, "On the next beat"]' in qb and "function tryIt(btn, save)" in qb and 'row("Fires"' not in qb, "")

    pb = (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8")
    css = desk_css()
    check("Live's group faders: a grip sizes the strip (nearly shut folds it), the master rail goes left or right, no fold button",
          'class="grp-grip" id="grp-fold-btn"' in (ROOT / "web" / "index.html").read_text(encoding="utf-8")
          and '"haze.grpH"' in pb and '"haze.mastersSide"' in pb and "body.rail-left .workspace" in css, "")

    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        fixtures.seed_generics(tmp / "f.db")
        e = eng.Engine(db_path=tmp / "f.db", dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Moving Head", qty=1)
            e.act("select_heads", heads=[1])
            e.act("set_lock", state="locked")
            r = e.act("set_intensity", level=90)
            check("LOCKED is playing only: the programmer is refused too, saying what still works",
                  not r.get("ok") and "only playing works" in str(r.get("error")), str(r))
            check("...GO, the master and blackout still work",
                  "Locked" not in str(e.act("cue_go", playback=1).get("error")) and e.act("master", level=80).get("ok") and e.act("blackout", state=1).get("ok"), "")
            e.act("set_lock", state="operate")
            check("OPERATE still lets the programmer busk", e.act("set_intensity", level=90).get("ok"), "")
        finally:
            e.shutdown()
    css = desk_css()
    check("the lock shows: Locked / Operate in colour in the top bar, one quiet strip over the page, what can't be used dimmed",
          'body[data-lock="locked"] :is(#programmer, #fixtures-panel) >' in css and ".lock-strip" in css
          and 'id="lock-strip"' in (ROOT / "web" / "index.html").read_text(encoding="utf-8")
          and 'body:is([data-lock="locked"], [data-lock="operate"]) :is(#prog-record' in css
          and "document.body.dataset.lock = lk" in (ROOT / "web" / "app" / "shell" / "topbar.js").read_text(encoding="utf-8"), "")
    dj = (ROOT / "web" / "app" / "shell" / "dialogs.js").read_text(encoding="utf-8")
    check("Help in tabs: Getting started, Keys (those that play the show only once they are on), Command line",
          '[["start", "Getting started"], ["keys", "Keys"], ["cmd", "Command line"]]' in dj and "group(KEY_GROUPS[0])" in dj and "KEY_GROUPS" in dj, "")
    mp = (ROOT / "web" / "app" / "room" / "matchplan.js").read_text(encoding="utf-8")
    check("Match the real room: the crosses are dragged on a plan of the room, with how far each is from the wall and the stage",
          "onMark(held.mark" in mp and "from the ${m.side}" in mp and "from the ${m.deep}" in mp, "")

    st = (ROOT / "web" / "js" / "stage" / "stage.js").read_text(encoding="utf-8")
    (ROOT / "web" / "app" / "room" / "roomdialog.js").read_text(encoding="utf-8")
    rb = (ROOT / "web" / "app" / "room" / "roomboard.js").read_text(encoding="utf-8")
    zb = (ROOT / "web" / "app" / "room" / "zoneboard.js").read_text(encoding="utf-8")
    check("which end is which: the 3D writes DJ / STAGE END, AUDIENCE END, LEFT, RIGHT on the floor while arranging; the plans and Make the room say it",
          "function sideLabels(R, orient, outline)" in st and '"AUDIENCE END"' in st and "this.sideLabels.visible = this.editing" in st
          and '"STAGE / DJ END"' in rb and '"AUDIENCE END"' in rb and '"STAGE / DJ END"' in zb and '"AUDIENCE END"' in zb, "")


@suite("A 3D model of the room")
def test_room_model() -> None:
    """A 3D model of the room (SketchUp's .dae, .glb, .obj, .stl): the
    upload knows each kind by its bytes, the venue keeps where it sits."""
    print("room model: kinds of file, placing it")
    from app.engine import core as eng
    from app import main as app_main

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        old = config.DATA
        config.DATA = tmp
        try:
            b64 = lambda raw: base64.b64encode(raw).decode()
            kinds = {
                "glb": b"glTF" + b"\x02\x00\x00\x00" + b"\x00" * 16,
                "gltf": b'{"asset": {"version": "2.0"}, "buffers": [{"uri": "data:application/octet-stream;base64,AA=="}]}',
                "dae": b'<?xml version="1.0"?><COLLADA xmlns="x" version="1.4.1"></COLLADA>',
                "stl": b"solid room\nendsolid room\n",
                "obj": b"# room\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
            }
            got = {k: app_main.save_shell({"data": b64(raw)})["type"] for k, raw in kinds.items()}
            check("each kind of room model is known by its bytes", got == {k: k for k in kinds}, str(got))
            bad = []
            for raw in (b"\x00\x01 not a model", b'{"asset": {}, "buffers": [{"uri": "room.bin"}]}'):
                try:
                    app_main.save_shell({"data": b64(raw)})
                    bad.append(raw[:12])
                except ValueError:
                    pass
            check("...and a file that isn't one, or a .gltf with its data in a separate .bin, is refused", not bad, str(bad))
            ident = app_main.save_shell({"data": b64(kinds["dae"])})["id"]
            check("...kept, to be read again", app_main.shell_path(ident) is not None, "")
        finally:
            config.DATA = old
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("venue_shell", x=1)
            check("placing a model with none uploaded says so", not r["ok"] and "upload" in (r.get("error") or ""), str(r))
            r = e.act("venue_shell", id="abc123", type="dae", name="Club", scale=0.0254, upright=True, x=1.5, opacity=0.5)
            sh = e.venue.get("shell") or {}
            check("the venue keeps the model: kind, scale, stood up, where, see-through",
                  r["ok"] and sh.get("type") == "dae" and sh.get("scale") == 0.0254 and sh.get("upright") and sh.get("x") == 1.5
                  and sh.get("opacity") == 0.5, str(sh))
            e.act("undo")
            check("...one undo step", not e.venue.get("shell"), "")
        finally:
            e.shutdown()
    from app.ai import assistant
    cp = (ROOT / "web" / "app" / "copilot" / "copilot.js").read_text(encoding="utf-8")
    vp = (ROOT / "web" / "app" / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("a room from a photo or sketch: the Copilot is told how to read its sizes and build it",
          "A PHOTO OR SKETCH OF THE ROOM" in assistant.SYSTEM and "a door is 2 m high" in assistant.SYSTEM
          and "venue_build" in assistant.SYSTEM and "export async function askWithPhoto(file, text)" in cp
          and "Room from a photo or sketch…" in vp, "")
    st = (ROOT / "web" / "js" / "stage" / "shell.js").read_text(encoding="utf-8")
    check("the browser reads glTF, OBJ, STL and COLLADA, each face both ways round, its units guessed",
          all(k in st for k in ("GLTFLoader", "OBJLoader", "STLLoader", "ColladaLoader", "function twoSided(g)", "export function guessScale"))
          and (ROOT / "web" / "vendor" / "three" / "addons" / "loaders" / "ColladaLoader.js").is_file(), "")


@suite("The rig from a photo")
def test_rig_from_photo() -> None:
    """A photo of the rig: the copilot is told how to turn it into lights in the room."""
    from app.ai import assistant
    sysp = assistant.SYSTEM
    check("a photo of a rig: kinds, counts, where, then find / add / place",
          "A PHOTO OF A RIG" in sysp and "place_lights" in sysp and "find_fixtures" in sysp, "")
    check("the copilot can take a photo with the message", "image" in assistant.run_turn.__code__.co_varnames, "")
