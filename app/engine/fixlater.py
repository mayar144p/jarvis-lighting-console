"""Fix later: one tap during the show, a list the day after.

Something looks wrong in the middle of the night and there is no time to
put it right.  One tap keeps what was on - the cue, the other lists and
buttons that ran with it, the song and the time - and the Checklist shows
the list the next day, with the cue one press away.

The list lives in data/fix_later.json, not in the show file: a night played
without pressing Save must not lose it, and Undo has no say in it.  Each
line belongs to the show that was open.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import json
import os
from datetime import datetime

KEEP = 200
TEXT = 200
AGAIN_S = 4.0                      # the same cue tapped again this soon: the same line


def _text(raw) -> str:
    return " ".join(str(raw or "").split())[:TEXT]


class FixLaterMixin:
    """The things to put right, kept beside the shows."""

    def _fix_path(self):
        from app import config as _config
        return _config.DATA / "fix_later.json"

    def _fixes(self) -> list[dict]:
        rows = self.__dict__.get("_fix_rows")
        if rows is None:
            try:
                raw = json.loads(self._fix_path().read_text(encoding="utf-8"))
            except (OSError, ValueError):
                raw = []
            rows = [r for r in raw if isinstance(r, dict) and str(r.get("id") or "").startswith("f")] if isinstance(raw, list) else []
            self.__dict__["_fix_rows"] = rows
        return rows

    def _fix_keep(self, rows: list[dict]) -> None:
        self.__dict__["_fix_rows"] = rows = rows[-KEEP:]
        try:
            path = self._fix_path()
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(path.name + ".tmp")
            tmp.write_text(json.dumps(rows, indent=1), encoding="utf-8")
            os.replace(tmp, path)
        except OSError:
            pass                                   # it stays in memory; the show goes on

    def _fix_follow(self, old: str, new: str) -> None:
        """A show got another name: its list goes with it."""
        if any(r.get("show") == old for r in self._fixes()):
            self._fix_keep([{**r, "show": new} if r.get("show") == old else r for r in self._fixes()])

    def _fix_cue(self, row: dict) -> int | None:
        """Where the cue of a line is now (cues are renumbered as a list is
        edited): its number if the name still fits, else the only cue called that."""
        pb = next((p for p in self.playbacks if p["n"] == row.get("playback")), None)
        if pb is None or not row.get("cue"):
            return None
        stack, n = pb["stack"], int(row["cue"])
        if 1 <= n <= len(stack) and stack[n - 1]["name"] == row.get("name"):
            return n
        same = [i for i, c in enumerate(stack, 1) if c["name"] == row.get("name")]
        return same[0] if len(same) == 1 else None

    def fix_later_public(self) -> list[dict]:
        """The open show's list, oldest first (the order it happened in)."""
        show = self.__dict__.get("show_file") or ""
        return [{**{k: r.get(k) for k in ("id", "at", "playback", "name", "list", "also", "song", "text")}, "cue": self._fix_cue(r)}
                for r in self._fixes() if (r.get("show") or "") == show]

    def _fix_now(self, playback=None) -> dict:
        """What is on: the list asked for if it runs, else the one started last."""
        on = [p for p in self.playbacks if p.get("active") and 0 <= p["index"] < len(p["stack"])]
        main = next((p for p in on if playback not in (None, "") and p["n"] == int(playback)), None) \
            or max(on, key=lambda p: (len(p["stack"]) > 1, p.get("order") or 0), default=None)
        also = [p["stack"][p["index"]]["name"] for p in on if p is not main]
        runs = {*self.quick_active, *self._several_on()}
        also += [b["label"] for b in self.quick if b["id"] in runs and b.get("label")]
        row = {"playback": None, "cue": None, "name": "", "list": "", "also": also[:6], "song": ""}
        if main is not None:
            cue = main["stack"][main["index"]]
            row.update(playback=main["n"], cue=main["index"] + 1, name=cue["name"], list=main["name"] or f"Cue list {main['n']}")
        here = self.__dict__.get("song_current")
        song = next((s for s in self._songs() if s["id"] == here), None)
        if song:
            row["song"] = song["name"]
        return row

    def _a_fix_later(self, text=None, id=None, done=None, playback=None, **_):   # noqa: A002 - the desk's word for it
        """Keep what is on now to put right later.  `text`: what is wrong.
        With `id`: say what was wrong with that line, or (`done`) take it off
        the list (done=False puts it back)."""
        rows = self._fixes()
        if id:
            if done is not None and str(done).lower() in ("0", "false", "off", "no"):
                gone = self.__dict__.get("_fix_gone") or {}
                row = gone.pop(str(id), None)
                if row is None:
                    raise ValueError("that line isn't there any more")
                self._fix_keep(sorted([*rows, row], key=lambda r: r["at"]))
                return {"id": row["id"], "list": self.fix_later_public(), "summary": "back on the list"}
            row = next((r for r in rows if r["id"] == str(id)), None)
            if row is None:
                raise ValueError("that line isn't there any more")
            if done:
                self.__dict__.setdefault("_fix_gone", {})[row["id"]] = row
                self._fix_keep([r for r in rows if r is not row])
                return {"id": row["id"], "list": self.fix_later_public(), "summary": "done: off the list"}
            self._fix_keep([{**r, "text": _text(text)} if r is row else r for r in rows])
            return {"id": row["id"], "list": self.fix_later_public(), "summary": "noted"}
        what, now = self._fix_now(playback), datetime.now()
        last = rows[-1] if rows else None
        show = self.__dict__.get("show_file") or ""
        said = f"“{what['name']}”" if what["cue"] else what["also"][0] if what["also"] else "what is on now"
        if last and text is None and (last.get("show") or "") == show and (last.get("playback"), last.get("cue")) == (what["playback"], what["cue"]) \
                and 0 <= (now - datetime.fromisoformat(last["at"])).total_seconds() < AGAIN_S:
            return {"id": last["id"], "cue": what["cue"], "playback": what["playback"], "summary": f"{said} is on the list already"}
        n = 1 + max((int(r["id"][1:]) for r in rows if r["id"][1:].isdigit()), default=0)
        n = max(n, 1 + max((int(k[1:]) for k in self.__dict__.get("_fix_gone") or {}), default=0))
        self._fix_keep([*rows, {"id": f"f{n}", "at": now.isoformat(timespec="seconds"), "show": show, **what, "text": _text(text)}])
        return {"id": f"f{n}", "cue": what["cue"], "playback": what["playback"],
                "summary": f"to fix later: {said}, {now.strftime('%H:%M')}"}
