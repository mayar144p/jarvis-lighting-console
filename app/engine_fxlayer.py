"""The FX layer: special effects, lasers, the light test and speed calibration.

Part of the Engine class (see app/engine.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import json
import math
import re
import time

from app import fixlib, fixture_kind, fixtures, merge
from app import venue as venue_mod
from app.merge import FX_OUTPUT_ROLES
from app.engine_base import _LEVELS_CACHE, _OFFISH, _clamp, _truthy, attr_domain
from app.engine_support import HTP_ROLES, LASER_ROLES



# Light output for the 3D when a fixture's file doesn't say: lumens per watt
# by kind (an LED engine through its optics; a lamp PAR far less), and a
# whole light's typical output when even its wattage is unknown.
_LM_PER_W = {"moving_spot": 30, "moving_wash": 28, "moving_beam": 30, "moving_hybrid": 28,
             "moving_bar": 25, "par": 22, "par_can": 14, "profile": 40, "fresnel": 30,
             "wash_panel": 25, "cyc": 25, "bar": 22, "strobe": 40, "blinder": 18, "tube": 20,
             "matrix": 18, "followspot": 40, "scanner": 25, "effect": 15, "generic": 25}
_LM_TYPICAL = {"moving_spot": 6000, "moving_wash": 5000, "moving_beam": 4000, "moving_hybrid": 7000,
               "moving_bar": 3000, "par": 1500, "par_can": 3000, "profile": 5000, "fresnel": 3000,
               "wash_panel": 2500, "cyc": 2500, "bar": 1500, "strobe": 8000, "blinder": 4000,
               "tube": 600, "matrix": 1500, "followspot": 15000, "scanner": 2000, "effect": 800,
               "generic": 2000}

class FxLayerMixin:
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
        from app.fixlib import _DANGER_TEXT, _OFF_TEXT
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
                # blackout - until it is switched off (or KILL FX).  ARM still
                # gates the firing.
                if h.get("heater_on", True):
                    out.setdefault(h["head_no"], {}).update({"fx_arm": int(d.get("on_value") or 255), "_heater": 1})
            elif armed:
                out.setdefault(h["head_no"], {})["fx_arm"] = int(d.get("on_value") or 255)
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
        output only work while armed: until a disarm or KILL FX (a laser
        stays on for the set), or for `minutes` when that's given."""
        if _truthy(state):
            if not self._sfx_armed():
                self.fx_armed_at = time.monotonic()      # (a spark machine's heater: warming since)
            if minutes in (None, "") or str(minutes).lower() in ("0", "until", "forever", "show", "none", "-1", "inf"):
                # armed for the whole set: only a disarm or KILL FX ends it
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
            raise ValueError("ARM the effects first")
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
            raise ValueError("ARM the effects first")
        nums = self._sfx_targets(heads, group)
        vals = {str(k): int(_clamp(v, 0, 255)) for k, v in (values or {}).items()
                if str(k) in LASER_ROLES}
        if not self._sfx_start(key, "laser", nums, owner, seconds=seconds, values=vals):
            raise ValueError("no laser selected")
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
        it stays on through disarm and blackout; KILL FX switches it off."""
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

    def _drop_fixture_caches(self) -> None:
        """A profile was imported or edited: open values may have changed."""
        self._range_cache.clear()
        _LEVELS_CACHE.clear()
        self._gate_cache = None
        self._rest_cache = None
        self._hold_cache = None
        self._motion_cache = {}
        self._dark_cache = None

    # -- movement speed, for the visualiser ------------------------------
    def _motion_of(self, head: dict) -> dict:
        """{pan_s, tilt_s} measured for this model, or {} (type defaults)."""
        cache = getattr(self, "_motion_cache", None)
        if cache is None:
            cache = self._motion_cache = {}
        key = (head.get("manufacturer") or "", head.get("model") or "")
        if key not in cache:
            try:
                cache[key] = fixtures.get_motion(self.db_path, *key) or {}
            except Exception:                # the visual is an enhancement
                cache[key] = {}
        return cache[key]

    # -- light output, for the visualiser --------------------------------
    def _photo_of(self, head: dict) -> dict:
        """How much light this model puts out, for the 3D: {lm, lm_from,
        watts, lens, beam}.  Lumens are the operator's correction, else the
        fixture file's, else an estimate from its wattage and kind (else the
        kind's typical output); lens is the file's [min, max] degrees, beam
        the operator's corrected angle."""
        cache = getattr(self, "_photo_cache", None)
        if cache is None:
            cache = self._photo_cache = {}
        key = (head.get("manufacturer") or "", head.get("model") or "")
        if key not in cache:
            try:
                fx = self._fixture_db(*key) or {}
                ph = fixlib.physical(fx.get("source") or "")
            except Exception:                    # the visual is an enhancement
                ph = {}
            try:
                mine = fixtures.get_output(self.db_path, *key) or {}
            except Exception:
                mine = {}
            kind = fixture_kind.describe(head).get("type") or "generic"
            watts = ph.get("watts")
            if mine.get("lm"):
                lm, src = float(mine["lm"]), "yours"
            elif ph.get("lm"):
                lm, src = float(ph["lm"]), "file"
            elif watts:
                lm, src = watts * _LM_PER_W.get(kind, 25), "estimate"
            else:
                lm, src = float(_LM_TYPICAL.get(kind, 2000)), "estimate"
            out = {"lm": round(max(50.0, min(lm, 80000.0))), "lm_from": src}
            if watts:
                out["watts"] = watts
            if ph.get("lens"):
                out["lens"] = ph["lens"]
            if mine.get("beam"):
                out["beam"] = mine["beam"]
            cache[key] = out
        return cache[key]

    def _a_output_get(self, head=None, **_):
        """This model's light output in the 3D: lumens (and where they come
        from: the fixture file, an estimate or yours) and its beam angle."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        p = self._photo_of(h)
        d = fixture_kind.describe(h)
        beam = d.get("beam") or {}
        return {"photo": p, "kind": d.get("label") or "", "type_beam": [beam.get("min"), beam.get("max")],
                "summary": f"{h.get('model')}: {p['lm']} lumens ({p['lm_from']})"}

    def _a_output_set(self, head=None, lumens=None, beam=None, clear=False, **_):
        """Correct how much light this fixture model puts out in the 3D
        (lumens, from its data sheet) and / or its beam angle (degrees).
        Applies to every head of the same model; clear goes back to the
        fixture file (or the estimate)."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        key = (h.get("manufacturer") or "", h.get("model") or "")
        if _truthy(clear):
            fixtures.set_output(self.db_path, *key, None, None)
            self._photo_cache = {}
            return {"photo": self._photo_of(h), "summary": f"{h.get('model')}: light output back to the fixture file"}
        cur = fixtures.get_output(self.db_path, *key) or {}
        lm = cur.get("lm")
        if lumens not in (None, ""):
            lm = float(lumens)
            if not 50 <= lm <= 80000:
                raise ValueError("lumens must be 50 to 80000")
        ang = cur.get("beam")
        if beam not in (None, ""):
            ang = float(beam)
            if not 0.5 <= ang <= 170:
                raise ValueError("the beam angle must be 0.5 to 170 degrees")
        fixtures.set_output(self.db_path, *key, lm, ang)
        self._photo_cache = {}
        self.patch_rev = getattr(self, "patch_rev", 0) + 1
        p = self._photo_of(h)
        return {"photo": p, "summary": f"{h.get('model')}: {p['lm']} lumens"
                + (f", {ang:g} degree beam" if ang else "") + " in the 3D"}

    def _speed_frac(self, head: dict, values: dict) -> float:
        """The pan/tilt speed channel as 0 (fastest) .. 1 (slowest)."""
        if "speed" not in head["map"]:
            return 0.0
        v = max(0, min(255, int(values.get("speed", 0)))) / 255.0
        fast_first = (self.head_ranges(head).get("speed") or {}).get("fast_first")
        return round(v if fast_first is not False else 1.0 - v, 3)

    def _strobe_hz(self, head: dict, values: dict, over: dict | None) -> float:
        """How fast the light is really strobing, 0 for steady.  From a
        strobe button, else the strobe channel inside a range the
        fixture's file marks as strobe (never an 'open' value)."""
        if over and over.get("strobe"):
            return round(float(over["strobe"]), 2)
        if over and over.get("strobe_shown"):       # a strobe on its own channel
            return round(float(over["strobe_shown"]), 2)
        role = self._shutter_role(head)
        if role is None or role not in values:
            return 0.0
        v = max(0, min(255, int(values[role])))
        rng = self.head_ranges(head).get(role) or {}
        if rng.get("strobe_ranges"):
            for band in self._strobe_bands(head, role):
                if band["lo"] <= v <= band["hi"]:
                    pos = (v - band["lo"]) / max(1, band["hi"] - band["lo"])
                    if band["fast_first"]:                       # "fast to slow"
                        pos = 1 - pos
                    return round(max(0.5, band["hz_lo"] + (band["hz_hi"] - band["hz_lo"]) * pos), 2)
            return 0.0
        opened = self._open_value(head, role)
        if v > opened + 8 and v < 248:        # no ranges known: a guess
            return round(1 + 19 * (v - opened) / max(1, 255 - opened), 2)
        return 0.0

    _FAST_SLOW = re.compile(r"fast\W*(?:to|-|>|\u2192)*\W*slow", re.I)
    _SLOW_FAST = re.compile(r"slow\W*(?:to|-|>|\u2192)*\W*fast", re.I)

    def _strobe_fast_first(self, rng: dict, lo: int, hi: int) -> bool:
        """Does this strobe range run fast -> slow?  Its own words say so
        ("Strobe (fast to slow)"); most run slow -> fast."""
        for cap in rng.get("caps") or []:
            try:
                clo, chi, text = int(cap[0]), int(cap[1]), str(cap[2])
            except (TypeError, ValueError, IndexError):
                continue
            if clo <= lo and chi >= hi or lo <= clo <= hi:
                if self._FAST_SLOW.search(text):
                    return True
                if self._SLOW_FAST.search(text):
                    return False
        return False

    # a strobe range whose file doesn't say its Hz: taken as 1 to 20
    STROBE_ASSUMED_HZ = (1.0, 20.0)
    # the desk's own strobe (switching the light on and off) can't go
    # faster: one DMX frame on, one off at 40 frames a second
    DESK_STROBE_MAX_HZ = 20.0

    def _strobe_bands(self, head: dict, role: str) -> list[dict]:
        """Each strobe range of this light's shutter channel: {lo, hi, hz_lo,
        hz_hi, known (the Hz is from the file), plain (an even strobe, not
        random / pulse / ramps), fast_first}."""
        rng = self.head_ranges(head).get(role) or {}
        info = rng.get("strobe_hz") or []
        out = []
        for i, pair in enumerate(rng.get("strobe_ranges") or []):
            try:
                lo, hi = int(pair[0]), int(pair[1])
            except (TypeError, ValueError, IndexError):
                continue
            a, b, plain, ff = (list(info[i]) + [None] * 4)[:4] if i < len(info) and info[i] else (None,) * 4
            if plain is None:          # stored before the Hz was read: its words
                text = " ".join(str(c[2]) for c in rng.get("caps") or []
                                if len(c) > 2 and int(c[0]) <= hi and int(c[1]) >= lo)
                plain = not re.search(r"random|puls|ramp|lightning|sound|music|fast on|slow on", text, re.I)
            if isinstance(a, (int, float)) and isinstance(b, (int, float)) and a != b:
                out.append({"lo": lo, "hi": hi, "hz_lo": float(min(a, b)), "hz_hi": float(max(a, b)),
                            "known": True, "plain": bool(plain), "fast_first": a > b})
            else:
                out.append({"lo": lo, "hi": hi, "hz_lo": self.STROBE_ASSUMED_HZ[0], "hz_hi": self.STROBE_ASSUMED_HZ[1],
                            "known": False, "plain": bool(plain),
                            "fast_first": bool(ff) if ff is not None else self._strobe_fast_first(rng, lo, hi)})
        return out

    def _strobe_band(self, head: dict) -> dict | None:
        """The light's own even strobe range - {role, lo, hi, hz_lo, hz_hi,
        ...} - or None when its file names none."""
        role = self._shutter_role(head)
        if role is None:
            return None
        bands = self._strobe_bands(head, role)
        band = next((b for b in bands if b["plain"]), None)
        return {**band, "role": role} if band else None

    def _own_strobe(self, head: dict) -> dict | None:
        """The strobe range a strobe button drives instead of switching the
        light on and off itself - only once the operator has said this
        model's own strobe really strobes it (Programmer -> Beam): a file
        that doesn't match the real light would turn it off instead."""
        band = self._strobe_band(head)
        if band is None or not (self.head_ranges(head).get(band["role"]) or {}).get("own_strobe"):
            return None
        return band

    def _a_own_strobe(self, head=None, on=True, **_):
        """Strobe buttons on this model use its own strobe channel (even
        flashes, as fast as the light goes), or - off - the desk's strobe
        (switching it on and off, 20 a second at most).  For every head of
        the same model and mode."""
        if head is None:
            head = self._require_selection()[0]["head_no"]
        h = self._head(int(head))
        band = self._strobe_band(h)
        if band is None:
            raise ValueError(f"{h.get('model')}: its file names no strobe range the desk can use")
        on = _truthy(on)
        fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"),
                              band["role"], "own_strobe", True if on else None)
        fixtures.invalidate_cache()
        self._drop_fixture_caches()
        top = f"up to {band['hz_hi']:g} Hz" if band["known"] else "as fast as it goes"
        return {"own": on, "summary": f"{h.get('model')}: strobe buttons use its own strobe ({top})" if on
                else f"{h.get('model')}: strobe buttons use the desk strobe (20 Hz at most)"}

    @staticmethod
    def _strobe_dmx(band: dict, hz: float) -> int:
        """The value in this strobe range for `hz` (its fastest beyond it)."""
        span = band["hz_hi"] - band["hz_lo"]
        f = 1.0 if span <= 0 else max(0.0, min(1.0, (float(hz) - band["hz_lo"]) / span))
        if band["fast_first"]:
            f = 1.0 - f
        return int(round(band["lo"] + (band["hi"] - band["lo"]) * f))

    def _own_strobes(self, out: dict) -> None:
        """A strobe on a light (a button, a fader, the desk strobe) runs on
        the light's own strobe channel when it has one: even flashes, as
        fast as the light can go.  Otherwise the desk switches it on and
        off, which can't go past 20 a second."""
        by = None
        for n, o in out.items():
            hz = o.get("strobe")
            if not hz:
                continue
            if by is None:
                by = {h["head_no"]: h for h in self.patch}
            head = by.get(n)
            own = self._own_strobe(head) if head is not None else None
            cap = float(self.__dict__.get("strobe_cap") or 0)
            if cap:
                hz = min(float(hz), cap)
            if own is None:
                o["strobe"] = min(float(hz), self.DESK_STROBE_MAX_HZ)
                continue
            o.setdefault("set", {})[own["role"]] = self._strobe_dmx(own, float(hz))
            o["strobe_shown"] = min(float(hz), own["hz_hi"])     # for the 3D view
            o.pop("strobe", None)

    # -- the strobe safety limit ---------------------------------------------
    # Flashing faster than about three times a second can bring on a seizure
    # in people with photosensitive epilepsy; UK broadcast rules and venue
    # guidance use 3 a second.  With the limit on, nothing the desk sends
    # strobes faster: buttons and the desk strobe are slowed, and a light's
    # own strobe channel set faster (in a cue, by hand) is turned down to it.
    SAFE_STROBE_HZ = 3.0

    def _strobe_cap_file(self):
        from app import config as _config
        return _config.DATA / "safety.json"

    def _strobe_cap_load(self) -> float:
        try:
            return float(json.loads(self._strobe_cap_file().read_text(encoding="utf-8")).get("strobe_hz") or 0)
        except (OSError, ValueError, TypeError, AttributeError):
            return 0.0

    def _a_strobe_limit(self, hz=None, safe=None, **_):
        """The strobe safety limit: safe=true (3 a second - photosensitive
        safe), hz=N (2-20), or off (hz=0).  Kept for this desk, not the show."""
        if safe is not None:
            cap = self.SAFE_STROBE_HZ if _truthy(safe) else 0.0
        elif hz is not None:
            cap = float(hz)
            if cap and not 2.0 <= cap <= 20.0:
                raise ValueError("the strobe limit is 2 to 20 flashes a second (or 0: off)")
        else:
            raise ValueError("say safe=true, hz=N or hz=0")
        self.strobe_cap = cap
        self._safety_save(strobe_hz=cap)          # (merged: safe start is kept there too)
        return {"strobe_cap": cap, "summary": f"strobes at most {cap:g} a second" if cap else "strobe limit off"}

    def _write_strobe_cap(self, frames: dict) -> None:
        """A light's own strobe channel faster than the limit: turned down."""
        cap = float(self.strobe_cap or 0)
        for h in self.patch:
            role = self._shutter_role(h)
            buf = frames.get(h["universe"])
            if role is None or buf is None or role not in h["map"]:
                continue
            pos = h["address"] - 1 + h["map"].index(role)
            if not 0 <= pos < len(buf):
                continue
            v = buf[pos]
            if self._strobe_hz(h, {role: v}, None) <= cap:
                continue
            band = next((b for b in self._strobe_bands(h, role) if b["lo"] <= v <= b["hi"]), None)
            if band is not None:
                buf[pos] = self._strobe_dmx(band, max(band["hz_lo"], min(cap, band["hz_hi"])))
                if self._strobe_hz(h, {role: buf[pos]}, None) > cap + 0.5:
                    buf[pos] = self._open_value(h, role)       # its slowest is still too fast: steady
            else:
                # no ranges in its file: the same guess _strobe_hz makes (1-20 a second)
                opened = self._open_value(h, role)
                buf[pos] = max(opened + 9, int(opened + (cap - 1) / 19 * (255 - opened)))
                if self._strobe_hz(h, {role: buf[pos]}, None) > cap + 0.5:
                    buf[pos] = opened

    def strobe_steps(self, head: dict, role: str) -> dict:
        """{off, slow, medium, fast}: DMX values for the programmer's strobe
        buttons, inside this light's own first strobe range and the right
        way round - fixed numbers (64 / 160 / 250) landed outside the range
        or in another program on lights like the Intimidator Wave 360."""
        rng = self.head_ranges(head).get(role) or {}
        off = self._open_value(head, role)
        ranges = rng.get("strobe_ranges") or []
        if ranges:
            # its even strobe (not a random / pulse range that comes first)
            bands = self._strobe_bands(head, role)
            band = next((b for b in bands if b["plain"]), bands[0] if bands else None)
            lo, hi = (band["lo"], band["hi"]) if band else (int(x) for x in ranges[0])
            at = lambda f: int(round(lo + (hi - lo) * f))  # noqa: E731
            if (band["fast_first"] if band else self._strobe_fast_first(rng, lo, hi)):
                return {"off": off, "slow": at(0.95), "medium": at(0.5), "fast": at(0.05)}
            return {"off": off, "slow": at(0.05), "medium": at(0.5), "fast": at(0.95)}
        lo = max(off + 8, 64)
        return {"off": off, "slow": lo, "medium": round((lo + 255) / 2), "fast": 250}

    def _a_motion_set(self, head=None, pan_s=None, tilt_s=None, clear=False, **_):
        """Store how long this fixture model takes for a full pan and a
        full tilt at top speed (seconds), so the visualiser moves it at
        the real speed.  Applies to every head of the same model."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        if _truthy(clear):
            fixtures.set_motion(self.db_path, h.get("manufacturer"), h.get("model"), None, None)
            self._motion_cache = {}
            return {"summary": f"{h.get('model')}: movement back to defaults"}
        vals = {}
        for key, v in (("pan_s", pan_s), ("tilt_s", tilt_s)):
            if v is None or v == "":
                vals[key] = self._motion_of(h).get(key)
                continue
            f = float(v)
            if not 0.2 <= f <= 60:
                raise ValueError(f"{key.split('_')[0]} time must be 0.2 to 60 seconds")
            vals[key] = round(f, 2)
        fixtures.set_motion(self.db_path, h.get("manufacturer"), h.get("model"),
                            vals["pan_s"], vals["tilt_s"])
        self._motion_cache = {}
        parts = [f"{k.split('_')[0]} {v:g} s" for k, v in vals.items() if v]
        return {"motion": vals, "summary": f"{h.get('model')}: full " + ", ".join(parts)}

    def _open_known(self, head: dict, role: str) -> bool:
        """Does Haze KNOW which value opens this shutter (file, profile
        or the operator), rather than assuming 0?"""
        rng = self.head_ranges(head).get(role) or {}
        return (rng.get("open_from") is not None
                or self._profile_levels(head)[1].get(role) not in (None, 0)
                or bool(rng.get("strobe_ranges")))

    def _gate_info(self, h: dict) -> dict | None:
        """{role, open, known} for a light with a shutter/strobe channel."""
        role = self._shutter_role(h)
        if role is None or self._head_class(h) != "light":
            return None
        return {"role": role, "open": self._open_value(h, role), "known": self._open_known(h, role),
                "tested": self._tested(h)}

    # -- "Test this light": catch a bad fixture file at setup, not at the gig
    def _open_candidates(self, h: dict, role: str) -> list[int]:
        """Shutter values worth trying, most likely first: the file's own
        'open' ranges, then its other steady ranges, then the values
        manufacturers commonly use."""
        caps = (self.head_ranges(h).get(role) or {}).get("caps") or []
        out: list[int] = []
        words_open = re.compile(r"\bopen\b|\bon\b|no strobe|strobe off|shutter open", re.I)
        steady = re.compile(r"strobe|pulse|random|closed|\boff\b|blackout|reset|sound|effect", re.I)
        for lo, hi, text in caps:
            if words_open.search(str(text)) and not re.search(r"clos", str(text), re.I):
                out.append((int(lo) + int(hi)) // 2)
        for lo, hi, text in caps:
            if not steady.search(str(text)):
                out.append((int(lo) + int(hi)) // 2)
        out += [0, 5, 8, 12, 20, 32, 255, 250, 128, 64]
        seen, uniq = set(), []
        for v in out:
            v = int(_clamp(v, 0, 255))
            if v not in seen:
                seen.add(v)
                uniq.append(v)
        return uniq[:14]

    _HUNT_SKIP = {"pan", "tilt", "speed", "red", "green", "blue", "white", "amber", "uv",
                  "cyan", "magenta", "yellow", "cto", "lime", "indigo"}

    def _hunt_list(self, h: dict) -> list[dict]:
        """When the shutter values did not light it: every other channel,
        one at a time, at the value most likely to mean lamp on / open
        (from its own ranges) and at full - the operator watches the real
        light.  Catches a shutter the file did not name as one, a lamp-on
        control, and a mode whose channels sit elsewhere."""
        gate = self._shutter_role(h)
        ranges = self.head_ranges(h)
        lit = set(self._intensity_roles(h))
        out = []
        for role in dict.fromkeys(h["map"]):
            if (role in self._HUNT_SKIP or role in lit or role.endswith("_fine") or role == gate
                    or role.startswith("_") or role in ("raw", "unused")):
                continue
            vals = []
            for lo, hi, text in (ranges.get(role) or {}).get("caps") or []:
                t = str(text).lower()
                if re.search(r"\b(open|on|lamp on|no strobe|strobe off)\b", t) and "clos" not in t:
                    vals.append((int(lo) + int(hi)) // 2)
            vals.append(255)
            for v in list(dict.fromkeys(vals))[:2]:
                out.append({"role": role, "value": v, "label": (ranges.get(role) or {}).get("label") or role})
        return out[:24]

    def _test_slots(self, h: dict) -> list[dict]:
        """Every DMX channel of the head: its label, role, address and the
        byte on the wire now - the light test's channel faders."""
        labels = fixtures.mode_channels(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"))
        buf = self.build_frames().get(h["universe"])
        base = int(h["address"]) - 1
        return [{"n": i + 1, "abs": base + i + 1, "role": role,
                 "label": (labels[i] if i < len(labels) else "") or role,
                 "value": int(buf[base + i]) if buf is not None and base + i < len(buf) else 0}
                for i, role in enumerate(h["map"])]

    def _tested(self, h: dict) -> bool:
        return bool((self.head_ranges(h).get("_model") or {}).get("tested"))

    def _a_light_test(self, head=None, step="start", value=None, hex=None, role=None, slot=None, **_):
        """Drive one head through the setup test: start (full, open,
        white, centred), open (try a shutter value), pan / tilt (a
        position 0..1), colour (a hex), end (give it back)."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        if self._head_class(h) != "light":
            raise ValueError("lasers and effects are tested from their own tabs, armed")
        n = h["head_no"]
        saved = self.__dict__.setdefault("_test_saved", {})
        step = str(step)
        gate = self._shutter_role(h)
        if step == "end":
            self.__dict__.get("_test_hunt", {}).pop(n, None)
            self.__dict__.get("_test_raw", {}).pop(n, None)
            if n in saved:
                before = saved.pop(n)
                if before:
                    self.programmer[n] = before
                else:
                    self.programmer.pop(n, None)
            return {"summary": f"#{n} back to what it was doing"}
        if n not in saved:
            saved[n] = dict(self.programmer.get(n) or {})
        if step == "start":
            self.programmer[n] = {}
            for role, v in {**self._level_values(h, 100), **self._white_values(h)}.items():
                self._set_programmer(n, role, v)
            for axis in ("pan", "tilt"):
                if axis in h["map"]:
                    self._set_programmer(n, axis, attr_domain(h, axis) // 2)
            if "speed" in h["map"]:
                fast_first = (self.head_ranges(h).get("speed") or {}).get("fast_first")
                self._set_programmer(n, "speed", 0 if fast_first is not False else 255)
            if gate:
                self._set_programmer(n, gate, self._open_value(h, gate))
            colour = [r for r in ("red", "green", "blue", "wheel", "cyan") if r in h["map"]]
            reps = merge._repeated(h["map"])
            strobe = None
            if gate and ((self.head_ranges(h).get(gate) or {}).get("strobe_ranges") or gate == "strobe"):
                strobe = self.strobe_steps(h, gate)
            return {"head": n, "model": h.get("model"), "gate": gate,
                    # the light's own modes, to match the one set on the light
                    "modes": self._model_modes(h), "fixture_id": self._fixture_id_of(h),
                    "heads": max([reps.get("tilt", 1), reps.get("pan", 1), reps.get("red", 1), 1]),
                    "strobe": strobe,
                    "open": self._open_value(h, gate) if gate else None,
                    "open_known": self._open_known(h, gate) if gate else True,
                    "candidates": self._open_candidates(h, gate) if gate else [],
                    "hunt": self._hunt_list(h),
                    # its colour-macro channel's 0 says nothing: ask (A8.10)
                    "zero": self.zero_question(h),
                    "slots": self._test_slots(h),
                    "pan": "pan" in h["map"], "tilt": "tilt" in h["map"],
                    "colour": bool(colour), "mixing": "red" in h["map"] or "cyan" in h["map"],
                    "channels": len(h["map"]), "mode": h.get("mode"),
                    "address": f"{h['universe']}.{h['address']}",
                    "summary": f"#{n} lit white and centred for the test"}
        if step == "open":
            if not gate:
                raise ValueError("this light has no shutter channel")
            self._set_programmer(n, gate, int(_clamp(value, 0, 255)))
            return {"summary": f"shutter at {int(_clamp(value, 0, 255))}"}
        if step in ("pan", "tilt"):
            if step not in h["map"]:
                raise ValueError(f"this light has no {step}")
            frac = max(0.0, min(1.0, float(value if value is not None else 0.5)))
            self._set_programmer(n, step, int(round(attr_domain(h, step) * frac)))
            return {"summary": f"{step} to {round(frac * 100)}%"}
        if step == "raw":
            # one DMX channel of this head, straight to the wire (slot 1 =
            # its start address): finds what the REAL light needs even when
            # the file's channel list, or its mode, is wrong
            live = self.__dict__.setdefault("_test_raw", {})
            if value is None and slot is None:
                live.pop(n, None)
                return {"summary": "channel faders off"}
            s = int(slot or 0)
            if not 1 <= s <= len(h["map"]):
                raise ValueError(f"slot is 1..{len(h['map'])}")
            if value is None:
                live.get(n, {}).pop(s, None)
                return {"summary": f"channel {s} back to the show"}
            v = int(_clamp(value, 0, 255))
            live.setdefault(n, {})[s] = v
            return {"summary": f"channel {s} (DMX {int(h['address']) + s - 1}) at {v}"}
        if step == "keep":
            # what the faders found, kept for the model: a named channel
            # becomes its role's rest/open value, an unnamed one is held
            live = dict(self.__dict__.get("_test_raw", {}).get(n) or {})
            if not live:
                raise ValueError("move a channel fader first")
            kept, hold = [], {}
            for s, v in sorted(live.items()):
                role = h["map"][s - 1]
                if role in ("raw", "unused"):
                    hold[str(s)] = v
                elif role in HTP_ROLES or role in ("pan", "tilt", "speed") or role.endswith("_fine"):
                    continue                      # the show drives these
                else:
                    fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"),
                                          h.get("mode"), role, "open_from", v)
                kept.append(f"ch {s} = {v}")
            if hold:
                old = (self.head_ranges(h).get("_model") or {}).get("hold") or {}
                fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"),
                                      h.get("mode"), "_model", "hold", {**old, **hold})
            fixtures.invalidate_cache()
            self._drop_fixture_caches()
            return {"kept": kept, "summary": f"{h.get('model')}: kept " + (", ".join(kept) or "nothing")}
        if step == "channel":
            # one other channel at a value; the one tried before goes back
            role = str(role or "")
            if role and role not in h["map"]:
                raise ValueError(f"this light has no {role} channel")
            start = self.__dict__.setdefault("_test_hunt", {})
            prev = start.pop(n, None)
            if prev:
                prole, pval = prev
                if pval is None:
                    (self.programmer.get(n) or {}).pop(prole, None)
                else:
                    self._set_programmer(n, prole, pval)
            if not role or value is None:
                return {"summary": "channels back"}
            start[n] = (role, (self.programmer.get(n) or {}).get(role))
            self._set_programmer(n, role, int(_clamp(value, 0, 255)))
            return {"summary": f"{role} at {int(_clamp(value, 0, 255))}"}
        if step == "colour":
            for role, v in self._colour_values(h, str(hex or "#ffffff")).items():
                self._set_programmer(n, role, v)
            return {"summary": f"colour {hex}"}
        if step == "strobe":
            # fast / slow / off, from the light's own strobe range
            if not gate:
                raise ValueError("this light has no strobe")
            steps = self.strobe_steps(h, gate)
            speed = str(value or "off")
            if speed not in steps:
                raise ValueError("strobe is fast, medium, slow or off")
            self._set_programmer(n, gate, steps[speed])
            return {"summary": f"strobe {speed} ({gate} {steps[speed]})"}
        raise ValueError("step is start, open, channel, raw, keep, pan, tilt, colour, strobe or end")

    def _model_modes(self, h: dict) -> list[dict]:
        """[{name, channels}] for every mode of this light's model."""
        try:
            with fixtures.db(self.db_path) as conn:
                fid = self._fixture_id_of(h, conn)
                if fid is None:
                    return []
                rows = conn.execute("SELECT name, channel_count FROM modes WHERE fixture_id = ? ORDER BY id",
                                    (fid,)).fetchall()
            return [{"name": r["name"], "channels": r["channel_count"]} for r in rows]
        except Exception:                  # noqa: BLE001 - a nicety: the test still runs
            return []

    def _fixture_id_of(self, h: dict, conn=None):
        def look(c):
            r = c.execute("SELECT id FROM fixtures WHERE manufacturer = ? AND model = ? ORDER BY id DESC LIMIT 1",
                          (h.get("manufacturer"), h.get("model"))).fetchone()
            return r["id"] if r else None
        try:
            if conn is not None:
                return look(conn)
            with fixtures.db(self.db_path) as c:
                return look(c)
        except Exception:                  # noqa: BLE001
            return None

    def _a_light_tested(self, head=None, light=True, move=True, colour=True, strobe=True, **_):
        """Record the result: a model that passed is not asked about again."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        ok = _truthy(light) and _truthy(move) and _truthy(colour) and _truthy(strobe)
        fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"),
                              "_model", "tested", bool(ok))
        fixtures.invalidate_cache()
        advice = []
        if not _truthy(light):
            advice.append("It never lit: check its DMX address and cable, that it is in DMX mode, "
                          "and (on a discharge lamp) that the lamp is struck.")
        if not _truthy(move) or not _truthy(colour):
            advice.append(f"Moved or coloured wrongly: the light's channel mode must match the desk's "
                          f"({h.get('mode')}, {len(h['map'])} channels) - set it on the light's "
                          f"menu, or re-add it in the mode the light shows.")
        if not _truthy(strobe) and _truthy(move) and _truthy(colour):
            advice.append("The strobe was wrong but the rest was right: its file may describe the strobe "
                          "wrongly - report it (right-click the light -> Report a problem) so it's fixed for everyone.")
        return {"tested": ok, "advice": advice,
                "summary": f"{h.get('model')}: " + ("passed the test" if ok else "needs attention")}

    def _a_zero_dark(self, head=None, dark=None, **_):
        """The answer to "with its colour channel at 0, is the real light
        dark?" (A8.10), kept for every head of the same model and mode.
        dark=None forgets it."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        q = self.zero_question(h)
        if q is None:
            raise ValueError(f"{h.get('model')}: its file already says what 0 does - nothing to ask")
        ans = None if dark is None else _truthy(dark)
        fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"),
                              "_model", "zero_dark", ans)
        fixtures.invalidate_cache()
        self._drop_fixture_caches()
        what = ("forgotten" if ans is None else
                "dark at 0: Full lights it, Out and Blackout darken it" if ans else
                "lit at 0 (its open white)")
        return {"dark": ans, "summary": f"{h.get('model')}: {what}"}

    def _a_remember_open(self, head=None, value=None, role=None, **_):
        """The value that opens this light's shutter, found on the real
        light: saved for every head of the same model and mode, so Full
        lights it from now on."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        if role:
            if role not in h["map"]:
                raise ValueError(f"this light has no {role} channel")
        else:
            role = self._shutter_role(h)
        if role is None:
            raise ValueError("this light has no shutter or strobe channel")
        if value is None:
            value = (self.programmer.get(h["head_no"]) or {}).get(role)
        if value is None:
            raise ValueError("slide the shutter until the light comes on first")
        v = int(_clamp(value, 0, 255))
        fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"),
                              h.get("mode"), role, "open_from", v)
        fixtures.invalidate_cache()
        self._drop_fixture_caches()
        return {"summary": f"{h.get('model')}: {role} opens at {v} - Full will light it"}

    def _a_motion_get(self, head=None, **_):
        """This model's measured full pan/tilt times (null = type default)."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        m = self._motion_of(h)
        return {"motion": {"pan_s": m.get("pan_s"), "tilt_s": m.get("tilt_s")},
                "axes": [a for a in ("pan", "tilt") if a in h["map"]],
                "summary": f"{h.get('model')}: " + (", ".join(
                    f"{k[:-2]} {v:g} s" for k, v in m.items() if v) or "not calibrated")}

    def _a_motion_test(self, head=None, axis="pan", to="start", **_):
        """Calibration move: one head's pan (or tilt) to one end of its
        travel at top speed, the other axis centred and the lamp open.
        The head's own programmer values are restored by motion_test_end."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        axis = str(axis)
        if axis not in ("pan", "tilt") or axis not in h["map"]:
            raise ValueError(f"this fixture has no {axis}")
        n = h["head_no"]
        saved = self.__dict__.setdefault("_motion_saved", {})
        if n not in saved:
            saved[n] = dict(self.programmer.get(n) or {})
        other = "tilt" if axis == "pan" else "pan"
        full = attr_domain(h, axis)
        self._set_programmer(n, axis, 0 if str(to) == "start" else full)
        if other in h["map"]:
            self._set_programmer(n, other, attr_domain(h, other) // 2)
        if "speed" in h["map"]:
            fast_first = (self.head_ranges(h).get("speed") or {}).get("fast_first")
            self._set_programmer(n, "speed", 0 if fast_first is not False else 255)
        for role, v in self._level_values(h, 100).items():
            self._set_programmer(n, role, v)
        gate = self._shutter_role(h)
        if gate:                              # lit and steady, never strobing
            self._set_programmer(n, gate, self._open_value(h, gate))
        return {"summary": f"#{n} {axis} to the {'start' if str(to) == 'start' else 'end'}"}

    def _a_motion_test_end(self, head=None, **_):
        """Give the head back exactly what it had before the test."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        n = h["head_no"]
        saved = self.__dict__.setdefault("_motion_saved", {})
        if n in saved:
            before = saved.pop(n)
            if before:
                self.programmer[n] = before
            else:
                self.programmer.pop(n, None)
        return {"summary": f"#{n} back to what it was doing"}

    def _quick_public(self) -> dict:
        return {"buttons": [{**b, "pic": pic} if (pic := self._quick_pic(b)) else dict(b) for b in self.quick],
                "active": sorted(self.quick_active),
                "names": dict(getattr(self, "quick_names", {}) or {}),
                "profile": self._profiles()["active"], "profiles": list(self._profiles()["order"]),
                "pages": self.QUICK_PAGES, "slots": self.QUICK_SLOTS,
                "layout": self._quick_layouts(), "layout_default": dict(self.LAYOUT_DEFAULT),
                "quant": float(self.__dict__.get("quick_quant", 0.0)),
                "pending": sorted(self.__dict__.get("quick_pending") or {}),
                "editing": self.__dict__.get("quick_editing"),
                "faders": dict(self.__dict__.get("fader_vals") or {})}

    # height of the tilt axis above the base, per 3D model (web/js/stage/models.js)
    _AIM_PIVOT = {"moving_spot": 0.465, "moving_hybrid": 0.502, "moving_beam": 0.378,
                  "moving_wash": 0.402, "moving_bar": 0.372, "scanner": 0.095}

    def _aim_solve(self, h: dict, tx: float, ty: float, tz: float,
                   near: tuple[float, float] | None = None, closest: bool = False):
        """(pan frac, tilt frac, pan deg, tilt deg) that point head `h` at a
        point in the room, from where it hangs and which way up it is, or
        None if it can't reach it.  `near` (degrees) picks, of the several
        pan/tilt pairs that reach a point, the one closest to it - so a set
        of points (the corners of the dance floor) is reached without the
        head flipping between them."""
        import math
        if "pan" not in h["map"] or "tilt" not in h["map"]:
            return None
        # how it is mounted (hung, standing, on its back, on a boom...): the
        # 3D turns its model by the same table (venue.HANG_BASE)
        hang = venue_mod.hang_of(h)
        # the tilt axis, where the 3D model has it (measured off each model):
        # a spot's is higher than a wash's; a scanner's mirror sits low and
        # in front of its lamp housing
        d = fixture_kind.describe(h)
        pivot = 0.372 if d.get("heads") else self._AIM_PIVOT.get(d["type"], 0.4)
        ahead = 0.14 if d["type"] == "scanner" else 0.0
        # which way its base faces (a turned truss turns its lights): the
        # target is worked out in the light's own frame, as the 3D turns its
        # holder - so the DMX points the real light where the 3D shows
        yaw = math.radians(self._head_yaw(h))
        cy_, sy_ = math.cos(yaw), math.sin(yaw)
        # the tilt axis (and a scanner's mirror), turned as it is mounted, then as its truss
        bx, by, bz = venue_mod.hang_turn(hang, (0.0, pivot, ahead))
        ox, oy, oz = h["x"] + bx * cy_ + bz * sy_, h["y"] + by, h["z"] - bx * sy_ + bz * cy_
        wx, dy, wz = tx - ox, ty - oy, tz - oz
        dx, dz = wx * cy_ - wz * sy_, wx * sy_ + wz * cy_
        n = math.sqrt(dx * dx + dy * dy + dz * dz) or 1.0
        dx, dy, dz = dx / n, dy / n, dz / n
        lx, ly, lz = venue_mod.hang_unturn(hang, (dx, dy, dz))
        t0 = math.degrees(math.acos(max(-1.0, min(1.0, ly))))
        p0 = math.degrees(math.atan2(lx, lz))
        pmin, pmax, tmin, tmax = self._aim_span(h)
        if d["type"] == "scanner":
            # a mirror scanner throws its beam FORWARD (+z) at rest: pan
            # swings it sideways, tilt dips it (the 3D model's convention)
            p0 = math.degrees(math.atan2(lx, lz))
            t0 = math.degrees(math.asin(max(-1.0, min(1.0, -ly))))
            cands = [(p0, t0)]
        else:
            cands = [(p0 + k * 360, t0) for k in (-1, 0, 1)]
            cands += [(p0 + 180 + k * 360, -t0) for k in (-2, -1, 0, 1)]
        # lined up with the real light (Line up...): where ITS pan/tilt
        # zero really is, so the DMX sent lands on the spot
        off = h.get("align") or {}
        op, ot = float(off.get("pan") or 0.0), float(off.get("tilt") or 0.0)
        if op or ot:
            cands = [(p - op, t - ot) for p, t in cands]
        fits = [(p, t) for p, t in cands
                if pmin - 0.5 <= p <= pmax + 0.5 and tmin - 0.5 <= t <= tmax + 0.5]
        if not fits and closest:
            # out of reach: point as near to it as the light can go (never
            # leave it at home, pointing at the roof)
            fits = [(min(pmax, max(pmin, p)), min(tmax, max(tmin, t))) for p, t in cands]
            fits = [min(fits, key=lambda c: min(abs(c[0] - p) + abs(c[1] - t) for p, t in cands))]
            h_clamped = True
        else:
            h_clamped = False
        if not fits:
            return None
        if near is not None:
            p, t = min(fits, key=lambda c: abs(c[0] - near[0]) + abs(c[1] - near[1]))
        else:
            p, t = min(fits, key=lambda c: abs(c[0]) + abs(c[1]) * 0.25)
        # the programmer's (logical) values: the output flips an inverted or
        # swapped light ONCE on the way out (merge.py).  Flipping here too
        # cancelled it - the real light was sent the plain value and went
        # the other way while the 3D showed it right
        fp = (p - pmin) / ((pmax - pmin) or 1)
        ft = (t - tmin) / ((tmax - tmin) or 1)
        if h_clamped:
            return fp, ft, p, t, "clamped"
        return fp, ft, p, t

    def _aim_span(self, h: dict) -> tuple[float, float, float, float]:
        """(pan lo, pan hi, tilt lo, tilt hi) in degrees: the light's own
        travel, or the usual 540 / 270 when its file doesn't say."""
        ranges = self.head_ranges(h)
        pr = ranges.get("pan") or {}
        tr = ranges.get("tilt") or {}
        pmin, pmax = ((pr["min"], pr["max"]) if pr.get("unit") == "degree"
                      and pr.get("min") is not None else (-270.0, 270.0))
        tmin, tmax = ((tr["min"], tr["max"]) if tr.get("unit") == "degree"
                      and tr.get("min") is not None else (-135.0, 135.0))
        return float(pmin), float(pmax), float(tmin), float(tmax)

    # spots that make good line-up marks: the dance floor, the DJ, the stage,
    # the operator's own taped marks - where this light plays; the bar or the
    # VIP (maybe another room) only when nothing else is reachable
    LINEUP_MAIN = ("floor", "front", "back", "left", "right", "middle", "dj", "stage")

    def _lineup_marks(self, h: dict, avoid: tuple | None = None) -> list[dict]:
        """The two marks this light should be lined up on: ones it can really
        reach at a steep enough angle (a beam skimming the floor far away is
        a long smear, no good to aim by), as far apart as such marks go.
        `avoid` (x, z): the first mark is already there - one second mark,
        well away from it (two marks at the same place tell nothing)."""
        import math
        hy = float(h.get("y") or 0) or 3.0

        def reachable(limit: float) -> list[dict]:
            out = []
            for s in self._move_spots():
                if str(s["key"]).startswith("cell"):
                    continue
                try:
                    got = self._aim_solve(h, float(s["x"]), 0.0, float(s["z"]))
                except Exception:  # noqa: BLE001 - a spot the maths can't do is just not a mark
                    got = None
                if got is None:
                    continue
                d = math.hypot(float(s["x"]) - float(h.get("x") or 0), float(s["z"]) - float(h.get("z") or 0))
                if d > limit:
                    continue
                main = s["key"] in self.LINEUP_MAIN or str(s["key"]).startswith("mark:")
                out.append({**s, "main": main, "d": d})
            return out
        good = reachable(max(4.0, hy * 2.75))          # (more than ~70 degrees off straight down)
        if avoid is not None:
            ax, az = float(avoid[0]), float(avoid[1])
            gap = lambda s: math.hypot(float(s["x"]) - ax, float(s["z"]) - az)  # noqa: E731
            # a second mark well away from the first: the furthest the light can
            # reach (a little further out when nothing near is far enough)
            for pool in (good, reachable(max(6.0, hy * 4.0))):
                far = [s for s in pool if gap(s) >= 2.5]
                if far:
                    best = max(far, key=lambda s: (s["main"], gap(s)))
                    good = [best]
                    break
            else:
                return []

        def pair(cands):
            best, far = [], 1.5                       # (two marks at least 1.5 m apart)
            for a in range(len(cands)):
                for b in range(a + 1, len(cands)):
                    gap = math.hypot(cands[a]["x"] - cands[b]["x"], cands[a]["z"] - cands[b]["z"])
                    if gap > far:
                        far, best = gap, [cands[a], cands[b]]
            return best
        mine = [s for s in good if str(s["key"]).startswith("mark:")]
        out = good[:1] if avoid is not None else (pair(mine) or pair([s for s in good if s["main"]]) or pair(good))
        if not out:
            out = sorted(good, key=lambda s: (not s["main"], s["d"]))[:1]
        # said in full here: "Back" alone could be anywhere
        whole = {"floor": "the middle of the dance floor", "front": "the front of the dance floor",
                 "back": "the back of the dance floor", "left": "the left of the dance floor",
                 "right": "the right of the dance floor", "middle": "the middle of the room", "dj": "the DJ",
                 "stage": "the stage"}
        return [{"key": s["key"], "label": whole.get(s["key"], s["label"]), "x": s["x"], "z": s["z"]} for s in out]

    def _a_line_up_marks(self, head=None, avoid_x=None, avoid_z=None, **_):
        """The two marks to line this light up on (a question: changes nothing).
        With avoid_x / avoid_z (the first mark): one second mark, well away."""
        rows = [self._head(int(head))] if head not in (None, "") else self._require_selection()[:1]
        if not rows:
            raise ValueError("select the light to line up")
        h = rows[0]
        avoid = (float(avoid_x), float(avoid_z)) if avoid_x not in (None, "") and avoid_z not in (None, "") else None
        ms = self._lineup_marks(h, avoid)
        name = h.get("name") or f"light {h['head_no']}"
        return {"head": h["head_no"], "marks": ms,
                "summary": f"{name}: line it up on " + (" and ".join(m["label"] for m in ms) or "a spot you tap on the plan")}

    def _a_line_up(self, head=None, x=None, z=None, y=0.0, solve=False, clear=False, undo_mark=False, **_):
        """Line a light up with the real one: point the REAL light at a mark
        on the floor (the Position controls), say where the mark is (`x`
        across, `z` from the back wall, metres) - repeat for 2-3 marks -
        then `solve`: the desk learns where that light's pan and tilt zero
        really are, and from then on every aim, spot, move and the 3D agree
        with it.  `clear` forgets it; `undo_mark` drops the last mark."""
        import math
        rows = [self._head(int(head))] if head not in (None, "") else self._require_selection()[:1]
        if not rows:
            raise ValueError("select the light to line up")
        h = rows[0]
        if "pan" not in h["map"] or "tilt" not in h["map"]:
            raise ValueError(f"{h.get('name') or h['head_no']} can't pan and tilt")
        name = h.get("name") or f"light {h['head_no']}"
        if _truthy(clear):
            h.pop("align", None)
            h.pop("align_marks", None)
            return {"head": h["head_no"], "summary": f"{name}: line-up forgotten"}
        marks = list(h.get("align_marks") or [])
        if _truthy(undo_mark):
            marks = marks[:-1]
            h["align_marks"] = marks
            return {"head": h["head_no"], "marks": len(marks), "summary": f"{name}: {len(marks)} mark(s)"}
        if not _truthy(solve):
            if x in (None, "") or z in (None, ""):
                raise ValueError("say where the mark is: x (across) and z (from the back wall), in metres")
            pmin, pmax, tmin, tmax = self._aim_span(h)
            fp = self._move_now(h, "pan") / max(1, attr_domain(h, "pan"))
            ft = self._move_now(h, "tilt") / max(1, attr_domain(h, "tilt"))
            marks.append({"x": float(x), "y": float(y or 0.0), "z": float(z),
                          "pan": round(pmin + fp * (pmax - pmin), 3), "tilt": round(tmin + ft * (tmax - tmin), 3)})
            h["align_marks"] = marks[-6:]
            n = len(h["align_marks"])
            return {"head": h["head_no"], "marks": n,
                    "summary": f"{name}: mark {n} kept" + (" - one more makes it surer" if n < 2 else "")}
        if not marks:
            raise ValueError("point the real light at a mark and keep it first")
        bare = {k: v for k, v in h.items() if k not in ("align", "align_marks")}
        dps, dts = [], []
        for m in marks:
            got = self._aim_solve(bare, m["x"], m["y"], m["z"], near=(m["pan"], m["tilt"]), closest=True)
            if got is None:
                continue
            dps.append((got[2] - m["pan"] + 180.0) % 360.0 - 180.0)
            dts.append(got[3] - m["tilt"])
        if not dps:
            raise ValueError("those marks can't be reached from where this light is placed - check its position")
        op = round(sum(dps) / len(dps), 2) or 0.0          # (never "-0.0")
        ot = round(sum(dts) / len(dts), 2) or 0.0
        err = max(math.hypot(a - op, b - ot) for a, b in zip(dps, dts))
        h["align"] = {"pan": round(op, 2), "tilt": round(ot, 2)}
        h.pop("align_marks", None)
        warn = ""
        if len(dps) > 1 and err > 3.0:
            warn = (f" - the marks disagree by up to {err:.1f} degrees: check where the light is placed "
                    "(height, position) and which way up it hangs")
        return {"head": h["head_no"], "align": dict(h["align"]), "spread": round(err, 2), "marks": len(dps),
                "summary": f"{name} lined up: pan {op:+.1f} deg, tilt {ot:+.1f} deg from {len(dps)} mark(s)" + warn}

    def _aim_heads(self, h: dict, tx: float, ty: float, tz: float, near=None,
                   spread: float = 0.0, cells=None):
        """Per-head tilts for a multi-head light (a Wave 360: one bar that
        pans, each head tilting about the bar).  Its heads can't converge on
        one point - their beams stay in parallel planes - but each can reach
        its own spot along the throw: `spread` metres apart on a line through
        the target, away from the light.  {"tilt@k": value} for the heads
        `cells` (all when empty), or {} for a one-head light."""
        copies = merge._repeated(h["map"]).get("tilt", 0)
        if copies < 2 or (not spread and not cells):
            return {}
        dx, dz = tx - float(h["x"]), tz - float(h["z"])
        n = math.hypot(dx, dz) or 1.0
        ux, uz = dx / n, dz / n
        top_t = 65535 if "tilt_fine" in h["map"] else 255
        out = {}
        for k in (cells or range(1, copies + 1)):
            if not 1 <= k <= copies:
                continue
            off = (k - (copies + 1) / 2) * float(spread or 0)
            s = self._aim_solve(h, tx + ux * off, ty, tz + uz * off, near=near, closest=True)
            if s is not None:
                out[f"tilt@{k}"] = int(round(max(0.0, min(1.0, s[1])) * top_t))
        return out

    # -- follow speed: the engine glides the aim, at the full DMX rate --------
    def _a_aim_at(self, x=None, y=None, z=None, mark=None, heads=None,
                  cell=None, spread=None, glide=None, zone=None, points=None, **_):
        """Point every selected moving head at one spot in the room.

        Solved per head from where it hangs and which way up it is, through
        its own pan/tilt travel, so twelve movers on three trusses all land
        on the same mark - the thing you would otherwise do head by head.
        `glide` (seconds): don't jump - glide there, the engine moving the
        aim every frame (Position tab -> Follow speed), whatever the browser does.
        `points` {light: [x, y, z]}: each light at a spot of its own (the
        rings dragged in the 3D: the lights keep their shape as they move).
        """
        if points:
            return self._aim_points(points, cell)
        if zone is not None or (mark and not any(
                o.get("kind") == "mark" and str(o.get("name") or "").lower() == str(mark).lower()
                for o in (self.venue.get("objects") or []))):
            # a zone by name or kind ("dance floor", "bar"): its middle
            want = str(zone if zone is not None else mark).strip().lower()
            key = want.replace(" ", "")
            zs = [zn for zn in (self.venue.get("zones") or []) if zn.get("points")
                  and (str(zn.get("name") or "").lower().replace(" ", "") == key or zn.get("kind") == key
                       or zn.get("id") == want)]
            if zs:
                pts = zs[0]["points"]
                x = sum(p[0] for p in pts) / len(pts)
                z = sum(p[1] for p in pts) / len(pts)
                y = float(zs[0].get("y") or 0)
                mark = None
            elif zone is not None:
                raise ValueError(f"no zone {zone!r}")
        try:
            g = float(glide or 0)
        except (TypeError, ValueError):
            g = 0.0
        if g > 0 and not mark and x is not None and z is not None:
            return self._aim_glide_start(float(x), float(y or 0.0), float(z), heads, cell, spread, min(g, 10.0))
        self.__dict__["_glide"] = None                  # an instant aim: any glide stops
        r = self._aim_at_now(x, y, z, mark, heads, cell, spread)
        # where these lights were left: a glide later starts from here
        nums = tuple(sorted(int(h) for h in heads)) if heads else tuple(sorted(self.selected))
        self.__dict__.setdefault("_aim_rest", {})[nums] = list(r["target"])
        return r

    def _aim_points(self, points, cell=None) -> dict:
        try:
            want = {int(n): [float(v) for v in p] for n, p in dict(points).items()}
            if any(len(p) != 3 or not all(abs(v) <= 1000 for v in p) for p in want.values()):     # (nan is not <= anything)
                raise ValueError
        except (TypeError, ValueError):
            raise ValueError("points is {light: [x, y, z]}, in metres") from None
        rows = [self._head(n) for n in want]             # (all of them are lights here, before one moves)
        self.__dict__["_glide"] = None
        rest = self.__dict__.setdefault("_aim_rest", {})
        aimed, clamped = [], []
        for h in rows:
            n = h["head_no"]
            if "pan" not in h["map"] and "tilt" not in h["map"]:
                continue
            r = self._aim_at_now(*want[n], None, [n], cell if len(rows) == 1 else None, None)
            rest[(n,)] = list(want[n])
            aimed += r["heads"]
            clamped += r["clamped"]
        if not aimed:
            raise ValueError("none of those lights can pan and tilt")
        # (moved apart: a glide later starts from where each one points)
        rest.pop(tuple(sorted(want)) if len(want) > 1 else None, None)
        return {"heads": aimed, "skipped": [n for n in want if n not in aimed], "clamped": clamped,
                "summary": f"aimed {len(aimed)} light(s)"
                           + (f"; {len(clamped)} can't reach that far and point as close as they can" if clamped else "")}

    def _aim_glide_start(self, tx, ty, tz, heads, cell, spread, tau) -> dict:
        import time as _t
        nums = tuple(sorted(int(h) for h in heads)) if heads else tuple(sorted(h["head_no"] for h in self._require_selection()))
        if not nums:
            raise ValueError("nothing selected")
        old = self.__dict__.get("_glide")
        rest = (self.__dict__.get("_aim_rest") or {}).get(nums)
        if old and old["heads"] == nums:
            cur = old["cur"]                             # still gliding: carry on from there
        elif rest:
            cur = list(rest)                             # from where these lights were left
        else:
            # not aimed from here before: glide each light from where it
            # really points now (its pan / tilt), at the same speed
            self.__dict__["_glide"] = None
            r = self._aim_at_now(tx, ty, tz, None, list(nums), cell, spread)
            self._pt_glide_start(nums, tau)
            self.__dict__.setdefault("_aim_rest", {})[nums] = [tx, ty, tz]
            return {**r, "glide": tau, "target": [tx, ty, tz],
                    "summary": f"lights gliding to x{tx:.1f} z{tz:.1f}"}
        self._glide = {"heads": nums, "goal": [tx, ty, tz], "cur": list(cur), "tau": tau,
                       "cell": cell, "spread": spread, "last": _t.monotonic(), "wrote": None}
        r = self._aim_glide_tick(force=True) or {}
        return {**r, "glide": tau, "target": [tx, ty, tz],
                "summary": f"lights gliding to x{tx:.1f} z{tz:.1f}"}

    def _aim_glide_tick(self, now: float | None = None, force: bool = False) -> dict | None:
        """One frame of the glide (called by the frame builder)."""
        g = self.__dict__.get("_glide")
        if not g:
            return None
        import math as _m
        import time as _t
        now = _t.monotonic() if now is None else now
        # someone else moved these lights (nudge, a palette, undo, clear):
        # the glide lets go rather than fight them
        if g["wrote"] is not None and any(
                {k: v for k, v in (self.programmer.get(n) or {}).items() if k.split("@")[0] in ("pan", "tilt", "pan_fine", "tilt_fine")}
                != g["wrote"].get(n, {}) for n in g["heads"]):
            self._glide = None
            return None
        dt = max(0.0, now - g["last"])
        if dt <= 0 and not force:
            return None
        g["last"] = now
        k = 1.0 - _m.exp(-dt / g["tau"])
        cur, goal = g["cur"], g["goal"]
        for i in range(3):
            cur[i] += (goal[i] - cur[i]) * k
        done = _m.hypot(goal[0] - cur[0], goal[2] - cur[2]) < 0.01
        if done:
            cur[:] = goal
        try:
            r = self._aim_at_now(cur[0], cur[1], cur[2], None, list(g["heads"]), g["cell"], g["spread"])
        except ValueError:
            self._glide = None
            return None
        g["wrote"] = {n: {k2: v for k2, v in (self.programmer.get(n) or {}).items()
                          if k2.split("@")[0] in ("pan", "tilt", "pan_fine", "tilt_fine")} for n in g["heads"]}
        if done:
            self.__dict__.setdefault("_aim_rest", {})[g["heads"]] = list(goal)
            self._glide = None
        return r

    # -- a glide in pan / tilt, light by light ------------------------------
    _PT = ("pan", "tilt")

    def _pt_keys(self, row: dict) -> dict:
        return {k: v for k, v in (row or {}).items() if k.split("@")[0] in self._PT}

    def _pt_now(self, n: int) -> dict:
        """Where light n points now (pan / tilt values), whoever put it there."""
        h = next((x for x in self.patch if x["head_no"] == n), None)
        if h is None:
            return {}
        import time as _t
        now = _t.monotonic()
        got = self._resolve_head(h, self._programmer_now(now).get(n) or {}, self._active_playbacks(now))
        return self._pt_keys(got)

    def _pt_glide_start(self, nums, tau: float, before: dict | None = None) -> None:
        """The programmer already holds where the lights GO: take them back
        to where they are (before, or what they show now) and let the frame
        builder glide each pan / tilt there, `tau` s to most of the way."""
        import time as _t
        gl = self.__dict__.setdefault("_pt_glides", {})
        for n in nums:
            goal = self._pt_keys(self.programmer.get(n))
            if not goal:
                continue
            old = gl.get(n)
            if old:
                start = dict(old["cur"])                 # mid-glide: carry on from there
            elif before is not None and before.get(n):
                start = dict(before[n])
            else:
                # what it shows without this aim: the programmer's pan/tilt
                # taken out for a moment
                keep = self.programmer.get(n) or {}
                self.programmer[n] = {k: v for k, v in keep.items() if k not in goal}
                start = self._pt_now(n)
                self.programmer[n] = keep
            # nothing drives it: the light sits at 0 on the wire
            cur = {k: float(start.get(k, start.get(k.split("@")[0], 0))) for k in goal}
            gl[n] = {"goal": goal, "cur": cur, "tau": float(tau), "last": _t.monotonic(), "wrote": None}
            self._pt_write(n, gl[n])

    def _pt_write(self, n: int, g: dict) -> None:
        row = self.programmer.setdefault(n, {})
        for k, v in g["cur"].items():
            row[k] = int(round(v))
        g["wrote"] = self._pt_keys(row)

    def _pt_glide_tick(self, now: float | None = None) -> None:
        gl = self.__dict__.get("_pt_glides")
        if not gl:
            return
        import math as _m
        import time as _t
        now = _t.monotonic() if now is None else now
        for n, g in list(gl.items()):
            if self._pt_keys(self.programmer.get(n)) != g["wrote"]:
                del gl[n]                                # moved by something else: let go
                continue
            dt = max(0.0, now - g["last"])
            g["last"] = now
            k = 1.0 - _m.exp(-dt / max(0.05, g["tau"]))
            done = True
            for key, goal in g["goal"].items():
                c = g["cur"][key] + (goal - g["cur"][key]) * k
                span = 65535 if goal > 255 or g["cur"][key] > 255 else 255
                if abs(goal - c) > span * 0.002:
                    done = False
                g["cur"][key] = c
            if done:
                g["cur"] = {kk: float(v) for kk, v in g["goal"].items()}
            self._pt_write(n, g)
            if done:
                del gl[n]

    def aim_glide_public(self) -> dict | None:
        g = self.__dict__.get("_glide")
        return {"x": round(g["cur"][0], 2), "z": round(g["cur"][2], 2)} if g else None

    def _aim_at_now(self, x=None, y=None, z=None, mark=None, heads=None, cell=None, spread=None):
        if mark:
            found = next((o for o in (self.venue.get("objects") or [])
                          if o.get("kind") == "mark"
                          and str(o.get("name") or "").lower() == str(mark).lower()), None)
            if not found:
                raise ValueError(f"no mark named {mark!r}")
            x, z = found["x"], found["z"]
            y = float(found.get("y") or 0) + 1.2
        if x is None or z is None:
            raise ValueError("x and z (or a mark) are required")
        tx, ty, tz = float(x), float(y if y is not None else 0.0), float(z)
        rows = ([self._head(int(h)) for h in heads] if heads
                else self._require_selection())
        aimed, skipped = [], []
        clamped = []
        for h in rows:
            solved = self._aim_solve(h, tx, ty, tz, closest=True)
            if solved is None:
                skipped.append(h["head_no"])
                continue
            if len(solved) > 4:
                clamped.append(h["head_no"])
            fp, ft = solved[0], solved[1]
            # each axis at ITS OWN resolution: a mode can have a fine
            # channel for pan and not for tilt (a Wave 360 in 17 ch), and a
            # 16-bit value on an 8-bit tilt pinned it at full tilt
            top_p = 65535 if "pan_fine" in h["map"] else 255
            top_t = 65535 if "tilt_fine" in h["map"] else 255
            # a multi-head light: the heads picked (Heads: 1 2 3 4) follow on
            # their own, or every head to its own spot when fanned out
            per = self._aim_heads(h, tx, ty, tz, near=(solved[2], solved[3]),
                                  spread=float(spread or 0), cells=self._cells(cell))
            if per:
                self._a_set_position(pan=round(max(0, min(1, fp)) * top_p),
                                     unit="logical", head=h["head_no"])
                for role, v in per.items():
                    self._set_programmer(h["head_no"], role, v)
            else:
                self._a_set_position(pan=round(max(0, min(1, fp)) * top_p),
                                     tilt=round(max(0, min(1, ft)) * top_t),
                                     unit="logical", head=h["head_no"])
            aimed.append(h["head_no"])
        if not aimed:
            raise ValueError("none of those lights can pan and tilt"
                             if skipped else "nothing selected")
        return {"heads": aimed, "skipped": skipped, "clamped": clamped, "target": [tx, ty, tz],
                "summary": f"aimed {len(aimed)} light(s) at "
                           f"x{tx:.1f} z{tz:.1f}"
                           + (f" ({len(skipped)} cannot move)" if skipped else "")
                           + (f"; {len(clamped)} can't reach it and point as close as they can "
                              f"(#{', #'.join(map(str, clamped[:6]))} - hang it, or turn it)" if clamped else "")}
