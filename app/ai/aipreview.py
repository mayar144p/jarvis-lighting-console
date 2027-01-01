"""What an AI request does, shown honestly before the real lights get it.

While the desk sends to real lights, a request is only ever seen in the 3D:

- what goes into the programmer runs in blind (3D only), as before;
- what would reach the lights at once - the master, a blackout, GO, a
  button, an address, a colour a cue on stage takes - is HELD: it waits for
  Keep.  The list below is not guesswork: after every step the bytes for the
  lights are built again for the same moment, and a step that changed one of
  them is taken back and held.

With the output off nothing reaches a light, so everything is simply done
and seen in the 3D.  Either way:

    keep(eng, id)    the real lights get it, and what was held is done now
    throw(eng, id)   everything is as it was before: the edits, the
                     programmer, the master, the blackout, what plays

A follow-up ("warmer") joins the preview that is open: Keep keeps it all.

`Turn` is one request.  Its `at_work()` marks the AI's own calls of the desk
(Engine.act asks `_careful`), so that an operator working at the same time is
never held, folded into the AI's undo step or taken back with it.
"""
from __future__ import annotations

import contextlib
import copy
import json
import os
import threading
import time

from app.engine.undo import undo_words
from app.engine.base import _READ_ONLY, UNDO_COALESCE, UNDO_EXCLUDED, UNDO_LIMIT

# These start something that is not on the wire the same instant (a fade, a
# transport, a flash): always held while the lights are real.
STARTS = frozenset({
    "blackout", "master", "group_master", "group_flash", "speed_master", "desk_strobe", "highlight",
    "cue_go", "cue_back", "cue_forward", "playback_level", "playback_activate", "playback_release",
    "playback_release_all", "playback_mode", "follow_set",
    "quick_press", "quick_release_all", "quick_fader", "quick_rate", "quick_xy",
    "timeline_play", "timeline_pause", "timeline_stop", "timeline_seek",
    "tempo_tap", "tempo_set", "tempo_sync", "tempo_nudge", "tempo_phrase", "sound_link", "sound_tempo", "sound_trigger",
    "autopilot", "autopilot_next", "by_itself", "floor_safe", "park", "unpark", "song_load", "song_follow",
})
# stopping fog, fire and lasers never waits for anybody
AT_ONCE = frozenset({"fx_kill"})
# choosing lights, and looking: nothing to check
_HARMLESS = _READ_ONLY | {a for a in UNDO_EXCLUDED if a.startswith("select")} | {"clear_selection", "blind", "vis_source"}

_PB = ("active", "index", "level", "fade", "target", "target_mib", "order", "xfade")


# -- what plays (nothing an undo step ever held) ------------------------------
def play_now(eng) -> dict:
    """What is playing this moment, to put it back (with the lock held)."""
    d = eng.__dict__
    return {
        "master": eng.master, "blackout": bool(eng.blackout), "speed": (eng.speed_master, d.get("tempo_follow")),
        "strobe": copy.deepcopy(d.get("desk_strobe")), "highlight": copy.deepcopy(d.get("highlight")),
        "fx": {f["id"]: f for f in eng.fx if not f.get("cue_pb")},
        "quick": {k: dict(r) for k, r in eng.quick_active.items()},
        "pbs": {pb["n"]: {k: pb.get(k) for k in _PB} for pb in eng.playbacks},
        "tl": (bool(eng.tl["playing"]), None if eng.tl["playing"] else round(float(eng.tl["pos"]), 3)),
    }


def _pb_key(row: dict) -> tuple:
    return bool(row.get("active")), row.get("index", -1), row.get("level", 100)


def play_changed(a: dict, b: dict) -> bool:
    return any(a[k] != b[k] for k in ("master", "blackout", "speed", "strobe", "highlight", "tl")) \
        or set(a["fx"]) != set(b["fx"]) or set(a["quick"]) != set(b["quick"]) \
        or any(_pb_key(r) != _pb_key(b["pbs"].get(n) or {}) for n, r in a["pbs"].items())


