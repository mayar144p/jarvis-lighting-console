"""What the AI learns from the operator, and what it must never learn."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from app import config
from tests.common import ROOT, check, suite


@suite("Learning from the operator's changes")
def test_learn_from_corrections() -> None:
    """What the operator changes in a show the AI made is learnt for the next one."""
    from app.ai import assistant
    from app.shows import autoshow, showkit
    from app.engine import core as E
    old = os.environ.get("CONSOLE_DATA_DIR")
    with tempfile.TemporaryDirectory() as td:
        os.environ["CONSOLE_DATA_DIR"] = td
        e = E.Engine()
        try:
            e.act("venue_template", name="lounge")
            e.act("add_heads", query="moving head", qty=3)
            e.act("add_heads", query="LED PAR", qty=4)
            a = autoshow.analyse(e)
            d = autoshow.validate(autoshow.fallback_design(a, "halloween"), a)
            d["name"] = "Halloween"
            showkit.build(e, d, None)
            check("nothing changed yet: nothing to learn", showkit.changes(e) == [], str(showkit.changes(e)))
            st = next(b for b in e.quick if b["kind"] == "strobe")
            e.act("quick_set", page=st["page"], slot=st["slot"], clear=True)
            c = next(b for b in e.quick if b["kind"] == "fx" and b["label"] == "Circle")
            e.act("quick_set", page=c["page"], slot=c["slot"],
                  button={**{k: v for k, v in c.items() if k not in ("id", "page", "slot")}, "params": {"speed": 0.05}})
            got = [c["text"] for c in showkit.changes(e)]
            check("a strobe taken off and a movement slowed are seen", any("took off" in x and "Strobe" in x for x in got)
                  and any("speed" in x and "Circle" in x for x in got), str(got))
            e.act("quick_profile_use", name="Default")
            check("...even with another profile in use", len(showkit.changes(e)) == len(got), "")
            new = assistant.learn_from_corrections(e)
            check("they're worked out live from the shows (never written down, so undoing an edit unlearns it)",
                  new and assistant.learn_from_corrections(e) == new and not any(n in assistant.notes() for n in new), str(new))
            check("the AI reads them (one show's own changes, kept to that show)", "ONE SHOW ONLY" in assistant._system(e), "")
            e.act("quick_profile_use", name="Halloween")
            d2 = dict(d)
            d2["name"] = "Christmas"
            showkit.build(e, d2, None)
            st2 = next(b for b in e.quick if b["kind"] == "strobe")
            e.act("quick_set", page=st2["page"], slot=st2["slot"], clear=True)
            lr = showkit.learning(e)
            check("the same change in two shows is a habit", any("took off" in h["text"] and len(h["shows"]) == 2 for h in lr["habits"]),
                  str(lr["habits"]))
            check("a change in one show stays that show's own", any(c["show"] == "Halloween" and "speed" in c["text"]
                                                                     for c in lr["one_off"]), str(lr["one_off"]))
            new2 = assistant.learn_from_corrections(e)
            check("notes say which: a habit, or for that show only", any(x.startswith("Habit") for x in new2)
                  and not any(x.startswith("Habit") and "speed" in x for x in new2), str(new2))
        finally:
            e.shutdown()
            if old is None:
                os.environ.pop("CONSOLE_DATA_DIR", None)
            else:
                os.environ["CONSOLE_DATA_DIR"] = old


@suite("Teaching the AI")
def test_ai_training() -> None:
    """Examples are written down and marked; the practice exam runs; the kit is there."""
    from app.ai import aiexamples
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        try:
            msgs = [{"role": "system", "content": "s"}, {"role": "user", "content": [{"type": "text", "text": "warm"},
                                                                                      {"type": "image_url", "image_url": {"url": "data:x"}}]}]
            a = aiexamples.record(msgs, "warm wash", "done", [{"action": "set_colour", "ok": True}], True)
            b = aiexamples.record(msgs, "what's on?", "nothing", [], False)
            c = aiexamples.record(msgs, "bad one", "oops", [{"action": "x", "ok": True}], True)
            aiexamples.verdict(a, True)
            aiexamples.verdict(c, False)
            st = aiexamples.stats()
            check("requests are written down and marked kept / thrown away",
                  st["all"] == 3 and st["kept"] == 1 and st["thrown"] == 1 and st["usable"] == 1, str(st))
            out = aiexamples.export(Path(td) / "t.jsonl", tools=[{"x": 1}])
            lines = [json.loads(x) for x in (Path(td) / "t.jsonl").read_text(encoding="utf-8").splitlines()]
            check("the training file holds only the kept ones (an unchecked answer could teach it wrong), with the tools, pictures left out",
                  out["examples"] == 1 and all(r["tools"] == [{"x": 1}] for r in lines)
                  and "[a picture]" in lines[0]["messages"][1]["content"] and "data:x" not in json.dumps(lines), str(out))
            del b
        finally:
            config.DATA = old
    r = subprocess.run([sys.executable, str(ROOT / "tests" / "checks" / "aiexam.py"), "--fake", "--only", "offtopic"],
                       capture_output=True, text=True, timeout=300, encoding="utf-8", errors="replace")
    check("the practice exam runs end to end (with a stand-in AI)", r.returncode == 0 and "1 of 1 passed" in r.stdout,
          (r.stdout + r.stderr)[-300:])
    cases = json.loads((ROOT / "tests" / "data" / "aiexam.json").read_text(encoding="utf-8"))
    check("the exam has its cases, each with what a good answer does", len(cases) >= 40 and all(c.get("expect") for c in cases), "")
    check("the fine-tuning kit is there", (ROOT / "tools" / "finetune" / "train.py").is_file()
          and (ROOT / "tools" / "finetune" / "README.md").is_file(), "")


@suite("The AI can't learn the wrong thing quietly")
def test_ai_learning_safe() -> None:
    """The AI can't learn the wrong thing quietly: what it only noticed waits for an OK, a similar note
    replaces the old one, learnt habits are live (undo the edit and they go) and can be forgotten,
    undos only count for similar requests, a Keep can be taken back, learning can be paused."""
    from app.ai import aiexamples, ailearn, assistant
    from app.engine import core as eng_mod
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        try:
            # the old notes file: plain lines, auto-learnt ones mixed in
            (Path(td) / "assistant_memory.json").write_text(json.dumps({"notes": [
                "warm white for speeches", "Habit (in Halloween, Xmas): took off “Blind”", "For the Xmas show only: ice blue"]}), encoding="utf-8")
            check("an old notes file opens: your notes kept, the old auto-learnt lines dropped (worked out live now)",
                  ailearn.kept_texts() == ["warm white for speeches"], str(ailearn.kept_texts()))
            r = ailearn.add("the operator seems to like slow movement", asked=False)
            check("what the AI only noticed waits for an OK - and isn't used yet",
                  r["status"] == "pending" and "slow movement" not in " ".join(assistant.notes()), str(r))
            ailearn.decide(r["id"], True)
            check("...kept once OK'd", any("slow movement" in t for t in assistant.notes()), "")
            r = ailearn.add("strobes on the drops only", asked=True)
            r2 = ailearn.add("no strobes on the drops", asked=True)
            check("a note much like an older one replaces it (they don't both stand)",
                  r2.get("replaces") == "strobes on the drops only" and "strobes on the drops only" not in ailearn.kept_texts(), str(r2))
            check("the same note twice is kept once", ailearn.add("no strobes on the drops", asked=True)["status"] == "already", "")
            for i in range(60):
                ailearn.add(f"suggestion number {i} about colour {i * 7}", asked=False)
            st = ailearn.state()
            check("suggestions never pile up or push your notes out", len([n for n in st["notes"] if n["status"] == "pending"]) <= 10
                  and "warm white for speeches" in ailearn.kept_texts(), "")
            ailearn.set_paused(True)
            check("paused: nothing new is learnt", not ailearn.add("x y z remember this", asked=True)["ok"], "")
            check("...an undo teaches nothing", not aiexamples.undone("abc"), "")
            ailearn.set_paused(False)
            # the remember tool: asked or only noticed
            e = eng_mod.Engine(dry_run=True, show_dir=Path(td) / "s")
            try:
                def one(note):
                    seq = iter([{"role": "assistant", "content": "", "tool_calls": [{"id": "1", "type": "function", "function": {
                        "name": "remember", "arguments": json.dumps({"note": note})}}]}, {"role": "assistant", "content": "ok"}])
                    return lambda m, tools=None, **_: next(seq)
                r = assistant.run_turn(e, "from now on always use amber for the VIP", session="m1", chat=one("amber for the VIP"))
                check("asked to remember: kept at once", r["learned"][0]["status"] == "kept", str(r["learned"]))
                r = assistant.run_turn(e, "make the floor blue", session="m2", chat=one("likes blue on the floor"))
                check("only noticed: shown for an OK", r["learned"][0]["status"] == "pending" and r["learned"][0]["id"], str(r["learned"]))
                seq = iter([{"role": "assistant", "content": "", "tool_calls": [{"id": "1", "type": "function", "function": {
                    "name": "remember", "arguments": json.dumps({"forget": 1})}}]}, {"role": "assistant", "content": "ok"}])
                n0 = len(ailearn.kept())
                assistant.run_turn(e, "make it warmer", session="m3", chat=lambda m, tools=None, **_: next(seq))
                check("the AI can't forget a note unless asked", len(ailearn.kept()) == n0, "")
            finally:
                e.shutdown()
            # undos only for similar requests; a forgotten undo is gone
            msgs = [{"role": "user", "content": "x"}]
            rid = aiexamples.record(msgs, "dim the bar lights to twenty", "done", [{"action": "set_intensity", "ok": True}], True)
            aiexamples.undone(rid)
            check("an undo counts for a request like it", aiexamples.recently_undone(message="dim the bar lights please"), "")
            check("...not for a different one", not aiexamples.recently_undone(message="design a halloween show"), "")
            ailearn.dismiss_undo(rid)
            check("...and a forgotten undo is gone", not aiexamples.recently_undone(message="dim the bar lights please"), "")
            # a Keep taken back
            k = aiexamples.record(msgs, "warm wash on the vip", "done", [{"action": "set_colour", "ok": True}], True)
            aiexamples.verdict(k, True)
            check("a kept example is listed", any(x["id"] == k for x in aiexamples.kept_list()), "")
            aiexamples.verdict(k, None)
            check("...and un-kept, it's no example (nor in training)", not any(x["id"] == k for x in aiexamples.kept_list())
                  and aiexamples.export(Path(td) / "t.jsonl")["examples"] == 0, "")
            ailearn.forget_all()
            check("start again: every note gone", not ailearn.kept() and not ailearn.pending(), "")
        finally:
            config.DATA = old


@suite("Halloween to Christmas: what the AI learns")
def test_learning_story() -> None:
    """The operator's own example, start to end: Halloween, Christmas from its programming, New
    Year, Techno - the AI learns only what was really done, a habit needs more shows for it than
    against, and a theme's earlier changes are offered, not applied."""
    from app.ai import assistant
    from app.shows import autoshow, showkit
    from app.engine import core as eng_mod
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        e = eng_mod.Engine(dry_run=True, show_dir=Path(td) / "s")
        try:
            e.act("venue_template", name="lounge")
            e.act("add_heads", query="moving head", qty=3)
            e.act("add_heads", query="LED PAR", qty=4)

            def show(name, theme, cues=False):
                a = autoshow.analyse(e)
                d = autoshow.validate(autoshow.fallback_design(a, theme), a)
                d["name"], d["brief"] = name, f"{theme} party"
                kit = showkit.build(e, d, 1 if cues else None)
                if cues:
                    autoshow.build(e, d, 1)
                return kit

            def take_off(label):
                b = next(b for b in e.quick if b["label"] == label)
                e.act("quick_set", page=b["page"], slot=b["slot"], clear=True)
            show("Halloween", "halloween", cues=True)
            names = dict(e.quick_names)
            check("a show's hit buttons get a page of their own, after its pages", "Hits" in names.values()
                  and all(v != "Hits" for k, v in names.items() if int(k) <= 5), str(names))
            take_off("Strobe")
            hall = [dict(b) for b in e.quick]
            showkit.restyle(e, "Halloween", "Christmas", ["#ff0000", "#00aa44", "#ffffff"])
            p = e._profiles()
            after = (p["sets"].get("Halloween") or {}).get("quick") or []
            check("making Christmas from Halloween leaves Halloween's buttons exactly as they were",
                  sorted((b["id"], b["label"], b["kind"]) for b in after) == sorted((b["id"], b["label"], b["kind"]) for b in hall), "")
            lr = showkit.learning(e)
            check("...and only what you really did is learnt (Strobe off, in Halloween)",
                  [c["text"] for c in lr["one_off"]] == ["took off “Strobe” (strobe)"], str(lr["one_off"]))
            show("New Year", "new year")
            take_off("Strobe")
            check("the same change in two shows is a habit", [h["text"] for h in showkit.learning(e)["habits"]] == ["took off “Strobe” (strobe)"], "")
            show("Techno", "techno")
            take_off("Circle")
            show("Disco", "disco")
            take_off("Figure 8")
            check("...but not when you kept it in as many shows you went through (2 for, 2 against)",
                  not showkit.learning(e)["habits"], str(showkit.learning(e)["habits"]))
            b = next(b for b in e.quick if b["label"] == "Red")
            e.act("quick_profile_use", name="Christmas")
            b = next(b for b in e.quick if b["label"] == "Red")
            e.act("quick_set", page=b["page"], slot=b["slot"], button={**{k: v for k, v in b.items() if k not in ("id", "page", "slot")}, "colour": "#bfe6ff"})
            s = assistant._system(e, "design me a christmas show for this year")
            check("next Christmas: last Christmas's changes are offered in the plan, not just applied",
                  "THIS THEME BEFORE" in s and "#bfe6ff" in s[s.find("THIS THEME BEFORE"):], "")
            check("...and only for that theme", "THIS THEME BEFORE" not in assistant._system(e, "design me a wedding show"), "")
        finally:
            e.shutdown()
            config.DATA = old


