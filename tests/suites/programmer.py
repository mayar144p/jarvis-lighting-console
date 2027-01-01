"""The programmer's pages, looks and ready-made looks."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, check, desk_css, suite


@suite("Programmer: one page per tab, one Save")
def test_programmer_pages() -> None:
    """The programmer's tabs, each one page with nothing folded behind it:
    Saved first; Position only aims; Beam has what a beam does beside every
    channel; Effects has everything that runs on the left, its knobs and
    what is running on the right.  Where beams may go is the Room page's."""
    print("Programmer: one page per tab, one Save")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    mv = (ROOT / "web" / "app" / "program" / "movepanel.js").read_text(encoding="utf-8")
    sp = (ROOT / "web" / "app" / "shell" / "setuppages.js").read_text(encoding="utf-8")
    tabs = re.findall(r'role="tab" data-tab="([a-z]+)"', html)
    check("the tabs: Saved, Colour, Position, Beam, Effects, Laser, Special FX", tabs == ["desk", "colour", "position", "beam", "fx", "laser", "sfx"], str(tabs))
    check("no sub-tabs left", "data-in=" not in html and "SUBS" not in pj and "data-sub" not in desk_css(), "")
    pane = lambda k: html[html.index(f'data-pane="{k}"'):].split('class="tab-pane"')[0]
    check("Position only aims; the movements are on Effects, with what is running beside them",
          'id="move-panel"' not in pane("position") and 'id="move-aim"' in pane("position")
          and all(f'id="{k}"' in pane("fx") for k in ("move-panel", "fx-grid", "stepfx-new", "pix-pane", "move-knobs", "fx-params", "fx-running")), "")
    check("Beam: every channel once - zoom, focus, iris, frost and prism as pictures, the rest under their own names", 'id="beam-quick"' in pane("beam") and 'id="attr-list"' in pane("beam")
          and "const SHAPE = [" in pj and "function strobeBlock(" in pj and "function placed(st)" in pj and "quickValues" not in pj
          and all(f" {k}Pic" in (ROOT / "web" / "app" / "program" / "beampic.js").read_text(encoding="utf-8") for k in ("function zoom", "function focus", "const iris", "const frost", "const prism")), "")
    ej = (ROOT / "web" / "app" / "program" / "effects.js").read_text(encoding="utf-8")
    check("Effects: what they change in front of each row; the one picked over what is running",
          'const ROWS = [["colour", "Colour"], ["dimmer", "Level"], ["beam", "Beam"]];' in ej and pane("fx").index('id="fx-now"') < pane("fx").index('id="move-knobs"') < pane("fx").index('id="fx-running"'), "")
    check("a movement's speed and size are shown once (its knobs), not on its Running row too", "const others = list.filter((f) => f !== cur);" in ej, "")
    check("one speed knob: no second Speed master beside the movements", "speed_master" not in mv and "speedMaster" not in mv, "")
    check("where the beams may go, the floor and a light's own range: the Room page", 'id: "room-rules"' in sp and "showRules()" in sp
          and "zonesBlock(), floorBlock(), rangeBlock(sel)" in mv and '"move_range"' in mv, "")
    check("the lasers' safe zone is on the Laser tab", 'id="laser-safe"' in pane("laser") and "laserBlock(ls)" in mv, "")
    check("direction, arc and lock fold away; the shutter's open-value finder once it is known",
          "Direction, arc and lock" in mv and 'h("span.k", "Direction")' in mv and "This is open" in pj and "a.open_known" in pj, "")
    save = pj[pj.index("function saveMenu("):pj.index("export function initProgrammer()")]
    check("one Save for all of it: button, cue, look, palettes, effects", all(f'"{k}"' in save for k in ("As a button…", "As the next cue",
          "A button and the next cue", "A cue, with its options…", "As a look…", "As a saved colour…", "As a saved position…",
          "As a saved beam…", "As an effect…")) and "+ Save look" not in html and "saveTile" not in pj and "Save this as my move" not in mv, "")
    px = (ROOT / "web" / "app" / "program" / "pixpanel.js").read_text(encoding="utf-8")
    check("the panel tools only with a panel or a pixel bar in the rig", '!ps.length ? null : row("Panels", panelNote(), [' in px, "")
    pd = (ROOT / "web" / "app" / "program" / "pixdraw.js").read_text(encoding="utf-8")
    check("patterns only on lights they suit: none on one light, no letters or rings on a row of them, a light with four heads is no panel",
          "p.pixgrid.cols * p.pixgrid.rows >= 6" in pd and "all.length < 3 ? []" in pd and "filter(([v]) => has(v))" in px and "!fit.media" in px, "")
    check("Paint the rig, pictures, roaming and a light's own moves are tiles whose settings open beside them, with one Start",
          'fxSettings("paint", paintBlock' in px and 'fxSettings("media", mediaBlock' in px and 'fxSettings("roam", roamBlock' in mv and 'fxSettings("own", ownBlock' in mv
          and ej.count("fx-start") == 1 and "Select some lights first" in ej, "")
    fp = (ROOT / "web" / "app" / "program" / "fxpanel.js").read_text(encoding="utf-8")
    check("Laser and Special FX: Arm FX in the line that says it is locked is the one in the output column; fog asks for no arming",
          "onclick: toggleArm }, st.armed ? \"Disarm\" : \"Arm FX\")" in fp and "fire.length ? [armedLine(st, \"fire\")] : []" in fp and '"Other channels"' in fp, "")
    check("...a laser the desk can't lock is never called locked; the tab sets only its own machines",
          'armedLine(st, none ? "keyless" : "laser")' in fp and "unlockedLine(open, !canFire, st)" in fp and "heads: tabHeads()" in fp, "")
    check("a colour on cyan, magenta and yellow flags shows in the box, the swatches and the foot of the programmer",
          '["cyan", "magenta", "yellow"].map(progValue)' in pj and 'const cmy = ["cyan", "magenta", "yellow"];' in (ROOT / "web" / "app" / "program" / "palettes.js").read_text(encoding="utf-8"), "")


