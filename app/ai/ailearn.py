"""What the AI learns about this operator - kept so it can't learn the wrong
thing quietly, and so anything it learnt can be seen and taken back.

The rules (from how other apps keep an AI's memory honest: ChatGPT's and
Seeq's reviewable memories, the "memory poisoning" guidance):

  * Every note says where it came from: YOU asked ("remember: warm white
    for speeches"), or the AI NOTICED something and suggests it.
  * What the AI only noticed waits for your OK ("Keep it?"), and a
    suggestion nobody answers is dropped after two weeks.  Only kept notes
    reach the AI.
  * A note counts in every show, or only in the one it is about ("the bar
    stays dim blue" is no rule for the wedding next week).
  * A note that says the opposite, or the same with other numbers, replaces
    the older one (so "strobes on the drops" and "no strobes" don't both
    stand).  One that is merely much alike ("warm white for speeches", "warm
    white for dinner") stays beside it: the operator is asked which counts.
  * Every part of the desk that uses an AI is told the same words (told()):
    the chat, the show designer, and the AI that runs the lights live.
  * Habits learnt from your edits to the AI's shows are worked out LIVE from
    the shows as they are now - never written down - so undoing an edit, or
    deleting the show, unlearns it.  A habit you don't want: Forget it, and
    it stays forgotten.
  * Learning can be paused (Settings -> AI): nothing new is learnt; what's
    kept still applies.
  * Your own notes are never pushed out by anything the desk learnt.

Kept in DATA/assistant_memory.json (this computer, never in a show file).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import time

from app import config

MAX_NOTES = 40
PENDING_DAYS = 14
SIMILAR = 0.5                 # word overlap at which a new note replaces an old one
_lock = threading.Lock()
# a request in these words means the operator asked for it to be remembered
ASKED = re.compile(r"\b(remember|from now on|always|never(?!\s*mind)|every time|in future|i (?:like|prefer|hate|don'?t like)|"
                   r"don'?t ever|make sure you)\b", re.I)
# an auto-learnt line from before (it's worked out live now)
OLD_AUTO = re.compile(r"^(Habit \(in |For the .+ show only: )")
# words that only turn a wish round; without them and its numbers two notes that
# are the same are about the same thing
_TURN = frozenset("no not never always only without don't dont ever avoid less more than".split())
_STOP = frozenset("a an the and or to of on in at for with me my it this that is are be do make set some all "
                  "please can you i want would like just them they".split())


def _path():
    return config.DATA / "assistant_memory.json"


def _load() -> dict:
    try:
        raw = json.loads(_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = {}
    if not isinstance(raw, dict):
        raw = {}
    out = {"notes": [], "dismissed_habits": [], "dismissed_undos": [], "paused": bool(raw.get("paused"))}
    for n in raw.get("notes") or []:
        if isinstance(n, str):                       # the first version: plain text
            if OLD_AUTO.match(n):
                continue                             # (learnt live now - see learning())
            n = {"text": n, "source": "you", "status": "kept", "at": 0}
        if not isinstance(n, dict) or not str(n.get("text") or "").strip():
            continue
        # (a note from the old file has no id: one made from its words, so
        # it's the same every time it's read - Forget finds it)
        nid = str(n.get("id") or hashlib.sha1(str(n["text"]).encode("utf-8")).hexdigest()[:8])
        out["notes"].append({"id": nid, "text": str(n["text"])[:200],
                             "source": n.get("source") if n.get("source") in ("you", "ai") else "you",
                             "status": n.get("status") if n.get("status") in ("kept", "pending") else "kept",
                             "at": float(n.get("at") or 0), "show": str(n.get("show") or "")[:80],
                             **{k: str(n[k]) for k in ("replaces", "like") if n.get(k)}})
    for k in ("dismissed_habits", "dismissed_undos"):
        out[k] = [str(x)[:300] for x in raw.get(k) or [] if x][-200:]
    # a suggestion nobody answered goes after two weeks
    cut = time.time() - PENDING_DAYS * 86400
    out["notes"] = [n for n in out["notes"] if n["status"] == "kept" or n["at"] >= cut]
    return out


def _save(d: dict) -> None:
    p = _path()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps({"version": 2, **d}, indent=1, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, p)


def _words(t: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", str(t).lower()) if len(w) > 1 and w not in _STOP}


def _alike(a: str, b: str) -> float:
    wa, wb = _words(a), _words(b)
    return len(wa & wb) / len(wa | wb) if wa and wb else 0.0


def _same_thing(a: str, b: str) -> bool:
    """The same wish, turned round or with other numbers: only one can count."""
    ca, cb = ({w for w in _words(t) - _TURN if not w.isdigit()} for t in (a, b))
    return bool(ca) and ca == cb


# -- reading -----------------------------------------------------------------
def state() -> dict:
    with _lock:
        return _load()


def kept(show: str | None = None) -> list[dict]:
    """The notes that count: in this show ("" = one with no name yet), those for
    every show first; with no show given, all there are."""
    ks = [n for n in state()["notes"] if n["status"] == "kept"]
    return ks if show is None else [n for n in ks if not n["show"]] + [n for n in ks if n["show"] and n["show"] == show]


def kept_texts(show: str | None = None) -> list[str]:
    return [n["text"] for n in kept(show)]


def told(eng) -> str:
    """The notes as every AI on the desk is told them, or nothing."""
    ks = kept(str(getattr(eng, "show_file", "") or ""))
    if not ks:
        return ""
    return ("THE OPERATOR'S STANDING WISHES (they said these, or said yes to them).  Follow every one that has to do "
            "with what you make or play, without being asked again.  Only what they ask for right now goes before one; "
            "then say in a few words that you went past it.  If two disagree, one for this show counts before one for "
            "every show, and the later one before the earlier.\n"
            + "\n".join(f"  {i + 1}. {n['text']}" + (" (for this show)" if n["show"] else "") for i, n in enumerate(ks))
            + time.strftime("\n(It is now %H:%M on %A, %d %B.)"))


def pending() -> list[dict]:
    return [n for n in state()["notes"] if n["status"] == "pending"]


def paused() -> bool:
    return state()["paused"]


# -- learning ------------------------------------------------------------------
def add(text: str, asked: bool, typed: bool = False, show: str = "", instead: str = "") -> dict:
    """A note: kept at once when the operator asked for it, else waiting for
    their OK.  `show`: it counts only there.  `instead`: the id of the note it
    takes the place of.  {ok, note, status, replaces?, like?} - or {ok: False, error}."""
    show = str(show or "")[:80]
    text = " ".join(str(text or "").split())[:200]
    if len(text) < 4:
        return {"ok": False, "error": "say what to remember"}
    with _lock:
        d = _load()
        if d["paused"] and not typed:          # (a note the operator types in still goes in)
            return {"ok": False, "error": "learning is paused (Settings -> AI) - nothing new is remembered"}
        same = next((n for n in d["notes"] if n["text"].lower() == text.lower() and n["show"] == show), None)
        if same is not None:
            if asked and same["status"] == "pending":
                same["status"] = "kept"          # (suggested before, now asked for: kept)
                same["source"] = "you"
                _save(d)
                return {"ok": True, "status": "kept", "note": text, "id": same["id"]}
            return {"ok": True, "status": "already", "note": text}
        here = [n for n in d["notes"] if n["status"] == "kept" and n["show"] == show]
        old = max(here, key=lambda n: _alike(n["text"], text), default=None)
        replaces = next((n for n in d["notes"] if instead and n["id"] == instead), None) \
            or next((n for n in here if _same_thing(n["text"], text)), None)
        like = old if replaces is None and old is not None and _alike(old["text"], text) >= SIMILAR else None
        note = {"id": os.urandom(4).hex(), "text": text, "source": "you" if asked else "ai",
                "status": "kept" if asked else "pending", "at": time.time(), "show": show}
        if like is not None:
            note["like"] = like["id"]
        if replaces is not None:
            note["replaces"] = replaces["id"]
            if asked:
                d["notes"] = [n for n in d["notes"] if n["id"] != replaces["id"]]
        d["notes"].append(note)
        _trim(d)
        _save(d)
    out = {"ok": True, "status": note["status"], "note": text, "id": note["id"]}
    if replaces is not None:
        out["replaces"] = replaces["text"]
        out["was"] = replaces                      # (to put it back: "keep both")
    if like is not None:
        out["like"] = like["text"]
    if show:
        out["show"] = show
    return out


def change(nid: str, text: str | None = None, show: str | None = None) -> dict:
    """Other words for a note, or where it counts ("" = in every show)."""
    with _lock:
        d = _load()
        n = next((x for x in d["notes"] if x["id"] == str(nid)), None)
        if n is None:
            return {"ok": False, "error": "that note is gone"}
        if text is not None:
            text = " ".join(str(text).split())[:200]
            if len(text) < 4:
                return {"ok": False, "error": "say what to remember"}
            n["text"], n["source"] = text, "you"
            n.pop("like", None)
        if show is not None:
            n["show"] = str(show)[:80]
        _save(d)
    return {"ok": True}


def settle_like(nid: str, only_new: bool) -> dict:
    """Two notes much alike: only the newer counts, or both do."""
    with _lock:
        d = _load()
        n = next((x for x in d["notes"] if x["id"] == str(nid)), None)
        if n is None:
            return {"ok": False, "error": "that note is gone"}
        old = n.pop("like", None)
        if only_new:
            d["notes"] = [x for x in d["notes"] if x["id"] != old]
        _save(d)
    return {"ok": True}


def put_back(note: dict) -> dict:
    """Undo for Forget (and for a note that was replaced)."""
    with _lock:
        d = _load()
        text = str((note or {}).get("text") or "").strip()[:200]
        if not text or any(n["id"] == note.get("id") for n in d["notes"]):
            return {"ok": False, "error": "that note is there"}
        at = note.get("at")
        n = {"id": str(note.get("id") or os.urandom(4).hex())[:16], "text": text, "source": "ai" if note.get("source") == "ai" else "you",
             "status": "pending" if note.get("status") == "pending" else "kept", "at": float(at) if isinstance(at, (int, float)) else time.time(), "show": str(note.get("show") or "")[:80]}
        d["notes"].append(n)
        d["notes"].sort(key=lambda x: x["at"])
        _trim(d)
        _save(d)
    return {"ok": True}


def follow(old: str, new: str) -> None:
    """A show has another name: its notes go with it."""
    if not old or old == new:
        return
    with _lock:
        d = _load()
        if any(n["show"] == old for n in d["notes"]):
            for n in d["notes"]:
                if n["show"] == old:
                    n["show"] = str(new)[:80]
            _save(d)


def _trim(d: dict) -> None:
    """At most MAX_NOTES of each source kept; the operator's own are never
    pushed out by the AI's suggestions."""
    for src in ("you", "ai"):
        mine = [n for n in d["notes"] if n["source"] == src and n["status"] == "kept"]
        for n in mine[:-MAX_NOTES]:
            d["notes"].remove(n)
    pend = [n for n in d["notes"] if n["status"] == "pending"]
    for n in pend[:-10]:
        d["notes"].remove(n)


