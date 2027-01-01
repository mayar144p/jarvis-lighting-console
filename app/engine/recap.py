"""The night's recap: what happened while the output was live.

The morning after, the operator (or the venue) wants to know: how long the
rig was on, how many cues went, which buttons got hammered, what songs
played, and above all whether anything went wrong - a cue that wasn't
there, a light that wouldn't answer.  The action history only keeps the
last 50 lines, which is about four minutes of a busy night, so this keeps
its own small tally from the moment the output goes live until it stops.

When the output stops the night is written to data/recaps/ (the last 30
are kept) and the screen offers it.  The output's menu -> The night's recap… shows the
night still running, or the last one.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import json
import re
import time
from datetime import datetime

KEEP = 30
_KINDS = {"cue_go": "cues", "cue_back": "cues", "cue_forward": "cues",
          "quick_press": "buttons", "song_load": "songs", "blackout": "blackouts",
          "autopilot": "autopilot", "load_show": "shows"}
_MAX_ERRORS = 40
_MAX_LABELS = 200


def _label(action: str, detail: str) -> str | None:
    s = str(detail or "").strip()
    if not s:
        return None
    if action == "quick_press" and re.search(r"\b(released|stopped|let go)\b", s):
        return None                          # the release of a hold: not a press
    if action in ("cue_go", "cue_forward") and "last cue" in s:
        return None                          # GO on the last cue: nothing went
    if action in ("cue_go", "cue_forward", "cue_back"):
        s = re.sub(r"\s+at \d+%$", "", s).replace(" -> ", " ")
    return s[:60]


def _dur(seconds: float) -> str:
    m = int(seconds // 60)
    if m < 1:
        return f"{int(seconds)} s"
    h, m = divmod(m, 60)
    return f"{h} h {m} min" if h else f"{m} min"


def lines(rec: dict) -> list[str]:
    """The recap in plain sentences, for the screen and the file."""
    if not rec:
        return []
    c = rec.get("counts") or {}
    out = [f"Live {_dur(float(rec.get('seconds') or 0))}, from {rec.get('start', '')[11:16]}"
           + (f" to {rec['end'][11:16]}" if rec.get("end") else " (still live)") + "."]
    bits = [f"{c[k]} {name}" for k, name in (("cues", "cues"), ("buttons", "button presses"),
                                              ("songs", "songs"), ("blackouts", "blackouts"),
                                              ("shows", "shows opened")) if c.get(k)]
    if bits:
        out.append(", ".join(bits) + ".")
    tops = rec.get("top") or {}
    if tops.get("buttons"):
        out.append("Most used buttons: " + ", ".join(f"{n} ({k})" for n, k in tops["buttons"][:5]) + ".")
    if tops.get("cues"):
        out.append("Most played cues: " + ", ".join(f"{n} ({k})" for n, k in tops["cues"][:5]) + ".")
    if rec.get("busiest"):
        out.append(f"Busiest hour: {rec['busiest']}.")
    errs = rec.get("errors") or []
    out.append(f"{len(errs)} thing(s) didn't work - see below." if errs else "Nothing failed.")
    return out


class RecapMixin:
    """The night: a tally while live, kept when the output stops."""

    def _recap_dir(self):
        from app import config as _config
        return _config.DATA / "recaps"

    def _night_start(self) -> None:
        self.__dict__["_night"] = {
            "start": datetime.now().isoformat(timespec="seconds"), "t0": time.monotonic(),
            "show": self.__dict__.get("show_file") or "", "counts": {}, "labels": {},
            "hours": {}, "errors": [], "actions": 0}

    def _night_note(self, entry: dict) -> None:
        night = self.__dict__.get("_night")
        if night is None or not self.live:
            return
        action = entry["action"]
        if action in ("status", "timecode_ltc", "recap", "set_output", "fix_later") or action.endswith("_get"):
            return
        night["actions"] += 1
        hour = datetime.now().strftime("%H:00")
        night["hours"][hour] = night["hours"].get(hour, 0) + 1
        if not entry["ok"]:
            if len(night["errors"]) < _MAX_ERRORS:
                night["errors"].append({"at": datetime.now().strftime("%H:%M"), "action": action,
                                        "error": str(entry.get("error") or "")[:160]})
            return
        kind = _KINDS.get(action)
        if not kind:
            return
        label = _label(action, entry.get("detail"))
        if action in ("quick_press", "cue_go", "cue_forward") and label is None:
            return
        night["counts"][kind] = night["counts"].get(kind, 0) + 1
        if label and kind in ("cues", "buttons", "songs"):
            box = night["labels"].setdefault(kind, {})
            if label in box or len(box) < _MAX_LABELS:
                box[label] = box.get(label, 0) + 1

    def _night_public(self, night: dict, end: bool = False) -> dict:
        rec = {"start": night["start"], "show": night.get("show") or "",
               "seconds": round(time.monotonic() - night["t0"], 1),
               "counts": dict(night["counts"]), "errors": list(night["errors"]),
               "actions": night["actions"],
               "top": {k: sorted(v.items(), key=lambda kv: -kv[1])[:8]
                       for k, v in night["labels"].items()}}
        if night["hours"]:
            rec["hours"] = dict(night["hours"])
            rec["busiest"] = max(night["hours"].items(), key=lambda kv: kv[1])[0]
        if end:
            rec["end"] = datetime.now().isoformat(timespec="seconds")
        rec["lines"] = lines(rec)
        return rec

    def _night_end(self) -> dict | None:
        """The output stopped: keep the night (if anything happened)."""
        night = self.__dict__.pop("_night", None)
        if night is None or not night["actions"]:
            return None
        rec = self._night_public(night, end=True)
        try:
            d = self._recap_dir()
            d.mkdir(parents=True, exist_ok=True)
            name = night["start"].replace(":", "")[:15].replace("T", "-")
            (d / f"{name}.json").write_text(json.dumps(rec, indent=1), encoding="utf-8")
            for old in sorted(d.glob("*.json"))[:-KEEP]:
                old.unlink(missing_ok=True)
            rec["file"] = name
        except OSError:
            pass
        return rec

    def _a_recap(self, name=None, **_):
        """The night's recap: the one still running (while live), or the
        last one kept, or a kept one by name; and the list of kept nights."""
        d = self._recap_dir()
        kept = sorted((p.stem for p in d.glob("*.json")), reverse=True) if d.is_dir() else []
        night = self.__dict__.get("_night")
        if name:
            if str(name) not in kept:
                raise ValueError(f"no recap called {name!r}")
            rec = json.loads((d / f"{name}.json").read_text(encoding="utf-8"))
            rec["file"] = str(name)
        elif night is not None and night["actions"]:
            rec = self._night_public(night)
            rec["running"] = True
        elif kept:
            rec = json.loads((d / f"{kept[0]}.json").read_text(encoding="utf-8"))
            rec["file"] = kept[0]
        else:
            rec = None
        return {"recap": rec, "kept": kept,
                "summary": " ".join((rec or {}).get("lines") or []) or "no night recorded yet"}
