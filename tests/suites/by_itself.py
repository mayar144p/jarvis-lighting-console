"""What runs by itself: autopilot, the clock, the night's recap, handing over."""
from __future__ import annotations

import tempfile
import time
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, check, suite


@suite("autopilot: a cue list plays itself on the phrase, by the room")
def test_autopilot() -> None:
    """A cue list plays itself: a new look every phrase on the beat clock,
    calmer or bigger with the room, the biggest on a drop."""
    print("autopilot")
    import random as _random
    from app.effects import autopilot as ap
    from app.engine import core as eng

    calm = {"name": "calm", "values": {"1": {"dimmer": 30}}}
    mid = {"name": "mid", "values": {"1": {"dimmer": 70}}}
    big = {"name": "big", "values": {"1": {"dimmer": 100, "strobe": 120}}, "fx": [{"name": "rainbow"}]}
    stack = [calm, mid, big]
    check("a look's size: bright, effects, strobing", ap.cue_energy(calm) < ap.cue_energy(mid) < ap.cue_energy(big), "")
    check("ranked within the list", ap.tiers(stack) == ["low", "mid", "high"], str(ap.tiers(stack)))
    rng = _random.Random(1)
    check("a loud room gets the big look, a quiet one the calm one",
          ap.choose(stack, 1, "high", [], rng) == 2 and ap.choose(stack, 1, "low", [], rng) == 0, "")
    check("no sound: round the list in order", ap.choose(stack, 2, None, []) == 0, "")
    check("a drop: the biggest", ap.choose(stack, 0, None, [], biggest=True) == 2, "")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("select_all")
            r = e.act("autopilot", state=True)
            check("an empty cue list can't be flown", not r.get("ok"), str(r))
            for lvl, name in ((30, "Calm"), (70, "Mid"), (100, "Big")):
                e.act("set_intensity", level=lvl)
                e.act("record_cue", playback=1, name=name)
            e.act("tempo_set", bpm=120)
            e.tempo.downbeat(1000.0)
            r = e.act("autopilot", state=True, bars=4, follow_sound=False)
            check("the autopilot starts on a list of looks", r.get("ok") and e.autopilot["on"], str(r))
            e._ap_stop_ev.set()                               # tick it by hand below
            beat = 0.5
            check("the first tick finds the next phrase, changes nothing", e.ap_tick(1000.0 + 1 * beat) is None
                  and e.autopilot["next_bar"] == 4, str(e.autopilot))
            check("mid-phrase: nothing", e.ap_tick(1000.0 + 10 * beat) is None, "")
            pick = e.ap_tick(1000.0 + 16 * beat + 0.01)
            check("on the phrase (4 bars = 16 beats): the next look", pick == (1, 1) and e.playbacks[0]["index"] == 0
                  and e.autopilot["next_bar"] == 8, str((pick, e.autopilot)))
            pick = e.ap_tick(1000.0 + 32 * beat + 0.01)
            check("...and the next, a phrase later", pick == (1, 2), str(pick))
            undo_n = len(e._undo)
            e.act("autopilot_next", biggest=True)
            check("biggest now: the big look, and flying it costs no undo steps",
                  e.playbacks[0]["index"] == 2 and len(e._undo) == undo_n, str(e.autopilot.get("last")))
            e.act("autopilot", follow_sound=True)
            for _ in range(400):
                e.sound_feed({"level": 0.05, "bass": 0.05})
            pick = e.ap_tick(1000.0 + 48 * beat + 0.01)
            check("a quiet room: a calm look", pick == (1, 1) and e.autopilot["last"]["tier"] == "low", str(e.autopilot["last"]))
            e.sound_feed({"level": 0.9, "bass": 1.0, "drop": True})
            check("a drop: the biggest look straight away", e.playbacks[0]["index"] == 2
                  and e.autopilot["last"]["why"] == "drop", str(e.autopilot["last"]))
            check("it rides the live feed", e.lite()["autopilot"]["on"] is True, "")
            e.act("autopilot", state=False)
        finally:
            e.shutdown()
    tj = (ROOT / "web" / "app" / "music" / "tempo.js").read_text(encoding="utf-8")
    aj = (ROOT / "web" / "app" / "play" / "autopilot.js").read_text(encoding="utf-8")
    check("the autopilot is under By itself, not in the tempo's panel too; the pill shows when it's flying",
          "openAuto" not in tj and '"autopilot"' in aj and '"autopilot_next"' in (ROOT / "web" / "app" / "play" / "runsby.js").read_text(encoding="utf-8") and "auto" in tj, "")