def play_back(eng, before: dict, after: dict) -> None:
    """Take back what was played between two moments; what somebody has
    changed again since stays as they left it (with the lock held)."""
    now = play_now(eng)
    for key, attr in (("master", "master"), ("blackout", "blackout"), ("strobe", "desk_strobe"), ("highlight", "highlight")):
        if before[key] != after[key] and now[key] == after[key]:
            setattr(eng, attr, copy.deepcopy(before[key]))
    if before["speed"] != after["speed"] and now["speed"] == after["speed"]:
        eng.speed_master, eng.tempo_follow = before["speed"][0], bool(before["speed"][1])
    # buttons and effects: the ones it started stop, the ones it stopped run on
    for k in set(after["quick"]) - set(before["quick"]):
        run = eng.quick_active.pop(k, None)
        if run is not None:
            eng._quick_stop_fx(run)
    for k in set(before["quick"]) - set(after["quick"]):
        run = before["quick"][k]
        if k not in eng.quick_active and not run.get("fx_layer"):        # (nothing that fires comes back by itself)
            eng.quick_active[k] = run
    new, gone = set(after["fx"]) - set(before["fx"]), set(before["fx"]) - set(after["fx"])
    if new or gone:
        have = {f["id"] for f in eng.fx}
        eng.fx = [f for f in eng.fx if f["id"] not in new or f.get("cue_pb")] + \
            [before["fx"][i] for i in sorted(gone) if i not in have]
    moved = False
    for pb in eng.playbacks:
        a, b = before["pbs"].get(pb["n"]), after["pbs"].get(pb["n"])
        if a is None or b is None or _pb_key(a) == _pb_key(b) or _pb_key(pb) != _pb_key(b):
            continue
        if a.get("index", -1) < len(pb.get("stack") or []):
            pb.update(copy.deepcopy(a))
            moved = True
    if moved:
        eng._resync_cue_fx()
    if before["tl"] != after["tl"] and now["tl"] == after["tl"]:
        if after["tl"][0]:
            eng._a_timeline_pause()
            if before["tl"][1] is not None:
                eng.tl["pos"] = before["tl"][1]
        elif before["tl"][0]:
            eng._a_timeline_play()
        elif before["tl"][1] is not None:
            eng.tl["pos"] = before["tl"][1]


# -- in words ------------------------------------------------------------------
def _list_name(eng, n) -> str:
    pb = next((p for p in eng.playbacks if p["n"] == int(n or 1)), None)
    return (pb or {}).get("name") or f"cue list {n or 1}"


def say(eng, action: str, p: dict, summary: str = "") -> str:
    """A held step in the operator's words."""
    off = str(p.get("state", 1)).lower() in ("0", "off", "false", "no", "none")
    try:
        if action == "blackout":
            return "Release the blackout" if off else "Blackout"
        if action == "master":
            return f"Master to {int(float(p.get('level') or 0))}%"
        if action == "speed_master":
            v = p["pct"] if p.get("pct") is not None else float(p.get("value") or p.get("level") or 1) * 100
            return f"Effects at {int(float(v))}% speed"
        if action == "group_master":
            g: dict = next((g for g in eng.groups if str(g.get("n")) == str(p.get("group"))), {})
            return f"{g.get('name') or 'Group'} to {int(float(p.get('level') or 0))}%"
        if action in ("cue_go", "cue_back", "cue_forward"):
            what = {"cue_go": f"GO to cue {p['cue']}" if p.get("cue") else "GO", "cue_back": "Back one cue", "cue_forward": "Next cue"}[action]
            return f"{what} on {_list_name(eng, p.get('playback'))}"
        if action == "playback_level":
            return f"{_list_name(eng, p.get('playback'))} to {int(float(p.get('level') or 0))}%"
        if action == "playback_release":
            return f"Release {_list_name(eng, p.get('playback'))}"
        if action == "quick_press":
            b: dict = next((b for b in eng.quick if str(b.get("id")) == str(p.get("id"))
                      or (not p.get("id") and str(b.get("page")) == str(p.get("page")) and str(b.get("slot")) == str(p.get("slot")))), {})
            return f"Press “{b.get('label') or b.get('kind') or 'the button'}”"
        if action == "tempo_set":
            return f"Tempo {float(p.get('bpm') or 120):g}"
    except (TypeError, ValueError, KeyError):
        pass
    names = {"playback_release_all": "Release every cue list", "quick_release_all": "Release every button", "quick_fader": "Move a fader",
             "timeline_play": "Play the timeline", "timeline_pause": "Pause the timeline", "timeline_stop": "Stop the timeline",
             "timeline_seek": "Jump on the timeline", "autopilot": "Autopilot off" if off else "Start the autopilot",
             "highlight": "Highlight the lights", "park": "Park the lights", "unpark": "Unpark the lights",
             "desk_strobe": "Strobe the rig", "floor_safe": "Beams off the floor"}
    text = names.get(action) or summary or undo_words(action)
    return text[:1].upper() + text[1:]


