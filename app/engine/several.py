"""Several things in a row: what a button (kind "several") or a cue does
one after the other - press a button, GO a cue list, put on a look, wait
two seconds, type a command line.

One list of steps for both: a cue's `actions` and a button's `steps` are
the same [{"action", "args"}].  What stands before the first wait happens
at once and is one Undo; what stands after a wait is kept in
`several_runs` and played by the frame loop when its time comes.  A second
press while it waits stops it.

Macros of older shows (named command lines) come in as such buttons.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import time

from app.engine.base import UNDO_LIMIT, _fclamp

# what a step may do (nothing that edits the show), and its words
STEPS = {
    "quick_press": "press a button", "cue_go": "GO a cue list",
    "playback_release": "release a cue list", "include_preset": "put on a look",
    "master": "set the master", "tempo_set": "set the tempo", "wait": "wait",
    "quick_release_all": "turn off every button",
    "timeline_play": "play the timeline", "timeline_pause": "pause the timeline",
    "timeline_seek": "move the timeline", "step_fx_run": "run a step effect",
    "autopilot": "autopilot on / off", "osc_send": "send OSC (QLab, Resolume...)",
    "command": "type a command",
}
MAX_STEPS = 24
MAX_WAIT_S = 600.0
# steps that go into the programmer: undone together, as one step back
_EDITS = {"command", "include_preset"}


class SeveralMixin:
    # -- the list ----------------------------------------------------------
    @staticmethod
    def _clean_steps_row(steps, who: str = "a button") -> list[dict]:
        if not isinstance(steps, list):
            raise ValueError("steps are a list of {action, args}")
        out = []
        for a in steps[:MAX_STEPS]:
            if not isinstance(a, dict):
                continue
            name = str(a.get("action") or "")
            if name not in STEPS:
                raise ValueError(f"{who} can't {name!r}: it can " + ", ".join(sorted(STEPS)))
            args = a.get("args") if isinstance(a.get("args"), dict) else {}
            args = {str(k): v for k, v in args.items() if isinstance(v, (int, float, str, bool)) or v is None}
            if name == "wait":
                args = {"s": round(_fclamp(args.get("s", 1), 0.1, MAX_WAIT_S), 2)}
            if name == "command":
                args = {"text": str(args.get("text") or "").strip()[:200]}
                if not args["text"]:
                    continue
            out.append({"action": name, "args": args})
        return out

    def _steps_missing(self, steps: list[dict]) -> str:
        """What a step needs and the show doesn't have, in words ("" = all there)."""
        for i, s in enumerate(steps, 1):
            a, args = s["action"], s["args"]
            if a == "quick_press" and not any(b["id"] == args.get("id") for b in self.quick):
                return f"step {i}: that button is gone - pick another"
            if a == "include_preset" and not self._by_number_or_name(self.presets, args.get("preset")):
                return f"step {i}: that look is gone - pick another"
            if a == "cue_go":
                pb = self._playback(args.get("playback") or 1)
                if not pb["stack"]:
                    return f"step {i}: cue list {pb['n']} has no cues yet"
            if a == "command":
                try:
                    self._a_run_command(text=args["text"], dry=True)
                except ValueError as exc:
                    return f"step {i}: {exc}"
        return ""

    # -- playing it --------------------------------------------------------
    def _step_do(self, step: dict) -> None:
        name, args = step["action"], step["args"]
        if name == "command":
            self._a_run_command(text=args["text"])
        elif name == "cue_go":
            self._a_cue_go(**{k: v for k, v in args.items() if v not in (None, "")})
        else:
            getattr(self, "_a_" + name)(**args)

    def _several_go(self, key: str, label: str, steps: list[dict], at: float | None = None) -> list[str]:
        """Play steps up to the next wait and keep the rest for later;
        what didn't work, in words."""
        runs = self.__dict__.setdefault("several_runs", {})
        runs.pop(key, None)
        depth = self.__dict__.get("_cue_act_depth", 0)
        if depth >= 3:
            return [f"{label}: stopped (it starts itself again)"]
        now = time.monotonic() if at is None else at
        cut = next((i for i, s in enumerate(steps) if s["action"] == "wait"), len(steps))
        head, rest = steps[:cut], steps[cut:]
        before = self._undo_state() if any(s["action"] in _EDITS for s in head) else None
        top = self._undo[-1] if self._undo else None
        errors = []
        self._cue_act_depth = depth + 1
        try:
            for s in head:
                try:
                    self._step_do(s)
                except (ValueError, TypeError, KeyError) as exc:
                    errors.append(f"{STEPS[s['action']]}: {exc}")
        finally:
            self._cue_act_depth = depth
        if before is not None:
            # the lines' own undo steps become one (found by identity: with
            # a full stack every push drops the oldest, so its length says nothing)
            k = next((i for i in range(len(self._undo) - 1, -1, -1) if self._undo[i] is top), -1) if top else -1
            edited = len(self._undo) > k + 1 or any(s["action"] == "include_preset" for s in head)
            del self._undo[k + 1:]
            if edited:
                self._undo.append({"action": "quick_press", "label": label, "state": before, "at": self._clock()})
                del self._undo[:-UNDO_LIMIT]
        if len(rest) > 1:
            runs[key] = {"at": now + float(rest[0]["args"]["s"]), "steps": rest[1:], "label": label}
        return errors

    def _several_tick(self, now: float | None = None) -> None:
        runs = self.__dict__.get("several_runs")
        if not runs:
            return
        now = time.monotonic() if now is None else now
        for key, r in list(runs.items()):
            if now < r["at"] or runs.get(key) is not r:
                continue
            if not key.startswith("cue:") and not any(b["id"] == key for b in self.quick):
                runs.pop(key, None)                     # its button was deleted
                continue
            for err in self._several_go(key, r["label"], r["steps"], r["at"]):
                self._log("quick_press", False, None, f"{r['label']}: {err}")

    def _several_press(self, btn: dict) -> dict:
        key = btn["id"]
        runs = self.__dict__.setdefault("several_runs", {})
        if key in runs:
            runs.pop(key)
            return {"id": key, "active": False, "summary": f"{btn['label']} stopped"}
        missing = self._steps_missing(btn["steps"])
        if missing:
            raise ValueError(f"{btn['label']}: {missing}")
        errors = self._several_go(key, btn["label"], btn["steps"])
        if errors:
            runs.pop(key, None)
            raise ValueError(f"{btn['label']}: " + "; ".join(errors))
        on = key in runs
        return {"id": key, "active": on, "summary": f"{btn['label']}" + (" started" if on else "")}

    def _several_on(self) -> list[str]:
        """The buttons whose steps are still going."""
        return [k for k in (self.__dict__.get("several_runs") or {}) if not k.startswith("cue:")]

    # -- the macros of older shows -----------------------------------------
    @staticmethod
    def _macro_line_v2(line: str) -> str:
        """A line written when `at` meant aim (syntax 1) in today's words:
        `1-4 at 90` -> `1-4 aim 90`, `3 at 50` (was cue 3) -> `cue 3 at 50`.
        `at` is a level now, as on other consoles."""
        toks = line.split()
        if len(toks) >= 2 and toks[0].isdigit() and toks[1].lower() == "at":
            return "cue " + line
        return " ".join("aim" if t.lower() == "at" and not (k >= 2 and toks[k - 2].lower() == "cue") else t
                        for k, t in enumerate(toks))

    def _macros_as_buttons(self, payload: dict) -> dict:
        """A show with macros, read in: each one is a button that does its
        lines in a row - the button that ran it, or a new one on a page
        called Macros - and a cue that ran it presses that button."""
        macros = {}
        for i, m in enumerate(payload.get("macros") or []):
            lines = m.get("lines") if isinstance(m, dict) else None
            if not isinstance(lines, list):
                continue
            lines = [str(x).strip() for x in lines if str(x).strip()]
            if m.get("syntax") != 2:
                lines = [self._macro_line_v2(x) for x in lines]
            if lines:
                macros[str(m.get("id") or f"m{i + 1}")] = {
                    "name": str(m.get("name") or "").strip() or f"Macro {i + 1}",
                    "steps": [{"action": "command", "args": {"text": x}} for x in lines[:MAX_STEPS]]}
        if not macros and not any(isinstance(b, dict) and b.get("kind") == "macro" for b in payload.get("quick") or []):
            return payload
        at, quick = {}, []
        for b in payload.get("quick") or []:
            mid = str(b.get("macro") or "") if isinstance(b, dict) and b.get("kind") == "macro" else None
            b = _as_several(b, macros)
            if b is None:
                continue
            if mid:
                at.setdefault(mid, f"q{int(b.get('page') or 1)}-{int(b.get('slot') or 1)}")
            quick.append(b)
        left = [k for k in macros if k not in at]
        names = dict(payload.get("quick_names") or {}) if isinstance(payload.get("quick_names"), dict) else {}
        if left:
            page = max([int(b.get("page") or 1) for b in quick if isinstance(b, dict)] + [int(p) for p in names if str(p).isdigit()] + [0]) + 1
            page = min(page, self.QUICK_PAGES)
            used = {int(b.get("slot") or 0) for b in quick if isinstance(b, dict) and int(b.get("page") or 1) == page}
            if not used:
                names[str(page)] = "Macros"
            slots = (n for n in range(1, self.QUICK_SLOTS + 1) if n not in used)
            for k, slot in zip(left, slots):
                quick.append({"page": page, "slot": slot, "kind": "several", "label": macros[k]["name"][:24], "steps": macros[k]["steps"]})
                at[k] = f"q{page}-{slot}"
        by_name = {macros[k]["name"].lower(): v for k, v in at.items()}
        pbs = []
        for pb in payload.get("playbacks") or []:
            if isinstance(pb, dict) and isinstance(pb.get("stack"), list):
                pb = {**pb, "stack": [_cue_presses(c, at, by_name) for c in pb["stack"]]}
            pbs.append(pb)
        out = {**payload, "quick": quick, "quick_names": names}
        prof = payload.get("quick_profiles")            # the other sets of buttons
        if isinstance(prof, dict) and isinstance(prof.get("sets"), dict):
            out["quick_profiles"] = {**prof, "sets": {
                k: {**v, "quick": [x for x in (_as_several(b, macros) for b in v.get("quick") or []) if x is not None]}
                if isinstance(v, dict) else v for k, v in prof["sets"].items()}}
        out.pop("macros", None)
        if "playbacks" in payload:
            out["playbacks"] = pbs
        return out


def _as_several(b, macros: dict):
    """A macro's button as one that does its lines in a row (None: its macro is gone)."""
    if not isinstance(b, dict) or b.get("kind") != "macro":
        return b
    m = macros.get(str(b.get("macro") or ""))
    return {**{k: v for k, v in b.items() if k != "macro"}, "kind": "several", "steps": m["steps"]} if m else None


def _cue_presses(cue, at: dict, by_name: dict):
    acts = cue.get("actions") if isinstance(cue, dict) else None
    if not isinstance(acts, list) or not any(isinstance(a, dict) and a.get("action") == "macro_run" for a in acts):
        return cue
    out = []
    for a in acts:
        if isinstance(a, dict) and a.get("action") == "macro_run":
            want = str((a.get("args") or {}).get("id") or "")
            bid = at.get(want) or by_name.get(want.lower())
            if not bid:
                continue
            a = {"action": "quick_press", "args": {"id": bid}}
        out.append(a)
    return {**cue, "actions": out}