@suite("Run by the clock: looks, the autopilot and blackout at set times")
def test_run_by_clock() -> None:
    """Run by the clock (A19 2): at set times of day the desk plays what the
    show has - a cue, a button, the autopilot, the master, blackout - once
    each, on the days asked; a restart in the evening catches up on the last
    look; it is kept with the show, undoable, locked with the show, and the
    AI can't change it.  It never goes live by itself."""
    print("Run by the clock: looks, the autopilot and blackout at set times")
    import datetime as dt

    from app.ai import aitools, console_ai
    from app.engine import core as eng
    from app.engine import clock as ck
    from app.engine.base import ACTIONS

    for bad, why in (({"time": "25:00", "do": "cue"}, "time"), ({"time": "22:00", "do": "fire"}, "what"),
                     ({"time": "22:00", "do": "cue", "days": []}, "day"), ({"time": "22:00", "do": "master", "level": "loud"}, "level")):
        try:
            ck.clean_entry(bad)
            ok = False
        except ValueError as exc:
            ok = why in str(exc)
        check(f"a bad time is refused with a plain reason ({why})", ok, str(bad))
    e1 = ck.clean_entry({"time": "9:05", "do": "master", "level": 140, "days": [6, 5, 5, 9]})
    check("an entry is cleaned: 09:05, the level kept to 100, the days sorted", e1["time"] == "09:05" and e1["level"] == 100
          and e1["days"] == [5, 6], str(e1))
    check("it reads in words", ck.describe(e1) == "09:05 weekends: master to 100%", ck.describe(e1))
    fri = dt.datetime(2026, 12, 18, 21, 0)          # a Friday
    check("its next time: the day it runs on", ck.next_run(e1, fri) == dt.datetime(2026, 12, 19, 9, 5), str(ck.next_run(e1, fri)))
    check("the AI may only prepare a change to the clock: it waits for a tap", "schedule" in ACTIONS and "schedule" in aitools.CONFIRM
          and "schedule" not in aitools.MORE and "schedule" in console_ai.DENY_ACTIONS, "")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e.__dict__["_clock_manual"] = True              # (ticked by hand below)
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("select_all")
            for lvl, name in ((40, "House"), (80, "Club"), (100, "Peak")):
                e.act("set_intensity", level=lvl)
                e.act("record_cue", playback=1, name=name)
            e.act("clear_programmer")
            r = e.act("schedule", add={"time": "18:00", "do": "cue", "playback": 1, "cue": 1, "name": "Doors open"})
            check("a time is added", r.get("ok") and len(e.schedule["entries"]) == 1, str(r))
            e.act("schedule", add={"time": "23:00", "do": "autopilot_on", "playback": 1, "days": [4, 5]})
            e.act("schedule", add={"time": "22:00", "do": "cue", "playback": 1, "cue": 2})
            e.act("schedule", add={"time": "03:00", "do": "blackout"})
            pub = e.schedule_public(fri.replace(hour=17))
            check("the screen sees the list in time order, and what is next",
                  [x["time"] for x in pub["entries"]] == ["03:00", "18:00", "22:00", "23:00"]
                  and pub["next"]["text"] == "18:00 every day: Doors open", str(pub["next"]))
            check("the snapshot has it", "schedule" in e.snapshot(), "")
            e.__dict__["_sched_caught_up"] = True         # (the desk was on all day)
            check("before 18:00: nothing", e.clock_tick(fri.replace(hour=17, minute=59)) == [], "")
            got = e.clock_tick(fri.replace(hour=18, minute=0, second=3))
            pb = e.playbacks[0]
            check("18:00: the house look goes", len(got) == 1 and pb["active"] and pb["index"] == 0, str(got))
            check("...once (the next tick in that minute does nothing)", e.clock_tick(fri.replace(hour=18, minute=0, second=40)) == [], "")
            e.clock_tick(fri.replace(hour=22, minute=0, second=1))
            check("22:00: the club look", e.playbacks[0]["index"] == 1, str(e.playbacks[0]["index"]))
            e.clock_tick(fri.replace(hour=23, minute=0, second=1))
            check("23:00 on a Friday: the autopilot on", e.autopilot["on"], str(e.autopilot))
            e.act("autopilot", state=False)
            check("its last run is shown", e.schedule_public()["last"]["ok"] and "23:00" in e.schedule_public()["last"]["text"], "")
            sat = fri + dt.timedelta(days=1)
            e.clock_tick(sat.replace(hour=3, minute=0, second=2))
            check("03:00: blackout", e.blackout, "")
            e.act("blackout", state=0)
            mon = fri + dt.timedelta(days=3)
            e.__dict__["_sched_fired"] = {}
            e.clock_tick(mon.replace(hour=23, minute=0, second=1))
            check("23:00 on a Monday: not a day it runs - the autopilot stays off", not e.autopilot["on"], "")
            check("it never goes live by itself", not e.live and e.dry_run, "")
            # a restart at 22:30: the last look of today runs once
            e.act("cue_go", playback=1, cue=3)
            e.__dict__["_sched_caught_up"] = False
            e.__dict__["_sched_fired"] = {}
            got = e.clock_tick(fri.replace(hour=22, minute=30))
            check("a restart at 22:30 comes back in the 22:00 look (not 18:00, not every step)",
                  e.playbacks[0]["index"] == 1 and len(got) == 1, str(got))
            check("...and doesn't run it again at the next tick", e.clock_tick(fri.replace(hour=22, minute=30, second=5)) == [], "")
            # Try, Pause, off
            rid = next(x["id"] for x in e.schedule["entries"] if x["time"] == "03:00")
            e.act("schedule", run_now=rid)
            check("Try: done now", e.blackout, "")
            e.act("blackout", state=0)
            e.act("schedule", update={"id": rid, "on": False})
            e.__dict__["_sched_fired"] = {}
            e.clock_tick(sat.replace(hour=3, minute=0, second=1))
            check("a paused line doesn't run", not e.blackout, "")
            e.act("schedule", on=False)
            e.__dict__["_sched_fired"] = {}
            e.clock_tick(fri.replace(hour=18, minute=0, second=1))
            check("the whole schedule off: nothing runs", e.playbacks[0]["index"] == 1, str(e.playbacks[0]["index"]))
            e.act("schedule", on=True)
            # a cue that is gone: says so, the night goes on
            e.act("schedule", add={"time": "19:00", "do": "cue", "playback": 1, "cue": 9})
            e.__dict__["_sched_fired"] = {}
            e.clock_tick(fri.replace(hour=19, minute=0, second=1))
            last = e.schedule_public()["last"]
            check("a cue that isn't there: the last run says it didn't work, nothing breaks", last and not last["ok"] and last["error"], str(last))
            # undo, the show file, the lock
            n = len(e.schedule["entries"])
            e.act("undo")
            check("adding a time is one undo", len(e.schedule["entries"]) == n - 1, str(len(e.schedule["entries"])))
            e.act("save_show", name="clocked")
            e.act("schedule", remove=e.schedule["entries"][0]["id"])
            e.act("load_show", name="clocked")
            check("kept with the show", len(e.schedule["entries"]) == n - 1 and e.schedule["on"], str(e.schedule))
            e.act("set_lock", state="locked")
            r = e.act("schedule", add={"time": "20:00", "do": "release"})
            check("locked for the night: the schedule can't be changed", not r.get("ok"), str(r))
        finally:
            e.shutdown()
    web = ROOT / "web"
    rb = (web / "app" / "play" / "runsby.js").read_text(encoding="utf-8")
    check("the screen: the clock is on the page Runs by itself; the command box opens it",
          'data-page="auto"' in (web / "index.html").read_text(encoding="utf-8") and "clockCard()" in rb
          and "openSchedule" in (web / "app" / "shell" / "cmdbar.js").read_text(encoding="utf-8"), "")