# -- several steps as one -------------------------------------------------------
def same_state(a: dict, b: dict) -> bool:
    """Is the show as it was (the selection aside - choosing lights is not an edit)?"""
    return all(json.dumps(a.get(k), sort_keys=True, default=str) == json.dumps(b.get(k), sort_keys=True, default=str)
               for k in (set(a) | set(b)) - {"selected"})


def one_step(eng, top, before: dict, label: str | None) -> None:
    """Every undo step since `top` becomes one with this label (or none, if
    nothing changed): a plot brought in, a move of the AI running the lights."""
    with eng.lock:
        k = next((i for i in range(len(eng._undo) - 1, -1, -1) if eng._undo[i] is top), -1) if top else -1
        if len(eng._undo) == k + 1 and (not label or same_state(eng._undo_state(), before)):
            return
        del eng._undo[k + 1:]
        if label:
            eng._undo.append({"action": "assistant", "label": label, "state": before, "at": eng._clock()})
            del eng._undo[:-UNDO_LIMIT]
            eng._undo_label = label


# -- one request ----------------------------------------------------------------
class Turn:
    """One AI request's hands on the desk."""

    def __init__(self, eng, preview: bool = True):
        self.eng, self.preview = eng, bool(preview)
        self.id = os.urandom(6).hex()
        self.inside = False
        self.held: list[dict] = []
        self.entry: dict | None = None            # its undo step, once there is one
        self.blind = False                        # it switched blind on
        self.closed = False
        self.sure: set[str] = set()               # starts nothing just now, the caller has looked
        with eng.lock:
            self.play = play_now(eng)
            self.before: dict | None = None       # the show before its first step
            self.top: dict | None = None          # ...and the undo step on top then
            self.real = not eng.dry_run

    # Engine.act comes here first, for the AI's own thread only
    @contextlib.contextmanager
    def at_work(self):
        eng, me = self.eng, threading.get_ident()
        with eng.lock:
            table = eng.__dict__.get("_careful")
            if table is None:
                table = eng.__dict__["_careful"] = {}
            was = table.get(me)
            table[me] = self
        try:
            yield self
        finally:
            with eng.lock:
                if was is None:
                    table.pop(me, None)
                else:
                    table[me] = was

    def _remember(self) -> None:
        """The show before its first step, and the undo step on top then."""
        self.before, self.top = self.eng._undo_state(), self.eng._undo[-1] if self.eng._undo else None

    def start(self) -> None:
        """Before its first change: 3D only, unless the operator is in blind already."""
        with self.eng.lock:
            if self.before is None:
                self._remember()
            if self.preview and not self.eng.blind_public()["on"]:
                self.eng.act("blind", state=True)
                self.blind = True

    def _hold(self, action: str, params: dict, summary: str = "") -> dict:
        eng = self.eng
        label = say(eng, action, params, summary)
        sel = list(eng.selected)
        if action in ("blackout", "master", "speed_master", "tempo_set"):       # (the last one counts)
            self.held = [x for x in self.held if x["action"] != action]
        self.held.append({"action": action, "params": params, "label": label[:120], "sel": sel})
        return {"ok": True, "held": True, "action": action,
                "summary": f"{label}: waits for Keep (it would reach the real lights at once)"}

    def act(self, action: str, params: dict) -> dict:
        eng = self.eng
        self.inside = True
        try:
            if action in _HARMLESS:
                return eng.act(action, **params)
            with eng.lock:
                if self.before is None:
                    self._remember()
                real = not eng.dry_run
                self.real = self.real or real
                careful = self.preview and real and action not in AT_ONCE
                if careful and action in STARTS and action not in self.sure:
                    return self._hold(action, params)
                top = eng._undo[-1] if eng._undo else None
                kept = top["action"] if top else None
                if top is not None and action in UNDO_COALESCE and not top.get("ai"):
                    top["action"] = ""              # (its first step is its own, not the operator's last drag)
                now = time.monotonic()
                try:
                    if careful:
                        spans = [(h["universe"], int(h["address"]) - 1, len(h.get("map") or [])) for h in eng.patch
                                 if h.get("universe") is not None and h.get("address")]
                        was, play = _wire(eng, now, spans), play_now(eng)
                        state = eng._undo_state() if eng._batching else None
                    r = eng.act(action, **params)
                finally:
                    if top is not None:
                        top["action"] = kept
                added = []
                for e in reversed(eng._undo):
                    if e is top:
                        break
                    added.append(e)
                if careful and r.get("ok") and _wire(eng, now, spans) != was:
                    # it changed what the real lights get: taken back, and held
                    first = added[-1]["state"] if added else state
                    if first is not None:
                        eng._restore_state(first)
                    del eng._undo[len(eng._undo) - len(added):]
                    play_back(eng, play, play_now(eng))
                    eng.act_rev += 1
                    return self._hold(action, params, str(r.get("summary") or ""))
                for e in added:
                    e["ai"] = self.id
                return r
        finally:
            self.inside = False

    # -- the end of it
    def close(self, label: str, changed: bool) -> dict | None:
        """Its undo steps become one, and what it did joins the open preview:
        {id, held, real} for the screen, or None (nothing to keep)."""
        eng = self.eng
        if self.closed:
            return None
        self.closed = True
        with eng.lock:
            after = play_now(eng)
            played = play_changed(self.play, after)
            mine = [i for i, e in enumerate(eng._undo) if e.get("ai") == self.id]
            if mine:
                entry = eng._undo[mine[0]]
                entry.update(action="assistant", label=label, at=eng._clock())
                if self.before is not None and (eng._undo[mine[0] - 1] if mine[0] else None) is self.top:
                    entry["state"] = self.before          # (what it "played" before its first edit goes back too)
                for i in reversed(mine[1:]):
                    del eng._undo[i]
            elif changed and (played or (self.before is not None and not same_state(eng._undo_state(), self.before))):
                # (what it did was "played", not edited: a cue list's follow, Locate - still one Undo)
                entry = {"action": "assistant", "label": label, "state": self.before or eng._undo_state(), "at": eng._clock(), "ai": self.id}
                eng._undo.append(entry)
                del eng._undo[:-UNDO_LIMIT]
            else:
                entry = None
            if entry is not None:
                if played:
                    entry["play"] = (self.play, after)
                self.entry = entry
                eng._undo_label = eng._undo[-1].get("label") or eng._undo[-1]["action"]
            self.after = after
            rec = eng.__dict__.get("_ai_preview")
            if not self.preview:
                return None
            if entry is None and not self.held:
                if self.blind and rec is None:
                    self.eng.act("blind", state=False)
                return None
            if rec is None:
                rec = eng.__dict__["_ai_preview"] = {"blind": False, "turns": []}
            rec["blind"] = rec["blind"] or self.blind
            rec["turns"].append(self)
            eng.act_rev += 1
            return {"id": self.id, "real": self.real, "held": [x["label"] for x in self.held],
                    "joined": len(rec["turns"]) - 1}


