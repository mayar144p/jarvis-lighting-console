"""Self-test suites, part 13: changes that reach the whole show (engine/whole.py), notes on cues and Fix later."""
from __future__ import annotations

import json

from tools.selftests.common import ROOT, check
from tools.selftests.part12 import _desk


def _show(e) -> None:
    """Four PARs: three cues (blue, red, blue), a look, a button and a group."""
    for n, (colour, name) in enumerate((("#0000ff", "Doors"), ("#ff0000", "Song"), ("#0000ff", "Blue")), 1):
        e.act("select_heads", heads=[1, 2])
        e.act("set_intensity", level=80)
        e.act("set_colour", hex=colour)
        r = e.act("record_cue", playback=1, cue=n, name=name, fade=n, follow=0, keep=True)
        assert r["ok"], r
        if n == 1:
            e.act("record_preset", name="All blue")
            e.act("group_create", name="Front", heads=[1, 2])
            e.act("quick_from_programmer", label="Blue hit")        # (it is on now: it holds the lights)
            e.act("quick_release_all")
    e.act("clear_programmer")


def _stack(e, n: int = 1) -> list[dict]:
    return next(p for p in e.playbacks if p["n"] == n)["stack"]


def _all(e) -> str:
    return json.dumps([[p["stack"] for p in e.playbacks], e.presets, e.quick, e.groups, e.palettes], sort_keys=True, default=str)


def test_whole_light_like() -> None:
    """A light does as another light: now, and in everything saved."""
    print("The whole show: a light does as another light")
    with _desk() as e:
        _show(e)
        was = _all(e)
        r = e.act("light_like", heads=[4], like=1, where="show")
        check("in every cue, look, button and group light 1 is in", r["ok"] and all(c["values"].get(4) == c["values"].get(1) for c in _stack(e))
              and 4 in e.groups[0]["heads"], str(r)[:300])
        check("...and light 3 is still in none", all(3 not in c["values"] for c in _stack(e)), "")
        e.act("undo")
        check("one Undo takes it all back", _all(e) == was, "")
        r = e.act("light_like", heads=[3], like=1, where="show", parts=["colour"])
        row = _stack(e)[0]["values"].get(3) or {}
        check("only its colour: no level comes along", r["ok"] and row.get("blue") == 255 and "dimmer" not in row, str(row))
        e.act("undo")
        e.act("clear_programmer")
        e.act("select_heads", heads=[1])
        e.act("set_colour", hex="#ff0000")
        e.act("light_like", heads=[2], like=1)
        check("just now: what light 1 does, on light 2, nothing saved", e.programmer.get(2, {}).get("red") == 255 and _all(e) == was, str(e.programmer))
        r = e.act("duplicate_heads", heads=[1])
        new = max(h["head_no"] for h in e.patch)
        check("a copied light is in the show at once", r["ok"] and all(new in c["values"] for c in _stack(e)), str(r)[:200])
        check("a light can't do as itself", not e.act("light_like", heads=[1], like=1, where="show")["ok"], "")


def test_whole_swap_colour() -> None:
    """One colour for another, in the whole show, seen first."""
    print("The whole show: one colour for another")
    with _desk() as e:
        _show(e)
        was = _all(e)
        cols = {c["hex"] for c in e.show_colours()}
        check("the show's colours are listed", {"#0000ff", "#ff0000"} <= cols, str(cols))
        seen = e.whole_change({"action": "swap_colour", "params": {"old": "#0000ff", "new": "#00ffff"}})
        check("pictures of before and after, and nothing changed yet", seen["ok"] and seen["cues"] == 2 and seen["pics"] and _all(e) == was, str(seen)[:200])
        r = e.act("swap_colour", old="#0000ff", new="#00ffff")
        rows = [c["values"][1] for c in _stack(e)]
        check("every blue became turquoise, the red stayed", r["ok"] and rows[0]["green"] == 255 and rows[2]["green"] == 255 and rows[1]["red"] == 255 and not rows[1].get("green"), str(rows))
        look = next(p for p in e.presets if p["name"] == "All blue")
        check("...in the looks too", "255" in str((look.get("values") or {}).get("green", "")) or any(v.get("green") == 255 for v in (look.get("each") or {}).values()), str(look)[:200])
        check("a cue called only Blue isn't called that any more", _stack(e)[2]["name"] != "Blue", _stack(e)[2]["name"])
        e.act("undo")
        check("one Undo takes it all back", _all(e) == was, "")
        e.act("swap_colour", old="#0000ff", new="#00ffff", playback=1, cues=[3])
        check("in some cues only", _stack(e)[2]["values"][1]["green"] == 255 and not _stack(e)[0]["values"][1].get("green"), "")


