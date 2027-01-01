"""Aiming: lights pointed at a spot in the room, and the way they glide there.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import math

from app.connect import merge
from app.lights import fixture_kind
from app.room import venue as venue_mod


class AimMixin:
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
        pivot = d.get("pivot", 0.4)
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
        aim every frame , whatever the browser does.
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
        # (as it was asked for: the output turns an upside-down light round itself)
        bare = {k: v for k, v in h.items() if k != "orient"}
        got = self._resolve_head(bare, self._programmer_now(now).get(n) or {}, self._active_playbacks(now))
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