@suite("Programmer overhaul")
def test_programmer_overhaul() -> None:
    """The programmer laid out across the panel: its parts and wheels in
    one row; Point in columns (the map and the pad sized to the height),
    Move in three columns, Dimmer / Colour / Beam made for a wide panel; a
    Text size; the foot no longer moves; a floating programmer keeps its
    size; Pan / Tilt on Palettes."""
    print("Programmer overhaul: one strip, columns, sized to the height, Text size")
    web = ROOT / "web" / "app"
    css = desk_css()
    pj = (web / "program" / "programmer.js").read_text(encoding="utf-8")
    af = (web / "program" / "aimfollow.js").read_text(encoding="utf-8")
    mv = (web / "program" / "movepanel.js").read_text(encoding="utf-8")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("Position: the room with its own menu, the places beside it, all sized to the height",
          'h("div.aim-left"' in af and 'm.openWhereDj()' in af and "Turn the picture a quarter" in af and "--ph" in css
          and '.tab-pane[data-pane="position"]:not([hidden]) { flex: 1;' in css and "Aim at one click" not in html, "")
    check("Effects in two columns: what can run, and beside it its knobs and what runs",
          ".fxp { display: grid;" in css and "function movementRow()" in mv and "function renderMoveKnobs(" in mv, "")
    check("the level a bar beside every tab (Full and Out under it, no fade box); Colour and Beam made for a wide panel", ".level .level-bar {" in css and 'id="int-full"' in (ROOT / "web" / "index.html").read_text(encoding="utf-8") and 'id="int-fade"' not in (ROOT / "web" / "index.html").read_text(encoding="utf-8")
          and ".col-grid { display: grid; grid-template-columns: auto minmax(0, 1fr);" in css and ".picker canvas {" in css
          and ".beam-cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);" in css, "")
    check("Text size: Standard / Large / Extra large, layout and all", ':root[data-textsize="xl"]' in css
          and "--ts: calc(var(--ts-base) * var(--ts-user) * var(--ts-gig))" in css
          and "TEXT_SCALE" in (web / "core" / "theme.js").read_text(encoding="utf-8"), "")
    check("the programmer's foot doesn't move (the why is a tooltip)", 'if (w) w.textContent = "";' in pj, "")
    mp = (web / "program" / "movepanel.js").read_text(encoding="utf-8")
    check("Roam's speed is a slider (any speed, named as it moves)", "function roamBlock()" in mp and 'type: "range", min: 5, max: 100, step: 5, value: roamPct, "aria-label": "Roam speed"' in mp and "out.textContent = roamWord(roamPct)" in mp, "")
    pj2 = (web / "program" / "effects.js").read_text(encoding="utf-8")
    check("a colour effect (and Breathe) goes through the colours you pick, in order",
          "function colourPicker(f)" in pj2 and '"haze.fxColours"' in pj2, "")
    check("Set up follows its panel: the patch and the light picked side by side, one under the other when it is narrow",
          "container: hub / inline-size" in css and "@container hub (max-width: 760px)" in css
          and ".su-grid { display: grid; grid-template-columns: minmax(0, 1fr) calc(320px * var(--ctl));" in css, "")
    check("Settings opens without waiting on the local AI", "ai = llm.public(wait=False)" in (ROOT / "app" / "main.py").read_text(encoding="utf-8"), "")
    dp = (web / "room" / "djplan.js").read_text(encoding="utf-8")
    check("while the DJ or the middle is being set, both are drawn on the room's own plan, the DJ with a handle the way they face",
          all(f'grip("{g}"' in dp for g in ("dj", "turn", "mid")) and "contents({ ...v, objects:" in dp, "")
    wh = (web / "program" / "wheels.js").read_text(encoding="utf-8")
    check("a value the selection doesn't have is greyed in its place (the row never shifts)", 'el.classList.add("off")' in wh and ".pv.off {" in css, "")
    ws = (web / "shell" / "workspaces.js").read_text(encoding="utf-8")
    check("no layouts menu: the three modes are the switch, and no 3D view toggle hides in a menu",
          "function openMenu" not in ws and '"3D view", hint: "show or hide' not in ws, "")
    check("the navigation has a 3D view key (the desktop app's 3D window, or a window of its own)", "export function open3d()" in (web / "view3d" / "view3d.js").read_text(encoding="utf-8")
          and "m.open3d()" in (web / "shell" / "topbar.js").read_text(encoding="utf-8") and 'id="view3d-btn"' in (ROOT / "web" / "index.html").read_text(encoding="utf-8"), "")