def _wire(eng, now: float, spans: list) -> list:
    """The bytes the patched lights get at one moment."""
    frames = eng.build_frames(now=now)
    empty = b""
    return [bytes(frames.get(u, empty)[a:a + n]) for u, a, n in spans]


# -- the operator's answer ----------------------------------------------------------
GONE = "That preview is over: it was kept or thrown away already, or another show was opened."


def _find(eng, pid: str) -> tuple[dict, list]:
    rec = eng.__dict__.get("_ai_preview")
    turns = rec["turns"] if rec else []
    if not any(t.id == pid for t in turns):
        raise ValueError(GONE)
    if any(t.entry is not None and not any(e is t.entry for e in eng._undo) for t in turns[:1]) and \
            not any(t.entry is not None and any(e is t.entry for e in eng._undo) for t in turns):
        eng.__dict__["_ai_preview"] = None         # (undone by hand, or another show)
        raise ValueError(GONE)
    return rec, turns


def public(eng) -> dict | None:
    """The preview that is open now (for every screen)."""
    rec = eng.__dict__.get("_ai_preview")
    if not rec:
        return None
    return {"id": rec["turns"][-1].id, "ids": [t.id for t in rec["turns"]], "held": [x["label"] for t in rec["turns"] for x in t.held]}


def forget(eng) -> None:
    """Another show was opened: there is nothing left to keep or throw away."""
    rec = eng.__dict__.get("_ai_preview")
    if rec:
        from app.ai import aichats
        for t in rec["turns"]:
            aichats.settle(t.id, "over")
    eng.__dict__["_ai_preview"] = None


