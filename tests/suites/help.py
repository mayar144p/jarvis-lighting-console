"""Help: questions answered from the guide, problems, clear names, shortcuts."""
from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, app_js, check, suite


@suite("How do I...? questions")
def test_howto_questions() -> None:
    """How do I...?  Questions about using the app are answered from its own guide (the real buttons),
    by the AI copilot and the no-AI one, and change nothing - a storm of them, asked many ways."""
    import json as _json
    import sys as _sys
    from app.ai import assistant, console_ai, howto
    root = Path(__file__).resolve().parents[2]
    check("'help me align the lights' is a question; 'make it blue' is not",
          howto.is_howto("help me align the lights") and not howto.is_howto("make it blue")
          and not howto.is_howto("can you make it red"), "")
    top = howto.find("help me align the lights", 1)
    check("...and the guide's line-up steps answer it", bool(top) and "Matching the real room" in top[0]["title"], str(top[:1]))
    r = console_ai.plan("how do I make the lights red", offline=True)
    check("the no-AI copilot answers 'how do I make the lights red' from the guide - it doesn't turn them red",
          not r["steps"] and r["reply"].startswith("From the guide"), str(r)[:200])
    check("the AI copilot has the guide (how_to) and is told to use it",
          any(t["function"]["name"] == "how_to" for t in assistant.TOOLS) and "how_to first" in assistant.SYSTEM, "")
    check("the installer carries the guide", "GUIDE.md" in (root / "desktop" / "stage.mjs").read_text(encoding="utf-8"), "")
    cases = _json.loads((root / "tests" / "data" / "aiexam.json").read_text(encoding="utf-8"))
    check("the real-AI exam asks how-to questions too", sum(1 for c in cases if c["id"].startswith("howto-")) >= 10, "")
    out = subprocess.run([_sys.executable, str(root / "tests" / "checks" / "howtofuzz.py"), "--turns", "400", "--seed", "1"],
                         capture_output=True, text=True, timeout=600, encoding="utf-8", errors="replace")
    check("400 random how-to questions: the right guide section, nothing changed, every button the guide names "
          "is on a screen", out.returncode == 0, (out.stdout + out.stderr)[-600:])


@suite("Help wherever you are")
def test_help_everywhere() -> None:
    """Help wherever you are: a word's meaning, an honest 'the guide doesn't cover that', the questions
    it couldn't answer kept (here only), and the undo history in words."""
    from app.ai import console_ai, howto
    from app.engine import core as eng_mod
    check("'what is a cue?' gets the word's meaning", (howto.glossary("what is a cue?") or {}).get("term") == "cue", "")
    check("...and the no-AI copilot says it in one line", console_ai.plan("whats a gobo", offline=True)["reply"].startswith("gobo:"), "")
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        try:
            a = howto.answer("how do I connect to spotify")
            check("a question about something the app doesn't do is answered honestly (the nearest topic, said to be only that)",
                  a.get("unsure") == ["spotify"] and a["card"].get("unsure") == ["spotify"], str(a.get("unsure")))
            check("...and kept, on this computer, so the guide can be filled in",
                  any("spotify" in r["q"] for r in howto.unanswered()), "")
            howto.note_unanswered("how do I connect to spotify")
            check("...the same question counted, not listed twice",
                  [r["n"] for r in howto.unanswered() if "spotify" in r["q"]] == [2], str(howto.unanswered()))
            howto.clear_unanswered()
            check("...and the list can be cleared", howto.unanswered() == [], "")
            check("everyday questions aren't taken as unknown ('make the 3d look better', 'i'm stuck')",
                  not howto.unknown_words("how do i make the 3d look better")
                  and not howto.unknown_words("i'm stuck - how do i set up the ai key"), "")
            e = eng_mod.Engine(dry_run=True, show_dir=Path(td) / "s")
            e.act("add_heads", query="LED PAR", qty=2)
            e.act("select_heads", heads=[1])
            e.act("set_colour", hex="#ff0000")
            steps = e.snapshot()["undo"]["steps"]
            check("the undo history says what each change was, newest first",
                  [s["label"] for s in steps[:2]] == ["Colour · 1 light", "Add lights"], str(steps))
            e.stop() if hasattr(e, "stop") else None
        finally:
            config.DATA = old
    root = Path(__file__).resolve().parents[2]
    gc = (root / "web" / "app" / "copilot" / "guidecard.js").read_text(encoding="utf-8")
    check("the help card has Open it for me, the step-by-step coach and 'Not what I asked'",
          all(w in gc for w in ("Open it for me", "Show me step by step", "Not what I asked")), "")


