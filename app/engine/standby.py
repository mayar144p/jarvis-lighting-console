"""A backup desk (grandMA3's "tracking backup"): a second computer follows
the main desk live and takes over the lights if the main one stops.

    The main desk     answers GET /api/console/standby_feed (its pairing
                      code, like any remote): the show - only when it
                      changed - and what is live now: each playback's cue
                      and fader, the master, blackout, the programmer, the
                      timeline and the buttons that are on.
    The backup desk   Connect -> Spare desk: the main's address and
                      pairing code.  It copies the show and the live state
                      twice a second, with its own output OFF (two desks
                      sending to the same lights flicker).  Cue actions
                      (OSC, macros) are not run a second time.
    Taking over       when the main hasn't answered for `after` seconds
                      (or on "Take over now"): output on, the timeline and
                      the buttons carry on where the main was, and every
                      screen says so.  If the main comes back, the backup
                      warns - it never hands back by itself.

The pairing code is kept in DATA/standby.json on the backup computer only:
never in a show, never on screen.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
import urllib.error
import urllib.request

from app.engine.base import _clamp, _truthy
from app.connect.merge import FX_OUTPUT_ROLES

POLL_S = 0.5
TIMEOUT_S = 1.5
_FILE = threading.Lock()         # running.json: put in place, or taken away


def _host_ok(host: str) -> str:
    host = str(host or "").strip().removeprefix("http://").rstrip("/")
    if not host or len(host) > 100 or not all(c.isalnum() or c in ".-:[]" for c in host):
        raise ValueError("the main desk's address is like 192.168.1.20:8787 (HAZE -> Phones and other computers on the main desk shows it)")
    return host


class StandbyMixin:
    def _live_now(self) -> dict:
        """What plays this moment (with the lock held)."""
        return {
            "playbacks": [{"n": pb["n"], "index": pb["index"], "active": bool(pb["active"]),
                           "level": pb.get("level", 100)} for pb in self.playbacks],
            "master": self.master, "blackout": bool(self.blackout),
            "programmer": {str(k): dict(v) for k, v in self.programmer.items()},
            "timeline": {"playing": bool(self.tl["playing"]), "pos": round(self._tl_now(), 3)},
            "buttons": sorted(k for k in self.quick_active
                              if (next((b for b in self.quick if b["id"] == k), {}) or {}).get("mode") == "toggle"),
            "output": bool(self.live)}

    # -- carrying on after Haze stopped ----------------------------------------
    # While a show runs, what plays is kept beside the autosave, twice a
    # second.  A desk that is closed takes the file away; one that stopped by
    # itself leaves it, and the desktop app starts Haze again with HAZE_AGAIN:
    # same cue, same levels, same lock, output on.  Nothing that fires (fire,
    # fog, lasers) ever comes back by itself: Arm FX starts off.
    RUNNING_EVERY = 0.5

    def _running_file(self):
        return self.autosave_path.with_name("running.json") if self.autosave_path else None

    def _running_save(self) -> None:
        now = time.monotonic()
        if not self.__dict__.get("_running_on") or now - self.__dict__.get("_running_at", 0.0) < self.RUNNING_EVERY:
            return
        self._running_at = now
        with self.lock:
            hand = [{**{k: v for k, v in f.items() if k != "t0"}, "age": round(now - float(f.get("t0") or now), 2)}
                    for f in self._programmer_fx() if not (f.get("role") in FX_OUTPUT_ROLES)]
            state = {"live": self._live_now(), "real": not self.dry_run, "fx": hand,
                     "lock": self.lock_state, "lock_hash": getattr(self, "_lock_hash", "")}
        try:
            text = json.dumps(state)
        except (TypeError, ValueError):
            return
        ages = json.dumps({**state, "fx": [{**f, "age": 0} for f in hand]})
        if ages == self.__dict__.get("_running_was"):
            return
        self._running_was = ages
        path = self._running_file()
        try:
            path.with_name("running.tmp").write_text(json.dumps({"at": time.time(), **json.loads(text)}), encoding="utf-8")
            with _FILE:                                   # (closed meanwhile: it must not be put back)
                if self._running_on:
                    path.with_name("running.tmp").replace(path)
        except OSError:
            self._running_was = None

    def running_start(self, again: str = "") -> bool:
        """At the start: carry on (`again` "1", "2": its lock alone, "asked":
        the operator started it again, so it isn't told as a stop) or
        take an old file away; only then is what plays kept (kept earlier,
        this desk's empty state would be written over what was playing)."""
        try:
            if again:
                return self.carry_on(play=again != "2", asked=again == "asked")
            self._running_drop()
            return False
        finally:
            self._running_on = self.autosave_path is not None

    def _running_drop(self) -> None:
        with _FILE:
            self._running_on = False
            path = self._running_file()
            if path is not None:
                path.unlink(missing_ok=True)

    def carry_on(self, play: bool = True, asked: bool = False) -> bool:
        """Haze stopped by itself and is running again: what played, plays
        on (`play` False: only the lock is back, the operator does the rest).
        True when there was something to carry on with."""
        path = self._running_file()
        try:
            was = json.loads(path.read_text(encoding="utf-8"))
            live, at = dict(was["live"]), float(was["at"])
        except (AttributeError, OSError, ValueError, KeyError, TypeError):
            return False
        gone = max(0.0, time.time() - at)
        with self.lock:
            lock = was.get("lock")
            if lock in self.LOCK_STATES:
                self.lock_state, self._lock_hash = lock, str(was.get("lock_hash") or "")
            now = self._clock()
            if gone > 600 or not play:             # (hours later: a new evening, the lock alone)
                return False
            for pb in self.playbacks:              # (the cue as it stood, without its fade)
                row = next((r for r in live.get("playbacks") or [] if r.get("n") == pb["n"]), {})
                pb["level"] = row.get("level", pb.get("level", 100))
                idx = int(row.get("index", -1))
                if row.get("active") and 0 <= idx < len(pb["stack"]):
                    self._standby_goto(pb, idx, now)
                    if pb.get("fade"):
                        pb["fade"] = {**pb["fade"], "dur": 0.0, "parts": {}}
                    self._arm_follow(pb, now)
                elif pb["active"]:
                    self._a_playback_release(playback=pb["n"])
            self.master = _clamp(live.get("master", self.master), 0, 100)
            self.blackout = bool(live.get("blackout"))
            patched = {h["head_no"] for h in self.patch}
            for f in was.get("fx") or []:
                if isinstance(f, dict) and set(f.get("heads") or []) & patched:
                    self._fx_seq += 1
                    self.fx.append({**{k: v for k, v in f.items() if k != "age"}, "id": self._fx_seq,
                                    "t0": time.monotonic() - float(f.get("age") or 0) - gone})
            for bid in live.get("buttons") or []:
                try:
                    if bid not in self.quick_active:
                        self._a_quick_press(id=bid, down=True, immediate=True)
                except (ValueError, KeyError, TypeError):
                    pass
            tl = live.get("timeline") or {}
            if tl.get("playing"):
                self._a_timeline_play(at=float(tl.get("pos") or 0) + gone)
            sends = False
            if live.get("output"):
                try:
                    if was.get("real"):
                        self._a_set_dry_run(state=False, confirm=True)
                    self._a_set_output(state=True, confirm=True)
                    self.__dict__["_ramp_t0"] = None         # the lights held their look: no fade up from black
                    sends = True
                except ValueError as exc:
                    self._log("carry_on", False, f"couldn't start the output: {exc}"[:200])
            if asked and sends == bool(live.get("output")):
                self.act_rev += 1
                return True                          # as the operator left it: nothing to tell
            self.boot_notice = {
                "id": "carried_on", "title": "Haze stopped and started again", "at": at, "away": round(gone),
                "text": ("Same cue, same levels." if sends else "Same cue, same levels. The output was off: press Go live.")
                        + (" Arm FX is off." if any(FX_OUTPUT_ROLES & set(h.get("map") or []) for h in self.patch) else "")}
            self.act_rev += 1
        return True

    # -- the main desk's side --------------------------------------------------
    def standby_feed(self, have: str = "") -> dict:
        """The show (when it isn't the one the backup has) and the live state."""
        with self.lock:
            cache = self.__dict__.get("_standby_cache")
            if not cache or cache[0] != self.act_rev:
                text = self._autosave_payload()
                cache = self._standby_cache = (self.act_rev, hashlib.sha1(text.encode()).hexdigest()[:16], text)
            out = {"show_hash": cache[1], "show_file": self.show_file or "", "live": self._live_now(),
                   "real": not self.dry_run, "at": time.time()}
            if have != cache[1]:
                out["show"] = json.loads(cache[2])
            return out

    # -- the backup desk's side ------------------------------------------------
    def _standby(self) -> dict:
        st = self.__dict__.get("_standby_st")
        if st is None:
            st = self._standby_st = {"following": False, "host": "", "after": 3.0, "auto": True,
                                     "last_ok": None, "error": None, "took_over": None, "main_back": False,
                                     "show_hash": None, "show_file": "", "live": None, "stop": None}
            try:
                raw = json.loads((self.show_dir.parent / "standby.json").read_text(encoding="utf-8"))
                st["host"] = str(raw.get("host") or "")
                st["after"] = float(raw.get("after") or 3.0)
                st["auto"] = bool(raw.get("auto", True))
                self._standby_code = str(raw.get("code") or "")
            except (OSError, ValueError, TypeError, AttributeError):
                self._standby_code = ""
        return st

    def standby_public(self) -> dict:
        st = self.__dict__.get("_standby_st")
        if not st:
            return {"following": False, "host": "", "took_over": None}
        age = None if st["last_ok"] is None else round(time.monotonic() - st["last_ok"], 1)
        return {"following": st["following"], "host": st["host"], "after": st["after"], "auto": st["auto"],
                "seen_s": age, "error": st["error"], "took_over": st["took_over"], "main_back": st["main_back"],
                "show_file": st["show_file"], "has_code": bool(self.__dict__.get("_standby_code"))}

    def _standby_save_cfg(self) -> None:
        st = self._standby()
        try:
            p = self.show_dir.parent / "standby.json"
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps({"host": st["host"], "code": self.__dict__.get("_standby_code", ""),
                                     "after": st["after"], "auto": st["auto"]}), encoding="utf-8")
        except OSError:
            pass

    def _standby_fetch(self, host: str, code: str, have: str) -> dict:
        req = urllib.request.Request(f"http://{host}/api/console/standby_feed?have={have}",
                                     headers={"X-Haze-Token": code} if code else {})
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise ValueError("the main desk refused the pairing code" if exc.code in (401, 403)
                             else f"the main desk answered {exc.code}") from None
        except (urllib.error.URLError, OSError, ValueError) as exc:
            raise ValueError(f"no answer from the main desk at {host} ({getattr(exc, 'reason', exc)})") from None

    def _a_standby(self, host=None, code=None, after=None, auto=None, **_):
        """Follow a main desk as its backup: its address, pairing code, how
        many seconds of silence before taking over, and whether to take over
        by itself (auto) or only on "Take over now"."""
        st = self._standby()
        h = _host_ok(host if host is not None else st["host"])
        c = str(code).strip().replace("-", "") if code else self.__dict__.get("_standby_code", "")
        if after is not None:
            st["after"] = max(1.0, min(30.0, float(after)))
        if auto is not None:
            st["auto"] = _truthy(auto)
        # unlocked: the network (the address and code work, or say why)
        first = self._standby_fetch(h, c, "")
        if not first.get("show"):
            raise ValueError("the main desk sent no show")
        with self.lock:
            self._standby_stop_thread()
            st.update({"host": h, "error": None, "took_over": None, "main_back": False, "show_hash": None})
            self._standby_code = c
            self._standby_save_cfg()
            if self.live:
                self._a_set_output(state=False)           # one desk sends at a time
            self._standby_apply(first)
            st["following"] = True
            st["last_ok"] = time.monotonic()
            stop = threading.Event()
            st["stop"] = stop
        threading.Thread(target=self._standby_loop, args=(stop,), name="haze-standby", daemon=True).start()
        return {"standby": self.standby_public(),
                "summary": f"following the main desk at {h}: this desk's output is off until it takes over"}

    def _a_standby_take(self, **_):
        """Take over now: this desk's output on, carrying on where the main was."""
        st = self._standby()
        if not st["following"]:
            raise ValueError("this desk isn't following a main desk")
        with self.lock:
            self._standby_takeover("by hand", by_hand=True)
        return {"standby": self.standby_public(), "summary": "this desk has taken over the lights"}

    def _a_standby_stop(self, **_):
        """Stop following; after taking over, this is the main desk from now on
        (the output stays as it is)."""
        st = self._standby()
        mine = bool(st["took_over"])
        self._standby_stop_thread()
        st.update({"following": False, "took_over": None, "main_back": False})
        self.act_rev += 1
        return {"standby": self.standby_public(),
                "summary": "this is the main desk now" if mine else "no longer following the main desk"}

    def _standby_stop_thread(self) -> None:
        st = self.__dict__.get("_standby_st") or {}
        ev = st.get("stop")
        if ev:
            ev.set()
        st["stop"] = None

    def _standby_loop(self, stop: threading.Event) -> None:
        st = self._standby()
        # (after taking over it goes on listening, now and then: the main desk
        # sending too is the one thing that must be said)
        while not stop.wait(4 * POLL_S if st["took_over"] else POLL_S):
            try:
                feed = self._standby_fetch(st["host"], self.__dict__.get("_standby_code", ""), st["show_hash"] or "")
            except ValueError as exc:
                with self.lock:
                    if st["took_over"]:
                        self._standby_main_back(False)
                        continue
                    st["error"] = str(exc)
                    if st["following"] and st["auto"] and st["last_ok"] is not None \
                            and time.monotonic() - st["last_ok"] >= st["after"]:
                        self._standby_takeover(f"the main desk went quiet for {st['after']:g} s")
                continue
            with self.lock:
                if stop.is_set():
                    return
                if st["took_over"]:
                    # the main sends while this desk does: say so, never hand back alone
                    self._standby_main_back(bool((feed.get("live") or {}).get("output")) and bool(feed.get("real", True)))
                    continue
                st["last_ok"] = time.monotonic()
                st["error"] = None
                try:
                    self._standby_apply(feed)
                except (ValueError, KeyError, TypeError) as exc:
                    st["error"] = f"couldn't copy the main desk's show: {exc}"[:200]

    def _standby_apply(self, feed: dict) -> None:
        """The main desk's show (if new) and live state onto this desk."""
        with self.lock:
            st = self._standby()
            if feed.get("show") is not None and feed.get("show_hash") != st["show_hash"]:
                self._apply_show_payload(feed["show"], feed.get("show_file") or "backup")
                st["show_hash"] = feed.get("show_hash")
                st["show_file"] = feed.get("show_file") or ""
                self.act_rev += 1
            live = feed.get("live") or {}
            st["live"], st["real"] = live, bool(feed.get("real", True))
            now = self._clock()
            before = (self.master, self.blackout, [(pb["index"], pb["active"], pb.get("level")) for pb in self.playbacks])
            for row in live.get("playbacks") or []:
                try:
                    pb = self._playback(int(row["n"]))
                except (ValueError, KeyError, TypeError):
                    continue
                pb["level"] = row.get("level", pb.get("level", 100))
                idx = int(row.get("index", -1))
                if row.get("active") and pb["stack"] and 0 <= idx < len(pb["stack"]):
                    if not pb["active"] or pb["index"] != idx:
                        self._standby_goto(pb, idx, now)
                elif pb["active"]:
                    self._a_playback_release(playback=pb["n"])
            self.master = live.get("master", self.master)
            self.blackout = bool(live.get("blackout", self.blackout))
            patched = {h["head_no"] for h in self.patch}
            prog = {}
            for k, row in (live.get("programmer") or {}).items():
                try:
                    n = int(k)
                except (TypeError, ValueError):
                    continue
                if n in patched and isinstance(row, dict):
                    prog[n] = {str(r): v for r, v in row.items()}
            if prog != self.programmer:
                self.programmer = prog
                self.act_rev += 1
            if before != (self.master, self.blackout, [(pb["index"], pb["active"], pb.get("level")) for pb in self.playbacks]):
                self.act_rev += 1                  # this desk's screens show the change

    def _standby_goto(self, pb: dict, index: int, now: float) -> None:
        """A cue as the main desk took it, minus its actions (the main ran
        those: QLab must not get the same GO twice)."""
        stack = pb["stack"]
        was = self._pb_values(pb, now) if pb["index"] >= 0 else {}
        cue = stack[index]
        target = self._scaled_cue({"values": self._tracked(pb, index)}, None)
        pb["target_mib"] = self._mib(pb, index, target)
        pb["fade"] = {"t0": now, "dur": float(cue.get("fade_s") or 0.0), "from": was,
                      "parts": dict(cue.get("times") or {})}
        pb["target"] = target
        pb["at"] = None
        pb["index"] = index
        pb["active"] = True
        self._cue_fx_start(pb, cue)
        self._order += 1
        pb["order"] = self._order

    def _standby_main_back(self, on: bool) -> None:
        st = self._standby()
        if st["main_back"] != on:
            st["main_back"] = on
            self.act_rev += 1

    def _standby_takeover(self, why: str, by_hand: bool = False) -> None:
        """Called with the lock held: this desk drives the lights now - as
        the main desk did (by itself it never puts a dark rig on), or
        whatever that one did when the operator says so."""
        st = self._standby()
        if st["took_over"]:
            return
        st["following"] = False
        st["took_over"] = {"at": time.time(), "why": why}
        live = st.get("live") or {}
        now = self._clock()
        for pb in self.playbacks:
            if pb["active"]:
                self._arm_follow(pb, now)         # auto-follow cues carry on from here
        tl = live.get("timeline") or {}
        if tl.get("playing"):
            # where the main's timeline is now: where it was, plus the time since
            seen = st["last_ok"] or time.monotonic()
            self._a_timeline_play(at=float(tl.get("pos") or 0) + (time.monotonic() - seen))
        for bid in live.get("buttons") or []:
            if bid not in self.quick_active:
                try:
                    self._a_quick_press(id=bid, down=True, immediate=True)
                except (ValueError, KeyError, TypeError):
                    pass
        sent = bool(live.get("output"))
        sends = by_hand or sent
        if sends:
            try:
                # (a spare desk stands blind: it must not stay so, or nobody drives the lights)
                if self.dry_run and (by_hand or st.get("real", True)):
                    self._a_set_dry_run(state=False, confirm=True)
                self._a_set_output(state=True, confirm=True)
                if sent:
                    self.__dict__["_ramp_t0"] = None         # the lights held their look: no fade up from black
            except ValueError as exc:
                st["error"], sends = f"couldn't start the output: {exc}"[:200], False
        self.boot_notice = {
            "id": "standby_took_over", "title": "This desk drives the lights now" if sends else "This desk has taken over",
            "at": st["took_over"]["at"], "by_hand": by_hand, "sends": sends,
            "text": "It carries on from the main desk's last cue, faders, timeline and buttons."
                    + ("" if sends else " Its output is off: press Go live for the lights.")}
        self.act_rev += 1
