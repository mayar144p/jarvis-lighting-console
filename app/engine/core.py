"""Haze engine - our own lighting console.

Patch management (add/remove/re-address heads, groups), programmer,
palettes, cue stacks, playbacks with real fades, frame building with
HTP/LTP merging, and Art-Net output through a single daemon thread.

Pure standard library, and the only control path: HTTP threads mutate the
state through Engine.act(), the output thread reads it 40 times a second.

Merge precedence, highest first:
    blackout > grand master > programmer (HTP intensity) >
    playback faders (HTP) > LTP priority (programmer, else latest playback)
"""
from __future__ import annotations

import collections
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from app import config
from app.lights import fixtures
from app.connect import merge
from app.shows import timeline as tl_mod
from app.room import venue as venue_mod
from app.connect.artnet import ArtNetSender

# everything module-level (constants, ACTIONS, helpers, the channel-role
# vocabulary) is re-exported: `from app.engine.core import X` works
from app.engine.base import *  # noqa: E402,F401,F403
from app.engine.base import (
    _FIXTURE_CACHE,
    _READ_ONLY,
    ACTIONS,
    DMX_TARGET_DEFAULT,
    HISTORY_LIMIT,
    PLAYBACK_COUNT,
    SELF_LOCKED_ACTIONS,
    UNDO_EXCLUDED,
    _clamp,
    _new_playback,
)
from app.engine.aiming import AimMixin
from app.engine.attrs import AttrMixin
from app.engine.autopilot import AutopilotMixin
from app.engine.clock import ClockMixin
from app.engine.cmdline import CommandMixin
from app.engine.cuemodes import CueModesMixin
from app.engine.cues import CueMixin
from app.engine.desk import DeskMixin
from app.engine.fixlater import FixLaterMixin
from app.engine.follow import FollowMixin
from app.engine.hue import HueMixin
from app.engine.lighttest import LightTestMixin
from app.engine.locks import LockMixin
from app.engine.looks import LooksMixin
from app.engine.match import MatchMixin
from app.engine.move import MoveMixin
from app.engine.osc import OscMixin
from app.engine.output import OutputMixin
from app.engine.patch import PatchMixin
from app.engine.peek import PeekMixin
from app.engine.pixels import PixelsMixin
from app.engine.program import ProgrammerMixin
from app.engine.public import PublicMixin
from app.engine.qlc import QlcMixin
from app.engine.quick import QuickMixin
from app.engine.quickmake import QuickMakeMixin
from app.engine.quickpages import QuickPagesMixin
from app.engine.quickvalues import QuickValuesMixin
from app.engine.recap import RecapMixin
from app.engine.rehang import RehangMixin
from app.engine.rig import RigMixin
from app.engine.roam import RoamMixin
from app.engine.runfx import RunFxMixin
from app.engine.select import SelectMixin
from app.engine.several import SeveralMixin
from app.engine.shows import ShowMixin
from app.engine.songs import SongsMixin
from app.engine.sound import SoundMixin
from app.engine.specials import SpecialsMixin
from app.engine.spread import SpreadMixin
from app.engine.standby import StandbyMixin
from app.engine.starters import StartersMixin
from app.engine.steps import StepsMixin
from app.engine.strobes import StrobeMixin
from app.engine.tempo import TempoMixin
from app.engine.timeline import TimelineMixin
from app.engine.undo import UndoMixin
from app.engine.venue import VenueMixin
from app.engine.venuefiles import VenueFilesMixin
from app.engine.whole import WholeMixin
from app.engine.zones import ZoneMixin
from app.shows.rider import RiderMixin


# steps done to lights: the Undo list says how many ("Colour · 4 lights")
_UNDO_LIGHTS = frozenset({"set_colour", "set_intensity", "set_position", "aim_at", "aim_spot", "set_attr_range", "set_attr",
                          "run_fx", "run_fx_named", "run_gradient", "run_matrix", "run_shape", "chase_colours", "roam",
                          "set_attribute", "spread", "fan", "nudge", "include_palette", "include_cue", "light_like", "clear_heads", "clear_attrs", "park", "unpark"})


