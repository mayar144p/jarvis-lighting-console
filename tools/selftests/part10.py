"""Self-test suites, part 10: the rig in pictures, and seeing it before it plays."""
from __future__ import annotations

import copy
import json
import math
import tempfile
from pathlib import Path

from app.lights import fixtures
from tools.selftests.common import ROOT, app_js, check
from tools.selftests.part09 import _node_three


def _rig(tmp: Path):
    from app.engine import core as eng
    db = tmp / "f.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
    e.act("add_heads", query="LED PAR 4ch", qty=4, universe=1, address=1)
    e.act("add_heads", query="Moving Head Spot", qty=2, universe=1, address=101)
    return e


def test_peek() -> None:
    """Resting the pointer on a cue, a look, a button or a palette: what it
    would do, worked out on a copy of the desk - the desk itself, its
    programmer, its undo and its DMX frames stay exactly as they were."""
    print("Preview: a cue, a look, a button, a palette, without the lights")
    with tempfile.TemporaryDirectory() as td:
        e = _rig(Path(td))
        try:
            movers = [h["head_no"] for h in e.patch if "pan" in h["map"]]
            e.act("select_heads", heads=[1, 2, 3, 4])
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ff0000")
            e.act("record_cue", playback=1, name="Red", keep=True)
            e.act("set_colour", hex="#0000ff")
            e.act("record_cue", playback=1, name="Blue", keep=True)
            look = e.act("record_preset", name="Blue look")["n"]
            e.act("run_fx", name="colour_chase")
            e.act("record_preset", name="Chase")
            e.act("clear_programmer")
            e.act("clear_selection")
            e.act("quick_set", page=1, slot=1, button={"kind": "colour", "label": "Green", "colour": "#00ff00", "target": {"all": True}})
            e.act("quick_set", page=1, slot=2, button={"kind": "go", "label": "GO", "playback": 1})
            e.act("quick_set", page=1, slot=3, button={"kind": "label", "label": "Words"})
            ids = {b["label"]: b["id"] for b in e.quick}
            e.act("select_heads", heads=movers)
            e.act("set_intensity", level=100)
            e.act("set_position", pan=20000, tilt=42000)
            e.act("record_palette", kind="position", name="There")
            e.act("clear_programmer")
            e.act("select_heads", heads=[2])
            pal = e.palettes["position"][0]["n"]

            def desk():
                return json.dumps([e.programmer, e.fx, e.playbacks, sorted(e.quick_active), e.selected, len(e._undo),
                                   e.presets, e.palettes, e.quick, e.groups, e.patch], sort_keys=True, default=str)
            def frame():
                return {u: bytes(f) for u, f in e.build_frames().items()}
            sent = frame()
            red = e.peek({"cue": 1, "playback": 1})
            check("a cue: its lights in its colour, its name",
                  red["name"] == "Red" and all(r["hex"] == "#ff0000" and r["a"] > 0.9 for r in red["rows"] if r["n"] <= 4), str(red)[:300])
            check("...and the ones it doesn't light are dark", all(r["a"] == 0 for r in red["rows"] if r["n"] in movers), "")
            lk = e.peek({"look": look, "on": None})
            check("a look, with a light selected: on that light, as a tap would", lk["name"] == "Blue look" and lk["lights"] == [2], str(lk["lights"]))
            chase = e.peek({"look": e.presets[-1]["n"]})
            check("a look that moves comes with its movement, to play over and over", len(chase["steps"]) > 10 and chase["dt"] > 0, str(len(chase["steps"])))
            green = e.peek({"button": ids["Green"]})
            check("a colour button on dark lights: shown lit, or there would be nothing to see",
                  any(r["hex"] == "#00ff00" and r["a"] > 0.5 for r in green["rows"]) and green["lit"], str(green["lit"]))
            # a running button's own picture: only it, whatever else is on
            e.act("select_heads", heads=movers); e.act("set_intensity", level=100); e.act("set_colour", hex="#0000ff")
            both, alone = e.peek({"button": ids["Green"]}), e.peek({"button": ids["Green"], "alone": True})
            blue = lambda d: [r["n"] for r in d["rows"] if r["hex"] == "#0000ff" and r["a"] > 0.5]
            check("a button's own picture is only what it does, not what else is on", not blue(alone) and any(r["a"] > 0.5 for r in alone["rows"])
                  and (blue(both) or any(r["hex"] == "#00ff00" for r in both["rows"])), str([blue(both), blue(alone)]))
            e.act("clear_programmer"); e.act("select_heads", heads=[2])
            check("a GO button: the cue it would play", e.peek({"button": ids["GO"]})["name"] == "Red", "")
            e.act("clear_selection")
            was = desk()
            there = e.peek({"palette": pal, "kind": "position"})
            check("a position, nobody selected: the lights it was saved on", there["lights"] == movers, str(there["lights"]))
            check("the desk itself hasn't changed: programmer, effects, cue lists, buttons, undo", desk() == was, "")
            check("nor has what goes to the lights", frame() == sent, "")
            for bad in ({"cue": 99, "playback": 1}, {"button": ids["Words"]}, {}):
                try:
                    e.peek(bad)
                    ok = False
                except ValueError:
                    ok = True
                check(f"nothing to show for {bad or 'nothing'}: said in words", ok, "")

            # the small pictures: only what changed is sent again
            want = {"a": {"cue": 1, "playback": 1}, "b": {"look": look}, "c": {"button": ids["Words"]}}
            got = e.look_pics(want, {})
            have = {k: v["v"] for k, v in got["pics"].items() if v}
            check("pictures: a cue and a look have one, a heading has none", set(have) == {"a", "b"}, str(got["pics"])[:200])
            check("a picture row is short: number, level, colour...", got["pics"]["a"]["heads"][0][:3] == [1, 1, "#ff0000"], str(got["pics"]["a"]["heads"][0]))
            check("how far the moving lights turn comes with them", set(map(int, got["spans"])) == set(movers), str(got["spans"]))
            check("nothing changed: nothing sent", e.look_pics(want, have)["pics"] == {}, "")
            go = e.look_pics({"g": {"button": ids["GO"]}}, {})["pics"]["g"]
            check("a GO button's picture is the cue it would play", go["heads"] == got["pics"]["a"]["heads"], str(go)[:200])
            # one being set up has its picture too, before it is saved
            draft = {"kind": "colour", "colour": "#00ffff", "target": {"heads": [1, 2]}}
            d = e.look_pics({"d": {"draft": draft}}, {})["pics"]["d"]
            check("a button not saved yet has a picture, and none is made", d and [r[2] for r in d["heads"] if r[1] > 0] == ["#00ffff"] * 2 and desk() == was, str(d)[:200])
            check("...settings that make no button have none", e.look_pics({"d": {"draft": {"kind": "nonsense"}}}, {})["pics"]["d"] is None, "")
            e.act("select_heads", heads=[1, 2, 3, 4])
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ffff00")
            e.act("record_cue", playback=1, cue=1, mode="replace")
            again = e.look_pics(want, have)["pics"]
            check("a cue recorded over: that picture alone comes again", list(again) == ["a"] and again["a"]["heads"][0][2] == "#ffff00", str(again)[:200])

            # the timeline in colours: what every light does along the song, on a copy
            check("an empty timeline has no colours", e.song_colours()["cols"] == 0, "")
            e.act("clear_programmer")
            e.act("select_heads", heads=[1, 2, 3, 4]); e.act("set_intensity", level=100); e.act("set_colour", hex="#0000ff")
            blue_cue = e.act("record_cue", playback=1, name="Blue")["cue"]
            e.act("cue_set", playback=1, cue=blue_cue, actions=[{"action": "timeline_stop", "args": {}}])
            e.act("clear_programmer"); e.act("clear_selection")
            e.act("timeline_set", length=40)
            tr = e.act("timeline_track", kind="cue", playback=1)["id"]
            e.act("timeline_clip", track=tr, t=0, cue=1); e.act("timeline_clip", track=tr, t=20, cue=blue_cue)
            hit = e.act("timeline_track", kind="button")["id"]
            e.act("timeline_clip", track=hit, t=30.01, dur=0.05, button=ids["Green"])
            was, sent = desk() + str(e.tl), frame()
            song = e.song_colours()
            while song["more"]:
                nxt = e.song_colours(song["v"], len(song["rgb"]) // (6 * song["rows"]))
                song = {**nxt, "rgb": song["rgb"] + nxt["rgb"]}
            row, wide = [r[0] for r in e._song_stand_in()._song_rows()].index(1), 6 * song["rows"]
            at = lambda t: song["rgb"][int(t / song["dt"]) * wide + row * 6:][:6]  # noqa: E731
            check("the timeline in colours: a column for every moment of the song", len(song["rgb"]) == song["cols"] * wide and song["cols"] > 200, str(song["cols"]))
            check("...the light is yellow in the first cue and blue in the second", at(10) == "ffff00" and at(26) == "0000ff", f"{at(10)} {at(26)}")
            check("...a hit shorter than a column is still in it", at(30.01) == "00ff00" and at(31) == "0000ff", f"{at(30.01)} {at(31)}")
            check("...and the desk, its lights and its timeline are as they were", desk() + str(e.tl) == was and frame() == sent, "")
            check("...asked again with nothing changed: nothing sent", e.song_colours(song["v"], song["cols"])["rgb"] == "", "")
            now_at = e.peek({"at": 26})
            check("a moment of the timeline can be looked at", now_at["name"] == "0:26" and next(r for r in now_at["rows"] if r["n"] == 1)["hex"] == "#0000ff"
                  and desk() + str(e.tl) == was, str(now_at["rows"])[:200])
            e.act("timeline_track", id=hit, mute=True)
            check("a track muted: the colours are worked out anew", e.song_colours()["v"] != song["v"], "")

            # one speed for all the lights: the picture shows the colours it goes through
            e.act("quick_set", page=1, slot=4, button={"kind": "fx", "label": "Rainbow", "fx": "rainbow", "target": {"all": True}})
            rid = next(b["id"] for b in e.quick if b["label"] == "Rainbow")
            pic = e.look_pics({"r": {"button": rid}}, {})["pics"]["r"]["heads"]
            check("a rainbow's picture has more than one colour", len({r[2] for r in pic if r[1] > 0.02}) > 2, str(pic)[:200])
        finally:
            e.shutdown()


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


def test_cards() -> None:
    """The cue cards' time bar, and the selection box: one light at a time,
    and the four picks drawn on screen are the ones the desk takes."""
    import subprocess
    print("Cue cards and the selection: time left, one at a time, the picks")
    with tempfile.TemporaryDirectory() as td:
        e = _rig(Path(td))
        t = [100.0]
        e._clock = lambda: t[0]
        e.act("select_all")
        e.act("set_attribute", attribute="red", value=1.0)
        e.act("set_attribute", attribute="dimmer", value=1.0)
        e.act("record_cue", playback=1, name="Red", fade=4)
        row = lambda: next(p for p in e.lite()["playbacks"] if p["n"] == 1)
        check("nothing fades: no time bar", row()["fading"] is None, str(row()["fading"]))
        e.act("cue_go", playback=1)
        t[0] += 1.0
        check("a cue coming in: how far, of how long", row()["fading"] == [1.0, 4.0], str(row()["fading"]))
        t[0] += 4.0
        check("...and gone once it is there", row()["fading"] is None, str(row()["fading"]))
        e.act("select_heads", heads=[1, 2, 3])
        check("several selected: not going through them yet", e.lite()["step"] is None, str(e.lite()["step"]))
        e.act("select_step", step="next")
        e.act("select_step", step="next")
        check("one at a time: which one, of how many", e.lite()["step"] == [2, 3] and e.selected == [2], f"{e.lite()['step']} {e.selected}")
        e.act("select_step", step="all")
        check("all of them again", e.lite()["step"] is None and sorted(e.selected) == [1, 2, 3], str(e.selected))
        # the same picks on screen as on the desk, lights hung in any order
        for h, x in zip(e.patch, (3.0, -2.0, 0.5, -4.0, 1.0, 1.0)):
            h["x"] = x
        heads = [5, 1, 4, 2, 6]
        rows = [{"head_no": h["head_no"], "x": h["x"]} for h in e.patch]
        js = (ROOT / "web" / "app" / "program" / "selbar.js").read_text(encoding="utf-8")
        fn = js[js.index("export function splitOf"):js.index("// the dots of a pick")].replace("export ", "").replace("rows = patch()", "rows")
        code = fn + f"\nconst r = {json.dumps(rows)}; console.log(JSON.stringify(['odd','even','left','right'].map((s) => splitOf({heads}, s, r).sort((a, b) => a - b))));"
        try:
            got = json.loads(subprocess.run(["node", "-e", code], capture_output=True, text=True, timeout=30, check=True).stdout)
        except FileNotFoundError:
            check("node isn't here: skipped", True, "")
            return
        want = [sorted(e._split_heads(heads, s)) for s in ("odd", "even", "left", "right")]
        check("Odd, Even, Left, Right: shown exactly as the desk takes them", got == want, f"{got} != {want}")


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


def test_dj_anywhere() -> None:
    """The DJ at a wall, in a corner, turned any way: all of the booth inside the room, facing it, and
    the maps, the zone, the spots and the lights that point at the DJ go along."""
    import math
    from app.room import djplace as D, roomshape
    from app.engine import core as eng
    from app.lights import fixtures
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


def V_mid(v) -> tuple:
    from app.room import venue as V
    b = V.bounds(v)
    return (b["x0"] + b["x1"]) / 2, (b["z0"] + b["z1"]) / 2


def test_starter_looks() -> None:
    """A dozen looks made for the rig; a look brings each light back as it was."""
    from app.engine import core as eng
    from app.shows import starters
    print("Starter looks, and looks with a colour and an aim for each light")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e.act("venue_template", name="club")
        check("no lights: nothing offered, and it says so", e.act("starter_looks")["looks"] == [] and e.act("starter_keep")["ok"] is False, "")
        e.act("add_heads", query="LED PAR 4ch", qty=6)
        few = [x["key"] for x in e.act("starter_looks")["looks"]]
        check("PARs alone: only what PARs can do", "stage" not in few and "sweep" not in few and "sunset" in few and len(few) >= 7, str(few))
        movers = e.act("add_heads", query="Moving Head Spot", qty=6)["heads"]
        hits = e.act("add_heads", query="strobe", qty=2)["heads"]
        e.act("select_heads", heads=movers[:2])
        e.act("set_intensity", level=30)
        before = repr((e.programmer, e.fx, e.selected, e.presets, e.quick))
        keys = [x["key"] for x in e.act("starter_looks")["looks"]]
        check("with moving lights: all twelve", keys == [x[0] for x in starters.LOOKS] and len(keys) == 12, str(keys))
        pics = e.look_pics({k: {"starter": k} for k in keys})["pics"]
        check("each has a picture, and they all differ", all(pics[k] for k in keys) and len({repr(pics[k]["heads"]) for k in keys}) == 12, "")
        check("looking at them changes nothing", repr((e.programmer, e.fx, e.selected, e.presets, e.quick)) == before, "")
        r = e.act("starter_keep", keys=["duo", "sweep", "full"])
        check("three kept: three looks, three buttons on their own page",
              r["ok"] and [p["name"] for p in e.presets] == ["Blue and pink", "Slow sweep", "Everything white"]
              and [b["label"] for b in e.quick if b["page"] == r["page"]] == ["Blue and pink", "Slow sweep", "Everything white"]
              and e.quick_names[str(r["page"])] == "Looks", str(r))
        check("...the lights untouched", set(e.programmer) == set(movers[:2]) and not e.fx and e.selected == movers[:2], "")
        e.act("clear_programmer")
        e.act("clear_selection")
        e.act("include_preset", n=1)
        look = {x["n"]: x for x in e._looks()}
        pic = {x[0]: x for x in pics["duo"]["heads"]}
        check("played, it is what the picture showed, light by light",
              all(look[n]["hex"] == pic[n][2] and abs((look[n].get("pan") or 0) - ((pic[n] + [0])[3] or 0)) < 0.002 for n in pic), "")
        check("two colours, and every moving light with its own aim",
              len({look[n]["hex"] for n in movers}) == 2 and len({look[n]["pan"] for n in movers}) == 6, str([look[n]["pan"] for n in movers]))
        check("the strobes stay out of it, except in the big white one",
              all(look[n]["a"] == 0 for n in hits) and set(hits) <= set(e.presets[2]["head_list"]), "")
        e.act("rename_preset", n=1, name="Pink night")
        n = len(e.quick)
        e.act("venue_template", name="warehouse")
        r = e.act("starter_keep", keys=["duo"])
        check("made anew for another room: the same look, the same name, no second button",
              r["ok"] and len(e.presets) == 3 and e.presets[0]["name"] == "Pink night" and len(e.quick) == n, str(r))
        # a light whose file doesn't name the colours of its wheel (a Wave 360):
        # it sits out the colour, and every look still works
        lone = next(h for h in e.patch if h["head_no"] == movers[0])
        was_lone = dict(lone)
        lone["map"] = ["dimmer", "pan", "tilt", "wheel"] + ["unused"] * 12
        lone.pop("slots", None)
        e.patch_rev += 1
        e.act("select_heads", heads=[lone["head_no"]])
        check("a colour wheel nobody named: alone it says what to do", "Name them" in str(e.act("set_colour", hex="#ff0000").get("error")), str(e._wheel_slots(lone))[:200])
        pics = e.look_pics({k: {"starter": k} for k in keys})["pics"]
        check("...and every starter look still has its picture and can be kept",
              all(pics[k] for k in keys) and e.act("starter_keep")["ok"], str([k for k in keys if not pics[k]]))
        lone.clear()
        lone.update(was_lone)
        e.patch_rev += 1
        # a look saved by hand keeps each light too
        e.act("clear_programmer")
        for h, c in zip(movers, ("#ff0000", "#00ff00", "#0000ff")):
            e.act("select_heads", heads=[h])
            e.act("set_colour", hex=c)
        e.act("select_heads", heads=[movers[3]])
        e.act("set_intensity", level=50)
        e.act("clear_selection")
        num = e.act("record_preset", name="RGB")["n"]
        was = {k: dict(v) for k, v in e.programmer.items()}
        e.act("clear_programmer")
        e.act("include_preset", n=num)
        check("a look with three colours comes back with three colours, and only what each light had",
              {k: dict(v) for k, v in e.programmer.items()} == was, str(e.programmer)[:300])


def test_point_at() -> None:
    """Position: resting on a place to point at shows it without moving a
    light, and the smallest step by hand always moves one."""
    print("Position: the places seen before they are pressed, the smallest step")
    with tempfile.TemporaryDirectory() as td:
        e = _rig(Path(td))
        try:
            e.act("venue_template", name="club")
            movers = [h["head_no"] for h in e.patch if "pan" in h["map"]]
            e.act("select_heads", heads=movers)
            e.act("aim_spot", spot="floor")
            was = json.dumps(e.programmer, sort_keys=True)
            undo = len(e._undo)
            pk = e.peek({"spot": "dj"})
            now = {r["n"]: (r.get("pan"), r.get("tilt")) for r in e._looks(0)}
            seen = {r["n"]: (r.get("pan"), r.get("tilt")) for r in pk["rows"]}
            check("the DJ previewed: named, the lights shown somewhere else", pk["name"] == "DJ" and set(pk["lights"]) == set(movers)
                  and all(seen[n] != now[n] for n in movers), str((pk["name"], pk["lights"])))
            check("...while nothing on the desk changed", json.dumps(e.programmer, sort_keys=True) == was and len(e._undo) == undo, "")
            e.act("aim_spot", spot="dj")
            there = {r["n"]: (r.get("pan"), r.get("tilt")) for r in e._looks(0)}
            check("...and pressing it does what was shown", all(abs(there[n][i] - seen[n][i]) < 0.01 for n in movers for i in (0, 1)), str((there, seen))[:300])
            check("a formation can be seen too", len({round(r["pan"], 3) for r in e.peek({"formation": "fan"})["rows"] if r["n"] in movers}) == len(movers), "")
            try:
                e.peek({"spot": "nowhere"})
                bad = False
            except ValueError:
                bad = True
            check("a place the room doesn't have says so", bad, "")
            e.act("set_position", pan=100, tilt=100, unit="255")
            a = {n: dict(e.programmer[n]) for n in movers}
            e.act("nudge", axis="pan", step=0.0005)
            e.act("nudge", axis="tilt", step=-0.0005)
            check("the smallest step moves a light of 256 steps by one", all(e.programmer[n]["pan"] > a[n]["pan"] and e.programmer[n]["tilt"] < a[n]["tilt"] for n in movers),
                  str([(a[n], e.programmer[n]) for n in movers])[:300])
        finally:
            e.shutdown()