@suite("A storm of AI requests")
def test_ai_fuzz() -> None:
    """A storm of operator requests answered by a stand-in AI calling every tool - sensibly and
    sloppily: nothing crashes, nothing of the operator's goes without their tap, no roam over the
    DJ / bar / stage, one Ctrl+Z puts each request back, the show saves and opens the same
    (tests/checks/aifuzz.py; a long run: python tests/checks/aifuzz.py --turns 5000)."""
    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / "r.json"
        r = subprocess.run([sys.executable, str(ROOT / "tests" / "checks" / "aifuzz.py"), "--turns", "160", "--seed", "11"],
                           capture_output=True, text=True, timeout=600, encoding="utf-8", errors="replace",
                           env={**__import__("os").environ, "AIFUZZ_OUT": str(out), "PYTHONIOENCODING": "utf-8"})
        rep = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {"problems": -1, "fails": []}
        check("160 random AI requests through every tool: no crash, nothing lost, one Ctrl+Z each",
              r.returncode == 0 and rep["problems"] == 0,
              (json.dumps(rep["fails"][:2], default=str) or r.stderr)[-600:])


@suite("What the storm found, kept fixed")
def test_ai_storm_fixes() -> None:
    """What the storm of AI requests found, each kept fixed: a badly formed tool call never ends
    the request, one Ctrl+Z puts back even a 'played' change, roam buttons survive the show being
    opened again, a roam button over the DJ is refused, a group by name, and no strobe on the VIP's
    lights unless the operator asked."""
    from app.ai import assistant
    from app.room import roomsense
    from app.engine import core as eng_mod
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        e = eng_mod.Engine(dry_run=True, show_dir=Path(td) / "s")
        try:
            e.act("venue_template", name="lounge")
            e.act("add_heads", query="moving head", qty=3)
            e.act("add_heads", query="LED PAR", qty=4)
            e.act("select_heads", heads=[4, 5])
            e.act("group_create", name="My group")
            e.act("set_intensity", level=80)
            e.act("record_cue", playback=2, name="My look")
            e.act("clear_programmer")

            def turn(calls, msg="x"):
                seq = iter([{"role": "assistant", "content": "", "tool_calls": [
                    {"id": f"c{i}", "type": "function", "function": {"name": n, "arguments": json.dumps(a) if not isinstance(a, str) else a}}
                    for i, (n, a) in enumerate(calls)]}, {"role": "assistant", "content": "ok"}])
                return assistant.run_turn(e, msg, session="f", preview=False, chat=lambda m, tools=None, **_: next(seq))
            r = turn([("check_lights", {"heads": "all"}), ("ask", {"question": "?", "options": 5}),
                      ("propose_plan", {"summary": "s", "steps": True}), ("do", "{not json")])
            check("badly formed tool calls never end the request", r["ok"], str(r)[:300])
            check("light numbers however an AI sends them", assistant._heads_list("1,3-5") == [1, 3, 4, 5]
                  and assistant._heads_list(["2", 6]) == [2, 6] and assistant._heads_list(True) == [], "")
            before = json.dumps(e._playback(2).get("follow"), sort_keys=True)
            n = len(e._undo)
            turn([("do", {"action": "follow_set", "params": {"playback": 2, "on": True, "seconds": 2}})])
            check("a 'played' change (a playback's follow) still leaves one Ctrl+Z", len(e._undo) >= n and
                  e._undo[-1].get("label", "").startswith("AI:"), "")
            e.act("undo")
            check("...which puts it back exactly", json.dumps(e._playback(2).get("follow"), sort_keys=True) == before, "")
            # roam buttons and the room
            r = e.act("quick_set", page=3, slot=1, button={"kind": "fx", "label": "Roam", "fx": "roam",
                                                             "params": {"zones": ["Dance floor"]}, "target": {"heads": [1]}})
            check("a roam button over the dance floor is made", r["ok"], str(r.get("error")))
            r = e.act("quick_set", page=3, slot=2, button={"kind": "fx", "label": "R", "fx": "roam",
                                                             "params": {"zones": ["DJ"]}, "target": {"heads": [1]}})
            check("one over the DJ is refused (not made and then refused when pressed)", not r["ok"] and "DJ" in r["error"], str(r))
            r = e.act("quick_set", page=3, slot=3, button={"kind": "flash", "label": "G", "target": {"group": "My group"}})
            check("a button on a group by its name", r["ok"], str(r.get("error")))
            e.act("save_show", name="t")
            e2 = eng_mod.Engine(dry_run=True, show_dir=e.show_dir)          # a fresh start: no room yet
            try:
                e2.act("load_show", name="t")
                check("the roam button survives the show being opened on a fresh desk",
                      any(b.get("label") == "Roam" for b in e2.quick), str([b.get("label") for b in e2.quick]))
            finally:
                e2.shutdown()
            # strobes on the VIP's lights
            p = roomsense.plan(e)
            shy = sorted({x for z in p["zones"] if z["id"] in p["no_hits"] for x in p["movers"].get(z["id"], []) + p["statics"].get(z["id"], [])})
            if shy:
                r = turn([("do", {"action": "select_heads", "params": {"heads": shy[:1]}}),
                          ("do", {"action": "desk_strobe", "params": {"hz": 8}})], "more energy please")
                check("the AI can't strobe the VIP / bar / DJ / stage lights by itself", not r["steps"][-1]["ok"], str(r["steps"][-1]))
                r = turn([("do", {"action": "select_heads", "params": {"heads": shy[:1]}}),
                          ("do", {"action": "desk_strobe", "params": {"hz": 8}})], "strobe the VIP")
                check("...asked for, it does it and says so", r["steps"][-1]["ok"] and "as asked" in r["steps"][-1]["summary"], str(r["steps"][-1]))
        finally:
            e.shutdown()
            config.DATA = old