@suite("The problems badge")
def test_problems_badge() -> None:
    """Problems reach the operator when they happen, not in a screenshot:
    a crash inside an action is marked (and kept for the report), and the
    top bar's warning badge shows page errors, desk errors and requests
    that got no answer - Report it attaches them."""
    print("The problems badge: a bug shows when it happens")
    from app.system import bugreport
    from app.engine import core as eng
    web = ROOT / "web" / "app"
    badge = (web / "shell" / "errorbadge.js").read_text(encoding="utf-8")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("the badge is in the top bar, hidden until something goes wrong", 'id="err-btn" hidden' in html)
    check("page errors and unanswered requests reach it", 'addEventListener("error"' in badge and "noteError" in
          (web / "core" / "api.js").read_text(encoding="utf-8"))
    check("an action's crash is flagged to it", "res.internal" in (web / "core" / "actions.js").read_text(encoding="utf-8"))
    check("Report it attaches what it saw", "recentErrors()" in (web / "shell" / "bugreport.js").read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            before = len(bugreport.SERVER_ERRORS)

            def boom(**_):
                raise RuntimeError("a bug")
            orig = e._handlers["status"]
            e._handlers["status"] = boom            # an action with a bug in it
            try:
                r = e.act("status")
            finally:
                e._handlers["status"] = orig
            check("a crash in an action is marked internal (a bug, not 'can't do that')", r.get("internal") and not r.get("ok"), str(r))
            check("...and kept for the report", len(bugreport.SERVER_ERRORS) > before)
            r = e.act("set_intensity", level="lots")
            check("a normal refusal isn't flagged as a bug", not r.get("ok") and not r.get("internal"), str(r))
        finally:
            e.shutdown()


@suite("Clarity: one name each, the command bar finds everything")
def test_clarity() -> None:
    """One name for each thing; the command bar finds every Set up step and
    Settings page (and opens that page); Settings grouped, its backups named
    apart; the status bar only says what you did; a folded row has a menu."""
    print("Clarity: one name each, the command bar finds everything, Settings grouped")
    web = ROOT / "web" / "app"
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    fx = (web / "lights" / "fixtures.js").read_text(encoding="utf-8")
    cb = (web / "shell" / "cmdbar.js").read_text(encoding="utf-8")
    lc = (web / "view3d" / "lightcard.js").read_text(encoding="utf-8")
    st = (web / "shell" / "settings.js").read_text(encoding="utf-8")
    ac = (web / "core" / "actions.js").read_text(encoding="utf-8")
    every = "".join(p.read_text(encoding="utf-8") for p in web.rglob("*.js")) + html
    check("one name each: Add lights, Find nodes, Copilot, Program",
          "Add fixtures" not in every and "Scan the network" not in every and "Ask AI" not in every
          and 'name: "Programming"' not in every, "")
    check("placing lights is in the 3D (Arrange on the light card), apart from Line up (that is matching the real lights)",
          "arrangeItems(" in lc and "arrangeItems(" in (web / "view3d" / "stagepanel.js").read_text(encoding="utf-8")
          and '"Across the stage"' in (web / "room" / "arrange.js").read_text(encoding="utf-8") and "Arrange: " not in fx and "Line up in a row" not in fx + lc, "")
    check("the command bar finds every Settings page and opens it there, and the Set up steps",
          "SETTINGS_PAGES.map(([key, name, words])" in cb and "CONNECT_PAGES.map(([key, name, words])" in cb and "openSettingsAt(key)" in cb
          and all(t in cb for t in ("Make the room…", "Where the DJ is…", "Starter looks…", "Rigging report…", "Find nodes", "Songs…", "Autopilot…", "MIDI monitor…", "DMX map…")), "")
    check("...a query of several words finds by every word", "typed.every((w) => vocab.some((v) => v.startsWith(w)))" in cb, "")
    check("Settings keeps the desk's own, Connect has what it talks to; Show backups and Spare desk named apart",
          "export const CONNECT_PAGES" in st and "Venue" not in st.split("export const SETTINGS_PAGES")[1].split("];")[0] and '["backup", "Show backups"' in st and '["standby", "Spare desk"' in st
          and '"Backup desk"' not in st, "")
    check("the status bar only shows what you did, not what the desk looked up", "const LOOKUPS" in ac and "!lookup(action, params)" in ac, "")
    check("a folded type row (8 movers as one) has its own menu", "function foldMenu(anchor, heads)" in fx
          and "if (tr.dataset.fold) foldMenu(" in fx, "")


@suite("Keyboard shortcuts off for now: one switch, Esc still closes, no dead key named")
def test_shortcuts_off() -> None:
    """The keys that play the show wait for one switch (shortcuts.js, Settings -> Screen & 3D):
    GO, Blackout, the numbers, a button's and a playback's own key, the 3D view's.  The usual
    keys that only edit (undo, save, copy, select all, delete) always work; no tooltip, menu or
    message points at a key that does nothing; the key fields hide."""
    web = ROOT / "web" / "app"
    sc = (web / "core" / "shortcuts.js").read_text(encoding="utf-8")
    check("one switch, off unless turned on", 'localStorage.getItem("haze.shortcuts") === "1"' in sc and "export function shortcutsOn()" in sc, "")
    keys = (web / "core" / "keys.js").read_text(encoding="utf-8")
    esc_at, gate_at = keys.find('if (e.key === "Escape") {'), keys.find("if (!shortcutsOn()) return;")
    check("...the desk's keys wait on it, Esc still closes before it", 0 <= esc_at < gate_at, "")
    undo_at, go_at, x_at = keys.find('=== "z"'), keys.find('if (k === " ")'), keys.find('if (low === "x")')
    check("undo, save and select all always work; GO and Blackout only once turned on",
          0 <= undo_at < gate_at < go_at and gate_at < x_at and 0 <= keys.find('=== "s"') < gate_at and 0 <= keys.find('=== "a") {') < gate_at, "")
    st_js = (web / "shell" / "settings.js").read_text(encoding="utf-8")
    check("the switch is in Settings, and in Help", "Play from the keyboard" in st_js and "setShortcuts(play.checked)" in st_js and "setShortcuts(true)" in (web / "shell" / "dialogs.js").read_text(encoding="utf-8"), "")
    guarded = {"playbacks.js": "if (!shortcutsOn()) return;", "quickbuttons.js": "if (!shortcutsOn()) return [];",
               "timeline.js": 'e.key === " " && e.shiftKey && shortcutsOn()'}
    check("...and so do a playback's and a button's own key, and the timeline's play",
          all(g in app_js(f).read_text(encoding="utf-8") for f, g in guarded.items()), "")
    st = (ROOT / "web" / "js" / "stage" / "stage.js").read_text(encoding="utf-8")
    check("...and the 3D view's keys (the same switch)", 'localStorage.getItem("haze.shortcuts") === "1"' in st and "if (!keysOn()) return;" in st, "")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    code = "".join(app_js(f).read_text(encoding="utf-8") for f in ("topbar.js", "fixtures.js", "rigtools.js", "tempo.js", "stagepanel.js", "programmer.js", "help.js"))
    dead = [k for k in ("Blackout (X)", "(F1)", "(F2)", "(F3)", "<kbd>/</kbd>", "(Shift+Space)", "Full (F)", "(Ctrl+A)", "key F", "hint: \"G\"", "hint: \"X\"", "hint: \"T\"")
            if k in html or k in code]
    check("no tooltip or menu points at a key that does nothing", not dead, ", ".join(dead))
    msgs = "".join(f.read_text(encoding="utf-8") for f in web.rglob("*.js") if f.name not in ("keys.js", "shortcuts.js"))
    check("...and no message says Ctrl+Z (it says Undo, the title bar's key)",
          not any(m in msgs for m in ("Ctrl+Z brings", "Ctrl+Z undoes", "Ctrl+Z takes", "Ctrl+Z puts")), "")
    qb, pb = (web / "buttons" / "quickbuttons.js").read_text(encoding="utf-8"), (web / "play" / "playbacks.js").read_text(encoding="utf-8")
    check("a button's and a playback's key fields show only while the shortcuts are on",
          'if (shortcutsOn()) kids.push(row("Keyboard key"' in qb and 'shortcutsOn() ? row("button", "GO key"' in pb, "")
