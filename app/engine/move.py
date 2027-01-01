"""Moving lights: spots, formations, nudge, a light's own range.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import json
import os
import time

from app.effects import motion as motion_mod
from app.room import venue as venue_mod
from app.engine.base import _fclamp, _truthy, attr_domain
from app.engine.support import logical16 as _logical16


class MoveMixin:
    # ------------------------------------------------------------------
    # shapes of your own: key points the heads go round (phasers)
    # ------------------------------------------------------------------
    MAX_SHAPES = 32

    def _shapes(self) -> list[dict]:
        lst = self.__dict__.get("shapes")
        if lst is None:
            lst = self.shapes = []
        return lst

    @staticmethod
    def _shape_clean(raw: dict, ident: str) -> dict:
        raw = raw if isinstance(raw, dict) else {}
        name = str(raw.get("name") or "").strip()[:32] or "Shape"
        return {"id": ident, "name": name, "points": motion_mod.clean_points(raw.get("points")),
                "smooth": raw.get("smooth") is not False}

    def _a_shape_save(self, shape=None, id=None, **_):
        """Keep a movement shape: {name, points [[pan, tilt] -1..1, tilt up],
        smooth} - the heads go round the points, a curve through them or
        straight lines."""
        if shape is not None and not isinstance(shape, dict):
            raise ValueError("shape is {name, points: [[pan, tilt], ...]}")
        lst = self._shapes()
        ident = str(id or (shape or {}).get("id") or "")
        if not ident:
            if len(lst) >= self.MAX_SHAPES:
                raise ValueError(f"at most {self.MAX_SHAPES} shapes")
            ident = "s" + os.urandom(3).hex()
        clean = self._shape_clean(shape, ident)
        self.shapes = [s for s in lst if s["id"] != ident] + [clean]
        return {"id": ident, "shapes": self.shapes,
                "summary": f"shape {clean['name']}: {len(clean['points'])} points"}

    def _a_shape_delete(self, id=None, **_):
        if not any(s["id"] == str(id) for s in self._shapes()):
            raise ValueError(f"no shape {id!r}")
        self.shapes = [s for s in self._shapes() if s["id"] != str(id)]
        self.fx = [f for f in self.fx if not (f.get("lib") == "shape" and f["params"].get("shape") == str(id))]
        return {"shapes": self.shapes, "summary": "shape deleted"}

    def _shape_start(self, params: dict, nums: list[int]) -> int:
        if len(self.fx) >= 16:
            raise ValueError("too many effects running - stop some first")
        # one movement at a time on a head
        self.fx = [f for f in self.fx if not (f.get("lib") in motion_mod.ALL_KINDS
                                              and set(f.get("heads") or []) & set(nums) and not f.get("cue_pb"))]
        self._fx_seq += 1
        self.fx.append({"id": self._fx_seq, "lib": "shape", "params": dict(params), "heads": list(nums),
                        "t0": time.monotonic(), "duration": None})
        return self._fx_seq

    def _a_run_shape(self, id=None, heads=None, group=None, speed=0.25, size=30.0, spread=0.0,
                     direction=1, beats=None, space=None, zone=None, **_):
        """Run a shape on the selected moving lights: `size` degrees round
        where each is aimed, `speed` rounds a second (or a round per
        `beats`), `spread` degrees round the shape between the lights."""
        shp = next((s for s in self._shapes() if s["id"] == str(id)), None)
        if shp is None:
            raise ValueError(f"no shape {id!r}")
        rows = self._fx_targets(heads, group)
        nums = [h["head_no"] for h in rows if "pan" in h["map"] or "tilt" in h["map"]]
        if not nums:
            raise ValueError("select moving lights first")
        p = {"shape": shp["id"], "speed": _fclamp(speed, 0.005, 2.0), "size": _fclamp(size, 1, 270),
             "spread": _fclamp(spread, 0, 720), "phase": 0.0, "arc": 360.0,
             "direction": -1.0 if float(direction or 1) < 0 else 1.0, "lock": 0.0}
        if beats not in (None, "", 0, "0", False):
            p["beats"] = self._clean_beats(beats)
        if space:
            p["space"] = self._clean_space(space)
        if zone:
            p["zone"] = self._roam_zones([zone])[0]["id"]
        fid = self._shape_start(p, nums)
        return {"fx": fid, "heads": len(nums), "summary": f"{shp['name']} on {len(nums)} light(s)"}

    # ------------------------------------------------------------------
    # one-tap spots, formations, nudge, a light's own range
    # ------------------------------------------------------------------
    def _move_spots(self) -> list[dict]:
        """Named aim points from the venue: the dance floor (centre and its
        front / back / left / right, inset so beams land ON the floor), the
        DJ, the stage, the bar - whatever zones the room has - and marks."""
        v = self.venue if isinstance(self.venue, dict) else {}
        zones = v.get("zones") or []
        spots: list[dict] = []

        def add(key, label, x, z, y=0.0):
            spots.append({"key": key, "label": label, "x": round(float(x), 2),
                          "y": round(float(y), 2), "z": round(float(z), 2)})
        floor = next((z for z in zones if z.get("kind") == "dancefloor" and z.get("points")), None) \
            or next((z for z in zones if z.get("kind") == "standing" and z.get("points")), None)
        stage = next((z for z in zones if z.get("kind") == "stage" and z.get("points")), None)
        if floor:
            xs = [p[0] for p in floor["points"]]
            zs = [p[1] for p in floor["points"]]
            cx, cz = venue_mod.zone_centroid(floor)
            inset_x, inset_z = (max(xs) - min(xs)) * 0.3, (max(zs) - min(zs)) * 0.3
            # "front" is the side nearest the stage or the DJ (else the lower z)
            front_z, back_z = min(zs) + inset_z, max(zs) - inset_z
            dj = next((o for o in v.get("objects") or [] if o.get("kind") == "dj_booth"), None)
            if (venue_mod.zone_centroid(stage)[1] if stage else float(dj["z"]) if dj else cz) > cz + 0.5:
                front_z, back_z = back_z, front_z
            add("floor", "Dance floor", cx, cz)
            add("front", "Front", cx, front_z)
            add("back", "Back", cx, back_z)
            add("left", "Left", min(xs) + inset_x, cz)
            add("right", "Right", max(xs) - inset_x, cz)
        labels = {"dj": "DJ", "stage": "Stage", "bar": "Bar", "vip": "VIP", "foh": "FOH"}
        # (the booth itself, not a zone drawn for it: it may have been moved)
        for o in v.get("objects") or []:
            if o.get("kind") == "dj_booth" and not any(s["key"] == "dj" for s in spots):
                add("dj", "DJ", o.get("x", 0), o.get("z", 0), float(o.get("y") or 0) + 1.2)
        for z in zones:
            k = z.get("kind")
            if k in labels and z.get("points") and not any(s["key"] == k for s in spots):
                cx, cz = venue_mod.zone_centroid(z)
                add(k, labels[k], cx, cz, 1.2 if k in ("dj", "stage") else 0.0)
        for o in v.get("objects") or []:
            if o.get("kind") == "mark" and o.get("name") and not any(
                    s["label"].lower() == str(o["name"]).lower() for s in spots):
                add("mark:" + str(o["name"]), str(o["name"]), o.get("x", 0), o.get("z", 0), 1.2)
        # the middle of the room and the DJ, as the operator set them (or worked out)
        if v.get("room", {}).get("width") or v.get("zones") or v.get("objects"):
            o = venue_mod.orientation(v)
            cx, cz = o["centre"]
            if not any(abs(s["x"] - cx) < 0.3 and abs(s["z"] - cz) < 0.3 and s["y"] == 0 for s in spots):
                add("middle", "Middle", cx, cz)
            if not any(s["key"] == "dj" for s in spots):
                add("dj", "DJ", o["booth"][0], o["booth"][2], 1.2)
        return spots

    def _a_aim_spot(self, spot=None, formation=None, heads=None, glide=None, **_):
        """Point the selection at a named spot (see _move_spots), or lay a
        formation across the dance floor: fan (spread across it), cross
        (each side to the other side), split (left heads left, right heads
        right)."""
        spots = {s["key"]: s for s in self._move_spots()}
        rows = ([self._head(int(h)) for h in heads] if heads else self._require_selection())
        movers = sorted((h for h in rows if "pan" in h["map"] and "tilt" in h["map"]),
                        key=lambda h: float(h.get("x") or 0))
        if not movers:
            raise ValueError("none of the selected lights can pan and tilt")
        if formation:
            f = str(formation).lower()
            if not all(k in spots for k in ("floor", "left", "right")):
                raise ValueError("draw a dance floor zone first (Room → Zones…)")
            left, right, mid = spots["left"], spots["right"], spots["floor"]
            n = len(movers)
            try:
                g = min(10.0, float(glide or 0))
            except (TypeError, ValueError):
                g = 0.0
            before = {h["head_no"]: self._pt_now(h["head_no"]) for h in movers} if g > 0 else None
            for i, h in enumerate(movers):
                t = i / (n - 1) if n > 1 else 0.5
                if f == "fan":
                    x = left["x"] + (right["x"] - left["x"]) * t
                elif f == "cross":
                    x = right["x"] if t < 0.5 else left["x"]
                elif f == "split":
                    x = left["x"] if t < 0.5 else right["x"]
                else:
                    raise ValueError("formation is fan, cross or split")
                self._a_aim_at(x=x, y=0.0, z=mid["z"], heads=[h["head_no"]])
            if g > 0:
                self._pt_glide_start([h["head_no"] for h in movers], g, before)   # each glides to its own place
            return {"heads": [h["head_no"] for h in movers],
                    "summary": f"{f} across the dance floor ({n} lights)"}
        s = spots.get(str(spot or ""))
        if s is None:
            raise ValueError(f"no spot {spot!r} - the venue has: " + ", ".join(spots) if spots
                             else "the venue has no dance floor or zones yet (Room → Zones…)")
        r = self._a_aim_at(x=s["x"], y=s["y"], z=s["z"], heads=[h["head_no"] for h in movers], glide=glide)
        r["summary"] = f"{len(r['heads'])} light(s) on {s['label']}" + (
            f" ({len(r['skipped'])} can't move)" if r.get("skipped") else "") + (
            f" ({len(r['clamped'])} can't reach it: as close as they go)" if r.get("clamped") else "")
        return r

    def _floor_limits(self) -> dict:
        """{head_no: {"pan": (lo, hi), "tilt": (lo, hi)}} as fractions: the
        pan/tilt each mover needs to reach every corner and edge of the dance
        floor from where it hangs (solved without flipping between them), a
        little margin added.  A head reaches a place two ways (tilted one
        way, or turned half round and tilted the other): lights that hang
        together use the same one (in a circle, one of a row leaned
        against the rest), and the second is kept beside it (_eff_limits).  Cached per patch / venue."""
        key = (self.patch_rev, json.dumps((self.venue or {}).get("zones") or [], sort_keys=True))
        cache = getattr(self, "_floor_cache", None)
        if cache and cache[0] == key:
            return cache[1]
        out: dict = {}
        zones = (self.venue or {}).get("zones") or []
        floor = next((z for z in zones if z.get("kind") == "dancefloor" and z.get("points")), None)
        by_id = {z["id"]: z for z in zones if z.get("points")}
        # a light kept in a zone (Keep lights in a zone) has its movements
        # sized to THAT zone - the bar, the VIP area - not the dance floor
        rows: dict = {}
        other: dict = {}
        for h in self.patch:
            if "pan" not in h["map"] or "tilt" not in h["map"] or h.get("x") is None:
                continue
            own = next((by_id[i] for i in h.get("stay") or [] if i in by_id), None) or floor
            if not own:
                continue
            cx, cz = venue_mod.zone_centroid(own)
            y0 = float(own.get("y") or 0.0)
            pts = [(cx + (x - cx) * 0.95, cz + (z - cz) * 0.95) for x, z in own["points"]]
            ring = pts + [((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(pts, pts[1:] + pts[:1])]
            mid = self._aim_solve(h, cx, y0, cz)
            if mid is None:
                continue
            ways = {}
            for near in ((mid[2], mid[3]), (mid[2] - 180, -mid[3]), (mid[2] + 180, -mid[3])):
                way = self._aim_solve(h, cx, y0, cz, near=near)
                if way is None or (k := way[3] >= 0) in ways and abs(ways[k][0]) <= abs(way[2]):
                    continue
                fps, fts = [way[0]], [way[1]]
                for x, z in ring:
                    s = self._aim_solve(h, x, y0, z, near=(way[2], way[3]))
                    if s is not None:
                        fps.append(s[0])
                        fts.append(s[1])
                m = 0.01
                ways[k] = (way[2], {"pan": (max(0.0, min(fps) - m), min(1.0, max(fps) + m)),
                                    "tilt": (max(0.0, min(fts) - m), min(1.0, max(fts) + m))})
            row = ((h.get("mount") or {}).get("rig") or round(float(h.get("y") or 0)), h.get("model"), round(self._head_yaw(h) / 10), own["id"])
            rows.setdefault(row, {})[h["head_no"]] = ways
        for mates in rows.values():
            # the way that turns the row the least
            turn = {k: sum(abs(w[k][0]) if k in w else 360 for w in mates.values()) for k in (True, False)}
            best = turn[True] <= turn[False]
            picked = {n: (w.get(best) or w[not best])[1] for n, w in mates.items()}
            # a row over the edge of the floor: a corner just behind one light
            # was reached by turning it round, so it alone could not cross
            # straight down and circled far from the others.  Each tilts at
            # least as far as the middle one of its row
            los, his = (sorted(x["tilt"][i] for x in picked.values()) for i in (0, 1))
            lo, hi = los[len(los) // 2], his[len(his) // 2]
            for n, w in mates.items():
                one = picked[n]
                out[n] = {"pan": one["pan"], "tilt": (min(one["tilt"][0], lo), max(one["tilt"][1], hi)) if best in w else one["tilt"]}
                if len(w) > 1:
                    other[n] = w[not best][1]
        self._floor_cache = (key, out, other)
        return out

    def _a_pad_info(self, heads=None, **_):
        """What the pan / tilt pad shows for the selection: which axes the
        lights have, their travel in degrees, and the part they can all
        reach (their own limits; the dance floor too when it is locked)."""
        nums = [int(n) for n in heads] if heads else list(self.selected)
        by = {h["head_no"]: h for h in self.patch}
        rows = [by[n] for n in nums if n in by and ("pan" in by[n]["map"] or "tilt" in by[n]["map"])]
        out = {"heads": [h["head_no"] for h in rows], "pan": False, "tilt": False,
               "deg": {}, "reach": {}, "mixed": False, "both": False}
        if not rows:
            return {**out, "summary": "no moving lights selected"}
        out["pan"] = any("pan" in h["map"] for h in rows)
        out["tilt"] = any("tilt" in h["map"] for h in rows)
        out["both"] = any("pan" in h["map"] and "tilt" in h["map"] for h in rows)
        for role in ("pan", "tilt"):
            have = [h for h in rows if role in h["map"]]
            if not have:
                continue
            lo, hi = 0.0, 1.0
            spans = set()
            for h in have:
                a, b = self._eff_limits(h, bool(self.floor_lock)).get(role, (0.0, 1.0))
                lo, hi = max(lo, a), min(hi, b)
                r = self.head_ranges(h).get(role) or {}
                if r.get("min") is not None and r.get("max") is not None and r.get("unit") == "degree":
                    spans.add((float(r["min"]), float(r["max"])))
                else:
                    spans.add(None)
            if lo > hi:                      # they share no part: the first light's
                lo, hi = self._eff_limits(have[0], bool(self.floor_lock)).get(role, (0.0, 1.0))
            out["reach"][role] = [round(lo, 4), round(hi, 4)]
            known = [s for s in spans if s]
            if known:
                out["deg"][role] = list(known[0])
            if len(spans) > 1:
                out["mixed"] = True
        axes = " and ".join(a for a in ("pan", "tilt") if out[a])
        return {**out, "summary": f"{len(rows)} light(s): {axes}"}

    def _eff_limits(self, h: dict, floor: bool, at=None) -> dict:
        """A head's pan/tilt range as fractions: its own range, narrowed to
        the dance floor when `floor` - {"pan": (lo, hi), "tilt": (lo, hi)}.
        `at` (pan, tilt): where it points; on the floor the other way round,
        it stays that way round."""
        out = {}
        fl = self._floor_limits().get(h["head_no"]) if floor else None
        two = self._floor_cache[2].get(h["head_no"]) if fl and at else None
        if two:
            def off(f):
                return max(max(f[r][0] - v, v - f[r][1], 0.0) for r, v in zip(("pan", "tilt"), at))
            # (pointing straight down is neither: a row stays together)
            if off(two) == 0 and off(fl) > 0.06:
                fl = two
        for role in ("pan", "tilt"):
            if role not in h["map"]:
                continue
            dom = attr_domain(h, role)
            lo, hi = (h.get("limits") or {}).get(role) or (None, None)
            lo = lo / dom if lo is not None else 0.0
            hi = hi / dom if hi is not None else 1.0
            if fl and role in fl:
                nlo, nhi = max(lo, fl[role][0]), min(hi, fl[role][1])
                if nlo <= nhi:               # both apply; if they don't overlap, the light's own wins
                    lo, hi = nlo, nhi
            out[role] = (lo, hi)
        return out

    def _frame_patch(self) -> list[dict]:
        """The patch as the frame builder sees it: with floor_lock on, each
        mover carries its floor range as its limits, so cues and aims can't
        leave the dance floor either."""
        conf, real = self._confiners(), self._matchers()
        if not self.floor_lock and not conf and not real:
            return self.patch
        fl = self._floor_limits() if self.floor_lock else {}
        key = (self.patch_rev, id(fl), id(conf), id(real))
        cache = getattr(self, "_frame_patch_cache", None)
        if cache and cache[0] == key:
            return cache[1]
        out = []
        for h in self.patch:
            if h["head_no"] in conf:
                # keep-out / stay-in zones: the frame merge holds its beam
                h = dict(h, confine=conf[h["head_no"]])
            if h["head_no"] in real:
                # matched to the real light: its pan and tilt, made the real one's
                h = dict(h, to_real=real[h["head_no"]])
            if h["head_no"] not in fl:
                out.append(h)
                continue
            lim = dict(h.get("limits") or {})
            for role, (lo, hi) in self._eff_limits(h, True).items():
                dom = attr_domain(h, role)
                lim[role] = (int(lo * dom), int(round(hi * dom)))
            out.append(dict(h, limits=lim))
        self._frame_patch_cache = (key, out)
        return out

    def _a_floor_safe(self, movement=None, everything=None, **_):
        """Movement stays on the dance floor (movement=true, the default);
        everything=true also keeps cues, aims and the programmer on it."""
        if movement is not None:
            self.floor_safe = _truthy(movement)
        if everything is not None:
            self.floor_lock = _truthy(everything)
        n = len(self._floor_limits())
        return {"floor_safe": self.floor_safe, "floor_lock": self.floor_lock, "movers": n,
                "summary": ("no dance floor zone yet - draw one on the Room page (Zones…)" if not n else
                            f"movement {'stays on' if self.floor_safe else 'may leave'} the dance floor"
                            + ("; cues and aims too" if self.floor_lock else "") + f" ({n} movers)")}

    def _move_now(self, h: dict, role: str) -> int:
        """The head's current value for pan/tilt in its own domain."""
        v = (self.programmer.get(h["head_no"]) or {}).get(role)
        if v is None:
            for _lvl, vals in self._active_playbacks(time.monotonic()):
                if role in (vals.get(h["head_no"]) or {}):
                    v = vals[h["head_no"]][role]
                    break
        dom = attr_domain(h, role)
        if v is None:
            return dom // 2 if role in ("pan", "tilt") else 0
        return int(_logical16(v)) if dom > 255 else int(v)

    def _a_flip(self, **_):
        """FLIP: the selected lights reach the SAME spot from the other end
        of their travel (pan half a turn round, tilt the other way) - for a
        light that would otherwise swing through the audience to get to
        its next position."""
        done, stuck = [], []
        for h in self._require_selection():
            if "pan" not in h["map"] or "tilt" not in h["map"]:
                continue
            pmin, pmax, tmin, tmax = self._aim_span(h)
            dp, dt = attr_domain(h, "pan"), attr_domain(h, "tilt")
            p = pmin + self._move_now(h, "pan") / dp * (pmax - pmin)
            t = tmin + self._move_now(h, "tilt") / dt * (tmax - tmin)
            mid = (tmin + tmax) / 2.0
            t2 = 2 * mid - t
            p2 = next((q for q in (p + 180.0, p - 180.0) if pmin - 0.01 <= q <= pmax + 0.01), None)
            if p2 is None or not tmin - 0.01 <= t2 <= tmax + 0.01:
                stuck.append(h["head_no"])
                continue
            self._set_programmer(h["head_no"], "pan", int(round((p2 - pmin) / ((pmax - pmin) or 1) * dp)))
            self._set_programmer(h["head_no"], "tilt", int(round((t2 - tmin) / ((tmax - tmin) or 1) * dt)))
            done.append(h["head_no"])
        if not done:
            raise ValueError("none of the selected lights can reach that spot the other way round" if stuck
                             else "none of the selected lights can pan and tilt")
        return {"heads": done, "stuck": stuck, "summary": f"flipped {len(done)} light(s)"
                + (f"; {len(stuck)} can't turn far enough" if stuck else "")}

    def _a_mirror_pan(self, **_):
        """MIRROR: the selected lights' pan reversed about the middle of
        its travel (tilt kept) - left becomes right."""
        done = []
        for h in self._require_selection():
            if "pan" not in h["map"]:
                continue
            dp = attr_domain(h, "pan")
            self._set_programmer(h["head_no"], "pan", dp - self._move_now(h, "pan"))
            done.append(h["head_no"])
        if not done:
            raise ValueError("none of the selected lights can pan")
        return {"heads": done, "summary": f"mirrored the pan of {len(done)} light(s)"}

    def _step_public(self) -> list | None:
        """[which one, of how many] while the selection is gone through one
        light at a time (select_step), else None."""
        keep = self.__dict__.get("step_set") or []
        cur = self.selected
        return [keep.index(cur[0]) + 1, len(keep)] if len(keep) > 1 and len(cur) == 1 and cur[0] in keep else None

    def _a_select_step(self, step="next", **_):
        """Next / Prev / All: work on one light of the selection at a time
        (what you set goes to that light only); All brings them all back."""
        step = str(step or "next").lower()
        keep = self.__dict__.get("step_set") or []
        cur = list(self.selected)
        if step == "all":
            if keep:
                self.selected = [n for n in keep if any(h["head_no"] == n for h in self.patch)]
            self.__dict__["step_set"] = []
            return {"selected": list(self.selected), "summary": f"all {len(self.selected)} light(s)"}
        if step not in ("next", "prev"):
            raise ValueError("step is next, prev or all")
        if not keep or not (len(cur) == 1 and cur[0] in keep):
            # several selected: step through them; one (or none): through
            # the whole rig, from that one
            keep = cur if len(cur) > 1 else [h["head_no"] for h in self.patch]
            if not keep:
                raise ValueError("no lights to step through")
            self.__dict__["step_set"] = list(keep)
            i = keep.index(cur[0]) if len(cur) == 1 and cur[0] in keep else (-1 if step == "next" else 0)
        else:
            i = keep.index(cur[0])
        i = (i + (1 if step == "next" else -1)) % len(keep)
        self.selected = [keep[i]]
        name = next((h.get("name") for h in self.patch if h["head_no"] == keep[i]), None)
        return {"selected": [keep[i]], "of": len(keep),
                "summary": f"{name or f'light {keep[i]}'} ({i + 1} of {len(keep)})"}

    def _a_nudge(self, axis="pan", step=0.01, attribute=None, heads=None, **_):
        """Move the selection's pan or tilt - or any attribute (`attribute`:
        dimmer, zoom, focus, red...) - by a fraction of its travel (+/-):
        the arrows on the Position tab and the on-screen wheels, coarse 0.02 or
        fine 0.002.  `heads`: those lights instead of the selection (Line up
        moves the light it is lining up, whatever is selected)."""
        if attribute:
            from app.engine.base import _attr_role
            role = _attr_role(str(attribute)) or str(attribute).lower()
        else:
            role = "tilt" if str(axis).lower().startswith("t") else "pan"
        frac = max(-0.5, min(0.5, float(step)))
        done = []
        if heads not in (None, "", []):
            want = {int(x) for x in (heads if isinstance(heads, (list, tuple)) else [heads])}
            rows = [h for h in self.patch if h["head_no"] in want]
            if not rows:
                raise ValueError("no such light")
        else:
            rows = self._require_selection()
        for h in rows:
            if role not in h["map"]:
                continue
            dom = attr_domain(h, role)
            # (a step finer than the light has: one of its own)
            by = round(frac * dom) or (frac > 0) - (frac < 0)
            v = max(0, min(dom, self._move_now(h, role) + by))
            if dom > 255 and 0 < v < 256:
                v = 256
            self._set_programmer(h["head_no"], role, v)
            done.append(h["head_no"])
        if not done:
            raise ValueError(f"none of {'those' if heads not in (None, '', []) else 'the selected'} lights has {role}")
        return {"heads": done, "summary": f"{role} {'+' if frac > 0 else ''}{round(frac * 100, 1)}%"}

    def _a_move_range(self, axis="tilt", edge="top", **_):
        """A light's own range: Set top / Set bottom (tilt) or Set left /
        Set right (pan) at where it points now; `clear` removes it.  Every
        cue, effect, spot and button then stays inside it, per light."""
        a = str(axis or "").lower()
        # a laser's safe zone: its beam height (Y) between two marked edges,
        # and its pattern no bigger than a marked size - so beams stay above
        # the audience's eyes whatever a cue or button asks for
        role = ("laser_size" if "size" in a else "laser_y" if a.startswith(("laser", "beam", "height", "y"))
                else "pan" if a.startswith("p") else "tilt")
        edge = str(edge or "").lower()
        rows = [h for h in self._require_selection() if role in h["map"]]
        if not rows:
            raise ValueError(f"none of the selected lights has {role.replace('_', ' ')}")
        # One edge alone is ambiguous - a higher tilt value is "up" on one
        # head and "down" on another, depending on how it hangs - so each
        # edge is marked, and the range applies once BOTH are: between them.
        # (A size is not: 0 is the smallest pattern, so "largest" is enough.)
        first = {"tilt": ("top", "bottom"), "pan": ("left", "right"),
                 "laser_y": ("low", "high"), "laser_size": ("max", "max")}[role]
        out, waiting = [], []
        for h in rows:
            cur = dict(h.get("limits") or {})
            marks = dict((h.get("range_marks") or {}).get(role) or {})
            if edge == "clear":
                cur.pop(role, None)
                marks = {}
            elif role == "laser_size":
                cur[role] = (0, self._move_now(h, role))
                marks = {}
            else:
                side = first[0] if edge in (first[0], "low", "min", "top", "left") else first[1]
                marks[side] = self._move_now(h, role)
                if len(marks) == 2:
                    lo, hi = sorted(marks.values())
                    cur[role] = (lo, hi)
                    marks = {}
                else:
                    waiting.append(h["head_no"])
            h["limits"] = cur
            rm = dict(h.get("range_marks") or {})
            if marks:
                rm[role] = marks
            else:
                rm.pop(role, None)
            h["range_marks"] = rm
            out.append({"head": h["head_no"], "range": cur.get(role), "marked": marks})
        self.patch_rev += 1
        other = first[1] if edge in (first[0], "low", "min", "top", "left") else first[0]
        name = {"laser_y": "beam height", "laser_size": "laser size"}.get(role, role)
        return {"ranges": out, "summary": (
            f"{name} range cleared" if edge == "clear" else
            f"{name} {edge} marked - now point it at the {other} and set that" if waiting else
            f"{name} range set on {len(out)} light(s)")}