@suite("Programmer: per-light palettes, flip, fan, moves on the timeline")
def test_programmer_pro_tools() -> None:
    """The programmer, as on a pro desk: palettes keep each light's own
    values and the cues made from them follow when they are recorded over;
    FLIP / MIRROR; one light at a time; a cue's delay and fan; saved moves
    on the timeline; four pages of ten playbacks."""
    print("Programmer: per-light palettes, flip, fan, moves on the timeline")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "a.db"
        fixtures.seed_generics(db)
        fixtures.create_profile(db, "TestCo", "Mover2", "5ch",
                                ["Pan = -270..270", "Pan fine", "Tilt = -117..117", "Tilt fine", "Dimmer"])
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Mover2", mode="5ch", qty=4, universe=1, address=1)
            hs = [h["head_no"] for h in e.patch]
            for i, n in enumerate(hs):
                e.act("set_place", head=n, x=-3 + 2 * i, y=6, z=2)
                e.programmer.setdefault(n, {}).update({"pan": 20000 + i * 5000, "tilt": 30000})
            e.act("select_heads", heads=hs)
            r = e.act("record_palette", kind="position", name="Fan out")
            check("a palette keeps each light's own values", r.get("per_light") is True, str(r))
            e.act("clear_programmer")
            e.act("select_heads", heads=hs)
            e.act("include_palette", kind="position", n=1)
            check("each light gets its own back", [e.programmer[n]["pan"] for n in hs] == [20000, 25000, 30000, 35000], "")
            e.act("set_intensity", level=100)
            e.act("record_cue", playback=1)
            for i, n in enumerate(hs):
                e.programmer.setdefault(n, {}).update({"pan": 40000 - i * 5000, "tilt": 31000})
            e.act("select_heads", heads=hs)
            r = e.act("record_palette", kind="position", palette=1)
            vals = e.playbacks[0]["stack"][0]["values"]
            check("the cue made from it follows when it is recorded over", r.get("cues") == 1
                  and [vals[n]["pan"] for n in hs] == [40000, 35000, 30000, 25000]
                  and vals[hs[0]].get("dimmer") == 100, str(vals))
            e.act("undo")
            check("undo puts the cue back too", e.playbacks[0]["stack"][0]["values"][hs[0]]["pan"] == 20000, "")
            e.act("select_heads", heads=[hs[0]])
            e.act("aim_at", x=2, y=0, z=7)
            before = dict(e.programmer[hs[0]])
            e.act("flip")
            check("FLIP reaches it from the other end", dict(e.programmer[hs[0]]) != before, "")
            e.act("flip")
            check("and twice is back where it was", dict(e.programmer[hs[0]]) == before, "")
            e.act("mirror_pan")
            check("MIRROR reverses the pan only", e.programmer[hs[0]]["pan"] == 65535 - before["pan"]
                  and e.programmer[hs[0]]["tilt"] == before["tilt"], "")
            e.act("select_heads", heads=hs)
            steps = [e.act("select_step", step=s)["selected"] for s in ("next", "next", "prev")]
            e.act("select_step", step="all")
            check("Next / Prev light, then All", steps == [[hs[0]], [hs[1]], [hs[0]]] and e.selected == hs, str(steps))
            # a cue's delay and fan
            e.act("select_heads", heads=hs)
            e.act("set_intensity", level=100)
            e.act("record_cue", playback=2)
            e.act("edit_cue", playback=2, cue=1, fade=1, delay=1, fan=3, fan_dir="left")
            pb = e.playbacks[1]
            e._goto(pb, 0, 100.0)

            def lv(t):
                v = e._pb_values(pb, 100.0 + t)
                return [v.get(n, {}).get("dimmer", 0) for n in hs]
            check("the delay: nothing before 1 s", lv(0.5) == [0, 0, 0, 0], str(lv(0.5)))
            check("the fan: left to right, one after another", lv(2.5) == [100, 50, 0, 0], str(lv(2.5)))
            check("all there at the end", lv(5.5) == [100, 100, 100, 100], str(lv(5.5)))
            # a saved move on the timeline
            e.act("select_heads", heads=hs)
            e.act("run_fx", name="circle")
            e.act("move_save", name="Big circle")
            mid = e.moves[0]["id"]
            e.act("stop_fx")
            e.act("timeline_track", kind="fx")
            tid = e.timeline["tracks"][0]["id"]
            c = e.act("timeline_clip", track=tid, t=0, move=mid, dur=4, target={"all": True})
            check("a saved move as a timeline clip", (c.get("clip") or {}).get("move") == mid, str(c))
            e.act("timeline_play")
            time.sleep(0.4)
            check("the timeline plays it", any(f.get("move") == mid for f in e.fx), str(e.fx))
            e.act("timeline_stop")
            # four pages of ten playbacks
            check("40 playbacks", len(e.playbacks) == 40, str(len(e.playbacks)))
            e.act("select_heads", heads=hs)
            e.act("set_intensity", level=50)
            e.act("record_cue", playback=35)
            e.act("save_show", name="pro")
            e.act("show_new")
            e.act("load_show", name="pro")
            check("a cue on playback 35 is saved", len(e.playbacks[34]["stack"]) == 1, "")
        finally:
            e.shutdown()
    cd = (ROOT / "web" / "app" / "play" / "cuedialogs.js").read_text(encoding="utf-8")
    pj = (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8")
    tj = (ROOT / "web" / "app" / "music" / "timeline.js").read_text(encoding="utf-8")
    check("on screen: delay / fan per cue, playback pages, your saved effects on the timeline",
          "Light by light" in cd and "renderPages" in pj and "Your saved effects" in tj, "")


@suite("Looks: named, one tap brings it all back")
def test_looks() -> None:
    """A look is saved under a name with its colours, positions and the
    effects running (a movement too), and one tap brings all of it back -
    on the selection, or with nothing selected on the lights it came from.
    Parts can be left out; it can be renamed, updated, made a button."""
    print("Looks (named; values + effects; one tap; parts; rename; button)")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "l.db"
        fixtures.store_parsed(db, fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json"), "ofl")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=4, universe=1, address=1)
            e.act("select_heads", heads=[1, 2])
            e.act("set_intensity", level=70)
            e.act("set_colour", hex="#ff0000")
            e.act("run_fx", name="circle", params={"arc": 180, "direction": -1})
            r = e.act("record_preset", name="Opening sweep")
            look = e.presets[-1]
            check("a look saves colours, level and the running movement",
                  r.get("ok") and look["fx"] and look["fx"][0]["name"] == "circle"
                  and look["fx"][0]["params"]["arc"] == 180 and "wheel" in look["values"]
                  and look["head_list"] == [1, 2], str(look)[:300])
            check("...with a colour preview and tags for its tile",
                  look.get("hexes") and "Colour" in look.get("tags", []) and "Circle" in look.get("tags", []),
                  str((look.get("hexes"), look.get("tags"))))
            e.act("clear_programmer")
            e.act("clear_selection")
            r = e.act("include_preset", preset="Opening sweep")
            check("one tap with nothing selected plays it on its own lights - values AND the movement",
                  r.get("ok") and e.programmer.get(1, {}).get("dimmer") == 70
                  and [f["lib"] for f in e.fx] == ["circle"] and e.fx[0]["heads"] == [1, 2], str(r))
            e.act("include_preset", preset="Opening sweep")
            check("...playing it again doesn't stack a second movement", len(e.fx) == 1, str(len(e.fx)))
            e.act("select_heads", heads=[3, 4])
            e.act("clear_programmer")
            e.act("include_preset", preset="Opening sweep")
            check("...on a selection it plays on those lights", e.fx and e.fx[-1]["heads"] == [3, 4]
                  and e.programmer.get(3, {}).get("dimmer") == 70, str(e.fx))
            e.act("set_intensity", level=40)
            r = e.act("record_preset", name="Only colour", include=["colour"])
            check("a look can leave parts out (just the colour)",
                  r.get("ok") and set(e.presets[-1]["values"]) <= {"wheel", "red", "green", "blue", "white", "macro"}
                  and not e.presets[-1]["fx"], str(e.presets[-1]))
            check("...an unknown part is refused", not e.act("record_preset", name="x", include=["smell"]).get("ok"), "")
            e.act("rename_preset", preset="Only colour", name="Red")
            check("rename a look", any(p["name"] == "Red" for p in e.presets), "")
            r = e.act("quick_set", page=1, slot=1, button={"kind": "preset", "preset": look["n"], "label": "Opening"})
            e.act("stop_fx")
            e.act("clear_selection")
            e.act("quick_press", id="q1-1")
            check("a button plays a look in one tap", [f["lib"] for f in e.fx] == ["circle"], str(e.fx))
        finally:
            e.shutdown()
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    js = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the Saved tab shows named look tiles with Save look",
          "As a look…" in js and 'id="preset-list"' in html and "lookTile" in js and '"rename_preset"' in js, "")


@suite("looks: search, and any light of these types")
def test_look_types() -> None:
    """A look keeps the kinds of light it was made on, so at another venue
    (other head numbers) it plays on every light of those kinds."""
    print("looks on any light of these types")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PARty RGBW", qty=2)
            e.act("select_all")
            e.act("set_colour", hex="#ff0000")
            r = e.act("record_preset", name="Red wash")
            look = e.presets[0]
            check("a look knows its kinds of light", r.get("ok") and look.get("types"), str(look.get("types")))
            e.act("clear_programmer")
            e.act("add_heads", query="LED PARty RGBW", qty=3)     # another venue: heads 3-5
            e.act("remove_heads", heads=[1, 2])
            e.act("clear_selection")
            r = e.act("include_preset", preset=look["n"])
            check("its lights aren't here: it plays on the same kind", r.get("ok") and r.get("heads") == 3, str(r))
            e.act("clear_programmer")
            e.act("select_heads", heads=[e.patch[0]["head_no"]])
            r = e.act("include_preset", preset=look["n"], on="types")
            check("'every light of these types' ignores the selection", r.get("ok") and r.get("heads") == 3, str(r))
        finally:
            e.shutdown()
    pj = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    check("the Saved tab has a search and 'Play on every …'", "#look-search" in pj and 'on: "types"' in pj, "")


@suite("Starter looks")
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


@suite("Desk view: palette windows, the usual palettes, the command strip")
def test_desk_view() -> None:
    """The desk view (Programmer -> Saved): the
    usual palettes made for the rig (each light its own), palettes renamed
    and deleted, and the windows / command strip on screen."""
    print("Desk view: palette windows, the usual palettes, the command strip")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "a.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", name="club")
            e.act("add_heads", query="moving head spot", qty=4)
            e.act("add_heads", query="LED PAR", qty=4)
            e.act("select_heads", heads=[1])
            e.programmer[1] = {"pan": 5}
            r = e.act("palette_defaults", kind="colour")
            check("the usual colours, for this rig", r.get("made", [])[:3] == ["White", "Red", "Amber"]
                  and len(e.palettes["colour"]) == 10, str(r))
            check("the programmer and the selection are as they were", e.programmer == {1: {"pan": 5}} and e.selected == [1], "")
            red = next(p for p in e.palettes["colour"] if p["name"] == "Red")
            check("a colour palette knows its colour (for its tile)", red.get("hex", "").lower() in ("#ff0000",), str(red.get("hex")))
            r = e.act("palette_defaults", kind="position")
            check("the usual positions", {"Centre", "Down", "Out"} <= set(r.get("made") or []), str(r))
            r = e.act("palette_defaults", kind="colour")
            check("made once: a second time adds nothing", not r.get("ok", True), str(r))
            e.act("palette_edit", kind="colour", palette=red["n"], name="Blood")
            check("a palette renamed", any(p["name"] == "Blood" for p in e.palettes["colour"]), "")
            e.act("palette_edit", kind="colour", palette="Blood", delete=True)
            check("and deleted", not any(p["name"] == "Blood" for p in e.palettes["colour"]), "")
        finally:
            e.shutdown()
    dv = (ROOT / "web" / "app" / "program" / "palettes.js").read_text(encoding="utf-8")
    ws = (ROOT / "web" / "app" / "shell" / "wslayouts.js").read_text(encoding="utf-8")
    ix = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("Palettes: the looks across the top, then the colours, positions and beams, each in its own place",
          all(k in ix for k in ('id="pools"', 'class="pool pool-looks"', 'id="preset-list"', 'id="pool-colour"', 'id="pool-position"', 'id="pool-beam"'))
          and all(k in dv for k in ('["colour", "Colours", "C"]', '["position", "Positions", "P"]', '["beam", "Beams", "B"]',
                                    '"include_palette"', '"record_palette"', '"palette_edit"')), "")
    wsj = (ROOT / "web" / "app" / "shell" / "workspaces.js").read_text(encoding="utf-8")
    check("the programmer's Palettes tab, and the desk keeps the tab you left", 'data-tab="desk"' in (ROOT / "web" / "index.html").read_text(encoding="utf-8")
          and "sel.dataset.tab" in wsj and "saved.tab" in wsj and "export const BOTTOMS" in ws, "")
    pl = (ROOT / "web" / "app" / "room" / "plot.js").read_text(encoding="utf-8")
    check("the plot: Plan / Front / Side, light numbers / names / DMX, click and box select, Design mode moves lights",
          all(k in pl for k in ('"plan", "Plan"', '"front", "Front"', '"side", "Side"', '"nos", "Light numbers"',
                                '"dmx", "DMX addresses"', '"set_place"', "Design mode", "pl-rect", "trussPath"))
          and "plotView" in pl and "plotView(" in (ROOT / "web" / "app" / "shell" / "setuppages.js").read_text(encoding="utf-8"), "")


