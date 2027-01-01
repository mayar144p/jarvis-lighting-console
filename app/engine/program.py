"""The programmer: attributes, effects, palettes and presets.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import json
import math
import re
import time

from app.lights import fixture_kind
from app.connect import merge
from app.effects import fx as fxmod
from app.effects import fxlib as fxlib_mod
from app.effects import motion as motion_mod
from app.engine.base import (
    PALETTE_KINDS,
    PRESET_ROLES,
    _attr_role,
    _clamp,
    _is_int,
    _truthy,
    attr_domain,
)
from app.engine.support import BEAM_ROLES, COLOUR_ROLES, HTP_ROLES, ROLES
from app.engine.support import logical16 as _logical16
from app.engine.whole import PART_WORDS, PARTS
from app.connect.merge import FX_OUTPUT_ROLES


class ProgrammerMixin:
    # the "In the programmer" bar's groups (anything else is "other")
    ATTR_GROUPS = {
        "intensity": HTP_ROLES | {"shutter", "strobe"},
        "colour": COLOUR_ROLES | {"wheel", "macro"},
        "position": frozenset({"pan", "tilt", "speed"}),
        "beam": BEAM_ROLES - {"shutter", "strobe"},
    }

    @classmethod
    def attr_group(cls, role: str) -> str:
        base = role.split("@", 1)[0]                  # one head of a multi-head light
        base = base[:-5] if base.endswith("_fine") else base
        return next((g for g, rs in cls.ATTR_GROUPS.items() if base in rs), "other")

    def _a_clear_attrs(self, group="colour", heads=None, **_):
        """Drop ONE kind of value from the programmer - just the colour, just
        the position... - keeping the rest (the bar's x per group).  Clearing
        position also stops the movement effects."""
        g = str(group or "").lower()
        if g not in (*self.ATTR_GROUPS, "other"):
            raise ValueError(f"not an attribute group: {group}")
        wanted = {int(x) for x in heads} if heads else set(self.programmer)
        n = 0
        for no in list(self.programmer):
            if no not in wanted:
                continue
            row = self.programmer[no]
            for role in [r for r in row if self.attr_group(r) == g]:
                row.pop(role)
                n += 1
            if not row:
                self.programmer.pop(no)
        fx_n = 0
        if g == "position":
            keep = [f for f in self.fx if f.get("lib") not in motion_mod.ALL_KINDS]
            fx_n = len(self.fx) - len(keep)
            self.fx = keep
        return {"cleared": n, "fx": fx_n, "summary": f"{g} cleared ({n} values)"}

    def _a_clear_programmer(self, **_):
        self._prog_fade = None
        n = sum(len(v) for v in self.programmer.values())
        self.programmer.clear()
        self.__dict__.pop("desk_strobe", None)
        # CLEAR drops the effects you started too - not a cue's, a button's
        # or a timeline clip's: those belong to their playback / button
        mine = {f["id"] for f in self._programmer_fx() if not f.get("live")}
        fx_n = len(mine)
        self.fx = [f for f in self.fx if f["id"] not in mine]
        return {"cleared": n, "fx": fx_n, "summary": "programmer cleared"}

    # --- effects ---------------------------------------------------------
    def _a_fx_available(self, heads=None, group=None, **_):
        """What the named effects these fixtures can actually do.

        The UI asks this instead of filtering its own list, because a
        second filter is a second source of truth - and that is how "it
        offered me Circle and then nothing happened" happens.  This is the
        same pure function the engine uses to decide whether an effect may
        start, so the picker and the engine cannot disagree.

        A MIXED selection is reported per head and per effect: what the
        selection as a whole can do is the union, and `heads` says who.
        Offering the union while the engine quietly skips the incapable
        heads would be the same lie in a different place.
        """
        rows = self._fx_targets(heads, group)
        if not rows:
            raise ValueError("nothing selected")
        per_head = {}
        for h in rows:
            avail = self._fx_can(h)
            per_head[str(h["head_no"])] = avail
        union: list[str] = []
        for avail in per_head.values():
            for n in avail:
                if n not in union:
                    union.append(n)
        return {
            "heads": [h["head_no"] for h in rows],
            # every effect any of them can run (a wheel light's colour
            # effects too, which fxlib can't see from roles alone)
            "available": fxlib_mod.describe_names(union),
            "names": sorted(union),
            "per_head": per_head,
            "summary": "%d effect(s) available on %d head(s)"
                       % (len(union), len(rows)),
        }

    def _fx_targets(self, heads=None, group=None) -> list[dict]:
        """The head rows an fx action should act on.

        Shared by run_fx and fx_available so the two can never disagree
        about what "the selection" means - the first version had the
        selection logic inline in run_fx, which meant the picker's idea of
        the selection and the engine's were two functions.
        """
        patched = {h["head_no"]: h for h in self.patch}
        if heads is not None:
            wanted: list[int] = []
            for h in heads:
                n = int(h)
                if n not in patched:
                    raise ValueError(f"head {n} is not patched")
                if n not in wanted:
                    wanted.append(n)
        elif group is not None:
            num_g = int(group)
            row = next((g for g in self.groups if g["n"] == num_g), None)
            if row is None:
                raise ValueError(f"no group {num_g}")
            wanted = [n for n in row["heads"] if n in patched]
        else:
            wanted = [h["head_no"] for h in self._require_selection()]
        return [patched[n] for n in wanted]

    def _a_run_fx(self, attribute=None, wave=None, kind=None, speed=1.0,
                  spread=0.0, phase=0.0, base=None, depth=None,
                  duration=None, heads=None, group=None, name=None,
                  params=None, **_):
        """Start a running effect on the selection (or explicit heads/group).

        TWO KINDS, ONE ACTION.

        With `name=`, one of the library effects in `app/effects/fxlib.py` - Rainbow,
        Circle, Fan, Gobo spin - and it writes SEVERAL roles per head, so
        it needs no `attribute` and the old single-role arguments are
        ignored.  Without it, the original LFO: one wave on one attribute,
        which is the right primitive and is what the library is built on.

        A named effect is offered only to a fixture that can do it, and on a
        MIXED selection the incapable heads are SKIPPED and named in the
        result, rather than the whole thing being refused: selecting four
        PARs and two movers and asking for Circle should run Circle on the
        movers, not do nothing because two of the six are PARs.  Refusing
        outright is the other defensible choice and it is the wrong one -
        it makes a mixed selection, which is the normal case on a rig, a
        thing you cannot run an effect on.
        """
        if name not in (None, ""):
            if _truthy(_.get("replace")):
                # the Effects tab: another shape of the same thing takes over on
                # these lights, never stacked (the screen asking to stop it by
                # number raced its own last update and missed it)
                self._fx_make_way({"lib": str(name).lower()}, heads)
            return self._a_run_fx_named(
                str(name).lower(), params, duration, heads, group,
                across=_truthy(_.get("across")))

        def num(value, default=0.0) -> float:
            if value in (None, ""):
                return float(default)
            try:
                return float(value)
            except (TypeError, ValueError):
                raise ValueError(f"not a number: {value!r}") from None

        role = _attr_role(attribute)
        if role is None or role not in ROLES or role == "unused":
            raise ValueError(
                "run_fx needs an attribute (dimmer, pan, tilt, red, ...)")
        if role in FX_OUTPUT_ROLES:
            raise ValueError("an effect's output never runs from an effect generator")
        name = str(wave if wave not in (None, "") else kind or "sine").lower()
        if name not in fxmod.WAVES:
            raise ValueError(f"unknown wave {name!r} - use one of "
                             f"{', '.join(fxmod.WAVES)}")
        hz = max(fxmod.SPEED_MIN, min(fxmod.SPEED_MAX, num(speed, 1.0)))
        spread_deg = max(-fxmod.SPREAD_MAX,
                         min(fxmod.SPREAD_MAX, num(spread, 0.0)))

        if heads is not None:
            patched = {h["head_no"] for h in self.patch}
            wanted: list[int] = []
            for h in heads:
                n = int(h)
                if n not in patched:
                    raise ValueError(f"head {n} is not patched")
                if n not in wanted:
                    wanted.append(n)
        elif group is not None:
            num_g = int(group)
            row = next((g for g in self.groups if g["n"] == num_g), None)
            if row is None:
                raise ValueError(f"no group {num_g}")
            patched = {h["head_no"] for h in self.patch}
            wanted = [n for n in row["heads"] if n in patched]
        else:
            wanted = [h["head_no"] for h in self._require_selection()]
        if not wanted:
            raise ValueError("nothing selected")
        if len(self.fx) >= 16:
            raise ValueError("too many effects running - stop some first")

        low, high = (0, 100) if role in HTP_ROLES else (0, 255)
        base_v = low if base in (None, "") else _clamp(base, low, high)
        depth_v = (high - low if depth in (None, "")
                   else _clamp(depth, 0, high - low))
        dur = None
        if duration not in (None, "", 0, "0"):
            d = num(duration, 0.0)
            dur = min(d, 86400.0) if d > 0 else None

        if _truthy(_.get("replace")):
            self._fx_make_way({"role": role}, wanted)
        self._fx_seq += 1
        row = {"id": self._fx_seq, "role": role, "kind": name,
               "speed": hz, "spread": spread_deg,
               "phase": num(phase, 0.0) / 360.0,    # degrees -> cycles
               "base": base_v, "depth": depth_v, "low": low, "high": high,
               "heads": list(wanted), "t0": time.monotonic(),
               "duration": dur}
        self.fx.append(row)
        return {"fx": row["id"], "heads": len(wanted),
                "summary": f"{name} {role} fx on {len(wanted)} head(s)"}

    def _fx_changes(self, row: dict) -> str:
        """What a running effect changes, in one word: position, colour,
        intensity, or the one beam channel it drives."""
        if row.get("pix"):
            return "colour"
        if row.get("steps"):
            return "steps"
        if row.get("role"):
            fam = self._family(row["role"])
            return fam if fam != "beam" else str(row["role"])
        lib = "roam" if row.get("roam") else str(row.get("lib") or "")
        fam = self._fx_family(lib)
        if fam != "beam":
            return fam
        needs = (fxlib_mod.FX.get(lib) or {}).get("needs") or ((lib,),)
        return str(needs[0][0])

    def _fx_make_way(self, row: dict, heads=None) -> None:
        """Stop the programmer's own effects that change the same thing on
        these lights (a button's, a cue's and the timeline's stay)."""
        want = {int(n) for n in (heads if heads is not None else self.selected)}
        what = self._fx_changes(row)
        mine = {f["id"] for f in self._programmer_fx() if not f.get("live")
                and set(f.get("heads") or []) & want and self._fx_changes(f) == what}
        self.fx = [f for f in self.fx if f["id"] not in mine]

    def _a_run_fx_named(self, name: str, params, duration, heads,
                         group, across: bool = False) -> dict:
        """Start one of the `app/effects/fxlib.py` effects.

        The capability decision is made HERE, with the same pure function
        the picker uses, and the heads that cannot do it are dropped and
        reported.  That is the whole contract: an effect runs only where it
        can, and the operator is told where it did not.
        """
        if isinstance(params, dict) and _truthy(params.get("across")):
            across = True                   # a copy (a button, a cue, a move) of one run across the heads
        if name not in fxlib_mod.FX:
            raise ValueError(
                "unknown effect %r - one of %s"
                % (name, ", ".join(sorted(fxlib_mod.FX))))
        rows = self._fx_targets(heads, group)
        if not rows:
            raise ValueError("nothing selected")
        capable, skipped = [], []
        for h in rows:
            avail = self._fx_can(h)
            (capable if name in avail else skipped).append(h)
        if not capable:
            # Nothing here can do it.  The reason is per head, because the
            # usual cause is a mode with no dimmer or no colour, and "needs
            # pan" is useless if the fixture has no pan channel to lack.
            why = "; ".join(
                "head %d: %s" % (h["head_no"],
                                 fxlib_mod.why_not(h.get("map") or [], name)
                                 or "it has no dimmer and its shutter can't close, so it can't be dimmed")
                for h in skipped[:4])
            raise ValueError(
                "%s cannot run here - %s" % (
                    fxlib_mod.FX[name]["label"],
                    why + ("" if len(skipped) <= 4 else " (+%d more)"
                           % (len(skipped) - 4))))
        if len(self.fx) >= 16:
            raise ValueError("too many effects running - stop some first")
        p = fxlib_mod.defaults(name)
        if isinstance(params, dict):
            for k, v in params.items():
                if k in p and v is not None:
                    try:
                        p[k] = float(v)
                    except (TypeError, ValueError):
                        raise ValueError(
                            "not a number for %s: %r" % (k, v)) from None
        dur = None
        if duration not in (None, "", 0, "0"):
            try:
                d = float(duration)
            except (TypeError, ValueError):
                raise ValueError("not a number: %r" % (duration,)) from None
            dur = min(d, 86400.0) if d > 0 else None

        cols = params.get("colours") if isinstance(params, dict) else None
        if cols and name in fxlib_mod.COLOUR_FX:
            cols = fxlib_mod.clean_colours(cols)
            if cols:
                p["colours"] = cols          # your own colours to go through
        beats = params.get("beats") if isinstance(params, dict) else None
        if beats not in (None, "", 0, "0", False):
            p["beats"] = self._clean_beats(beats)
        space = params.get("space") if isinstance(params, dict) else None
        if space:
            p["space"] = self._clean_space(space)
        cells = params.get("cells") if isinstance(params, dict) else None
        cell_p: dict = {}
        if name == "range" and isinstance(cells, dict):
            # head by head on a multi-head light: {"2": {"tilt_a": -30, "tilt_b": 60}}
            for k, row in list(cells.items())[:16]:
                if not isinstance(row, dict) or not str(k).isdigit():
                    continue
                spec = {key: (lo, hi) for (key, _l, _d, lo, hi) in fxlib_mod.FX["range"]["params"]}
                clean = {key: max(spec[key][0], min(spec[key][1], float(v))) for key, v in row.items()
                         if key in ("pan_a", "pan_b", "tilt_a", "tilt_b") and v not in (None, "")}
                if clean:
                    cell_p[str(int(k))] = clean
        zone = params.get("zone") if isinstance(params, dict) else None
        if zone and name in motion_mod.KINDS:
            # drawn on a zone's floor (the dance floor...) instead of round the aim
            p["zone"] = self._roam_zones([zone])[0]["id"]
        self._fx_seq += 1
        row = {"id": self._fx_seq, "lib": name, "params": p,
               "heads": [h["head_no"] for h in capable],
               "t0": time.monotonic(), "duration": dur}
        if cell_p:
            row["cells"] = cell_p
            across = True
        if across and any(merge._repeated(h["map"]) for h in capable):
            # run it ACROSS each light's own heads (a Wave 360's four cells
            # and tilts) as if every head were a light of its own; with no
            # phase given, each head is a step on from the last
            row["across"] = True
            if "phase" in p and not (isinstance(params, dict) and params.get("phase")):
                p["phase"] = 100.0
            if name in motion_mod.KINDS and not cell_p and not (isinstance(params, dict) and params.get("spread")):
                p["spread"] = 360.0                       # the heads spread evenly round the shape
        # kept with its knobs, so whatever copies the effect (Make a button,
        # a cue, a preset, My moves) plays the same wave through the heads
        if row.get("across"):
            p["across"] = 1.0
        if cell_p:
            p["cells"] = cell_p
        self.fx.append(row)
        msg = "%s on %d head(s)" % (fxlib_mod.FX[name]["label"],
                                   len(capable))
        if skipped:
            msg += " (skipped %d: %s)" % (
                len(skipped), ", ".join(str(h["head_no"]) for h in skipped[:6]))
        cut = self._range_cut(row) if name == "range" else []
        if cut:
            msg += " - " + "; ".join(cut[:3]) + (" (+%d more)" % (len(cut) - 3) if len(cut) > 3 else "")
            if any("(the edge of the dance floor)" in c for c in cut):
                msg += ". To go the whole way, turn off “Circles and sweeps fit on the floor” on the Room page"
        return {"fx": row["id"], "effect": name, "heads": len(capable), "cut": cut,
                "skipped": [h["head_no"] for h in skipped],
                "summary": msg}

    def _a_stop_fx(self, id=None, fx=None, programmer=False, **_):
        """Stop one effect, every effect, or (programmer=true) the ones you
        started - leaving the cues', buttons' and timeline's playing."""
        target = id if id is not None else fx
        if target is None and _truthy(programmer):
            mine = {f["id"] for f in self._programmer_fx() if not f.get("live")}
            self.fx = [f for f in self.fx if f["id"] not in mine]
            return {"stopped": len(mine), "summary": f"stopped {len(mine)} effect(s) - the lights keep their colour and position"}
        if target is None:
            n = len(self.fx)
            self.fx = []
            return {"stopped": n, "summary": f"stopped {n} effect(s)"}
        try:
            tid = int(target)
        except (TypeError, ValueError):
            raise ValueError(f"bad effect id: {target!r}") from None
        before = len(self.fx)
        self.fx = [r for r in self.fx if r["id"] != tid]
        if len(self.fx) == before:
            raise ValueError(f"no effect {tid} running")
        return {"stopped": 1, "fx": tid, "summary": f"stopped effect {tid}"}

    def _range_cut(self, row: dict) -> list[str]:
        """An A -> B the limits cut short, light by light: "#2 tilt stops at
        -12° (the edge of the dance floor)" - the light only travels the part it can
        reach, and the operator should know why."""
        by_no = {h["head_no"]: h for h in self.patch}
        out = []
        for n in row["heads"]:
            h = by_no.get(n)
            if not h:
                continue
            span = self._move_span(h)
            eff, own = self._eff_limits(h, self.floor_safe), self._eff_limits(h, False)
            ps = [row["params"]] + [{**row["params"], **c} for c in (row.get("cells") or {}).values()]
            for i, axis in enumerate(("pan", "tilt")):
                if axis not in eff:
                    continue
                stops = set()
                why = "its own limits"
                for pk in ps:
                    a, b = motion_mod.range_ends(pk, span)[i]
                    for d in (a, b):
                        f = 0.5 + d / span[i]
                        lo, hi = sorted(eff[axis])
                        if f < lo - 0.005 or f > hi + 0.005:
                            edge = lo if f < lo else hi
                            stops.add(round((edge - 0.5) * span[i]))
                            olo, ohi = sorted(own[axis])
                            if olo - 0.005 <= f <= ohi + 0.005:
                                why = "the edge of the dance floor"
                if stops:
                    out.append("#%d %s stops at %s (%s)" % (n, axis, " / ".join("%+d°" % s for s in sorted(stops)), why))
        return out

    # --- movement effects ------------------------------------------------
    def _move_values(self, row: dict, step: float, base, out: dict) -> None:
        """One movement effect (app/effects/motion.py) for this frame: a shape of a
        given size in degrees around where each head is aimed, fitted into
        its limits, never faster than the slowest head's motor."""
        by_no = {h["head_no"]: h for h in self.patch}
        heads = [by_no[n] for n in row["heads"] if n in by_no]
        if not heads:
            return
        p = row["params"]
        kind = row["lib"]
        cap = row.get("_cap")         # (worked out at full size: smaller only needs less speed)
        if not cap or cap[0] != (self.patch_rev, tuple(sorted(p.items()))):
            spans = [self._move_span(h) for h in heads]
            amps = [(kind, *motion_mod.amplitude(kind, p, s)) for s in spans]
            travel = [self._move_travel(h) for h in heads]
            cap = row["_cap"] = ((self.patch_rev, tuple(sorted(p.items()))),
                                 motion_mod.max_rate(amps, travel), spans)
        rate = min(float(p.get("speed", 0.125)), cap[1])
        beats = p.get("beats")
        if beats and self._tempo().bpm / 60.0 / float(beats) <= cap[1]:
            row["_turns"] = row.get("_beat_cycles", 0.0)   # locked to the beat
        else:
            # free, or the beat asks more than the slowest motor can do
            row["_turns"] = row.get("_turns", 0.0) + step * rate
        prog, pbs = base
        sized = self._sized(p, "move")
        if kind == "shape":
            shp = next((s for s in self._shapes() if s["id"] == p.get("shape")), None)
            if shp is None:
                return
            sized = {**sized, "points": shp["points"], "smooth": 1 if shp.get("smooth", True) else 0}
        # "across": every head of a multi-head light (a Wave 360's four
        # tilts) is one step of the movement - a tilt wave through the light
        units = []
        for i, h in enumerate(heads):
            copies = merge._repeated(h["map"]).get("tilt", 0) if row.get("across") else 0
            units += [(i, h, k) for k in range(1, copies + 1)] if copies else [(i, h, None)]
        spatial = self._space_index(row, [h["head_no"] for h in heads])
        for u, (i, h, k) in enumerate(units):
            n = h["head_no"]
            centre, limits = [], []
            own = (row.get("centre") or {}).get(n) or {}       # a button's captured aim
            for role in ("pan", "tilt"):
                dom = attr_domain(h, role) if role in h["map"] else 255
                v = own.get(f"{role}@{k}") if k and role == "tilt" else None
                if v is None:
                    v = own.get(role)
                if v is None and k and role == "tilt":
                    v = (prog.get(n) or {}).get(f"{role}@{k}")
                if v is None:
                    v = (prog.get(n) or {}).get(role)
                if v is None:
                    for _lvl, vals in pbs:
                        if role in (vals.get(n) or {}):
                            v = vals[n][role]
                            break
                if v is None:
                    frac = 0.5
                else:
                    frac = (_logical16(v) / 65535.0) if dom > 255 else (float(v) / 255.0)
                # a button's pan / tilt offset (its degrees, as a fraction)
                frac += ((row.get("offset") or {}).get(n) or {}).get(role, 0.0)
                centre.append(min(1.0, max(0.0, frac)))
            eff = self._eff_limits(h, self.floor_safe, at=centre)
            for role in ("pan", "tilt"):
                limits.append(eff.get(role, (0.0, 1.0)))
            where = spatial.get(h["head_no"], u) if spatial and k is None else u
            if p.get("zone"):
                vals = self._zone_move(row, kind, sized, h, k, where, len(units))
            else:
                pk = sized
                if k and row.get("cells", {}).get(str(k)):
                    own = row["cells"][str(k)]
                    pk = {**sized, **own, **{f"_set_{a}": 1 for a in ("pan", "tilt") if f"{a}_a" in own}}   # this head's own from / to
                vals = motion_mod.position(kind, row["_turns"], pk, tuple(centre), tuple(limits),
                                           cap[2][i], where, len(units))
            dst = out.setdefault(n, {})
            for role, frac in vals.items():
                if role not in h["map"]:
                    continue
                if k is not None:
                    if role == "tilt":
                        dst[f"tilt@{k}"] = int(round(frac * 255))
                    elif k == 1:                        # the light's one pan, once
                        dst[role] = int(round(frac * 255)) if attr_domain(h, role) <= 255 else int(round(frac * 65535))
                    continue
                if attr_domain(h, role) > 255:
                    v16 = int(round(frac * 65535))
                    dst[role] = 256 if 0 < v16 < 256 else v16    # never read as 8-bit
                else:
                    dst[role] = int(round(frac * 255))

    def _sized(self, p: dict | None, kind: str) -> dict | None:
        """An effect's params at the size the sound asks for (a sound link
        to the effects' size): a movement's size in degrees, a dimmer
        effect's depth between its low and its high."""
        f = float(self.__dict__.get("_sound_size", 1.0))
        if f >= 0.999 or not p:
            return p
        q = dict(p)
        if kind == "move":
            q["size"] = max(1.0, float(p.get("size", 20.0)) * f)
            if "arc" in p:
                q["arc"] = max(10.0, float(p["arc"]) * f)
        elif "high" in p or "low" in p:
            lo = float(p.get("low", 0.0))
            q["high"] = lo + (float(p.get("high", 100.0)) - lo) * f
        return q

    def _move_span(self, h: dict) -> tuple[float, float]:
        """Degrees of pan and tilt travel, from the fixture file."""
        out = []
        for role, default in zip(("pan", "tilt"), motion_mod.DEFAULT_SPAN_DEG):
            r = self.head_ranges(h).get(role) or {}
            lo, hi = r.get("min"), r.get("max")
            span = abs(float(hi) - float(lo)) if lo is not None and hi is not None else 0.0
            out.append(span if 20.0 <= span <= 720.0 else default)
        return out[0], out[1]

    def _move_travel(self, h: dict) -> tuple[float, float]:
        """Seconds for a full pan / tilt: measured, else by type."""
        m = self._motion_of(h)
        dp, dt = motion_mod.TRAVEL_S.get(fixture_kind.describe(h).get("type"),
                                         motion_mod.DEFAULT_TRAVEL_S)
        return float(m.get("pan_s") or dp), float(m.get("tilt_s") or dt)

    @staticmethod
    def _clean_beats(value) -> float:
        try:
            b = float(value)
        except (TypeError, ValueError):
            raise ValueError(f"beats: a number like 1, 2, 4 (or 0.5), not {value!r}") from None
        if not 0.125 <= b <= 64:
            raise ValueError("beats is 0.125 .. 64")
        return b

    # the way a spatial effect runs through the room (x: the audience's
    # left -> right; z: the stage end -> the back of the room; y: up)
    SPACES = {"left-right": "left to right", "right-left": "right to left",
              "stage-out": "from the stage out", "back-in": "from the back to the stage",
              "up": "bottom to top", "down": "top to bottom",
              "centre-out": "centre out", "outside-in": "outside in", "around": "round the room"}

    def _clean_space(self, value) -> str:
        v = str(value).strip().lower()
        if v not in self.SPACES:
            raise ValueError(f"space is one of {', '.join(self.SPACES)}")
        return v

    def _space_index(self, row: dict, heads: list[int]) -> dict[int, float] | None:
        """{head: its place 0..n-1 along the room} for a spatial effect: where
        the light is, not its number, sets its phase - two lights side by
        side move together, a gap in the rig is a gap in the wave."""
        space = (row.get("params") or {}).get("space")
        if not space:
            return None
        key = (self.patch_rev, space, tuple(heads))
        cached = row.get("_space")
        if cached and cached[0] == key:
            return cached[1]
        by_no = {h["head_no"]: h for h in self.patch}
        pts = {n: (float(by_no[n].get("x") or 0), float(by_no[n].get("y") or 0), float(by_no[n].get("z") or 0))
               for n in heads if n in by_no}
        if not pts:
            return None
        cx = sum(p[0] for p in pts.values()) / len(pts)
        cz = sum(p[2] for p in pts.values()) / len(pts)
        metric = {
            "left-right": lambda p: p[0], "right-left": lambda p: -p[0],
            "stage-out": lambda p: p[2], "back-in": lambda p: -p[2],
            "up": lambda p: p[1], "down": lambda p: -p[1],
            "centre-out": lambda p: math.hypot(p[0] - cx, p[2] - cz),
            "outside-in": lambda p: -math.hypot(p[0] - cx, p[2] - cz),
            "around": lambda p: (math.atan2(p[2] - cz, p[0] - cx) + math.pi) % (2 * math.pi),
        }[space]
        vals = {n: metric(p) for n, p in pts.items()}
        lo, hi = min(vals.values()), max(vals.values())
        span = hi - lo
        n = len(heads)
        if span < 1e-6:
            out = {h: float(i) for i, h in enumerate(heads)}
        else:
            out = {h: (vals[h] - lo) / span * max(1, n - 1) for h in vals}
        row["_space"] = (key, out)
        return out

    def _a_fx_space(self, id=None, space=None, **_):
        """Run a running effect through the room by where its lights are:
        left-right, stage-out, up, centre-out, around ... (space=none: by
        their numbers again)."""
        try:
            tid = int(id)
        except (TypeError, ValueError):
            raise ValueError(f"bad effect id: {id!r}") from None
        row = next((r for r in self.fx if r["id"] == tid), None)
        if row is None:
            raise ValueError(f"no effect {tid} running")
        params = row.setdefault("params", {})
        row.pop("_space", None)
        if space in (None, "", "none", "order", False):
            params.pop("space", None)
            return {"fx": tid, "space": None, "summary": f"effect {tid} runs in light order"}
        params["space"] = self._clean_space(space)
        return {"fx": tid, "space": params["space"], "summary": f"effect {tid} runs {self.SPACES[params['space']]}"}

    def _a_fx_beats(self, id=None, beats=None, **_):
        """Lock a running effect to the beat: one cycle per `beats` beats
        (1, 2, 4, 8 ...); beats=0 lets it run free on its own speed."""
        try:
            tid = int(id)
        except (TypeError, ValueError):
            raise ValueError(f"bad effect id: {id!r}") from None
        row = next((r for r in self.fx if r["id"] == tid), None)
        if row is None:
            raise ValueError(f"no effect {tid} running")
        params = row.setdefault("params", {})
        if beats in (None, "", 0, "0", False, "free"):
            params.pop("beats", None)
            # carry on from where the beat left it: no jump when it goes free
            if "_beat_cycles" in row:
                speed = float(params.get("speed") or row.get("speed") or 1.0)
                row["_v"] = row["_beat_cycles"] / max(speed, 1e-6)
                row["_turns"] = row["_beat_cycles"]
                row["_last"] = time.monotonic()
            return {"fx": tid, "beats": None, "summary": f"effect {tid} runs free"}
        params["beats"] = self._clean_beats(beats)
        row.pop("_cap", None)
        b = params["beats"]
        return {"fx": tid, "beats": b, "summary": f"effect {tid}: one cycle every {b:g} beat{'s' if b != 1 else ''}"}

    def _a_fx_tweak(self, id=None, params=None, speed=None, size=None, times=None, **_):
        """Change a running effect while it runs: its speed (or `times`=2 /
        0.5 to double / halve it), size or any of its knobs - no restart, no
        jump: the shape carries on from where it is."""
        try:
            tid = int(id)
        except (TypeError, ValueError):
            raise ValueError(f"bad effect id: {id!r}") from None
        row = next((r for r in self.fx if r["id"] == tid), None)
        if row is None:
            raise ValueError(f"no effect {tid} running")
        want = dict(params) if isinstance(params, dict) else {}
        if speed is not None:
            want["speed"] = speed
        if size is not None:
            want["size"] = size
        p = row.setdefault("params", {})
        lib = row.get("lib")
        spec = {k: (lo, hi) for (k, _l, _d, lo, hi) in fxlib_mod.FX[lib]["params"]} if lib in fxlib_mod.FX else {}
        wave = not lib and not row.get("steps") and not row.get("pix") and "speed" in row
        old = float(p.get("speed") or row.get("speed") or 1.0) if not wave else float(row["speed"])
        if times is not None:
            try:
                want["speed"] = old * float(times)
            except (TypeError, ValueError):
                raise ValueError(f"not a number: {times!r}") from None
        if not want:
            raise ValueError("nothing to change - give speed, size, times or params")
        done = []
        for k, v in want.items():
            if k in ("beats", "space", "shape"):
                continue                    # fx_beats / fx_space / run_shape
            if k == "colours":
                if lib not in fxlib_mod.COLOUR_FX:
                    raise ValueError("this effect has no colours")
                cols = fxlib_mod.clean_colours(v)
                if cols:
                    p["colours"] = cols
                else:
                    p.pop("colours", None)    # back to every colour the light makes
                done.append("colours")
                continue
            try:
                v = float(v)
            except (TypeError, ValueError):
                raise ValueError(f"not a number for {k}: {v!r}") from None
            if k in spec:
                v = max(spec[k][0], min(spec[k][1], v))
            elif k == "speed":
                v = max(0.005, min(20.0, v))
            elif k not in p and not (wave and k in row):
                raise ValueError(f"this effect has no {k}")
            if wave and k in row:
                if k == "speed" and v > 0:
                    row["_v"] = row.get("_v", 0.0) * row["speed"] / v
                row[k] = v
            else:
                if k == "speed" and v > 0 and (lib in fxlib_mod.FX and lib not in motion_mod.ALL_KINDS or row.get("pix")):
                    # the shape's clock is _v x speed: keep the product, no jump
                    row["_v"] = row.get("_v", 0.0) * old / v
                p[k] = v
            done.append(f"{k} {v:g}")
        if "size" in want or "arc" in want or "speed" in want:
            row.pop("_cap", None)           # a movement's motor limit, worked out again
        return {"fx": tid, "params": {k: v for k, v in p.items() if not str(k).startswith("_")},
                "summary": f"effect {tid}: " + ", ".join(done) if done else f"effect {tid}: nothing changed"}

    def _a_speed_master(self, value=None, pct=None, **_):
        """The Speed master: every running effect's speed x value (0.1 .. 4);
        pct=50 is half speed."""
        if pct is not None:
            value = float(pct) / 100.0
        if value is None:
            raise ValueError("value is required (1 = normal, 0.5 = half, 2 = double)")
        self.speed_master = max(0.05, min(4.0, float(value)))
        self.tempo_follow = False            # set by hand: it no longer follows the tempo
        return {"speed_master": self.speed_master,
                "summary": f"effects at {round(self.speed_master * 100)}% speed"}

    def _fx_values(self, now: float | None = None, rig: bool = False) -> dict[int, dict[str, int]]:
        """{head_no: {role: value}} for every running, unexpired effect.

        Called from the frame builder and the look feed (both under the
        lock); expired effects are dropped here, so no other bookkeeping
        is needed.  `rig`: what the wire gets - an effect started while in
        blind (preview) runs in 3D only, so it is left out.
        """
        if "_video_players" in self.__dict__ or any(f.get("pix") == "media" for f in self.fx):
            self._video_tick(time.monotonic())   # (the desk's own video player, kept in step)
        if not self.fx:
            return {}
        now = time.monotonic() if now is None else now
        out: dict[int, dict[str, int]] = {}
        keep: list[dict] = []
        base = None                       # programmer + cues under the effects
        hidden = self._blind_fx_from() if rig else None
        junk: dict[int, dict[str, int]] = {}
        speeds = self._fader_speeds()        # speed faders on the buttons page, for some lights
        for row in self.fx:
            elapsed = now - row["t0"]
            dur = row.get("duration")
            if dur is not None and elapsed >= dur:
                continue                              # expired - drop it
            keep.append(row)
            o = junk if self._blind_hidden(row, hidden) else out
            heads = row["heads"]
            count = len(heads)
            # the effect's own clock, run at the Speed master's rate: changing
            # the master changes the SPEED from here on, never jumps the shape
            last = row.get("_last", row["t0"])
            master = 1.0 if row.get("free") else float(self.speed_master) * float(self.__dict__.get("_sound_speed", 1.0))
            # a speed fader on its lights (the last moved, where two share them)
            mine = [s for s in (() if row.get("free") else speeds) if s[0].intersection(heads)]
            if mine:
                master *= max(mine, key=lambda s: s[2])[1]
            step = max(0.0, now - last) * master * float(row.get("rate", 1.0))
            row["_last"] = max(last, now)
            row["_v"] = row.get("_v", 0.0) + step
            beats = (row.get("params") or {}).get("beats")
            if beats:
                # locked to the beat clock: one cycle per `beats` beats, in
                # phase with the downbeat - the clock, not the elapsed time
                cyc = self._tempo().beats(now) / float(beats)
                row["_beat_cycles"] = cyc
                if row.get("lib") not in motion_mod.ALL_KINDS:
                    speed = float((row.get("params") or {}).get("speed") or row.get("speed") or 1.0)
                    row["_v"] = cyc / max(speed, 1e-6)
            if row.get("pix"):
                self._pix_values(row, row["_v"] * float((row.get("params") or {}).get("speed") or 1.0), o)
                continue
            if row.get("roam"):
                self._roam_values(row, row["_v"] if not beats else row.get("_beat_cycles", 0.0) * 2.0, o)
                continue
            if row.get("lib") in motion_mod.ALL_KINDS:
                if base is None:
                    base = (self._live_programmer(now) if rig else self._programmer_now(now), self._active_playbacks(now))
                self._move_values(row, step, base, o)
                continue
            elapsed = row["_v"]
            if row.get("steps"):
                self._step_values(row, elapsed, o)          # elapsed: seconds at the Speed master
                continue
            if row.get("lib"):
                # A NAMED effect writes SEVERAL roles per head, so the
                # per-head dict is UPDATED rather than assigned.  The
                # index passed in is the head's position among the heads
                # this effect actually runs on - which is the running set,
                # not the original selection - so a spread across two movers
                # out of a mixed six spans those two, not every sixth of the
                # original selection.
                by_no = {h["head_no"]: h for h in self.patch}
                if row.get("across"):
                    # every head of a multi-head light is one step of it
                    units = []
                    for head_no in heads:
                        reps = merge._repeated(by_no.get(head_no, {}).get("map") or [])
                        n_cells = max(reps.values()) if reps else 0
                        units += [(head_no, k) for k in range(1, n_cells + 1)] if n_cells else [(head_no, None)]
                    for i, (head_no, k) in enumerate(units):
                        roles = by_no.get(head_no, {}).get("map") or []
                        reps = merge._repeated(roles)
                        try:
                            vals = self._lib_values(row, by_no.get(head_no), roles, elapsed, i, len(units))
                        except ValueError:
                            continue
                        self._fx_gate(by_no.get(head_no), vals)
                        dst = o.setdefault(head_no, {})
                        for role, v in (vals or {}).items():
                            if k is None:
                                dst[role] = v
                            elif role in reps and k <= reps[role]:
                                dst[f"{role}@{k}"] = v
                            elif role not in reps and k == 1:
                                dst[role] = v          # the light's single channels, once
                    continue
                spatial = self._space_index(row, heads)
                for i, head_no in enumerate(heads):
                    roles = by_no.get(head_no, {}).get("map") or []
                    try:
                        vals = self._lib_values(row, by_no.get(head_no), roles, elapsed,
                                                spatial.get(head_no, i) if spatial else i, count)
                    except ValueError:
                        # The patch changed under a running effect - a mode
                        # was re-imported and the head lost the channel.  Drop
                        # the effect rather than throwing inside the frame
                        # builder, which would take the whole DMX tick with
                        # it.  Silently, because there is nobody to tell at
                        # 200 Hz; the effect stops being listed.
                        continue
                    if vals:
                        self._fx_gate(by_no.get(head_no), vals)
                        o.setdefault(head_no, {}).update(vals)
                continue
            spatial = self._space_index(row, heads)
            for i, head_no in enumerate(heads):
                cycles = fxmod.cycles_for(elapsed, row["speed"], row["phase"], row["spread"],
                                          spatial.get(head_no, i) if spatial else i, count)
                value = fxmod.fx_value(row["kind"], cycles, row["base"],
                                       row["depth"] * float(self.__dict__.get("_sound_size", 1.0)),
                                       seed=row["id"] * 1000 + head_no,
                                       low=row["low"], high=row["high"])
                o.setdefault(head_no, {})[row["role"]] = value
        if len(keep) != len(self.fx):
            self.fx = keep
        return out

    def _fx_can(self, h: dict) -> list[str]:
        """The library effects this light can show: fxlib's answer, less
        the brightness effects on a light whose only gate can't shut (no
        dimmer, no colour, and a shutter where 0 is already open)."""
        avail = fxlib_mod.available(h.get("map") or [])
        if self._wheel_colours(h):
            avail = sorted(set(avail) | set(fxlib_mod.WHEEL_FX))
        m = set(h.get("map") or [])
        if not m & {"dimmer", "zone_dimmer", "red", "green", "blue", "white", "amber", "uv"}:
            gate = self._shutter_role(h)
            closed = self._gates().get(h["head_no"])
            if gate is None or closed is None or self._open_value(h, gate) == int(closed):
                avail = [n for n in avail if not fxlib_mod.FX[n].get("bright")]
        return avail

    _NOT_A_COLOUR = re.compile(r"^\s*(open|white|no ?colou?r|off|none)\b", re.I)

    def _wheel_colours(self, h: dict) -> list[int]:
        """The DMX values of a light's colour-wheel colours - only for a
        light that can't mix (it runs the colour effects on its wheel).
        Remembered per channel list and fixture file: a colour effect asks
        for every light on every frame."""
        m = h.get("map") or []
        ranges = self.head_ranges(h)
        cache = self.__dict__.setdefault("_wheel_cols_cache", {})
        hit = cache.get(id(m))
        if hit is not None and hit[0] is m and hit[1] is ranges:
            return hit[2]
        if len(cache) > 4096:
            cache.clear()
        vals = self._find_wheel_colours(h)
        cache[id(m)] = (m, ranges, vals)
        return vals

    def _find_wheel_colours(self, h: dict) -> list[int]:
        roles = set(h.get("map") or [])
        if "wheel" not in roles or len(fxlib_mod._palette(fxlib_mod.normalise(list(roles)))) >= 2:
            return []
        slots = (self.head_ranges(h).get("wheel") or {}).get("slots") or []
        vals = [int(x["value"]) for x in slots
                if x.get("value") is not None and not self._NOT_A_COLOUR.match(str(x.get("name") or ""))]
        return vals if len(vals) >= 2 else []

    def _lib_values(self, row: dict, head: dict | None, roles, elapsed: float,
                    index: int, count: int) -> dict:
        """One named effect's values for one head: fxlib's, or on a light
        that can't mix, its colour wheel stepped through (WHEEL_FX)."""
        name = row["lib"]
        if head and name in fxlib_mod.WHEEL_FX:
            cols = self._wheel_colours(head)
            if cols:
                v = fxlib_mod.wheel_step(name, cols, self._sized(row.get("params"), "lib"), elapsed, index, count)
                return {} if v is None else {"wheel": v}
        return fxlib_mod.apply(name, {}, roles, params=self._sized(row.get("params"), "lib"),
                               elapsed=elapsed, index=index, count=count)

    def _fx_gate(self, head: dict | None, vals: dict) -> None:
        """A brightness effect on a light whose only control is a shutter
        (fxlib writes "_level"): open it above half, shut it below - at the
        values that open and close THIS light."""
        if vals and "_flash" in vals:
            # a strobe / flicker hit writes 255 - the fastest strobe on most
            # lights, but OPEN (nothing to see) on lights whose 255 is "open"
            # (Studio Due Shark, Mac Follow, BoomToneDJ Strob LED 18): there
            # it's the light's own fast strobe, or closed if it has none
            role = vals.pop("_flash")
            if head and role in vals and role in head.get("map", ()) and self._open_value(head, role) == vals[role]:
                ranges = (self.head_ranges(head).get(role) or {}).get("strobe_ranges")
                vals[role] = self.strobe_steps(head, role)["fast"] if ranges else 0
        if not vals or "_level" not in vals:
            return
        lvl = vals.pop("_level")
        gate = self._shutter_role(head) if head else None
        if gate:
            closed = self._gates().get(head["head_no"])
            vals[gate] = self._open_value(head, gate) if lvl >= 128 else int(closed or 0)

    # --- palettes --------------------------------------------------------
    def _a_record_palette(self, kind=None, name="", palette=None, **_):
        key = str(kind or "").strip().lower()
        if key not in PALETTE_KINDS:
            raise ValueError(f"kind must be one of {sorted(PALETTE_KINDS)}")
        heads = self._require_selection()
        attrs = PALETTE_KINDS[key]
        # Each light keeps ITS OWN values (a "Fan out" or an "X" lands right
        # on every light, as on a pro desk); the most common value is the
        # palette's own, for a light it was not recorded on.
        votes: dict[str, dict] = {}
        per: dict[str, dict] = {}
        disagree = 0
        for h in heads:
            row = {k: v for k, v in self.programmer.get(h["head_no"],
                                                        {}).items()
                   if k in attrs}
            if not row:
                continue
            per[str(h["head_no"])] = dict(row)
            for role, value in row.items():
                votes.setdefault(role, {}).setdefault(repr(value), 0)
                votes[role][repr(value)] += 1
        if not votes:
            raise ValueError(f"programmer holds no {key} values")
        values: dict[str, object] = {}
        for role, tally in votes.items():
            top = max(tally.values())
            if top < sum(tally.values()):
                disagree += 1
            try:
                values[role] = json.loads(
                    max(tally.items(), key=lambda kv: kv[1])[0])
            except (TypeError, ValueError):
                continue
        if not values:
            raise ValueError(f"programmer holds no {key} values")
        if palette and not str(palette).strip().isdigit():
            # recorded over by its name ("Halloween · purple"): the cues made from it follow
            hit = self._by_number_or_name(self.palettes[key], palette)
            if hit is None:
                raise ValueError(f"no {key} palette {palette!r}")
            palette = hit["n"]
        n = int(palette) if palette else len(self.palettes[key]) + 1
        old_entry = next((p for p in self.palettes[key] if p["n"] == n), None)
        label = str(name).strip() or (old_entry or {}).get("name") or f"{key.title()} {n}"
        entry = {"n": n, "name": label, "values": values}
        if disagree:
            entry["per"] = per                 # the lights differ: each its own
        if key == "colour":
            # its tile's colour: from a light that mixes when one does (a
            # wheel light only gets near it - Pink would read magenta, UV
            # blue), else the wheel light's own step
            mixes = ("red", "green", "blue", "cyan", "magenta", "yellow")
            first = next((h for h in heads if any(k in per.get(str(h["head_no"]), {}) for k in mixes)), None) \
                or next((h for h in heads if str(h["head_no"]) in per), None)
            if first is not None:
                try:
                    entry["hex"] = self._hex_for(first, per[str(first["head_no"])])
                except (KeyError, TypeError, ValueError):
                    pass
        for i, old in enumerate(self.palettes[key]):
            if old["n"] == n:
                self.palettes[key][i] = entry
                break
        else:
            self.palettes[key].append(entry)
        # recorded over: the cues made from it follow
        moved = self._palette_to_cues(key, entry) if old_entry is not None else 0
        note = " (each light keeps its own)" if disagree else ""
        if moved:
            note += f"; {moved} cue(s) that use it follow"
        return {"kind": key, "n": n, "name": label, "disagree": disagree, "per_light": bool(disagree),
                "roles": sorted(values), "cues": moved,
                "summary": f"saved the {key} {label}{note}"}

    def _a_palette_edit(self, kind=None, palette=None, name=None, delete=False, **_):
        """Rename a palette, or delete it (the cues keep their values)."""
        key = str(kind or "").strip().lower()
        if key not in PALETTE_KINDS:
            raise ValueError(f"kind must be one of {sorted(PALETTE_KINDS)}")
        entry = self._by_number_or_name(self.palettes[key], palette)
        if entry is None:
            raise ValueError(f"no {key} palette {palette!r}")
        if _truthy(delete):
            self.palettes[key] = [p for p in self.palettes[key] if p is not entry]
            for pb in self.playbacks:              # its cues keep their values, unlinked
                for cue in pb.get("stack") or []:
                    if cue.get("refs"):
                        refs = {h: {r: ref for r, ref in rr.items() if ref != [key, entry["n"]]}
                                for h, rr in cue["refs"].items()}
                        cue["refs"] = {h: rr for h, rr in refs.items() if rr}
            return {"kind": key, "n": entry["n"], "summary": f"deleted the saved {key} {entry['name']}"}
        new = str(name or "").strip()[:32]
        if not new:
            raise ValueError("it needs a name")
        entry["name"] = new
        return {"kind": key, "n": entry["n"], "summary": f"the saved {key} is now called {new}"}

    DEFAULT_COLOURS = (("White", "#ffffff"), ("Red", "#ff0000"), ("Amber", "#ff8c00"), ("Yellow", "#ffe000"),
                       ("Green", "#00ff00"), ("Cyan", "#00ffff"), ("Blue", "#0000ff"), ("Pink", "#ff7fbf"),
                       ("Magenta", "#ff00ff"), ("UV", "#5a00ff"))

    def _a_palette_defaults(self, kind="colour", **_):
        """The usual palettes for this rig, each light its own values: the
        colours (White, Red, Amber...), positions (Centre, Down, Out, and a
        fan / cross over the dance floor) or beams (Narrow, Mid, Wide).
        One that already exists by name is left as it is."""
        key = str(kind or "").strip().lower()
        if key not in PALETTE_KINDS:
            raise ValueError(f"kind must be one of {sorted(PALETTE_KINDS)}")
        keep_prog = {h: dict(r) for h, r in self.programmer.items()}
        keep_sel = list(self.selected)
        keep_refs = self.__dict__.get("prog_refs")
        have = {str(p.get("name", "")).lower() for p in self.palettes[key]}
        made: list[str] = []

        def heads_with(*roles):
            return [h["head_no"] for h in self.patch if any(r in h["map"] for r in roles)]

        def one(name, heads, apply):
            if name.lower() in have or not heads:
                return
            self.programmer = {}
            self.selected = list(heads)
            try:
                apply()
                if self.programmer:
                    self._a_record_palette(kind=key, name=name)
                    made.append(name)
            except ValueError:
                pass
        try:
            if key == "colour":
                lights = heads_with("red", "wheel", "cyan", "colour_macro")
                for name, hexc in self.DEFAULT_COLOURS:
                    one(name, lights, lambda hexc=hexc: self._a_set_colour(hex=hexc))
            elif key == "position":
                movers = heads_with("pan")
                movers = [n for n in movers if "tilt" in self._head(n)["map"]]
                depth = float(((self.venue or {}).get("room") or {}).get("depth") or 10.0)
                one("Centre", movers, lambda: self._a_set_position(pan=128, tilt=128, unit="255"))

                def down():
                    for n in movers:
                        h = self._head(n)
                        self._a_aim_at(x=float(h.get("x") or 0), y=0.0, z=float(h.get("z") or 0), heads=[n])
                one("Down", movers, down)
                one("Out", movers, lambda: self._a_aim_at(x=0.0, y=1.5, z=depth))
                one("Spread out", movers, lambda: self._a_aim_spot(formation="fan"))
                one("Cross", movers, lambda: self._a_aim_spot(formation="cross"))
            else:
                zooms = heads_with("zoom")
                for name, v in (("Narrow", 0), ("Mid", 128), ("Wide", 255)):
                    one(name, zooms, lambda v=v: self._a_set_attribute(attribute="zoom", value=v))
        finally:
            self.programmer = keep_prog
            self.selected = keep_sel
            if keep_refs is not None:
                self.__dict__["prog_refs"] = keep_refs
        if not made:
            raise ValueError(f"no {key}s to add: they are there already, or no light here can do them")
        return {"kind": key, "made": made, "summary": f"saved {len(made)} {key}s: {', '.join(made)}"}

    def _palette_row(self, entry: dict, head: dict) -> dict:
        """What a palette gives one light: its own values when it was
        recorded on it, else the palette's own - only the channels it has,
        a colour in the way this light makes its colours."""
        own = (entry.get("per") or {}).get(str(head["head_no"]))
        src = own if own else (entry.get("values") or {})
        return {**{r: v for r, v in src.items() if r in (head.get("map") or [])}, **self._fit_colour(head, src, entry.get("hex"))}

    def _palettes_on(self) -> list:
        """The palettes the whole selection holds right now, [kind, n]: each
        light with what it was given (a tile is lit by it)."""
        refs = self.__dict__.get("prog_refs") or {}
        heads = [h for h in self.patch if h["head_no"] in set(self.selected)]
        out = []
        for ref in sorted({tuple(r) for h in heads for r in (refs.get(h["head_no"]) or {}).values()}):
            entry = next((p for p in self.palettes.get(ref[0]) or [] if p["n"] == ref[1]), None)
            rows = [(self.programmer.get(h["head_no"]) or {}, self._palette_row(entry, h)) for h in heads] if entry else []
            if any(row for _, row in rows) and all(prog.get(r) == v for prog, row in rows for r, v in row.items()):
                out.append(list(ref))
        return out

    def _palette_refs(self, values: dict) -> dict:
        """{head: {role: [kind, n]}} for the values that still are what a
        palette gave them (included and not changed since): a cue recorded
        from them follows the palette when it is recorded over."""
        refs = self.__dict__.get("prog_refs") or {}
        out: dict[str, dict] = {}
        for h, row in values.items():
            for role, ref in (refs.get(int(h)) or {}).items():
                if role not in row:
                    continue
                entry = next((p for p in self.palettes.get(ref[0]) or [] if p["n"] == ref[1]), None)
                head = self._head(int(h)) if entry else None
                if head and self._palette_row(entry, head).get(role) == row[role]:
                    out.setdefault(str(h), {})[role] = [ref[0], ref[1]]
        return out

    def _palette_to_cues(self, key: str, entry: dict) -> int:
        """A palette recorded over: every cue that took values from it
        gets the new ones (as on a pro desk)."""
        moved = 0
        for pb in self.playbacks:
            for cue in pb.get("stack") or []:
                refs = cue.get("refs") or {}
                hit = False
                new_vals = {int(k): dict(v) for k, v in (cue.get("values") or {}).items()}
                new_refs = {h: dict(r) for h, r in refs.items()}
                for h, roles in refs.items():
                    try:
                        head = self._head(int(h))
                    except (ValueError, KeyError):
                        continue
                    row = self._palette_row(entry, head)
                    for role, ref in roles.items():
                        if ref[0] != key or ref[1] != entry["n"]:
                            continue
                        if role in row:
                            new_vals.setdefault(int(h), {})[role] = row[role]
                        else:
                            new_refs[h].pop(role, None)
                        hit = True
                if hit:
                    cue["values"] = new_vals
                    cue["refs"] = {h: r for h, r in new_refs.items() if r}
                    moved += 1
        return moved

    @staticmethod
    def _by_number_or_name(rows: list[dict], ref) -> dict | None:
        """A palette or preset by its number, or by its name (any case)."""
        if ref is None or ref == "":
            return None
        if _is_int(ref):
            return next((p for p in rows if p["n"] == int(ref)), None)
        want = str(ref).strip().lower()
        return next((p for p in rows
                     if str(p.get("name", "")).strip().lower() == want), None)

    def _a_include_palette(self, kind=None, n=None, palette=None, **_):
        key = str(kind or "").strip().lower()
        if key not in PALETTE_KINDS:
            raise ValueError(f"kind must be one of {sorted(PALETTE_KINDS)}")
        ref = n if n is not None else palette
        entry = self._by_number_or_name(self.palettes[key], ref)
        if entry is None:
            raise ValueError(f"no {key} palette {ref!r}")
        # The SELECTION decides who gets it - there is no longer a list of
        # heads baked into the entry, so the bug this replaces (a disjoint
        # selection falling through and writing to the recorded heads) is
        # not possible to express any more, rather than merely guarded.
        heads = self._require_selection()
        applied, skipped = 0, []
        refs = self.__dict__.setdefault("prog_refs", {})
        for h in heads:
            row = self._palette_row(entry, h)
            if not row:
                skipped.append(h["head_no"])
                continue
            self.programmer.setdefault(h["head_no"], {}).update(row)
            refs.setdefault(h["head_no"], {}).update({r: [key, entry["n"]] for r in row})
            applied += 1
        if not applied:
            raise ValueError(
                f"{entry['name']} has nothing for the selected head(s) - "
                f"they have none of: {', '.join(sorted(entry.get('values') or {}))}")
        return {"kind": key, "n": entry["n"], "heads": applied,
                "skipped": skipped,
                "summary": (f"included {key} {entry['name']} on {applied} head(s)"
                            + (f"; {len(skipped)} had no matching channel"
                               if skipped else ""))}

    # --- presets ----------------------------------------------------------
    LOOK_PARTS = ("intensity", "colour", "position", "beam", "other", "fx")

    def _look_hexes(self, heads: list[dict], values_of) -> list[str]:
        """Up to three colours a look shows, for its tile."""
        out: list[str] = []
        for h in heads:
            v = values_of(h) or {}
            hexc = None
            if any(r in v for r in ("red", "green", "blue")):
                hexc = "#%02x%02x%02x" % tuple(max(0, min(255, int(v.get(c, 0)))) for c in ("red", "green", "blue"))
            elif "wheel" in v:
                for slot in (self.head_ranges(h).get("wheel") or {}).get("slots") or []:
                    if slot["from"] <= int(v["wheel"]) <= slot["to"] and slot.get("hex"):
                        hexc = slot["hex"]
                        break
            if hexc and hexc not in out:
                out.append(hexc)
            if len(out) >= 3:
                break
        return out

    def _a_record_preset(self, name="", preset=None, include=None, **_):
        """Save a LOOK: the selection's programmer (or every light the
        programmer holds, with nothing selected) under a name - colour,
        position, beam, level and the effects running on those lights,
        or just the parts in `include`.  One tap on it brings the whole
        thing back.  Re-recording an existing number overwrites it."""
        parts = set(self.LOOK_PARTS if not include else
                    [str(x).lower() for x in (include if isinstance(include, (list, tuple)) else [include])])
        bad = parts - set(self.LOOK_PARTS)
        if bad:
            raise ValueError(f"include is any of {', '.join(self.LOOK_PARTS)}")
        if self.selected:
            heads = self._require_selection()
        else:
            nums = {n for n, row in self.programmer.items() if row} | \
                {n for f in self.fx if f.get("lib") for n in f.get("heads") or []}
            heads = [h for h in self.patch if h["head_no"] in nums]
            if not heads:
                raise ValueError("programmer is empty - set something first")
        nums = {h["head_no"] for h in heads}
        values: dict[str, object] = {}
        used: list[int] = []
        own: dict[int, dict] = {}
        for h in heads:
            row = {r: v for r, v in (self.programmer.get(h["head_no"]) or {}).items()
                   if r.split("@", 1)[0] in PRESET_ROLES and self.attr_group(r) in parts}
            if not row:
                continue
            used.append(h["head_no"])
            own[h["head_no"]] = row
            for role, value in row.items():
                votes = values.setdefault(role, {})
                votes.setdefault(repr(value), 0)
                votes[repr(value)] += 1
        fx = []
        if "fx" in parts:
            for f in self.fx:
                if f.get("lib") in fxlib_mod.FX and nums & set(f.get("heads") or []) and len(fx) < 6:
                    fx.append({"name": f["lib"], "params": dict(f.get("params") or {})})
                    used.extend(n for n in f["heads"] if n in nums and n not in used)
        if not values and not fx:
            raise ValueError("programmer is empty - set something first")
        collapsed: dict[str, object] = {}
        for role, tally in values.items():
            try:
                collapsed[role] = json.loads(
                    max(tally.items(), key=lambda kv: kv[1])[0])
            except (TypeError, ValueError):
                continue
        # what a light holds that is not what most of them do (its own aim, the
        # second colour; None: nothing, though it could): each comes back as it was
        each = {}
        for h in heads:
            row = own.get(h["head_no"])
            if row:
                d = {r: row.get(r) for r in collapsed if row.get(r) != collapsed[r] and r.split("@", 1)[0] in h["map"]}
                if d:
                    each[str(h["head_no"])] = d
        n = int(preset) if preset else max([p["n"] for p in self.presets] or [0]) + 1
        label = str(name).strip()[:32] or f"Look {n}"
        groups = sorted({self.attr_group(r) for r in collapsed})
        tags = [{"intensity": "Level", "colour": "Colour", "position": "Position", "beam": "Beam",
                 "other": "Other"}[g] for g in groups]
        tags += [fxlib_mod.FX[f["name"]]["label"] for f in fx]
        entry = {"n": n, "name": label, "values": collapsed,
                 "heads": len(used), "head_list": sorted(set(used)), "fx": fx,
                 "hexes": self._look_hexes([h for h in heads if h["head_no"] in used],
                                           lambda h: self.programmer.get(h["head_no"])),
                 "tags": tags,
                 # what kinds of light it was made on: at another venue it can
                 # play on "any light of these types"
                 "types": sorted({fixture_kind.describe(h)["type"] for h in heads if h["head_no"] in used})}
        if each:
            entry["each"] = each
        kinds = {}
        for h in heads:
            if h["head_no"] in used:
                d = fixture_kind.describe(h)
                kinds[d["type"]] = d.get("label") or d["type"].replace("_", " ").title()
        entry["type_labels"] = [kinds[t] for t in entry["types"]]
        for i, old in enumerate(self.presets):
            if old["n"] == n:
                self.presets[i] = entry
                break
        else:
            self.presets.append(entry)
        return {"n": n, "name": label, "heads": len(used), "fx": len(fx),
                "roles": sorted(collapsed),
                "summary": f"saved look {label} ({len(used)} light(s)"
                           + (f", {len(fx)} effect(s)" if fx else "") + ")"}

    def _look_type_heads(self, entry: dict) -> list[dict]:
        """Every patched light of the kinds a look was made on."""
        types = set(entry.get("types") or [])
        if not types:
            return []
        return [h for h in self.patch if fixture_kind.describe(h)["type"] in types]

    def _a_include_preset(self, n=None, preset=None, on=None, parts=None, **_):
        """Play a look: on the selection, or - with nothing selected - on the
        lights it was saved from (or, when those aren't patched here, on
        every light of the same kinds).  on="types" plays it on every light
        of those kinds.  Its effects start too, taking over from effects of
        the same kind already on those lights.  `parts`: only its level,
        colour, position, beam or effects (whole.PARTS)."""
        part = self._parts_of(parts)
        ref = n if n is not None else preset
        entry = self._by_number_or_name(self.presets, ref)
        if entry is None:
            raise ValueError(f"no preset {ref!r}")
        if on == "types":
            heads = self._look_type_heads(entry)
            if not heads:
                raise ValueError(f"no lights of the kinds {entry['name']} was made on")
        elif self.selected:
            heads = self._require_selection()
        else:
            want = set(entry.get("head_list") or [])
            heads = [h for h in self.patch if h["head_no"] in want] or self._look_type_heads(entry)
            if not heads:
                raise ValueError(f"select the lights for {entry['name']} first")
        applied, skipped = 0, []
        each = entry.get("each") or {}
        for h in heads:
            src = {**(entry.get("values") or {}), **(each.get(str(h["head_no"])) or {})}
            row = {r: v for r, v in src.items() if v is not None and r.split("@", 1)[0] in (h.get("map") or [])}
            row.update(self._fit_colour(h, src, None if str(h["head_no"]) in each else next(iter(entry.get("hexes") or []), None)))
            row = self._part_row(row, part)
            if not row:
                continue
            self.programmer.setdefault(h["head_no"], {}).update(row)
            applied += 1
        nums = sorted(h["head_no"] for h in heads)
        started = 0
        for item in (entry.get("fx") or []) if "fx" in part else []:
            group = (fxlib_mod.FX.get(item["name"]) or {}).get("group")
            self.fx = [f for f in self.fx if not (f.get("lib") and set(f.get("heads") or []) & set(nums)
                                                  and (fxlib_mod.FX.get(f["lib"]) or {}).get("group") == group)]
            try:
                self._a_run_fx_named(item["name"], item.get("params") or {}, None, nums, None)
                started += 1
            except ValueError:
                pass
        for h in heads:
            if not any(r in (h.get("map") or []) for r in (entry.get("values") or {})) and not self._fit_colour(h, entry.get("values") or {}):
                skipped.append(h["head_no"])
        if not applied and not started:
            raise ValueError(f"{entry['name']} has nothing of that for these lights" if parts else f"{entry['name']} has nothing for the selected lights")
        return {"n": entry["n"], "name": entry["name"], "heads": applied or len(nums),
                "skipped": skipped, "fx": started,
                "summary": (f"{' and '.join(PART_WORDS[p] for p in PARTS if p in part)} of " if parts else "") + f"look {entry['name']} on {applied or len(nums)} light(s)"
                           + (f" + {started} effect(s)" if started else "")
                           + (f"; {len(skipped)} had no matching channel" if skipped and applied else "")}

    def _a_rename_preset(self, n=None, preset=None, name="", **_):
        entry = self._by_number_or_name(self.presets, n if n is not None else preset)
        if entry is None:
            raise ValueError(f"no look {n or preset!r}")
        new = str(name or "").strip()[:32]
        if not new:
            raise ValueError("a look needs a name")
        entry["name"] = new
        return {"n": entry["n"], "summary": f"renamed to {new}"}

    def _a_delete_preset(self, n=None, preset=None, **_):
        num = int(n if n is not None else preset or 0)
        before = len(self.presets)
        self.presets = [p for p in self.presets if p["n"] != num]
        if len(self.presets) == before:
            raise ValueError(f"no preset {num}")
        return {"n": num, "summary": f"deleted preset {num}"}
