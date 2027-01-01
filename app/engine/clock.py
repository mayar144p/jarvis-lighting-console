"""Run by the clock: the desk does things at set times of day, by itself -
the house look at 18:00, the autopilot from 23:00, the master down and a
blackout at 03:00 - for a bar or a venue with nobody at the desk.

Each entry is a time (HH:MM, this computer's clock), the days it runs on
(Monday = 0) and one thing to do: GO a cue, press a button, the autopilot
on or off, the master to a level, blackout on or off, or release
everything.  It plays what the show already has; it never goes live by
itself (the output stays as the operator left it), and it is kept with the
show.  When the desk starts in the middle of the evening, the last entry
that would have run today runs once ("catch up"), so a restart at 22:30
comes back in the 22:00 look.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import datetime as _dt
import re
import threading
import uuid

DOES = {
    "cue": "GO a cue",
    "button": "Press a button",
    "autopilot_on": "Autopilot on",
    "autopilot_off": "Autopilot off",
    "master": "Master to a level",
    "blackout": "Blackout",
    "blackout_off": "Blackout off",
    "release": "Release everything",
}
DAY_NAMES = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
MAX_ENTRIES = 60
CLOCK_TICK = 5.0
_RE_TIME = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def clean_entry(raw: dict) -> dict:
    """One entry, checked (ValueError with a plain reason)."""
    if not isinstance(raw, dict):
        raise ValueError("an entry is a time and what to do")
    m = _RE_TIME.match(str(raw.get("time") or "").strip())
    if not m:
        raise ValueError("the time is HH:MM, e.g. 22:30")
    do = str(raw.get("do") or "")
    if do not in DOES:
        raise ValueError("what to do: " + ", ".join(DOES))
    days = raw.get("days")
    if days in (None, "", "all"):
        days = list(range(7))
    if not isinstance(days, (list, tuple)):
        raise ValueError("days is a list (Monday = 0)")
    days = sorted({int(d) for d in days if str(d).lstrip("-").isdigit() and 0 <= int(d) <= 6})
    if not days:
        raise ValueError("pick at least one day")
    out = {"id": str(raw.get("id") or "") or uuid.uuid4().hex[:8], "time": f"{int(m.group(1)):02d}:{m.group(2)}",
           "days": days, "do": do, "name": str(raw.get("name") or "").strip()[:40],
           "on": raw.get("on") is not False}
    if not re.match(r"^[\w-]{1,24}$", out["id"]):
        out["id"] = uuid.uuid4().hex[:8]
    if do == "cue":
        try:
            out["playback"], out["cue"] = int(raw.get("playback") or 1), int(raw.get("cue") or 1)
        except (TypeError, ValueError):
            raise ValueError("a cue is its playback and number") from None
        if out["playback"] < 1 or out["cue"] < 1:
            raise ValueError("a cue is its playback and number")
    elif do == "button":
        out["button"] = str(raw.get("button") or "").strip()[:40]
        if not out["button"]:
            raise ValueError("which button?")
    elif do == "autopilot_on":
        out["playback"] = max(1, int(raw.get("playback") or 1))
    elif do == "master":
        try:
            out["level"] = max(0, min(100, int(round(float(raw.get("level"))))))
        except (TypeError, ValueError):
            raise ValueError("the master's level is 0 to 100") from None
    return out


def when_text(e: dict) -> str:
    days = e["days"]
    return "every day" if len(days) == 7 else "weekdays" if days == [0, 1, 2, 3, 4] \
        else "weekends" if days == [5, 6] else ", ".join(DAY_NAMES[d] for d in days)


def what_text(e: dict) -> str:
    if e.get("name"):
        return e["name"]
    return {"cue": lambda: f"GO cue {e.get('cue')} in cue list {e.get('playback')}",
            "button": lambda: f"press {e.get('button')}",
            "autopilot_on": lambda: f"autopilot on (cue list {e.get('playback')})",
            "master": lambda: f"master to {e.get('level')}%"}.get(e["do"], lambda: DOES[e["do"]].lower())()


def describe(e: dict) -> str:
    return f"{e['time']} {when_text(e)}: {what_text(e)}"


def _due(e: dict, day: _dt.date) -> _dt.datetime:
    h, m = (int(x) for x in e["time"].split(":"))
    return _dt.datetime.combine(day, _dt.time(h, m))


def next_run(e: dict, now: _dt.datetime) -> _dt.datetime | None:
    if not e.get("on", True):
        return None
    for k in range(8):
        day = now.date() + _dt.timedelta(days=k)
        if day.weekday() in e["days"]:
            at = _due(e, day)
            if at > now:
                return at
    return None


class ClockMixin:
    def _schedule(self) -> dict:
        s = self.__dict__.get("schedule")
        if not isinstance(s, dict):
            s = self.schedule = {"on": True, "entries": []}
        return s

    def _schedule_saved(self) -> dict:
        s = self._schedule()
        return {"on": bool(s["on"]), "entries": [dict(e) for e in s["entries"]]}

    def _schedule_load(self, raw) -> None:
        entries = []
        if isinstance(raw, dict):
            for e in raw.get("entries") or []:
                try:
                    entries.append(clean_entry(e))
                except (ValueError, TypeError):
                    continue
        self.schedule = {"on": not (isinstance(raw, dict) and raw.get("on") is False), "entries": entries[:MAX_ENTRIES]}
        self.__dict__["_sched_fired"] = {}
        self.__dict__["_sched_caught_up"] = False
        self._clock_start()

    def schedule_public(self, now: _dt.datetime | None = None) -> dict:
        s = self._schedule()
        now = now or _dt.datetime.now()
        rows = []
        for e in sorted(s["entries"], key=lambda x: x["time"]):
            nxt = next_run(e, now) if s["on"] else None
            rows.append({**e, "text": describe(e), "when": when_text(e), "what": what_text(e), "next": nxt.isoformat(timespec="minutes") if nxt else None})
        upcoming = [r for r in rows if r["next"]]
        nxt = min(upcoming, key=lambda r: r["next"]) if upcoming else None
        return {"on": bool(s["on"]), "entries": rows, "next": nxt and {"id": nxt["id"], "at": nxt["next"], "text": nxt["text"], "what": nxt["what"]},
                "last": self.__dict__.get("_sched_last"), "does": DOES, "now": now.isoformat(timespec="minutes")}

    # -- the action ---------------------------------------------------------
    def _a_schedule(self, add=None, update=None, remove=None, on=None, run_now=None, **_):
        """Run by the clock.  add: an entry {time, days, do, ...};
        update: {id, ...}; remove: an id; on: the whole schedule on / off;
        run_now: an id, done at once (to try it)."""
        s = self._schedule()
        summary = "schedule"
        if add is not None:
            if len(s["entries"]) >= MAX_ENTRIES:
                raise ValueError(f"at most {MAX_ENTRIES} times")
            e = clean_entry({**dict(add), "id": ""})
            s["entries"].append(e)
            summary = "added: " + describe(e)
        if update is not None:
            want = dict(update)
            i = next((k for k, e in enumerate(s["entries"]) if e["id"] == str(want.get("id"))), None)
            if i is None:
                raise ValueError("no such time in the schedule")
            e = clean_entry({**s["entries"][i], **want})
            s["entries"][i] = e
            summary = "changed: " + describe(e)
        if remove is not None:
            before = len(s["entries"])
            s["entries"] = [e for e in s["entries"] if e["id"] != str(remove)]
            if len(s["entries"]) == before:
                raise ValueError("no such time in the schedule")
            summary = "removed a time"
        if on is not None:
            s["on"] = str(on).lower() in ("1", "true", "on", "yes")
            summary = "the schedule is " + ("on" if s["on"] else "off")
        if run_now is not None:
            e = next((x for x in s["entries"] if x["id"] == str(run_now)), None)
            if e is None:
                raise ValueError("no such time in the schedule")
            self._sched_fire(e, "now")
            summary = "done now: " + describe(e)
        elif add is not None or update is not None or on is not None:
            # someone is at the desk: a time that has passed today is not
            # caught up on (that is for a desk that starts in the evening)
            self.__dict__["_sched_caught_up"] = True
        self._clock_start()
        return {"schedule": self.schedule_public(), "summary": summary}

    # -- the clock ------------------------------------------------------------
    def _sched_fire(self, e: dict, why: str) -> None:
        do = e["do"]

        def act(name, **kw):
            r = self.act(name, **kw)
            if isinstance(r, dict) and r.get("ok") is False:
                raise ValueError(r.get("error") or f"{name} didn't work")
            return r
        try:
            if do == "cue":
                act("cue_go", playback=e["playback"], cue=e["cue"])
            elif do == "button":
                b = next((x for x in self.quick if x["id"] == e["button"] or (x.get("label") or "").lower() == e["button"].lower()), None)
                if b is None:
                    raise ValueError(f"no button {e['button']!r}")
                act("quick_press", id=b["id"], down=True)
            elif do == "autopilot_on":
                act("autopilot", state="on", playback=e["playback"], by="looks")
            elif do == "autopilot_off":
                act("autopilot", state="off")
            elif do == "master":
                act("master", level=e["level"])
            elif do == "blackout":
                act("blackout", state=1)
            elif do == "blackout_off":
                act("blackout", state=0)
            elif do == "release":
                act("playback_release_all")
                act("quick_release_all")
            ok, err = True, ""
        except Exception as exc:        # (a missing cue must not stop the rest of the night)
            ok, err = False, str(exc)[:200]
        self.__dict__["_sched_last"] = {"id": e["id"], "text": describe(e), "at": _dt.datetime.now().isoformat(timespec="minutes"),
                                        "ok": ok, "error": err, "why": why}
        self._log("schedule", ok, err or None, f"by the clock ({why}): {describe(e)}")

    def clock_tick(self, now: _dt.datetime | None = None) -> list[str]:
        """Once every few seconds (and the tests' entry): what is due runs,
        once.  The first tick after the desk starts catches up on today."""
        now = now or _dt.datetime.now()
        fired = []
        with self.lock:
            s = self._schedule()
            done = self.__dict__.setdefault("_sched_fired", {})
            if not s["on"]:
                return fired
            live = [e for e in s["entries"] if e.get("on", True) and now.weekday() in e["days"]]
            if not self.__dict__.get("_sched_caught_up"):
                self.__dict__["_sched_caught_up"] = True
                past = [e for e in live if _due(e, now.date()) <= now]
                for e in past:
                    done[e["id"]] = now.date().isoformat()
                # (only the last of each kind: the evening's look, not every step to it)
                last = {}
                for e in sorted(past, key=lambda x: x["time"]):
                    last["look" if e["do"] in ("cue", "button", "blackout", "blackout_off", "release") else e["do"].split("_")[0]] = e
                for e in sorted(last.values(), key=lambda x: x["time"]):
                    self._sched_fire(e, "catch up")
                    fired.append(e["id"])
                return fired
            for e in sorted(live, key=lambda x: x["time"]):
                at = _due(e, now.date())
                if at <= now < at + _dt.timedelta(minutes=2) and done.get(e["id"]) != now.date().isoformat():
                    done[e["id"]] = now.date().isoformat()
                    self._sched_fire(e, "on time")
                    fired.append(e["id"])
        return fired

    def _clock_start(self) -> None:
        if not self._schedule()["entries"] or self.__dict__.get("_clock_manual"):   # (the tests tick it themselves)
            return
        th = self.__dict__.get("_clock_thread")
        if th is not None and th.is_alive():
            return
        stop = self.__dict__.setdefault("_clock_stop", threading.Event())

        def loop():
            while not stop.wait(CLOCK_TICK):
                try:
                    self.clock_tick()
                except Exception as exc:       # never die silently
                    self.output["last_error"] = f"schedule: {exc}"
        th = threading.Thread(target=loop, name="schedule-clock", daemon=True)
        self.__dict__["_clock_thread"] = th
        th.start()