@suite("Runs by itself: one page, one Stop")
def test_runs_by_itself() -> None:
    """Everything that plays with no hand on the desk is on one page, with
    one Stop: the autopilot (a cue list, or the AI: one of its settings),
    the songs and the clock."""
    print("Runs by itself: one page, one Stop, the AI a setting of the autopilot")
    from app.ai import ai_operator as op, aitools, assistant
    from app.engine import core as eng
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        db = Path(td) / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=Path(td) / "s")
        e.__dict__["_clock_manual"] = True
        try:
            e.act("add_heads", query="LED PAR", qty=4)
            e.act("select_all")
            check("nothing runs: Stop says so, and there is nothing to start again", "Nothing was" in e.act("by_itself")["summary"]
                  and not e.act("by_itself", state=True)["ok"], "")
            r = e.act("autopilot", state=True, by="ai")
            check("the AI with no AI and no buttons: says what it needs", not r["ok"] and "no show buttons" in r["error"], str(r.get("error")))
            for c in ("#ff0000", "#00ff00", "#0000ff"):
                e.act("set_colour", hex=c)
                e.act("set_intensity", level=100)
                e.act("record_cue", name=c)
            e.act("autopilot", state=True, by="looks", bars=4)
            check("your looks: the list's cues, calm to big", [x["tier"] for x in e.snapshot()["autopilot_looks"]] == ["low", "mid", "high"]
                  and e.lite()["autopilot"]["running"] == "looks", str(e.snapshot()["autopilot_looks"]))
            r = e.act("autopilot", by="ai")
            check("switched to an AI that can't run: your looks play on", not r["ok"] and e.autopilot["by"] == "looks" and e.autopilot_public()["running"] == "looks", str(r))
            e.act("quick_defaults", page=1)
            e.act("autopilot", by="ai", brief="dark techno")
            pub = e.autopilot_public()
            check("switched while it runs: the AI has the lights, told what kind of night, 8 bars at least",
                  pub["running"] == "ai" and pub["bars"] == 8 and op.status(e)["brief"] == "dark techno" and not e.autopilot["on"], str(pub))
            check("changing its settings is not taking over", not op.take_over(e, "autopilot") and not op.take_over(e, "schedule") and op.running(e), "")
            # (two hours ago, not midnight: just after midnight that one is due)
            e.act("schedule", add={"time": time.strftime("%H:%M", time.localtime(time.time() - 7200)), "do": "blackout"})
            check("a time that has passed today isn't caught up on when it is added at the desk", e.clock_tick() == [] and not e.blackout, "")
            check("what runs: the AI and the clock", e.lite()["by_itself"] == {"on": ["ai", "clock"], "stopped": []}, str(e.lite()["by_itself"]))
            r = e.act("by_itself", state=False)
            check("one Stop: all of it, the lights stay as they are", r["by_itself"] == {"on": [], "stopped": ["ai", "clock"]}
                  and not op.running(e) and not e.schedule["on"], str(r))
            e.act("by_itself", state=True)
            check("...and Start again brings back what it stopped", e.by_itself_public()["on"] == ["ai", "clock"], str(e.by_itself_public()))
            check("touching the desk hands the lights back, the clock goes on", op.take_over(e, "set_colour") and e.by_itself_public()["on"] == ["clock"], "")
            check("an AI may not hand itself the lights; what runs by itself it may stop, never start", "by" not in assistant.ALLOWED["autopilot"]
                  and aitools.ONLY["by_itself"] == {"state": False}, "")
        finally:
            e.shutdown()
    app = ROOT / "web" / "app"
    rb = (app / "play" / "runsby.js").read_text(encoding="utf-8")
    check("the page: what runs now, one Stop, the three parts", "autopilotCard(), songsCard(), clockCard()" in rb and '"Stop everything"' in rb
          and '"by_itself", { state: false }' in rb and not (app / "aioperator.js").exists(), "")