class Engine(PublicMixin, UndoMixin, PatchMixin, SelectMixin, AttrMixin, RigMixin, VenueFilesMixin, VenueMixin,
             LockMixin, QuickMixin, QuickValuesMixin, QuickMakeMixin, QuickPagesMixin, PixelsMixin,
             SpecialsMixin, AimMixin, LightTestMixin, StrobeMixin, MoveMixin, TimelineMixin, TempoMixin,
             SoundMixin, AutopilotMixin, ClockMixin, QlcMixin, RecapMixin, FixLaterMixin, RiderMixin,
             SpreadMixin, StepsMixin, SeveralMixin, DeskMixin, OscMixin, HueMixin, SongsMixin, StandbyMixin,
             CueModesMixin, RoamMixin, ZoneMixin, ProgrammerMixin, RunFxMixin, CueMixin, OutputMixin,
             CommandMixin, LooksMixin, PeekMixin, WholeMixin, RehangMixin, FollowMixin, MatchMixin,
             StartersMixin, ShowMixin):
    """All console state + the DMX output thread. One RLock."""

    def __init__(self, db_path: Path | None = None, dry_run: bool = True,
                 sender: ArtNetSender | None = None,
                 show_dir: Path | None = None,
                 autosave_path: Path | None = None,
                 restore: bool = False):
        self.lock = threading.RLock()
        self.db_path = Path(db_path or config.DB_PATH)
        self.dry_run = bool(dry_run)
        # The engine is the console; there is no second control path.
        self.mode = "haze"
        self.show_dir = Path(show_dir or config.CONSOLE_SHOW_DIR)
        self._sender = sender
        # A sender handed in (tests, tools) is used as given, never rebuilt.
        self._sender_fixed = sender is not None
        # Where the DMX goes at THIS venue (see _a_set_dmx_target).  Saved
        # with the show, not in undo: undoing a venue edit must never
        # quietly send the rig's data somewhere else.
        self.dmx_target: dict = dict(DMX_TARGET_DEFAULT)
        # The adapters' auto broadcast, refreshed off the output thread.
        self._auto_host: str | None = None
        self._auto_host_at = -1e9
        self._auto_host_busy = False
        # The room the rig lives in (app/room/venue.py).  "auto" means nothing
        # was drawn and the visualiser sizes a room around the patch.
        self.venue: dict = venue_mod.empty()
        # Quick buttons (see _a_quick_set) and the ones held right now.
        self.quick: list[dict] = []
        self.quick_active: dict[str, dict] = {}
        self.quick_names: dict[str, str] = {}
        # "My moves": named movements (shape + knobs), played on any lights
        self.moves: list[dict] = []
        # Special effects (see the FX layer): armed until (monotonic), the
        # runs firing now, and how much each confetti tank has left (s).
        # Never saved: a desk always starts DISARMED with nothing firing.
        self.fx_armed_until = 0.0
        self.heater_since: dict[int, float] = {}    # a spark machine's heater: on since (monotonic)
        self.fx_runs: dict[str, dict] = {}
        self.fx_loads: dict[int, float] = {}
        # The show timeline (app/shows/timeline.py) and its transport.
        self.timeline: dict = tl_mod.empty()
        self.tl = {"playing": False, "pos": 0.0, "t0": 0.0, "pos0": 0.0,
                   "last": 0.0, "spans": {}}
        self._tl_stop = threading.Event()
        self._tl_thread: threading.Thread | None = None

        self.patch: list[dict] = []
        self.patch_rev = 0
        self.groups: list[dict] = []
        self.palettes: dict[str, list[dict]] = {
            "position": [], "colour": [], "beam": []}
        self.playbacks: list[dict] = [_new_playback(i + 1)
                                      for i in range(PLAYBACK_COUNT)]
        self.programmer: dict[int, dict[str, int]] = {}
        # A timed programmer change (`set_intensity fade=`): the values the
        # heads start FROM, eased into self.programmer over `dur` seconds.
        self._prog_fade: dict | None = None
        self._batching = False
        self.selected: list[int] = []
        self.fx: list[dict] = []            # running effects (see run_fx)
        self._fx_seq = 0
        # the Speed master: every running effect's clock runs at this rate
        # (0.1 = a tenth of the speed, 2 = double) - movement, colour chases,
        # everything, smoothly and without a jump when it changes
        self.speed_master = 1.0
        self._tempo()                      # the beat clock (app/effects/tempo.py)
        # The dance floor as a pan/tilt range per mover (see _floor_limits):
        # movement always fits inside it (floor_safe), and with floor_lock
        # EVERYTHING does - cues, aims, the programmer.
        self.floor_safe = True
        # the strobe safety limit, Hz (0: off): every strobe - buttons, the
        # desk's, a light's own strobe channel - no faster (fxlayer.py)
        self.strobe_cap = self._strobe_cap_load()
        # safe start: going live fades up from black over this long (s)
        self.safe_start_s = self._safe_start_load()
        self.floor_lock = False
        self.autosave_path = Path(autosave_path) if autosave_path else None
        self._autosave_at = 0.0
        self._autosave_dirty = False
        # Autosave writer thread: serialisation under the lock, the disk
        # write off it (see _autosave).
        self._writer: threading.Thread | None = None
        self._writer_event = threading.Event()
        self._writer_stop = threading.Event()
        self._writer_lock = threading.Lock()
        self._writer_pending: str | None = None
        self._writer_busy = False            # the writer has taken a state and is still writing it
        self._writer_path: Path | None = None
        self._start_writer()
        self.master = 100
        self.blackout = False
        self.live = False
        self.show_file: str | None = None
        self.history: list[dict] = []
        self.output = {"running": False, "frames_sent": 0,
                       "simulated_frames": 0, "last_tick_age_ms": None,
                       "drift_ms": 0, "errors": 0, "last_error": None,
                       "hz": float(config.DMX_HZ),
                       "host": f"{config.DMX_HOST}:{config.DMX_PORT}"}

        # the last 10 s of gaps between frames, for the status bar's
        # timing dot (a steady 25 ms at 40 Hz, or the lights stutter)
        self._gaps: collections.deque = collections.deque(maxlen=400)
        self._order = 0
        # Monotonic look-feed sequence (see look_feed); the visualiser
        # interpolates between ticks instead of stepping.
        self._look_seq = 0
        self._look_cache: tuple[float, str, int] | None = None
        self._tick_vals: tuple | None = None    # build_frames' resolved heads
        self._look_cache_lock = threading.Lock()
        self._look_wanted = -1e9
        # Bumped by every successful edit, so a live client knows when the
        # structure (patch, cues, palettes, shows...) needs a full reload.
        self.act_rev = 0
        # the live streams wait on this: an edit wakes them at once, so a
        # press shows on every screen without waiting for the next tick
        self.wake = threading.Condition()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        # Auto-follow: one small ticker thread while any cue stack has
        # follow armed (started lazily, joined on shutdown - no timers
        # are ever created per cue, so nothing can leak).  `self._clock`
        # is injectable so tests drive the deadlines deterministically.
        self._clock = time.monotonic
        # The undo history.  `_undo` holds the state as it was BEFORE each
        # edit, so popping the last entry is the undo; `_redo` mirrors it
        # with the state as it was AFTER, which is what makes redo the
        # exact inverse of undo rather than a second, slightly different
        # operation.  Labels are kept alongside so the UI can say what the
        # next Ctrl+Z will do instead of offering a button that might be a
        # no-op - the thing grandMA's Oops overlay exists for.
        self._undo: list[dict] = []
        self._redo: list[dict] = []
        self._undo_label = ""
        self._redo_label = ""
        # Presets: complete, named looks.  Distinct from palettes, which
        # are one attribute family each.
        self.presets: list[dict] = []
        # Physical channel ranges, per (manufacturer, model, mode).  Only
        # `remap_heads` can make one stale, and that clears it.
        # design / operate / locked.  See LOCK_PATCH / LOCK_LIBRARY: a lock that
        # only says "no" is a lock the operator works around.
        self.lock_state = "design"
        self._lock_hash = ""
        self._range_cache: dict[tuple, dict] = {}
        # Where each (manufacturer, model) profile came from, for the patch
        # sheet.  Same deal as _range_cache: a database read, and the
        # sheet is the only caller.
        self._source_cache: dict[tuple, str] = {}
        self._follow_stop = threading.Event()
        self._follow_thread: threading.Thread | None = None
        self._handlers = {name: getattr(self, "_a_" + name)
                          for name in ACTIONS}
        # A fixture DB write (GDTF import, profile install) must drop our
        # cached definitions, or a re-patch would resolve modes that no
        # longer exist.
        fixtures.on_cache_clear(_FIXTURE_CACHE.clear)
        fixtures.on_cache_clear(self._drop_fixture_caches)
        if restore and self.autosave_path is not None:
            self._restore_autosave()
        self._sync_follow_thread()


    def act_in(self, stroke: str, action: str, params: dict) -> dict:
        """An action that is part of one drag (its number, from the screen)."""
        mark = self.__dict__.setdefault("_stroke", threading.local())
        mark.id = str(stroke or "")[:40]
        try:
            return self.act(action, **params)
        finally:
            mark.id = ""

    def act(self, action: str, **params) -> dict:
        """Run one console action. Always returns a result dict.

        The lock is normally held for the whole call, so a handler that
        blocks on the disk would stall the 40 Hz output thread.  Actions
        listed in SELF_LOCKED_ACTIONS take the lock only around their
        commit phase, so their slow read phase runs unlocked.  Keep I/O
        out of every other handler: they all share the output thread.
        """
        name = str(action)
        careful = self.__dict__.get("_careful")
        if careful:                       # (an AI request at work, shown in the 3D first: app/ai/aipreview.py)
            guard = careful.get(threading.get_ident())
            if guard is not None and not guard.inside:
                return guard.act(name, params)
        if name in SELF_LOCKED_ACTIONS:
            return self._act_self_locked(name, params)
        with self.lock:
            handler = self._handlers.get(name)
            if handler is None:
                res = self._result(name, False, f"unknown action {name!r}")
                self._log(name, False, res["error"])
                return res
            # The lock is checked BEFORE the undo step is taken, so a
            # refused action costs no Ctrl+Z - the same rule as a failed
            # one, for the same reason: an undo step that undoes nothing
            # is a press of Ctrl+Z the operator loses.
            try:
                self._lock_check(name, params)
                self._hold_check(name, params)
            except ValueError as exc:
                res = self._result(name, False, str(exc))
                self._log(name, False, res["error"])
                return res
            # Recorded BEFORE the handler runs, because the point of an undo
            # entry is the state you return TO.  Only on success: a failed
            # action changed nothing, and an undo step for it would be a
            # no-op that still costs the operator one Ctrl+Z.
            undoable = name not in UNDO_EXCLUDED and not self._batching
            pushed = self._push_undo(name) if undoable else False
            # what holds the lock right now: the freeze watchdog names it
            self.__dict__["_acting"] = (name, time.monotonic())
            try:
                extra = handler(**params) or {}
            except Exception as exc:          # noqa: BLE001
                if pushed and self._undo:
                    # The handler may have half-applied before raising, so
                    # put the state back rather than just dropping the step.
                    self._restore_state(self._undo.pop()["state"])
                    self._undo_label = (self._undo[-1]["action"]
                                        if self._undo else "")
                expected = isinstance(exc, (ValueError, TypeError, KeyError,
                                            IndexError))
                res = self._result(name, False, str(exc) if expected else
                                   f"internal error: {exc!r}")
                if not expected:
                    # a bug, not "can't do that": kept for the report, and
                    # the screen's warning badge shows it (res["internal"])
                    from app.system import bugreport
                    bugreport.note_error(name, exc)
                    res["internal"] = True
                self._log(name, False, res["error"])
                return res
            if not extra.get("ok", True) and pushed and self._undo:
                # A handler that reports its own failure without raising.
                self._undo.pop()
                if self._undo:
                    self._undo_label = self._undo[-1]["action"]
            elif pushed and self._undo and name in _UNDO_LIGHTS:
                given = params.get("heads")
                self._undo[-1]["lights"] = len(given if isinstance(given, (list, tuple)) and given else self.selected)
            res = self._result(name, True, None)
            if isinstance(extra, dict):
                res.update(extra)
            self._log(name, True, None, extra.get("summary"))
            if name not in _READ_ONLY and not params.get("dry"):
                self.act_rev += 1
                self._wake_streams()
            if name not in ("status", "timecode_ltc") and not self._batching:
                self._autosave()
            self._sync_follow_thread()        # start/stop the follow ticker
            self._osc_feedback(name, params, res)
            return res

    def act_batch(self, calls: list[dict], label: str = "ai") -> dict:
        """Run several actions as ONE edit: one undo step, all or nothing.

        Used by the AI panel, where one sentence is one intent however many
        engine calls it compiles to.  If any call fails, the state is put
        back as it was before the first one, so a half-applied look can
        never be left on the rig.
        """
        results: list[dict] = []
        with self.lock:
            pushed = self._push_undo(label) if calls else False
            self._batching = True
            try:
                for call in calls:
                    res = self.act(call["action"], **(call.get("params") or {}))
                    results.append({"step": call.get("step"),
                                    "action": call["action"],
                                    "params": call.get("params") or {},
                                    "ok": bool(res.get("ok")),
                                    "summary": str(res.get("summary")
                                                   or res.get("error") or "")})
                    if not res.get("ok"):
                        if pushed and self._undo:
                            self._restore_state(self._undo.pop()["state"])
                            self._undo_label = (self._undo[-1]["action"]
                                                if self._undo else "")
                        return {"ok": False, "executed": len(results) - 1,
                                "steps_run": results, "rolled_back": True,
                                "error": str(res.get("error") or "step failed")}
            finally:
                self._batching = False
            self._autosave()
        return {"ok": True, "executed": len(results), "steps_run": results}

    def _act_self_locked(self, name: str, params: dict) -> dict:
        """Run a two-phase action that locks only its own commit.

        The handler is responsible for taking `self.lock` around every
        mutation (see SELF_LOCKED_ACTIONS), so it can do the slow read
        phase - parsing, SQLite lookups, reading a file - without holding
        up the output thread.  Result assembly, logging and autosave are
        done here, under the lock, once the handler has committed.
        """
        handler = self._handlers.get(name)
        if handler is None:
            with self.lock:
                res = self._result(name, False, f"unknown action {name!r}")
                self._log(name, False, res["error"])
                return res
        # The lock is checked here too.  A self-locked action would
        # otherwise be the way around the lock, and a hole in a safety
        # feature is worse than no safety feature.
        with self.lock:
            try:
                self._lock_check(name, params)
                self._hold_check(name, params)
            except ValueError as exc:
                res = self._result(name, False, str(exc))
                self._log(name, False, res["error"])
                return res
        try:
            extra = handler(**params) or {}
        except Exception as exc:              # noqa: BLE001
            with self.lock:
                res = self._result(name, False, str(exc))
                self._log(name, False, res["error"])
                return res
        with self.lock:
            res = self._result(name, True, None)
            if isinstance(extra, dict):
                res.update(extra)
            self._log(name, True, None, extra.get("summary"))
            # a query (show_versions, show_export) changes nothing: no
            # reload for every client, no autosave
            if name not in _READ_ONLY:
                self.act_rev += 1
                self._wake_streams()
                self._autosave()
                self._sync_follow_thread()
        return res

    def _result(self, action, ok: bool, error) -> dict:
        return {"ok": bool(ok), "action": str(action),
                "simulated": self.dry_run, "engine": "haze",
                "error": error}

    def _log(self, action, ok: bool, error=None, detail=None) -> None:
        entry = {"action": str(action), "ok": bool(ok), "error": error,
                 "simulated": self.dry_run, "at": datetime.now(timezone.utc)
                 .isoformat(timespec="seconds")}
        if detail:
            entry["detail"] = str(detail)[:120]
        self.history.append(entry)
        if self.__dict__.get("_night") is not None:
            self._night_note(entry)            # the night's recap (recap.py)
        if len(self.history) > HISTORY_LIMIT:
            del self.history[:-HISTORY_LIMIT]


    # ------------------------------------------------------------------
    # merge + frame building
    # ------------------------------------------------------------------
    def _active_playbacks(self, now: float) -> list[tuple[int, dict]]:
        active = [pb for pb in self.playbacks
                  if pb["active"] and pb["stack"] and pb["index"] >= 0]
        active.sort(key=lambda p: p.get("order", 0), reverse=True)
        # The level is read HERE and nowhere else on the way to the wire, so
        # this is the one place a crossfade has to be applied.  Doing it in
        # `playback_level` instead - by writing an intermediate value and
        # hoping something animates it - is the version that needs a second
        # clock and a second source of truth, and this file already has one
        # of each for cue fades.
        return [(self._pb_level_now(pb, now), self._pb_values(pb, now))
                for pb in active]

    def _pb_level_now(self, pb: dict, now: float) -> int:
        """A playback's fader level, mid-crossfade if one is running.

        A cue's `fade_s` moves the LOOK.  A crossfade moves the FADER, and
        they are different things: fading a cue in while its playback sits at
        0 does nothing visible, and snapping a fader from 0 to 100 while a
        cue is up punches the whole stack to full.  On a desk both exist and
        they are set independently, so this is per playback.

        With no crossfade set it is instant, which is what every stack did
        before and what an operator wants when they are building: the level
        they asked for, now.
        """
        target = _clamp(pb.get("level", 100), 0, 100)
        xf = pb.get("xfade")
        if not xf:
            return target
        dur = float(xf.get("dur") or 0.0)
        if dur <= 0:
            return target
        t = (now - float(xf["t0"])) / dur
        if t >= 1.0:
            pb["xfade"] = None                    # finished; stop reporting
            return target
        if t <= 0:
            return _clamp(xf.get("from", 0), 0, 100)
        a = float(xf.get("from", 0))
        return int(round(a + (target - a) * t))

    def _pb_values(self, pb: dict, now: float) -> dict:
        """Current (possibly fading) values of one playback."""
        stack, index = pb["stack"], pb["index"]
        if index < 0 or index >= len(stack):
            return {}
        cue = stack[index]
        fade = pb.get("fade")
        target = pb.get("target")
        if target is None:
            target = cue["values"]
        done = pb.get("target_mib") or target      # the fade is over: move in black
        if not fade:
            return done
        dur = float(fade.get("dur") or 0.0)
        parts = fade.get("parts") or {}
        # the cue's delay before it starts, and its fan: each light starting
        # a little after the one before (rank 0..1 across the lights)
        delay, fan, rank = float(fade.get("delay") or 0.0), float(fade.get("fan") or 0.0), fade.get("rank") or {}
        longest = max([dur, *[float(v) for v in parts.values()]])
        if longest + delay + fan <= 0:
            return done
        el0 = now - float(fade["t0"]) - delay
        if el0 >= longest + fan:
            return done
        if el0 <= 0:
            return fade["from"]
        src, dst = fade["from"], target
        out = {}
        for head_no in set(src) | set(dst):
            a, b = src.get(head_no) or {}, dst.get(head_no) or {}
            row = {}
            el = el0 - fan * float(rank.get(head_no, 0.0))
            for attr in set(a) | set(b):
                d = float(parts.get(self.attr_group(attr), dur)) if parts else dur
                t = (1.0 if el > 0 else 0.0) if d <= 0 else max(0.0, min(1.0, el / d))
                v0, v1 = a.get(attr, 0), b.get(attr, 0)
                row[attr] = int(round(v0 + (v1 - v0) * t))
            out[head_no] = row
        return out


    def _resolve_head(self, head: dict, prog: dict,
                      pb_vals: list[tuple[int, dict]],
                      fx_row: dict[str, int] | None = None,
                      over: dict | None = None) -> dict:
        """Final per-role values for one head, through the shared merge.

        Delegated to app/connect/merge.py (see that module for the precedence
        rules) so the wire and the visualiser can never drift apart:
        both call the same function.
        """
        return merge.resolve_head(head, prog, pb_vals, fx_row,
                                  self._master_now(), self.blackout, over, None,
                                  self._gates().get(head["head_no"], 0),
                                  self._rests().get(head["head_no"]),
                                  self._darks().get(head["head_no"]))

    def _programmer_now(self, now: float) -> dict:
        """The programmer as it is at `now`, mid-fade if one is running."""
        fade = self._prog_fade
        if not fade:
            return self.programmer
        t = (now - fade["t0"]) / fade["dur"] if fade["dur"] > 0 else 1.0
        if t >= 1.0:
            self._prog_fade = None
            return self.programmer
        t = max(0.0, t)
        out = {h: dict(row) for h, row in self.programmer.items()}
        for head_no, start in fade["from"].items():
            row = out.setdefault(head_no, {})
            for role, v0 in start.items():
                v1 = row.get(role, 0)
                row[role] = int(round(v0 + (v1 - v0) * t))
        return out

    def build_frames(self, now: float | None = None) -> dict[int, bytearray]:
        """Merge programmer + playbacks + effects into 512-byte frames.

        The hard real-time path: it runs every 25 ms at 40 Hz while HTTP
        threads mutate the patch.  The arithmetic therefore lives in
        app/connect/merge.py as pure functions with no I/O and no state, which
        makes it benchmarkable and testable on its own; this method only
        snapshots the state it needs and hands it over.
        """
        live = now is None                # the real clock: what the 3D can share
        now = time.monotonic() if now is None else now
        patch = self._frame_patch()
        overrides = self._override_vals(now=now)
        kept: dict = {}
        frames = merge.build_frames(patch, self._live_programmer(now),
                                    self._active_playbacks(now),
                                    self._fx_values(now, rig=True),
                                    self._master_now(now), self.blackout,
                                    overrides=overrides, now=now,
                                    gates=self._gates(), rests=self._rests(), darks=self._darks(),
                                    keep=kept)
        # what each head resolved to, for this tick's 3D look (_looks): the
        # same merge, so the screens need not do it all over again.  Stamped
        # when it is ready (Windows' clock steps 16 ms at a time); a frame
        # built for a made-up time is not the look now
        self._tick_vals = ((time.monotonic(), self._tick_key(patch), kept, overrides)
                           if live else None)
        # colour matching scales what the looks / cues / effects ask for; a
        # raw channel the operator holds is written after it, untouched
        self._write_colour_cal(frames)
        if self.strobe_cap:
            self._write_strobe_cap(frames)
        if not self.blackout:
            self._write_raw(frames)
        return frames

    def _tick_key(self, patch: list) -> tuple:
        """What the tick's resolved values depend on beyond the clock.  In
        blind the wire and the 3D differ (the 3D shows the blind
        programmer), so nothing is shared then."""
        return (self.act_rev, id(patch), self.patch_rev, self._master_now(), self.blackout,
                self.__dict__.get("_blind_live") is not None)

    def _raw_holds(self) -> dict:
        """{head_no: {slot: value}}: bytes written straight to the wire,
        under the role layer.  A channel the fixture file never named (a
        `raw` "Control" channel some lights need at a value before they
        light) held at what the operator found on the real light, and the
        light test's per-channel faders while the test is open."""
        cache = getattr(self, "_hold_cache", None)
        if cache and cache[0] == self.patch_rev:
            held = cache[1]
        else:
            held = {}
            for h in self.patch:
                if self._head_class(h) != "light":
                    continue
                hold = (self.head_ranges(h).get("_model") or {}).get("hold") or {}
                for slot, v in hold.items():
                    i = int(slot) - 1
                    if 0 <= i < len(h["map"]) and h["map"][i] in ("raw", "unused"):
                        held.setdefault(h["head_no"], {})[i + 1] = int(v)
            self._hold_cache = (self.patch_rev, held)
        live = self.__dict__.get("_test_raw") or {}
        if not live:
            return held
        out = {n: dict(v) for n, v in held.items()}
        for n, slots in live.items():
            out.setdefault(n, {}).update(slots)
        return out

    def _write_raw(self, frames: dict) -> None:
        holds = self._raw_holds()
        if not holds:
            return
        for h in self.patch:
            slots = holds.get(h["head_no"])
            if not slots:
                continue
            buf = frames.get(h["universe"])
            if buf is None:
                buf = frames[h["universe"]] = bytearray(512)
            base = int(h["address"]) - 1
            for slot, v in slots.items():
                pos = base + int(slot) - 1
                if 0 <= pos < len(buf):
                    buf[pos] = max(0, min(255, int(v)))


    # ------------------------------------------------------------------
    # state feeds
    # ------------------------------------------------------------------
    def _universes(self) -> list[int]:
        return sorted({h["universe"] for h in self.patch}) or [1]

    def _universe_count(self) -> int:
        return max((h["universe"] for h in self.patch), default=0)


ENGINE: Engine | None = None