def keep(eng, pid: str) -> dict:
    """The real lights get it; what was held is done now, as one undo step."""
    with eng.lock:
        try:
            rec, turns = _find(eng, pid)
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        eng.__dict__["_ai_preview"] = None
        if rec["blind"] and eng.blind_public()["on"]:
            eng.act("blind", state=False, keep=True)
        held = [x for t in turns for x in t.held]
        if not held:
            return {"ok": True, "ran": [], "failed": [], "summary": "Kept."}
        last = turns[-1]
        play, top, sel = play_now(eng), eng._undo[-1] if eng._undo else None, list(eng.selected)
        state = eng._undo_state()
        ran: list[str] = []
        failed: list[str] = []
        for x in held:
            eng.selected = [n for n in x["sel"] if any(h["head_no"] == n for h in eng.patch)]
            r = eng.act(x["action"], **x["params"])
            (ran if r.get("ok") else failed).append(x["label"] if r.get("ok") else f"{x['label']}: {r.get('error')}")
        eng.selected = sel
        # part of the AI's own step when nothing came after it, else a step of its own
        k = next((i for i in range(len(eng._undo) - 1, -1, -1) if eng._undo[i] is top), -1) if top else -1
        del eng._undo[k + 1:]
        entry = last.entry if last.entry is not None and last.entry is top else None
        if entry is None:
            entry = {"action": "assistant", "label": "AI: " + (ran or failed)[0][:40], "state": state, "at": eng._clock(), "ai": last.id}
            eng._undo.append(entry)
            del eng._undo[:-UNDO_LIMIT]
        entry["play"] = (entry["play"][0] if entry.get("play") else play, play_now(eng))
        eng._undo_label = entry.get("label") or ""
        eng.act_rev += 1
        return {"ok": True, "ran": ran, "failed": failed,
                "summary": "Kept" + (": " + ", ".join(ran) if ran else "") + "." + (" Not done: " + "; ".join(failed) if failed else "")}


def take_back(eng, tid: str) -> dict:
    """What a request did, undone after it was kept or done at once: only
    while it is the last thing done - else it says what came after it."""
    with eng.lock:
        i = next((i for i in range(len(eng._undo) - 1, -1, -1) if eng._undo[i].get("ai") == tid), None)
        if i is None:
            return {"ok": False, "error": "that was undone already, or it is too long ago"}
        later = [undo_words(e.get("label") or e["action"]) for e in eng._undo[i + 1:]]
        if later:
            return {"ok": False, "later": later}
        return eng.act("undo")


def throw(eng, pid: str, last: bool = False, anyway: bool = False) -> dict:
    """Everything as it was before the preview (or before its last request).
    What the operator did after it would go too: said first, unless `anyway`."""
    with eng.lock:
        try:
            rec, turns = _find(eng, pid)
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        out = turns[-1:] if last and len(turns) > 1 else list(turns)
        entries = [t.entry for t in out if t.entry is not None]
        at = [i for i, e in enumerate(eng._undo) if any(e is x for x in entries)]
        if at:
            later = [e for e in eng._undo[min(at) + 1:] if not any(e is t.entry for t in turns)]
            if later and not anyway:
                return {"ok": False, "later": [undo_words(e.get("label") or e["action"]) for e in later]}
        everything = len(out) == len(turns)
        if everything and rec["blind"] and eng.blind_public()["on"]:
            eng.act("blind", state=False)
        if at:
            first = eng._undo[min(at)]
            eng._redo.clear()
            eng._redo.append({"action": "assistant", "label": first.get("label") or "AI", "state": eng._undo_state(), "at": eng._clock()})
            eng._redo_label = first.get("label") or "AI"
            eng._restore_state(first["state"])
            del eng._undo[min(at):]
            eng._undo_label = (eng._undo[-1].get("label") or eng._undo[-1]["action"]) if eng._undo else ""
        for t in reversed(out):
            play_back(eng, t.play, t.after)
        if everything:
            eng.__dict__["_ai_preview"] = None
        else:
            del rec["turns"][len(turns) - len(out):]
        eng.act_rev += 1
        eng._autosave()
        return {"ok": True, "all": everything, "turns": [t.id for t in out],
                "summary": "Thrown away: everything is as it was before." if everything
                else "The last change is thrown away. What came before it is still in the preview."}