def test_whole_cues() -> None:
    """Several cues at once; a cue copied; only a part of a look or a cue."""
    print("The whole show: several cues, copies, only a part")
    with _desk() as e:
        _show(e)
        was = _all(e)
        r = e.act("cues_edit", playback=1, cues=[1, 3], fade=5)
        check("the same fade for the picked ones", r["ok"] and [c["fade_s"] for c in _stack(e)] == [5.0, 2.0, 5.0], str([c["fade_s"] for c in _stack(e)]))
        e.act("undo")
        e.act("clear_programmer")
        e.act("select_heads", heads=[3])
        e.act("set_intensity", level=100)
        e.act("cues_edit", playback=1, cues=[1, 2], do="add")
        check("what is set in Program goes into them, the rest stays", [3 in c["values"] for c in _stack(e)] == [True, True, False] and _stack(e)[1]["values"][1]["red"] == 255, "")
        e.act("cues_edit", playback=1, cues=[1, 2], do="take", heads=[1], parts=["colour"])
        check("...and out again, one part of one light", "blue" not in _stack(e)[0]["values"].get(1, {}) and "blue" in _stack(e)[0]["values"][2], str(_stack(e)[0]["values"]))
        e.act("cues_edit", playback=1, cues=[1, 2], do="delete")
        check("several deleted, the rest numbered from 1", [(c["n"], c["name"]) for c in _stack(e)] == [(1, "Blue")], "")
        e.act("undo")
        e.act("cues_edit", playback=1, cues=[1], follow=4)
        pb = e.playbacks[0]
        check("the next one by itself after one cue: the list plays by itself there, the others still wait for GO",
              pb["follow"]["on"] and pb["stack"][0]["follow_s"] == 4 and pb["stack"][1].get("follow_s") == 0, str([c.get("follow_s") for c in pb["stack"]]))
        for _ in range(3):
            e.act("undo")
        check("each is one Undo", _all(e) == was, "")
        r = e.act("copy_cue", playback=1, cues=[2], to=3)
        check("a cue copied to another list", r["ok"] and [c["name"] for c in _stack(e, 3)] == ["Song"] and _stack(e, 3)[0]["values"][1]["red"] == 255, str(r)[:200])
        e.act("copy_cue", playback=1, cue=2)
        check("...and once more here, right after it", [c["name"] for c in _stack(e)][:3] == ["Doors", "Song", "Song 2"], str([c["name"] for c in _stack(e)]))
        e.act("clear_programmer")
        e.act("select_heads", heads=[4])
        e.act("include_preset", n=1, parts=["colour"])
        row = e.programmer.get(4) or {}
        check("only the colour of a look", row.get("blue") == 255 and "dimmer" not in row, str(row))
        e.act("clear_programmer")
        e.act("clear_selection")
        e.act("include_cue", playback=1, cue=2, parts=["intensity"])
        rows = list(e.programmer.values())
        check("only the level of a cue", rows and all("red" not in x and x.get("dimmer") for x in rows), str(e.programmer))
        check("a part that isn't one: said", not e.act("include_cue", playback=1, cue=2, parts=["smell"])["ok"], "")