@suite("Easier: one live, bars not dialogs, the Program screen fits a laptop")
def test_easier_screens() -> None:
    """The clean-up (A19 1): one "live" (the screen is Play; Live is only the
    output), questions that can wait are bars, not dialogs; the Program
    screen fits a laptop: the dock folds to its tabs, the Level column says
    a word (the sentence on hover), the shutter warning sits on Beam (a chip
    elsewhere), the quick colours shrink with their column."""
    print("Easier: one live, bars not dialogs, the Program screen fits a laptop")
    web = ROOT / "web"
    html = (web / "index.html").read_text(encoding="utf-8")
    ws = (web / "app" / "shell" / "workspaces.js").read_text(encoding="utf-8")
    ui = (web / "app" / "core" / "ui.js").read_text(encoding="utf-8")
    prog = (web / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
    css = (web / "app" / "css" / "program.css").read_text(encoding="utf-8") + (web / "app" / "css" / "shell.css").read_text(encoding="utf-8")
    check("the jobs are Set up / Build / Play (the saved name stays 'live')",
          'export const MODES = ["setup", "program", "live"];' in (web / "app" / "shell" / "wslayouts.js").read_text(encoding="utf-8")
          and all(f">{w}<" in html for w in ("Set up", "Build")) and 'data-page="play"' in html, "")
    check("on Play with the output not live, a bar says the lights don't see it, with Go live",
          'hintBar("blind-play"' in ws and "goLive()" in ws and "outputState()" in ws, "")
    check("the lock is offered as a bar once the output is live - never a dialog over the show",
          'hintBar("lock"' in ws and "choiceBox(" not in ws and "Lock the show for tonight?" in ws, "")
    check("a bar: one at a time, its own close, over the ask box and nothing else",
          "export function hintBar(" in ui and "bars.push(" in ui and re.search(r'cmd-group[\s\S]{0,1500}id="hintbars"', html) is not None
          and re.search(r"\.hintbars \{[^}]*inset: 0", (web / "app" / "css" / "parts.css").read_text(encoding="utf-8")) is not None, "")
    check("the dock folds to its tabs in Program (kept per computer), a tab opens it again",
          'id="dock-fold"' in html and "export function setDockFold(" in ws and "body.dock-fold .work > .dock > :is(.dock-body" in css
          and "setDockFold(false)" in ws, "")
    check("a laptop's screen: the dock starts lower", "@media (max-height: 960px)" in css, "")
    check("the Level column: a word over Open / Closed, the sentence on hover",
          "box.title = why" in prog and '"Open"),' in prog and '"Closed"),' in prog and "Open - light on" not in prog, "")
    check("a light that may stay dark: the same line on every tab, naming it, with the button that settles it; by hand on Beam",
          "const bad = selectionHeads().filter((x) => x.gate && !x.gate.known && !x.tested);" in prog and "Set its shutter by hand" in prog and 'id="open-chip"' not in html and "Test this light…" in prog and 'id="prog-dark"' in html
          and prog.count("renderMayStayDark();") == 2 and "Find what opens it…" in prog, "")
    check("the quick colours shrink with their column (none cut off)", ".col-quick > * { min-width: 0; max-width: 100%; }" in css, "")
    check("one Save on the programmer: a button, the next cue, both, or a cue with its options",
          'id="prog-record"' in html and ">Save…</button>" in html and 'id="prog-make"' not in html
          and all(w in prog for w in ('"As a button…"', '"As the next cue"', '"A button and the next cue"', '"A cue, with its options…"')), "")
    check("one box for the AI and commands (the Copilot beside it is its panel)",
          "Ask for a look, find anything, or type a command…" in html and "Command or ask" not in html, "")
    setup = (web / "app" / "shell" / "setuppages.js").read_text(encoding="utf-8")
    check("Set up: one Next step key to what is left (and Ready when it's all done)",
          "ck-next" in setup and "Next" in setup and "Ready: everything before the show is done" in setup, "")
    node = shutil.which("node")
    if not node:
        return
    js = """
const W = await import(process.argv[1]);
console.log(JSON.stringify({ fold: W.frameFor({}, "program").fold,
  foldOpen: W.frameFor({ by: { program: { tray: true } } }, "program").fold,
  foldMax: W.frameFor({}, "program", "buttons").fold, foldPlay: W.frameFor({}, "live").fold,
  kept: W.clean({ by: { program: { tray: true } } }).by.program.tray }));
"""
    r = subprocess.run([node, "--input-type=module", "-e", js, (web / "app" / "shell" / "wslayouts.js").as_uri()], capture_output=True, text=True, timeout=30)
    got = json.loads(r.stdout or "{}") if r.returncode == 0 else {}
    check("the tray starts folded, on Program only, and stays as you leave it",
          got == {"fold": True, "foldOpen": False, "foldMax": False, "foldPlay": False, "kept": True}, str(got) + r.stderr[-200:])
