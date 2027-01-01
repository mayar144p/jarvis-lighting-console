"""The Copilot's conversations, kept on this computer.

One file per chat in DATA/ai_chats: what was asked, what the AI answered and
did, and what became of it (kept, thrown away, taken back).  A chat belongs
to the show it was had in, so opening a show brings its chats back, after a
restart too.

    {"id", "title", "show", "made", "at",
     "job": {"title", "steps": [{"text", "state": todo|now|done|skipped, "note", "turn"}],
             "state": plan|going|done, "colours"} or None,
     "items": [...]}

An item is what the screen draws, the same live and a month later:

    {"id", "k": "you", "text", "photo"?}
    {"id", "k": "ai", "text", "steps", "question", "options", "plan", "confirm", "sources",
     "pv": {"id", "real", "held", "state": open|kept|thrown|undone|over|live}, "versions",
     "draft", "open", "guide_card", "learned", "example", "back", ...}
    {"id", "k": "from" | "on", "chat", "title"}      a job that got a chat of its own

A job is what the chat is about: it stays on top of the screen and in the
AI's instructions until its steps are done, whatever is asked in between.

The talk out loud and the DJ's requests are conversations too, but not kept
(PRIVATE).  Nothing here is ever in a show file.
"""
from __future__ import annotations

import copy
import hashlib
import json
import os
import re
import threading
import time

from app import config

PRIVATE = frozenset({"", "voice", "dj-requests"})
MAX_CHATS = 200
MAX_ITEMS = 160                 # of one chat (older ones go)
MAX_DESIGNS = 2                 # answers that keep their versions whole
_lock = threading.RLock()
_open: dict[str, dict] = {}     # read once, then written through
_binned: dict[str, dict] = {}   # deleted since the desk started (Undo)
_rev = 0


def rev() -> int:
    """Changes with every change: another screen knows to read again."""
    return _rev


def _dir():
    return config.DATA / "ai_chats"


def key(cid) -> str:
    """A chat's name as a file name."""
    cid = str(cid or "")[:64]
    return cid if re.fullmatch(r"[A-Za-z0-9_-]*", cid) else "c" + hashlib.sha256(cid.encode()).hexdigest()[:20]


def new_id() -> str:
    return "c" + os.urandom(8).hex()


def _key_of(cid: str) -> str:
    return f"{_dir()}|{key(cid)}"           # (a test's data folder is another desk's)