def test_from_nothing() -> None:
    """The first lights come with their groups, looks become a cue list, and
    neither is made twice."""
    print("A show from nothing: groups and cues made in one go")
    with _desk() as e:
        e.act("show_new")
        e.act("patch_clear")
        r = e.act("patch_list", fixtures=[{"query": "moving head spot", "footprint": 16, "qty": 4}, {"query": "led par", "footprint": 8, "qty": 6}], hang=True, groups=True)
        sets = [sorted(g["heads"]) for g in e.groups]
        check("the first lights come with groups", r["ok"] and len(r["groups"]) >= 1 and sets, str(r.get("groups")))
        check("no two groups of the same lights", len({tuple(x) for x in sets}) == len(sets), str(sets))
        n = len(e.groups)
        check("asked again: nothing new", e.act("groups_make")["ok"] and len(e.groups) == n, "")
        e.act("group_delete", n=e.groups[0]["n"])
        check("one taken away comes back when asked", e.act("groups_make")["groups"] and len(e.groups) == n, "")
        check("more lights leave the groups alone", e.act("patch_list", fixtures=[{"query": "led par", "footprint": 8, "qty": 2}], hang=True, groups=True)["groups"] == [] and len(e.groups) == n, "")
    with _desk() as e:
        _show(e)
        e.act("select_heads", heads=[1, 2])
        e.act("set_colour", hex="#ff0000")
        e.act("record_preset", name="Red now")
        e.act("clear_programmer")
        a, b = (next(p["n"] for p in e.presets if p["name"] == x) for x in ("All blue", "Red now"))
        steps, before = len(e._undo), _stack(e)[:]
        r = e.act("cues_from_looks", looks=[b, a], fade=3)
        made = _stack(e, r["playback"])
        check("in the order asked, named, with the fade, in an empty list", r["ok"] and r["playback"] != 1 and [(c["n"], c["name"], c["fade_s"]) for c in made] == [(1, "Red now", 3.0), (2, "All blue", 3.0)], str(made))
        check("each cue holds its look", made[0]["values"][1].get("red") == 255 and made[1]["values"][1].get("blue") == 255, str(made))
        check("the programmer and the other lists as they were; one Undo", not e.programmer and _stack(e) == before and len(e._undo) == steps + 1, "")
        r = e.act("cues_from_looks", looks=[a], playback=1)
        check("into a list with cues: after the last", r["ok"] and r["cue"] == 4 and _stack(e)[3]["name"] == "All blue", str(r))
        check("a look that isn't there: said, nothing made", not e.act("cues_from_looks", looks=[a, 999], playback=1)["ok"] and len(_stack(e)) == 4, "")
        r = e.act("starter_keep", buttons=False, cues=True)
        check("starter looks with a cue each", r["ok"] and len(_stack(e, r["playback"])) == r["looks"], str(r))


def test_button_names() -> None:
    """A button given no name is named after what it does."""
    print("Buttons name themselves")
    with _desk() as e:
        names = []
        for hexes in (("#ffb000",), ("#ffb000",), ("#ff0000", "#0000ff")):
            for n, hx in enumerate(hexes, 1):
                e.act("select_heads", heads=[n])
                e.act("set_colour", hex=hx)
            e.act("select_heads", heads=[1, 2])
            r = e.act("quick_from_programmer", label="")
            names.append(next(b["label"] for b in e.quick if b["id"] == r["id"]))
            e.act("quick_release_all")
            e.act("clear_programmer")
        check("after its colours, and never twice the same", names == ["Amber", "Amber 2", "Deep red and deep blue"[:22]], str(names))
        e.act("run_fx", name="rainbow")
        n = len(e.fx)
        e.act("record_cue", playback=4, keep=True)
        check("a cue recorded with the lights kept: its effect runs on too", n == 1 and len(e.fx) == 1 and _stack(e, 4)[0].get("fx"), str(e.fx))
        prog = (ROOT / "web" / "app" / "program" / "programmer.js").read_text(encoding="utf-8")
        check("a button and the next cue: the cue keeps the lights for the button (it was made empty)", 'name: name.value.trim(), keep: true' in prog, "")


def test_row_leans_together() -> None:
    """A circle on a row of lights: they all lean the same way."""
    print("A row of lights moves together")
    with _desk() as e:
        e.act("show_new")
        e.act("patch_clear")
        spot = {"map": ["dimmer", "pan", "tilt", "red", "green", "blue"]}
        for i in range(8):
            e.patch.append({"head_no": i + 1, "name": f"W{i + 1}", "model": "Wash", "manufacturer": "Test", "universe": 1, "address": 1 + i * 10,
                            "channels": 6, "x": -6.3 + 1.68 * i, "y": 4.6, "z": 6.0, "rotation": 0, "mount": {"rig": "t1"}, "stance": "hang", "type": "moving_wash", "kind": "moving_wash", **spot})
        e.patch_rev += 1
        for z in (5.4, 6.0, 6.6):
            e.venue = {**(e.venue or {}), "zones": [{"id": "df", "kind": "dancefloor", "name": "Floor", "points": [[-5, z - 4], [5, z - 4], [5, z + 4], [-5, z + 4]]}]}
            lim = e._floor_limits()
            side = {sum(lim[n]["tilt"]) >= 1 for n in range(1, 9)}
            tilts = [e._eff_limits(h, True, at=(0.5, 0.5))["tilt"] for h in e.patch]
            check(f"straight down, none of them is sent off alone ({z - 6:+.1f} m)", max(max(0, lo - 0.5, 0.5 - hi) for lo, hi in tilts) < 0.03 or min(max(0, lo - 0.5, 0.5 - hi) for lo, hi in tilts) > 0, str(tilts))
            check(f"one way for the whole row (floor middle {z - 6:+.1f} m)", len(lim) == 8 and len(side) == 1, str({n: lim[n]["tilt"] for n in lim}))
        h = e.patch[5]
        oth = e._floor_cache[2][6]
        mid = [sum(oth[r]) / 2 for r in ("pan", "tilt")]
        check("aimed the other way round by hand: it stays that way round", e._eff_limits(h, True, at=mid)["tilt"] == oth["tilt"], "")


