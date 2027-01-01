"""Special effects: fire, fog, CO2, sparks, heaters and lasers - what arms, fires and stops them.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import math
import re
import time

from app.connect.merge import FX_OUTPUT_ROLES
from app.engine.base import _OFFISH, _clamp, _truthy
from app.engine.support import LASER_ROLES


class SpecialsMixin:
    # ------------------------------------------------------------------
    # the FX layer: special effects and lasers
    # ------------------------------------------------------------------
    # An effect's output (fire, arm, fog, laser power) moves ONLY here.
    # Light actions never reach it (merge drops every other source), fire
    # and laser need the desk ARMED, every run has a hard time limit even
    # if a button sticks, blackout / Kill FX / loading a show stop it all,
    # and the desk always starts disarmed.
    FX_ARM_S = 600.0

    def _sfx_armed(self, now: float | None = None) -> bool:
        return (time.monotonic() if now is None else now) < self.fx_armed_until

    def _sfx_detail(self, h: dict, role: str) -> dict:
        return self.head_ranges(h).get(role) or {}

    def _sfx_heads(self, heads, kind: str) -> list[dict]:
        """The patched heads among `heads` that can do `kind`."""
        role = {"fire": "fx_fire", "fog": "fog", "laser": "laser_on"}[kind]
        by = {h["head_no"]: h for h in self.patch}

        def can(h):
            if role in h["map"]:
                return True
            # a beam bar: no power channel, its diodes are the output; a
            # laser with no power channel at all: its beam switch is
            return kind == "laser" and (any(r.startswith("laser_beam") for r in h["map"])
                                        or bool(self._laser_switch(h)))
        return [by[n] for n in heads or [] if n in by and can(by[n])]

    def _sfx_limit(self, h: dict, kind: str) -> float:
        role = {"fire": "fx_fire", "fog": "fog", "laser": "laser_on"}[kind]
        d = self._sfx_detail(h, role)
        if kind == "laser":
            # a laser has no time limit of its own (the library's 600 s made
            # lasers go dark mid-set): ARM is its safety - it goes dark the
            # moment effects are disarmed or killed
            return math.inf
        cap = float(d.get("max_s") or {"fire": 3.0, "fog": 20.0}[kind])
        if d.get("fx_kind") == "confetti":
            cap = min(cap, self.fx_loads.get(h["head_no"], cap))
        return max(0.0, cap)

    def _sfx_finish(self, now: float | None = None) -> None:
        """Retire runs whose time is up, and charge confetti tanks."""
        now = time.monotonic() if now is None else now
        for key in [k for k, r in self.fx_runs.items() if now >= r["until"]]:
            self._sfx_end(key, now)

    def _sfx_end(self, key: str, now: float) -> None:
        run = self.fx_runs.pop(key, None)
        if not run:
            return
        used = max(0.0, min(now, run["until"]) - run["since"])
        for n in run["heads"]:
            h = next((x for x in self.patch if x["head_no"] == n), None)
            if h is not None and self._sfx_detail(h, "fx_fire").get("fx_kind") == "confetti":
                full = float(self._sfx_detail(h, "fx_fire").get("max_s") or 30)
                self.fx_loads[n] = max(0.0, self.fx_loads.get(n, full) - used)
        if key in self.quick_active and self.quick_active[key].get("fx_layer"):
            self.quick_active.pop(key, None)
        self.act_rev += 1

    def _fire_steps(self, h: dict) -> list[tuple[int, int, str]]:
        """The firing ranges of a machine's fire channel, lowest first, with
        the name its file gives each: a spark fountain's ten heights, a
        flame's sizes.  [] when it has only one."""
        from app.lights.fixlib import _DANGER_TEXT, _OFF_TEXT
        steps = [(int(lo), int(hi), str(t).strip()) for lo, hi, t in self._sfx_detail(h, "fx_fire").get("caps") or []
                 if not _OFF_TEXT.search(str(t)) and not _DANGER_TEXT.search(str(t))]
        return sorted(steps) if len(steps) >= 2 else []

    _MAINT = re.compile(r"\bclean|\bremove\b|\bpurge|consumable|maintenance|\breset\b|\btest\b", re.I)

    def _fx_channels(self, h: dict) -> list[dict]:
        """An effect machine's channels for the screen, in order: its number,
        its own name, its job (arm / fire / fog / maintenance / setting)."""
        ranges = self.head_ranges(h)
        out = []
        for n, role in enumerate(h["map"], start=1):
            d = ranges.get(role) or {}
            caps = " ".join(str(c[2]) for c in d.get("caps") or [])
            job = ("heater" if role == "fx_arm" and self._is_heater(h) else None) or {"fx_arm": "arm", "fx_fire": "fire", "fog": "fog"}.get(role) or (
                "maintenance" if self._MAINT.search(f"{d.get('name') or ''} {caps}") else "setting")
            out.append({"n": n, "role": role, "name": str(d.get("name") or role.replace("_", " ")).strip()[:40], "job": job})
        return out

    def _fire_names(self, h: dict) -> list[str]:
        """What to call each step on screen: its own name when the steps are
        told apart ("1 m", "Height 3"), else numbered low to high."""
        names = [t for _lo, _hi, t in self._fire_steps(h)]
        if len(set(names)) < len(names) or not all(names):
            word = (names[0] if names and names[0] else "Step").split()[0]
            names = [f"{word} {i}" for i in range(1, len(names) + 1)]
        return names

    def _fire_value(self, h: dict, height=None) -> int:
        """What the fire channel sends: at `height` % of the machine's own
        firing range (a spark fountain low to high), else its plain "fire"."""
        steps = self._fire_steps(h)
        cap = h.get("fire_max")
        if steps and cap is not None:
            # this machine's own limit ("never higher than", for a low ceiling):
            # nothing the desk sends goes above it - a button, the timeline, the AI
            height = min(float(height if height is not None else 0), float(cap))
        if not steps or height is None:
            return int(self._sfx_detail(h, "fx_fire").get("on_value") or 255)
        lo, hi, _t = steps[round(_clamp(float(height), 0, 100) / 100 * (len(steps) - 1))]
        return (lo + hi) // 2

    def _a_fx_height_limit(self, heads=None, height=None, clear=False, **_):
        """The highest a spark / flame / CO2 machine may ever fire (0-100 %
        of its own steps: a low ceiling).  Every shot, button and cue is
        held under it; `clear` removes it."""
        nums = self._sfx_targets(heads)
        rows = [h for h in self.patch if h["head_no"] in nums and len(self._fire_steps(h)) >= 2]
        if not rows:
            raise ValueError("none of those machines has heights to limit")
        for h in rows:
            if _truthy(clear) or height in (None, ""):
                h.pop("fire_max", None)
            else:
                h["fire_max"] = float(_clamp(float(height), 0, 100))
        h0 = rows[0]
        if h0.get("fire_max") is None:
            return {"heads": [h["head_no"] for h in rows], "summary": "height limit removed"}
        names = self._fire_names(h0)
        top = names[round(h0["fire_max"] / 100 * (len(names) - 1))]
        return {"heads": [h["head_no"] for h in rows], "summary": f"never higher than {top} ({len(rows)} machine(s))"}

    def _sfx_start(self, key: str, kind: str, heads, owner: str = "hand",
                  seconds=None, level=100, values=None, height=None) -> bool:
        now = time.monotonic()
        self._sfx_finish(now)
        if kind in ("fire", "laser") and not self._sfx_armed(now):
            return False
        targets = self._sfx_heads(heads, kind)
        if not targets:
            return False
        limit = min(self._sfx_limit(h, kind) for h in targets)
        if seconds is not None:
            limit = min(limit, max(0.2, float(seconds)))
        if limit <= 0:
            return False                         # a confetti tank is empty
        run = self.fx_runs.get(key)
        if run is None:
            run = self.fx_runs[key] = {"kind": kind, "heads": [h["head_no"] for h in targets],
                                       "since": now, "until": now + limit, "owners": set(),
                                       "level": int(_clamp(level, 1, 100)),
                                       "values": dict(values or {})}
            if height not in (None, ""):
                run["height"] = float(_clamp(float(height), 0, 100))
        run["owners"].add(owner)
        self.act_rev += 1
        return True

    def _sfx_stop(self, key: str, owner: str = "hand", force: bool = False) -> None:
        run = self.fx_runs.get(key)
        if run is None:
            return
        run["owners"].discard(owner)
        if force or not run["owners"]:
            self._sfx_end(key, time.monotonic())

    def _sfx_override_vals(self, now: float | None = None) -> dict:
        """{head_no: {role: value}} the FX layer drives right now.  Read
        only (it runs inside build_frames): expired runs are ignored here
        and retired by the next FX action or status read."""
        now = time.monotonic() if now is None else now
        if self.__dict__.get("_fx_quiet"):
            return {}                      # the last frame before output stops: every effect at rest (off)
        armed = self._sfx_armed(now)
        by = {h["head_no"]: h for h in self.patch}
        out: dict[int, dict] = {}
        for h in self.patch:
            if "fx_arm" not in h["map"]:
                continue
            d = self._sfx_detail(h, "fx_arm")
            if self._is_heater(h):
                # a spark machine's HEATER is no safety switch: it keeps the
                # machine ready to fire (minutes to warm from cold), so it stays
                # on from the moment the machine is added - through disarm and
                # blackout - until it is switched off (or Kill FX).  ARM still
                # gates the firing.
                if h.get("heater_on", True):
                    out.setdefault(h["head_no"], {}).update({"fx_arm": int(d.get("on_value") or 255), "_heater": 1})
            elif armed:
                out.setdefault(h["head_no"], {})["fx_arm"] = int(d.get("on_value") or 255)
        if armed:
            # (a laser that can't be switched by itself: what it is set to
            # goes out only now, merge.py)
            for n, rest in self._rests().items():
                if rest.get("_laser_free"):
                    out.setdefault(n, {})["_laser_free"] = 1
        for run in self.fx_runs.values():
            if now >= run["until"] or (run["kind"] != "fog" and not armed):
                continue
            for n in run["heads"]:
                h = by.get(n)
                if h is None:
                    continue
                sets = out.setdefault(n, {})
                if run["kind"] == "fire":
                    sets["fx_fire"] = self._fire_value(h, run.get("height"))
                elif run["kind"] == "fog":
                    off = int(self._sfx_detail(h, "fog").get("off_value") or 0)
                    sets["fog"] = off + round((255 - off) * run["level"] / 100)
                else:
                    # on = the button's own mode, else the programmed/cue mode
                    # (the merge swaps it in), else the fixture's "on" value
                    if "laser_on" in run["values"]:
                        sets["laser_on"] = int(run["values"]["laser_on"])
                    else:
                        sets["laser_on"] = int(self._sfx_detail(h, "laser_on").get("on_value") or 255)
                        sets["_laser_min"] = self._laser_min(h)
                    # a beam bar has no power channel: its diodes read this
                    sets["_laser_live"] = 1
                    beam = next((r for r in h["map"] if r.startswith("laser_beam")), None)
                    if beam:
                        sets["_beam_on"] = int(self._sfx_detail(h, beam).get("on_value") or 255)
                    for role, v in run["values"].items():
                        if role in h["map"]:
                            sets[role] = int(v)
        return out

    def _sfx_public(self) -> dict:
        now = time.monotonic()
        self._sfx_finish(now)
        loads = {}
        for h in self.patch:
            d = self._sfx_detail(h, "fx_fire") if "fx_fire" in h["map"] else {}
            if d.get("fx_kind") == "confetti":
                full = float(d.get("max_s") or 30)
                left = self.fx_loads.get(h["head_no"], full)
                for r in self.fx_runs.values():         # a shot in progress
                    if r["kind"] == "fire" and h["head_no"] in r["heads"]:
                        left -= max(0.0, min(now, r["until"]) - r["since"])
                loads[h["head_no"]] = {"left": round(max(0.0, left), 1), "full": full}
        forever = math.isinf(self.fx_armed_until)
        armed = self._sfx_armed(now)
        return {"armed": armed,
                "armed_for": round(now - getattr(self, "fx_armed_at", now)) if armed else 0,
                "armed_left": 0 if forever else max(0, round(self.fx_armed_until - now)),
                "armed_forever": forever,
                "runs": [{"key": k, "kind": r["kind"], "heads": r["heads"],
                          "left": None if math.isinf(r["until"]) else round(max(0.0, r["until"] - now), 1)}
                         for k, r in self.fx_runs.items()],
                "loads": loads,
                # what each firing machine is (sparks, CO2, flame...) and
                # whether its shot has a height to pick
                "fire": {h["head_no"]: {"kind": self._sfx_detail(h, "fx_fire").get("fx_kind") or "other",
                                        "heights": self._fire_names(h), "channels": self._fx_channels(h),
                                        "max": h.get("fire_max"),
                                        **({"heater": bool(h.get("heater_on", True)),
                                            "heater_for": round(now - self.heater_since.setdefault(h["head_no"], now))
                                            if h.get("heater_on", True) else 0}
                                           if "fx_arm" in h["map"] and self._is_heater(h) else {})}
                         for h in self.patch if "fx_fire" in h["map"]},
                "heads": {h["head_no"]: self._head_class(h) for h in self.patch
                          if self._head_class(h) != "light"}}

    def _sfx_targets(self, heads=None, group=None) -> list[int]:
        if heads is not None:
            nums = [int(x) for x in (heads if isinstance(heads, (list, tuple)) else [heads])]
        elif group is not None:
            nums = self._target_heads({"group": int(group)})
        else:
            nums = list(self.selected) or [h["head_no"] for h in self.patch]
        by = {h["head_no"]: h for h in self.patch}
        return [n for n in nums if n in by and self._head_class(by[n]) != "light"]

    def _a_fx_arm(self, state=True, minutes=None, **_):
        """ARM (or disarm) special effects and lasers.  Fire and laser
        output only work while armed: until a disarm or Kill FX (a laser
        stays on for the set), or for `minutes` when that's given."""
        if _truthy(state):
            if not self._sfx_armed():
                self.fx_armed_at = time.monotonic()      # (a spark machine's heater: warming since)
            if minutes in (None, "") or str(minutes).lower() in ("0", "until", "forever", "show", "none", "-1", "inf"):
                # armed for the whole set: only a disarm or Kill FX ends it
                self.fx_armed_until = math.inf
                return {"armed": True, "summary": "effects ARMED until you disarm"}
            secs = self.FX_ARM_S if minutes in (None, "") else max(30.0, min(12 * 3600.0, float(minutes) * 60))
            self.fx_armed_until = time.monotonic() + secs
            return {"armed": True, "summary": f"effects ARMED for {secs / 60:g} min"}
        self.fx_armed_until = 0.0
        for key in [k for k, r in self.fx_runs.items() if r["kind"] != "fog"]:
            self._sfx_end(key, time.monotonic())
        return {"armed": False, "summary": "effects disarmed"}

    def _a_fx_fire(self, heads=None, group=None, down=True, seconds=None, owner="hand", height=None, **_):
        """Fire SFX (confetti, CO2, flame, sparks) while held, capped at
        each machine's limit.  Needs ARM.  `height` (0-100 %) picks how
        high on a machine with heights (a spark fountain); else its fire."""
        key = f"fire:{owner}"
        if not _truthy(down):
            self._sfx_stop(key, owner, force=True)
            return {"summary": "fire stopped"}
        if not self._sfx_armed():
            raise ValueError("Press Arm FX first (on the right, above the master)")
        nums = self._sfx_targets(heads, group)
        if not self._sfx_start(key, "fire", nums, owner, seconds=seconds, height=height):
            raise ValueError("nothing to fire (no SFX selected, or a confetti tank is empty)")
        return {"summary": f"FIRE on {len(self.fx_runs[key]['heads'])} effect(s)"}

    def _a_fx_fog(self, heads=None, group=None, level=100, seconds=10, down=True, owner="hand", **_):
        """Fog / haze at `level` % for `seconds` (or while held)."""
        key = f"fog:{owner}"
        if not _truthy(down):
            self._sfx_stop(key, owner, force=True)
            return {"summary": "fog stopped"}
        nums = self._sfx_targets(heads, group)
        if not self._sfx_start(key, "fog", nums, owner, seconds=seconds, level=level):
            raise ValueError("no fog or haze machine selected")
        return {"summary": f"fog {int(_clamp(level, 1, 100))}% for {float(seconds or 0):g} s"}

    def _a_fx_laser(self, heads=None, group=None, down=True, seconds=None, values=None, owner="hand", **_):
        """Laser output on while held (pattern etc. from `values` or the
        programmer).  Needs ARM."""
        key = f"laser:{owner}"
        if not _truthy(down):
            self._sfx_stop(key, owner, force=True)
            return {"summary": "laser off"}
        if not self._sfx_armed():
            raise ValueError("Press Arm FX first (on the right, above the master)")
        nums = self._sfx_targets(heads, group)
        vals = {str(k): int(_clamp(v, 0, 255)) for k, v in (values or {}).items()
                if str(k) in LASER_ROLES}
        if not self._sfx_start(key, "laser", nums, owner, seconds=seconds, values=vals):
            raise ValueError("Haze doesn't know what switches this laser on: its fixture file doesn't say. While armed it does what you set"
                             if any(self._laser_unlocked(h) for h in self.patch if h["head_no"] in nums) else "no laser selected")
        return {"summary": f"laser ON ({len(self.fx_runs[key]['heads'])})"}

    # A laser with no output channel (a Laserworld RS400G, a Stairville DJ
    # Lase) switches its beam with a mode / colour / pattern channel whose
    # lowest range is "Laser off", "No beam", "Blackout" or "Blanking" (or
    # "No function" on a "Red laser switched on" channel).  That channel IS
    # its output: off unless armed and fired, like any laser's.
    _SWITCH_OFF = re.compile(r"^\s*(laser\s+)?(off|blackout|blanking|no beam|beam off|no output)\b", re.I)
    _SWITCH_SKIP = frozenset({"laser_x", "laser_y", "laser_rot", "laser_speed", "laser_size"})

    def _laser_switch(self, h: dict) -> dict:
        """{role: (off value, off from, off to, on value)} - the channels that
        switch the beam of a laser with no output channel; {} otherwise."""
        m = h["map"]
        if "laser_on" in m or any(r.startswith("laser_beam") for r in m) \
                or self._head_class(h) != "laser":
            return {}
        out = {}
        for role, d in self.head_ranges(h).items():
            if role not in m or role in self._SWITCH_SKIP or role in FX_OUTPUT_ROLES \
                    or not role.startswith(("fx_", "laser_", "aux")):
                continue
            for raw in d.get("caps_each") or [d.get("caps") or []]:
                caps = [(int(lo), int(hi), str(t)) for lo, hi, t in raw or []]
                zero = next((c for c in caps if c[0] <= 0 <= c[1]), None)
                others = [c for c in caps if c is not zero]
                if zero is None or not others or not (
                        self._SWITCH_OFF.search(zero[2])
                        or (re.match(r"\s*no function", zero[2], re.I)
                            and any(re.search(r"\blaser\b.*\bon\b", c[2], re.I) for c in others))):
                    continue
                on = next((c for c in others if re.search(r"^\s*on\b|switched on", c[2], re.I)), others[0])
                out[role] = (zero[0], zero[0], zero[1], (on[0] + on[1]) // 2)
                break
        return out

    def _laser_unlocked(self, h: dict) -> bool:
        """A laser whose file doesn't say what switches its beam on: there is no
        key to fire it with.  Nothing at all is sent to it while disarmed; armed,
        it does what it is set to (the Laser tab says so)."""
        return self._head_class(h) == "laser" and "laser_on" not in h["map"] \
            and not any(r.startswith("laser_beam") for r in h["map"]) and not self._laser_switch(h)

    def _laser_min(self, h: dict) -> int:
        """The lowest value on a laser's output channel that is not OFF:
        a programmed mode below it is ignored (it would be "off", and the
        output only ever goes off from its own buttons)."""
        d = self._sfx_detail(h, "laser_on")
        for lo, _hi, text in d.get("caps") or []:
            if not _OFFISH.search(str(text)):
                return int(lo)
        return int(d.get("off_value") or 0) + 1

    def _a_fx_kill(self, heaters=True, **_):
        """Stop every effect and laser at once, and disarm (an emergency: a
        spark machine's heater goes off too)."""
        now = time.monotonic()
        self.several_runs = {}          # (nothing waiting may fire after a stop)
        for key in list(self.fx_runs):
            self._sfx_end(key, now)
        self.fx_armed_until = 0.0
        for h in self.patch if _truthy(heaters) else []:
            if "fx_arm" in h["map"] and self._is_heater(h) and h.get("heater_on", True):
                h["heater_on"] = False
                self.heater_since.pop(h["head_no"], None)
        return {"summary": "all effects stopped, disarmed"}

    _HEAT = re.compile(r"pre-?heat|heating|\bheat\b|\bheater", re.I)

    def _is_heater(self, h: dict) -> bool:
        """The machine's arm channel is a heater (a cold spark machine's
        preheat), not a safety switch."""
        d = self._sfx_detail(h, "fx_arm")
        text = f"{d.get('name') or ''} " + " ".join(str(c[2]) for c in d.get("caps") or [])
        return bool(self._HEAT.search(text))

    def _heaters_on(self) -> bool:
        """Any heater the desk keeps on (cached per patch: called every frame)."""
        key = (self.patch_rev if hasattr(self, "patch_rev") else id(self.patch), tuple(h.get("heater_on", True) for h in self.patch))
        if self.__dict__.get("_heat_key") != key:
            self._heat_key = key
            self._heat_any = any("fx_arm" in h["map"] and h.get("heater_on", True) and self._is_heater(h) for h in self.patch)
        return self._heat_any

    def _a_fx_heater(self, heads=None, state=True, **_):
        """Switch a spark machine's heater on or off.  It is on from when the
        machine is added (so one preheated from its own remote stays ready);
        it stays on through disarm and blackout; Kill FX switches it off."""
        nums = self._sfx_targets(heads)
        rows = [h for h in self.patch if h["head_no"] in nums and "fx_arm" in h["map"] and self._is_heater(h)]
        if not rows:
            raise ValueError("none of those machines has a heater")
        on = _truthy(state)
        for h in rows:
            h["heater_on"] = on
            if on:
                self.heater_since.setdefault(h["head_no"], time.monotonic())
            else:
                self.heater_since.pop(h["head_no"], None)
        return {"heads": [h["head_no"] for h in rows],
                "summary": f"heater {'on' if on else 'off'} ({len(rows)} machine(s))"}

    def _a_fx_reload(self, heads=None, **_):
        """Confetti refilled: tanks back to full."""
        nums = self._sfx_targets(heads) if heads is not None else [h["head_no"] for h in self.patch]
        for n in nums:
            self.fx_loads.pop(n, None)
        return {"summary": "confetti reloaded"}

    def _a_fx_status(self, **_):
        return {"sfx": self._sfx_public(), "summary": "effects armed" if self._sfx_armed() else "effects disarmed"}


