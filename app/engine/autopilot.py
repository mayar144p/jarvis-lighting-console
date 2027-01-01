"""The autopilot in the desk (app/effects/autopilot.py): a cue list as a pool of
looks, changed every phrase on the beat clock, by the room's energy - or
the AI picking them (app/ai/ai_operator.py), which is one of its settings.
And the one Stop for everything that runs by itself.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import math
import threading
import time

from app.effects import autopilot as ap_mod

TICK = 0.05


def _op():
    """The AI that can pick the looks (it reads the Engine, so it is loaded late)."""
    from app.ai import ai_operator
    return ai_operator


class AutopilotMixin:
    def _ap(self) -> dict:
        ap = self.__dict__.get("autopilot")
        if ap is None:
            ap = self.autopilot = {"on": False, "playback": 1, "bars": 16, "follow_sound": True,
                                   "on_drop": True, "by": "looks", "brief": "", "next_bar": None, "history": [], "last": None}
        return ap

    def autopilot_looks(self) -> list[dict]:
        """The looks it picks from, each calm, medium or big."""
        stack = self.playbacks[self._ap()["playback"] - 1].get("stack") or []
        return [{"cue": k + 1, "name": c.get("name") or f"Cue {k + 1}", "tier": t}
                for k, (c, t) in enumerate(zip(stack, ap_mod.tiers(stack)))][:60]

    def autopilot_public(self) -> dict:
        ap = self._ap()
        ai = self.__dict__.get("ai_operator") or {}
        out = {k: ap[k] for k in ("on", "playback", "bars", "follow_sound", "on_drop", "last", "by", "brief")}
        # who is at it now: "looks" (the cue list), "ai", or nobody
        out["running"] = "ai" if ai.get("on") else "looks" if ap["on"] else None
        out["on"] = bool(out["running"])
        if ai.get("on"):
            out["bars"] = ai["bars"]
        next_bar = ai.get("next_bar") if ai.get("on") else ap["next_bar"]
        if out["on"] and next_bar is not None:
            bar = self._tempo().beats(time.monotonic()) / 4.0
            out["bars_left"] = max(0, int(math.ceil(next_bar - bar)))
        out["room"] = ap_mod.room_tier(self._room_energy())
        return out

    def _room_energy(self) -> float | None:
        """How loud the room has been lately (0..1), or None with no sound."""
        if self._sound_live(time.monotonic()) is None:
            return None
        return self.__dict__.get("_sound_energy")

    # -- actions ------------------------------------------------------------
    def _a_autopilot(self, state=None, playback=None, bars=None, follow_sound=None, on_drop=None,
                     by=None, brief=None, **_):
        """Run the lights by themselves: every `bars` bars another of a cue
        list's cues, by the room's energy (follow_sound) and the biggest on
        a drop.  by "ai": the AI makes each change instead, told by `brief`
        what kind of night it is; touching the desk hands the lights back."""
        ap = self._ap()
        if brief is not None:
            ap["brief"] = str(brief).strip()[:400]
        if playback is not None:
            n = int(playback)
            if not 1 <= n <= len(self.playbacks):
                raise ValueError(f"no playback {n}")
            ap["playback"] = n
        if bars is not None:
            if int(bars) not in ap_mod.BARS:
                raise ValueError("bars is 4, 8, 16 or 32")
            ap["bars"] = int(bars)
        if follow_sound is not None:
            ap["follow_sound"] = str(follow_sound).lower() in ("1", "true", "on", "yes")
        if on_drop is not None:
            ap["on_drop"] = str(on_drop).lower() in ("1", "true", "on", "yes")
        if by is not None:
            if by not in ("looks", "ai"):
                raise ValueError("by is looks (a cue list) or ai")
            if by != ap["by"] and self.autopilot_public()["on"] and state is None:
                self._ap_run(True, by)          # changed while it runs: the other one goes on
            ap["by"] = by
        if state is not None:
            want = str(state).lower() in ("1", "true", "on", "yes", "start")
            self._ap_run(want)
        elif _op().running(self):
            _op().tune(self, ap["brief"], self._ap_ai_bars(), ap["on_drop"])
        pb = self.playbacks[ap["playback"] - 1]
        now = self.autopilot_public()
        return {"autopilot": now,
                "summary": (f"autopilot on: the AI picks, a change every {now['bars']} bars" if now["running"] == "ai"
                            else f"autopilot on: {pb.get('name') or 'cue list ' + str(ap['playback'])}, a new look every {ap['bars']} bars"
                            if now["on"] else "autopilot off")}

    def _ap_ai_bars(self) -> int:
        return max(self._ap()["bars"], min(_op().BARS))   # (the AI needs time to think)

    def _ap_run(self, on: bool, by: str | None = None) -> None:
        """Start or stop it.  by: this one, whatever the setting says."""
        ap = self._ap()
        by = by or ap["by"]
        if on and by == "looks" and len(self.playbacks[ap["playback"] - 1]["stack"]) < 2:
            raise ValueError(f"cue list {ap['playback']} needs at least 2 cues (looks) for the autopilot")
        if on and by == "ai":
            if _op().running(self):
                _op().tune(self, ap["brief"], self._ap_ai_bars(), ap["on_drop"])
            else:
                _op().ready(self)
                _op().start(self, ap["brief"], self._ap_ai_bars(), ap["on_drop"])
        elif _op().running(self):
            _op().stop(self, "stopped")
        ap["on"] = on and by == "looks"
        ap["next_bar"] = None
        ap["history"] = []
        if ap["on"]:
            self._ap_start()

    # -- everything that runs by itself, and the one Stop --------------------
    def by_itself_public(self) -> dict:
        """What plays with no hand on the desk: "autopilot" (a cue list),
        "ai", "songs" (they follow the decks), "clock" (times to come);
        and what the last Stop stopped, to start it again."""
        on = []
        run = self.autopilot_public()["running"]
        if run:
            on.append("ai" if run == "ai" else "autopilot")
        if self.__dict__.get("song_follow"):
            on.append("songs")
        sched = self._schedule()
        if sched["on"] and any(e.get("on") is not False for e in sched["entries"]):
            on.append("clock")
        was = [w for w in self.__dict__.get("_by_itself_was") or [] if w not in on]
        return {"on": on, "stopped": was}

    def _a_by_itself(self, state=False, **_):
        """The one Stop for everything that runs by itself (the autopilot,
        the AI, songs following the decks, the clock): the lights stay as
        they are.  state true: start again what the last Stop stopped."""
        names = {"autopilot": "the autopilot", "ai": "the AI", "songs": "the songs", "clock": "the clock"}
        listed = lambda ks: " and ".join(filter(None, [", ".join(names[k] for k in ks[:-1]), names[ks[-1]]]))     # noqa: E731
        now = self.by_itself_public()
        if str(state).lower() in ("1", "true", "on", "yes", "start"):
            was = now["stopped"]
            if not was:
                raise ValueError("nothing was stopped")
            done, bad = [], []
            for k in was:
                try:
                    if k in ("autopilot", "ai"):
                        self._ap_run(True, "ai" if k == "ai" else "looks")
                    elif k == "songs":
                        self._a_song_follow(state=True)
                    else:
                        self._a_schedule(on=True)
                    done.append(k)
                except ValueError as exc:
                    bad.append(f"{names[k]}: {exc}")
            self._by_itself_was = [k for k in was if k not in done]
            if not done:
                raise ValueError("; ".join(bad))
            text = "Started again: " + listed(done) + ("; not " + "; ".join(bad) if bad else "")
        else:
            on = now["on"]
            if "autopilot" in on or "ai" in on:
                self._ap_run(False)
            if "songs" in on:
                self._a_song_follow(state=False)
            if "clock" in on:
                self._a_schedule(on=False)
            if on:
                self._by_itself_was = on
            text = f"Stopped {listed(on)}: the lights stay as they are" if on else "Nothing was running by itself"
        return {"by_itself": self.by_itself_public(), "autopilot": self.autopilot_public(), "summary": text}

    def _a_autopilot_next(self, biggest=False, **_):
        """Change the look now (biggest: the biggest one)."""
        ap = self._ap()
        if _op().running(self):
            _op().change_now(self)
            return {"autopilot": self.autopilot_public(), "summary": "the AI is on its next change"}
        if not ap["on"]:
            raise ValueError("the autopilot is off")
        pick = self._ap_pick("now", biggest=bool(biggest))
        if pick is None:
            raise ValueError("nothing to change to")
        self._ap_go(pick)
        return {"autopilot": self.autopilot_public(), "summary": f"autopilot: {ap['last']['name']}"}

    # -- the ticker -----------------------------------------------------------
    def _ap_pick(self, reason: str, biggest: bool = False) -> tuple[int, int] | None:
        ap = self._ap()
        pb = self.playbacks[ap["playback"] - 1]
        stack = pb.get("stack") or []
        if len(stack) < 2:
            return None
        want = ap_mod.room_tier(self._room_energy()) if ap["follow_sound"] else None
        k = ap_mod.choose(stack, pb["index"] if pb["active"] else -1, want, ap["history"], biggest=biggest)
        if k is None:
            return None
        ap["history"] = (ap["history"] + [k])[-8:]
        name = stack[k].get("name") or f"cue {k + 1}"
        ap["last"] = {"cue": k + 1, "name": name, "why": reason, "tier": ap_mod.tiers(stack)[k]}
        return ap["playback"], k + 1

    def _ap_go(self, pick: tuple[int, int]) -> None:
        self.act("cue_go", playback=pick[0], cue=pick[1])

    def ap_tick(self, now: float | None = None) -> tuple[int, int] | None:
        """Once per tick: a phrase boundary passed? (also the tests' entry)."""
        with self.lock:
            ap = self._ap()
            if not ap["on"]:
                return None
            now = time.monotonic() if now is None else now
            bar = self._tempo().beats(now) / 4.0
            bars = ap["bars"]
            if ap["next_bar"] is None:
                ap["next_bar"] = (math.floor(bar / bars) + 1) * bars
                return None
            if bar < ap["next_bar"]:
                return None
            while ap["next_bar"] <= bar:
                ap["next_bar"] += bars
            pick = self._ap_pick("phrase")
            # (GO while still holding the desk: a Ctrl+Z or "autopilot off"
            # in between would otherwise get a cue picked before it)
            if pick:
                self._ap_go(pick)
        return pick

    def ap_drop(self) -> None:
        """The sound heard a drop: the biggest look, now."""
        with self.lock:
            ap = self._ap()
            if not (ap["on"] and ap["on_drop"]):
                return
            pick = self._ap_pick("drop", biggest=True)
            bar = self._tempo().beats(time.monotonic()) / 4.0
            ap["next_bar"] = (math.floor(bar / ap["bars"]) + 1) * ap["bars"]
            if pick:
                self._ap_go(pick)

    def _ap_start(self) -> None:
        th = self.__dict__.get("_ap_thread")
        if th is not None and th.is_alive():
            return
        stop = self._ap_stop_ev = threading.Event()

        def loop():
            while not stop.wait(TICK):
                if not self._ap()["on"]:
                    break
                try:
                    self.ap_tick()
                except Exception as exc:            # noqa: BLE001 - never die silently
                    self.output["last_error"] = f"autopilot: {exc}"

        th = self._ap_thread = threading.Thread(target=loop, name="haze-autopilot", daemon=True)
        th.start()

    def _ap_shutdown(self) -> None:
        ev = self.__dict__.get("_ap_stop_ev")
        if ev:
            ev.set()