def test_cue_notes() -> None:
    """A note on a cue: kept, shown, and still there when it is recorded over."""
    print("Notes on cues")
    with _desk() as e:
        _show(e)
        r = e.act("cue_set", playback=1, cue=2, note="  wait for\nthe singer ")
        pub = next(p for p in e.snapshot()["playbacks"] if p["n"] == 1)["stack"][1]
        check("kept on one line and sent to the screens", r["ok"] and pub["note"] == "wait for the singer", str(pub.get("note")))
        e.act("select_heads", heads=[1])
        e.act("set_colour", hex="#00ff00")
        e.act("record_cue", playback=1, cue=2, mode="replace")
        check("recorded over: the note stays", _stack(e)[1].get("note") == "wait for the singer", "")
        e.act("cue_set", playback=1, cue=2, note="")
        check("emptied: gone", "note" not in _stack(e)[1], "")
        pb, deck = (ROOT / "web" / "app" / "play" / "playbacks.js").read_text(encoding="utf-8"), (ROOT / "web" / "remote" / "cuedeck.js").read_text(encoding="utf-8")
        check("Play and the phone show it", "cue-note" in pb and "nxt.note" in deck, "")


def test_fix_later() -> None:
    """One tap keeps what was on; the list is there the next day."""
    print("Fix later")
    from app import config
    with _desk() as e:
        _show(e)
        e.act("save_show", name="Friday")
        e.act("cue_go", playback=1, cue=2)
        steps = len(e._undo)
        r = e.act("fix_later")
        rows = e.fix_later_public()
        check("the cue that is on, its list and the time", r["ok"] and len(rows) == 1 and rows[0]["cue"] == 2 and rows[0]["name"] == "Song" and rows[0]["at"], str(rows))
        check("no Undo step, and tapped twice it is one line", len(e._undo) == steps and e.act("fix_later")["id"] == r["id"] and len(e.fix_later_public()) == 1, "")
        e.act("fix_later", id=r["id"], text="too bright")
        e.act("move_cue", playback=1, cue=2, to=1)
        check("what was wrong is written later; the cue is found where it moved", e.fix_later_public()[0]["text"] == "too bright" and e.fix_later_public()[0]["cue"] == 1, str(e.fix_later_public()))
        check("kept in a file of its own (a night without Save loses nothing)", "too bright" in (config.DATA / "fix_later.json").read_text(encoding="utf-8"), "")
        e.act("show_rename", name="Friday", new="Saturday")
        check("a renamed show keeps its list", len(e.fix_later_public()) == 1, "")
        e.act("set_lock", state="locked")
        e.act("cue_go", playback=1, cue=3)
        check("it works on a locked desk", e.act("fix_later")["ok"] and len(e.fix_later_public()) == 2, "")
        e.act("unlock")
        e.act("fix_later", id=r["id"], done=True)
        check("Fixed: off the list, and back again", len(e.fix_later_public()) == 1 and e.act("fix_later", id=r["id"], done=False)["ok"] and len(e.fix_later_public()) == 2, "")
        e.act("show_new")
        check("another show has a list of its own", e.fix_later_public() == [], str(e.fix_later_public()))
        e.act("fix_later")
        check("with nothing on it is kept all the same", len(e.fix_later_public()) == 1 and e.fix_later_public()[0]["cue"] is None, "")