@suite("The night's recap: what happened while live")
def test_night_recap() -> None:
    """The night's recap (A19 5): while the output is live the desk counts
    the night - cues, button presses, blackouts, what failed - and keeps it
    when the output stops (the last 30), so the morning after shows what
    happened.  Blind programming isn't a night; nothing counts then."""
    print("The night's recap: what happened while live")
    from app.ai import aitools
    from app.engine import core as eng
    from app.engine import recap as rc
    from app.engine.base import ACTIONS

    check("the action is read-only and the AI may read it", "recap" in ACTIONS and "recap" in aitools.MORE, "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        old_data = config.DATA
        config.DATA = tmp / "data"
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("select_all")
            for lvl, name in ((40, "House"), (90, "Club")):
                e.act("set_intensity", level=lvl)
                e.act("record_cue", playback=1, name=name)
            e.act("cue_go", playback=1)
            r = e.act("recap")
            check("before going live: no night", r.get("ok") and r["recap"] is None and r["kept"] == [], str(r)[:200])
            e.act("set_output", state=1)
            for n in (2, 1, 2):
                e.act("cue_go", playback=1, cue=n)
            e.act("cue_go", playback=1)                 # GO on the last cue: nothing went
            e.act("blackout", state=1)
            e.act("blackout", state=0)
            e.act("cue_go", playback=7)                 # no cues there: fails
            run = e.act("recap")["recap"]
            check("while live: the night so far", run and run.get("running") and run["counts"].get("cues") == 3
                  and run["counts"].get("blackouts") == 2, str(run)[:300])
            check("the most played cue is named", run["top"]["cues"][0][0].startswith("cue list 1 cue")
                  and run["top"]["cues"][0][1] >= 1, str(run["top"]))
            check("what didn't work is kept with the time", len(run["errors"]) == 1
                  and run["errors"][0]["action"] == "cue_go" and run["errors"][0]["at"], str(run["errors"]))
            r = e.act("set_output", state=0)
            rec = r.get("recap")
            check("stopping keeps the night and hands it to the screen", rec and rec.get("end") and rec.get("file")
                  and (config.DATA / "recaps" / f"{rec['file']}.json").is_file(), str(rec)[:200])
            check("it reads in plain sentences", rec["lines"][0].startswith("Live ")
                  and any("3 cues" in t for t in rec["lines"]) and any("didn't work" in t for t in rec["lines"]), str(rec["lines"]))
            e.act("cue_go", playback=1)
            r = e.act("recap")
            check("after: the last night, and blind work doesn't count", r["recap"]["file"] == rec["file"]
                  and r["recap"]["counts"]["cues"] == 3 and r["kept"] == [rec["file"]], str(r)[:300])
            check("a night by name", e.act("recap", name=rec["file"])["recap"]["counts"]["cues"] == 3, "")
            check("a name that isn't there is refused", not e.act("recap", name="nope")["ok"], "")
            e.act("set_output", state=1)
            check("a night where nothing happened isn't kept", e.act("set_output", state=0).get("recap") is None, "")
        finally:
            e.shutdown()
            config.DATA = old_data
    check("a hold button's release is not a press", rc._label("quick_press", "Strobe released") is None
          and rc._label("quick_press", "Strobe fired") == "Strobe fired", "")
    web = ROOT / "web" / "app"
    check("the screen: a bar when the output stops, the output menu and the command box open it",
          "offerRecap" in (web / "shell" / "topbar.js").read_text(encoding="utf-8")
          and "The night's recap…" in (web / "shell" / "topbar.js").read_text(encoding="utf-8")
          and "openRecap" in (web / "shell" / "cmdbar.js").read_text(encoding="utf-8")
          and "export async function openRecap(" in (web / "play" / "recap.js").read_text(encoding="utf-8"), "")
    check("the guide tells it", "### The night's recap" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")


@suite("Hand over to a guest: the lock and a sheet for tonight's operator")
def test_handover() -> None:
    """Hand over to a guest (A19 5, the house show): the paperwork carries a
    one-page sheet for a guest operator - each cue list and its cues, each
    page of buttons and how to press them, the times the desk runs by
    itself, the lock - and the sheet can still be read when the desk is
    locked for the guest."""
    print("Hand over to a guest: the lock and a sheet for tonight's operator")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        e.__dict__["_clock_manual"] = True
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("select_all")
            for lvl, name in ((40, "House"), (90, "Club")):
                e.act("set_intensity", level=lvl)
                e.act("record_cue", playback=1, name=name)
            e.act("follow_set", playback=1, on=True, loop=True)
            e.act("quick_defaults")
            e.act("schedule", add={"time": "18:00", "do": "cue", "playback": 1, "cue": 1, "name": "Doors"})
            e.act("set_lock", state="locked", password="guest")
            r = e.act("paperwork")
            ho = r.get("handover") or {}
            check("readable while locked for the guest", r.get("ok") and ho, str(r)[:200])
            L = (ho.get("lists") or [{}])[0]
            check("each cue list: its name, its cues, whether it steps by itself and loops",
                  L.get("n") == 1 and [c["name"] for c in L["cues"]] == ["House", "Club"] and L["steps"] and L["loop"], str(L))
            b = ho["pages"][0]["buttons"][0] if ho.get("pages") else {}
            check("each page of buttons with how to press them", b.get("label") and b.get("how") in ("hold it", "press on, press off", "one press"), str(b))
            check("the times the desk runs by itself", any("18:00" in t for t in ho.get("schedule") or []), str(ho.get("schedule")))
            check("the lock and that it has a password", ho.get("lock") == "locked" and ho.get("has_password"), "")
            check("the guest can't change the show", not e.act("record_cue", playback=1)["ok"], "")
        finally:
            e.shutdown()
    js = (ROOT / "web" / "plot" / "plot.js").read_text(encoding="utf-8")
    check("the sheet: what to do when something goes wrong, the cue lists, the buttons",
          "function handoverSheet(" in js and "If something goes wrong" in js and "only=handover" in js
          and 'id="show-handover"' in (ROOT / "web" / "plot" / "plot.html").read_text(encoding="utf-8"), "")
    check("the screen: the lock menu and the command box open it",
          "Hand over to a guest…" in (ROOT / "web" / "app" / "shell" / "topbar.js").read_text(encoding="utf-8")
          and "handOver" in (ROOT / "web" / "app" / "shell" / "cmdbar.js").read_text(encoding="utf-8"), "")
    check("the guide tells it", "### Hand over to a guest" in (ROOT / "docs" / "GUIDE.md").read_text(encoding="utf-8"), "")