def _load(cid: str) -> dict | None:
    k = _key_of(cid)
    if k in _open:
        return _open[k]
    if key(cid) in PRIVATE:
        return None
    try:
        d = json.loads((_dir() / f"{key(cid)}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(d, dict) or not isinstance(d.get("items"), list):
        return None
    d["id"] = key(cid)
    d["items"] = [x for x in d["items"] if isinstance(x, dict) and x.get("id") and x.get("k")]
    for name in ("title", "show"):
        d[name] = str(d.get(name) or "")
    for name in ("made", "at"):
        d[name] = float(d[name]) if isinstance(d.get(name), (int, float)) else 0.0
    j = d.get("job")
    d["job"] = j if isinstance(j, dict) and isinstance(j.get("steps"), list) else None
    _open[k] = d
    return d


def _save(d: dict) -> None:
    global _rev
    _rev += 1
    if d["id"] in PRIVATE:
        return
    p = _dir() / f"{d['id']}.json"
    tmp = p.with_suffix(".tmp")
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_text(json.dumps(d, ensure_ascii=False, default=str), encoding="utf-8")
        os.replace(tmp, p)
    except OSError:
        pass                                 # (a full disk must not end the answer)


def get(cid: str, show: str = "") -> dict:
    """The chat, started if there is none yet (nothing is written before
    something is said in it)."""
    with _lock:
        d = _load(cid)
        if d is None:
            d = _open[_key_of(cid)] = {"id": key(cid), "title": "", "show": str(show or ""), "made": time.time(), "at": time.time(),
                                       "job": None, "items": []}
        return d


def _title(text: str) -> str:
    t = re.sub(r"\s+", " ", str(text or "")).strip(" .!")
    t = re.sub(r"^(please|can you|could you|hey|ok|okay|so)[, ]+", "", t, flags=re.I)
    if len(t) > 46:
        t = t[:46].rsplit(" ", 1)[0] + "…"
    return t[:1].upper() + t[1:]


def add(cid: str, item: dict, show: str = "") -> dict:
    """One more thing said.  The item comes back with its id."""
    with _lock:
        d = get(cid, show)
        if not d["items"]:
            d["made"] = time.time()
        d["show"] = str(show or "")            # (a chat belongs to the show it was last used in)
        item = {"id": os.urandom(5).hex(), "at": time.time(), **item}
        d["items"].append(item)
        d["at"] = item["at"]
        if item["k"] == "you" and not d["title"]:
            d["title"] = _title(str(item.get("text") or ""))
        del d["items"][:-MAX_ITEMS]
        whole = [x for x in d["items"] if (x.get("versions") or {}).get("list")]
        for x in whole[:-MAX_DESIGNS]:
            x["versions"] = {**x["versions"], "list": [], "old": True}
        _save(d)
        if len(d["items"]) == 1:
            _tidy()
        return item


def change(cid: str, item_id: str, **fields) -> dict | None:
    with _lock:
        d = _load(cid)
        x = next((x for x in (d or {}).get("items") or [] if x["id"] == item_id), None)
        if d is None or x is None:
            return None
        x.update(fields)
        _save(d)
        return x


def item(cid: str, item_id: str) -> dict | None:
    with _lock:
        d = _load(cid)
        return next((x for x in (d or {}).get("items") or [] if x["id"] == item_id), None)


def _tidy() -> None:
    """The oldest go when there are too many."""
    try:
        files = sorted(_dir().glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        for p in files[MAX_CHATS:]:
            p.unlink(missing_ok=True)
            _open.pop(f"{_dir()}|{p.stem}", None)
    except OSError:
        pass


def _all() -> list[dict]:
    try:
        names = [p.stem for p in _dir().glob("*.json")]
    except OSError:
        names = []
    return [d for d in (_load(n) for n in names) if d and d["items"]]


def listing(show: str = "") -> list[dict]:
    """Every chat for the list: this show's first, each lot newest first."""
    with _lock:
        rows = []
        for d in _all():
            j = d["job"]
            steps = (j or {}).get("steps") or []
            rows.append({"id": d["id"], "title": d["title"] or "New chat", "show": d["show"], "here": d["show"] == str(show or ""),
                         "at": d["at"], "job": None if not j else
                         {"state": j.get("state"), "title": j.get("title"), "done": sum(s.get("state") in ("done", "skipped") for s in steps), "of": len(steps)}})
        return sorted(rows, key=lambda r: (not r["here"], -r["at"]))


def public(cid: str) -> dict:
    with _lock:
        d = _load(cid)
        return copy.deepcopy(d) if d else {"id": key(cid), "title": "", "show": "", "job": None, "items": []}


def rename(cid: str, title: str) -> bool:
    with _lock:
        d = _load(cid)
        title = re.sub(r"\s+", " ", str(title or "")).strip()[:60]
        if d is None or not title:
            return False
        d["title"], d["named"] = title, True
        _save(d)
        return True


def delete(cid: str) -> bool:
    """Out of the list; `restore` brings it back until the desk stops."""
    with _lock:
        d = _load(cid)
        _open.pop(_key_of(cid), None)
        if d is None:
            return False
        _binned[_key_of(cid)] = d
        try:
            (_dir() / f"{key(cid)}.json").unlink(missing_ok=True)
        except OSError:
            pass
        return True


def drop(cid: str) -> None:
    """Forget a talk that is not kept on the disk (the voice, a DJ's request)."""
    with _lock:
        if key(cid) in PRIVATE:
            _open.pop(_key_of(cid), None)
        else:
            delete(cid)


def example_of(turn: str) -> str:
    """The example written down for the request that made this preview."""
    with _lock:
        return next((str(x.get("example") or "") for d in _open.values() for x in d["items"] if (x.get("pv") or {}).get("id") == turn), "")


def carry_on(cid: str, title: str, show: str = "") -> str:
    """A new job gets a chat of its own: the two point at each other, and
    what was just asked goes along."""
    with _lock:
        d = get(cid)
        new = new_id()
        asked = next((x for x in reversed(d["items"]) if x["k"] == "you"), None)
        add(new, {"k": "from", "chat": d["id"], "title": d["title"]}, show)
        if asked:
            add(new, {k: v for k, v in asked.items() if k not in ("id", "at")}, show)
        get(new)["title"] = _title(title)
        add(cid, {"k": "on", "chat": new, "title": _title(title)}, show)
        return new


def restore(cid: str) -> bool:
    with _lock:
        d = _binned.pop(_key_of(cid), None)
        if d is None:
            return False
        _open[_key_of(cid)] = d
        _save(d)
        return True


def follow(old: str, new: str) -> None:
    """A show got its name, or another one: its chats go with it."""
    if str(old or "") == str(new or ""):
        return
    with _lock:
        for d in _all():
            if d["show"] == str(old or ""):
                d["show"] = str(new or "")
                _save(d)


# -- what became of an answer ------------------------------------------------------
def settle(turn: str, state: str, said: str = "") -> None:
    """An AI request's preview was kept, thrown away or undone: its answer
    says so, and a thrown away step of the job isn't done after all."""
    with _lock:
        for d in list(_open.values()):
            hit = next((x for x in d["items"] if (x.get("pv") or {}).get("id") == turn), None)
            if hit is None:
                continue
            hit["pv"] = {**hit["pv"], "state": state, **({"said": said} if said else {})}
            if state in ("thrown", "undone") and d["job"]:
                back = [s for s in d["job"]["steps"] if s.get("turn") == turn]
                for s in back:
                    s.update(state="todo", turn="", note="")
                if back:
                    d["job"]["state"] = "going"
                    _now(d["job"])
            _save(d)


def confirmed(cid: str, state: str, text: str) -> None:
    """The operator's tap on something prepared."""
    with _lock:
        for d in list(_open.values()):
            for x in d["items"]:
                for c in x.get("confirm") or []:
                    if c.get("id") == cid:
                        c.update(state=state, said=text)
                        _save(d)
                        return


# -- the job -----------------------------------------------------------------------
def _now(job: dict) -> None:
    """The first step not done yet is the one at work."""
    seen = False
    for s in job["steps"]:
        if s["state"] in ("done", "skipped"):
            continue
        s["state"] = "todo" if seen or job["state"] == "plan" else "now"
        seen = True
    if not seen:
        job["state"] = "done"


def set_job(cid: str, title: str, steps: list[str], colours: list[str], show: str = "") -> dict:
    with _lock:
        d = get(cid, show)
        d["job"] = {"title": title, "colours": colours, "state": "plan",
                    "steps": [{"text": s, "state": "todo", "note": "", "turn": ""} for s in steps]}
        if not d.get("named") and title:
            d["title"] = _title(title)            # (the chat is about its job, unless the operator named it)
        _save(d)
        return d["job"]


def start_job(cid: str) -> bool:
    """Go ahead: the plan is what this chat works through now."""
    with _lock:
        d = _load(cid)
        if d is None or not d["job"] or d["job"]["state"] != "plan":
            return False
        d["job"]["state"] = "going"
        _now(d["job"])
        _save(d)
        return True


def job_step(cid: str, n: int, state: str = "done", note: str = "", turn: str = "") -> dict | None:
    """Tick step n (from 1).  The job as it is now, or None: no such step."""
    with _lock:
        d = _load(cid)
        j = (d or {}).get("job")
        if d is None or not j or not 1 <= n <= len(j["steps"]) or state not in ("todo", "now", "done", "skipped"):
            return None
        j["steps"][n - 1].update(state=state, note=str(note or "")[:120], turn=turn if state in ("done", "skipped") else "")
        if j["state"] != "plan" or state in ("done", "skipped"):
            j["state"] = "going"
        if state == "now":
            for i, s in enumerate(j["steps"]):
                if i != n - 1 and s["state"] == "now":
                    s["state"] = "todo"
        else:
            _now(j)
        _save(d)
        return j


def end_job(cid: str) -> bool:
    """The operator lets go of the job: the chat goes on without it."""
    with _lock:
        d = _load(cid)
        if d is None or not d["job"]:
            return False
        d["job"] = None
        _save(d)
        return True


def step_now(job: dict | None) -> int:
    """The number of the step at work (0: none)."""
    if not job or job.get("state") != "going":
        return 0
    return next((i + 1 for i, s in enumerate(job["steps"]) if s["state"] in ("now", "todo")), 0)


# -- what the AI hears of it --------------------------------------------------------
def history(cid: str, last: int = 12) -> list[dict]:
    """The words said so far, as messages for the model."""
    with _lock:
        d = _load(cid)
        out = []
        for x in (d or {}).get("items") or []:
            text = str(x.get("text") or x.get("question") or "").strip()
            if x["k"] in ("you", "ai") and text:
                out.append({"role": "user" if x["k"] == "you" else "assistant", "content": text[:1500]})
        return out[-last:]


BECAME = {"open": "still in the preview", "kept": "kept", "thrown": "THROWN AWAY by the operator", "undone": "UNDONE by the operator",
          "over": "taken back", "live": "done live"}


def story(cid: str, last: int = 12) -> str:
    """What was done in this chat and what became of it, for the model."""
    with _lock:
        d = _load(cid)
        items = (d or {}).get("items") or []
        lines, asked = [], ""
        words = [x for x in items if x["k"] in ("you", "ai")]
        old = {x["id"] for x in words[:-last]}
        for x in items:
            if x["k"] == "you":
                asked = str(x.get("text") or "")
                continue
            if x["k"] != "ai":
                continue
            did = [str(s.get("summary") or s.get("action")) for s in x.get("steps") or [] if s.get("ok") and not s.get("look")]
            pv = (x.get("pv") or {}).get("state")
            if not did and x["id"] not in old:
                continue
            line = f"- “{asked[:90]}”"
            if did:
                line += ": " + "; ".join(t[:70] for t in did[-5:]) + (f" (and {len(did) - 5} more)" if len(did) > 5 else "")
            elif x.get("text"):
                line += f": you said “{str(x['text'])[:90]}”"
            lines.append(line + (f" -> {BECAME.get(pv, pv)}" if pv else ""))
        return "\n".join(lines[-20:])


def job_text(cid: str) -> str:
    """The job on top of the chat, for the model's instructions."""
    with _lock:
        d = _load(cid)
        j = (d or {}).get("job")
        if not j:
            return ""
        marks = {"done": "[done]", "skipped": "[left out]", "now": "[NOW]", "todo": "[ ]"}
        rows = "\n".join(f"  {i + 1}. {marks[s['state']]} {s['text']}" + (f" ({s['note']})" if s.get("note") else "") for i, s in enumerate(j["steps"]))
        head = f"THE JOB OF THIS CHAT: {j['title']}" + (f" (colours {', '.join(j['colours'])})" if j.get("colours") else "")
        if j["state"] == "plan":
            return f"{head}\n{rows}\n  It is a plan the operator has not said yes to: change nothing for it yet.  Asked to change the plan: propose_plan again, whole."
        if j["state"] == "done":
            return f"{head}\n{rows}\n  All done.  Another big job is a new one: propose_plan with new_job true."
        return (f"{head}\n{rows}\n"
                "  Work through it in this order.  When a step is done and checked, job_step it done before you start the next; one that can't be "
                "done, job_step it skipped with the reason.  Do nothing that isn't in it.\n"
                "  Asked something else in between: answer or do just that, shortly, and stop - don't go on with the job by yourself.  The screen "
                "offers them the way back to it.")