def test_files_in_place() -> None:
    """The code stands in folders.  A file moved or renamed must take every
    mention along: an import inside a function, or a window opened only when
    it is asked for, would otherwise fail first at the gig."""
    print("Every file where the others look for it")
    import ast
    import importlib
    import re
    from collections import Counter

    lost = []
    for f in sorted((ROOT / "app").rglob("*.py")) + sorted((ROOT / "tools").rglob("*.py")):
        if "__pycache__" in f.parts:
            continue
        for node in ast.walk(ast.parse(f.read_text(encoding="utf-8"))):
            if not isinstance(node, ast.ImportFrom) or node.level or not (node.module or "").startswith("app"):
                continue
            where = f"{f.relative_to(ROOT).as_posix()}:{node.lineno}"
            try:
                mod = importlib.import_module(node.module)
            except ImportError:
                lost.append(f"{where} {node.module}")
                continue
            for a in node.names:
                if a.name == "*" or hasattr(mod, a.name):
                    continue
                try:
                    importlib.import_module(f"{node.module}.{a.name}")
                except ImportError:
                    lost.append(f"{where} {node.module}.{a.name}")
    check("every part of the engine is found, also the ones fetched only when needed", not lost, "; ".join(lost[:5]))

    web, src, gone, unnamed = ROOT / "web", {}, [], []
    pages = [p for p in web.rglob("*") if p.suffix in (".js", ".html") and "vendor" not in p.parts]
    for p in pages:
        src[p.resolve()] = p.read_text(encoding="utf-8")
    path = r"((?:\.{1,2}/|/(?:app|js|plot|remote|vendor)/)[\w./-]+\.(?:js|mjs|css|json|webmanifest))"
    def file_of(p, s):
        return (web / s.lstrip("/") if s.startswith("/") else p.parent / s).resolve()

    def has(p, n) -> bool:
        there = src.get(p, "")
        return bool(re.search(rf"export\s+(?:async\s+)?(?:function\*?|const|let|class|var)\s+{re.escape(n)}(?![\w$])"
                              rf"|export\s*\{{[^}}]*(?<![\w$]){re.escape(n)}(?![\w$])|export\s+(?:const|let)\s[^;]*(?<![\w$]){re.escape(n)}(?![\w$])", there)
                    or any(has(file_of(p, s), n) for s in re.findall(rf"(?m)^export \* from [\"']{path}[\"']", there)))
    for p, text in src.items():
        here = p.relative_to(web).as_posix()
        gone += [f"{here}: {s}" for s in re.findall(rf"[\"'`]{path}[\"'`]", text) if not file_of(p, s).is_file()]
        for names, s in re.findall(rf"(?m)^(?:import|export)\s*\{{([^}}]*)\}}\s*from\s*[\"']{path}[\"']", text):
            for n in (x.split(" as ")[0].strip() for x in names.split(",")):
                if n and file_of(p, s) in src and not has(file_of(p, s), n):
                    unnamed.append(f"{here}: {n} from {s}")
    check("every script and stylesheet a screen asks for is there", len(src) > 150 and not gone, "; ".join(gone[:5]))
    check("...and has what is asked of it", not unnamed, "; ".join(unnamed[:5]))

    twice = [n for n, k in Counter(p.name for p in (web / "app").rglob("*.js")).items() if k > 1]
    twice += [n for n, k in Counter(p.name for p in (ROOT / "app").rglob("*.py")
                                    if p.name != "__init__.py" and p.parent.name != "engine").items() if k > 1]
    check("no two files share a name, so a file is found by it", not twice, str(twice))

    notes = [ROOT / "AGENTS.md", *(ROOT / ".claude").rglob("*.md"), ROOT / "docs" / "ARCHITECTURE.md", ROOT / "docs" / "DEVELOPING.md", ROOT / "docs" / "STATUS.md"]
    wrong = []
    for n in notes:
        for s in set(re.findall(r"(?<![\w/.-])((?:app|web|tools|docs|desktop|\.claude)/[\w./-]*\w\.(?:py|js|mjs|md|json|css|html))\b", n.read_text(encoding="utf-8"))):
            if not (ROOT / s).is_file() and not (web / s).is_file():
                wrong.append(f"{n.name}: {s}")
    check("the notes for whoever works on the code name files that exist", not wrong, "; ".join(wrong[:5]))
    check("...and the tools that read CLAUDE.md get the same notes", (ROOT / "CLAUDE.md").read_text(encoding="utf-8").strip() == "@AGENTS.md", "")
    installed = "https://raw.githubusercontent.com/mayar144p/jarvis-lighting-console/main/app/ai_models.json"
    from app.ai import localai
    check("the list of offline AIs stays at the address installed desks fetch it from",
          localai.CATALOG_URL == installed and localai.CATALOG_FILE == ROOT / "app" / "ai_models.json" and localai.CATALOG_FILE.is_file(), "")