def decide(nid: str, keep: bool) -> dict:
    """The operator's answer to a suggestion (or to a kept note: keep=False
    forgets it)."""
    with _lock:
        d = _load()
        n = next((x for x in d["notes"] if x["id"] == str(nid)), None)
        if n is None:
            return {"ok": False, "error": "that note is gone"}
        if keep:
            n["status"] = "kept"
            if n.get("replaces"):
                d["notes"] = [x for x in d["notes"] if x["id"] != n["replaces"]]
                n.pop("replaces", None)
        else:
            d["notes"].remove(n)
        _trim(d)
        _save(d)
    return {"ok": True}


def numbered(number, show: str = "") -> dict | None:
    """The note with this number, as the AI was told them in this show."""
    ks = kept(show)
    return ks[int(number) - 1] if str(number).isdigit() and 1 <= int(number) <= len(ks) else None


def forget_text(number: int, show: str = "") -> dict:
    """Forget the kept note with this number (1 = the first, as the AI sees them)."""
    ks = kept(show)
    if not 1 <= int(number) <= len(ks):
        return {"ok": False, "error": f"there is no note {number}"}
    return decide(ks[int(number) - 1]["id"], False)


def dismiss_habit(sig: str) -> None:
    with _lock:
        d = _load()
        if sig not in d["dismissed_habits"]:
            d["dismissed_habits"].append(str(sig)[:300])
        _save(d)


def dismissed_habits() -> set[str]:
    return set(state()["dismissed_habits"])


def dismiss_undo(rid: str) -> None:
    with _lock:
        d = _load()
        if rid not in d["dismissed_undos"]:
            d["dismissed_undos"].append(str(rid)[:40])
        _save(d)


def dismissed_undos() -> set[str]:
    return set(state()["dismissed_undos"])


def set_paused(on: bool) -> None:
    with _lock:
        d = _load()
        d["paused"] = bool(on)
        _save(d)


def forget_all() -> None:
    """Start again: every note, suggestion and dismissal gone (kept examples
    and the shows' habits are separate - they live in the examples file and
    the shows)."""
    with _lock:
        _save({"notes": [], "dismissed_habits": [], "dismissed_undos": [], "paused": paused_unlocked()})


def paused_unlocked() -> bool:
    return _load()["paused"]
