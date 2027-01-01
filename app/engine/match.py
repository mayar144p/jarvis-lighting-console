"""Matching the desk to the real room.

A light on the drawing is where someone thinks it hangs.  The real one hangs a
little beside that, leans with its truss, and has its pan and tilt zero where
its base happened to be bolted on.  Here the operator puts each real beam on a
few marks on the floor, the desk works out the real light from that
(app/room/match.py), and from then on everything the desk sends - a drag in the 3D,
a cue made at home, an effect, a zone - is turned, on its way to the cable,
into what the REAL light needs to light the same spot.  Values in cues and in
the programmer always mean the drawing, so a show keeps its positions from one
venue to the next: match the lights there, and it lands.

The session (`self.matching`) belongs to the desk, not to a screen: the
computer at the desk and a phone on the dance floor show the same light at the
same mark, and either can move it.
"""
from __future__ import annotations

import math
import time

from app.lights import fixture_kind
from app.room import match
from app.connect import merge
from app.room import venue as venue_mod
from app.engine.base import attr_domain
from app.engine.zones import _inside

FAR = 15 * 60                 # nobody touched it for this long: it lets the lights go
SURE = {2: 0.08, 3: 0.12}     # the beam came this close (m) by itself on the next mark: the light is known
BAD = 0.6                     # marks that still disagree by this much (m) can't all be true
KEPT = ("pan", "tilt", "pan_x", "tilt_x")


def _round(fit: dict, **more) -> dict:
    """What is kept on the light, short and readable in a show file."""
    return {**{k: round(fit[k], 4) for k in KEPT}, "at": [round(c, 4) for c in fit["at"]], "lean": [round(c, 3) for c in fit["lean"]], **more}


class _Sender:
    """One light's match, as the frame merge and the 3D use it."""

    def __init__(self, m: match.Match, head: dict):
        self.m, self.dp, self.dt = m, max(1, attr_domain(head, "pan")), max(1, attr_domain(head, "tilt"))
        self.last, self.since, self.out = None, 0.0, None
        self.copies = merge._repeated(head["map"]).get("tilt", 0)

    @staticmethod
    def _part(vals, role, dom):
        v = vals[role]
        if dom > 255:
            v = merge._logical16(v)
            if role + "_fine" in vals:              # (a fine channel set by hand)
                v = (v & 0xFF00) | max(0, min(255, int(vals[role + "_fine"])))
        return max(0.0, min(1.0, v / dom))

    @staticmethod
    def put(vals, role, part, dom):
        v = int(round(part * dom))
        # (a 16-bit value under 256 would be read as an 8-bit one)
        vals[role] = 256 if dom > 255 and 0 < v < 256 else v
        vals.pop(role + "_fine", None)

    def send(self, vals: dict) -> None:
        """The drawing's pan and tilt, made the real light's (before its flips)."""
        if vals.get("pan") is None or vals.get("tilt") is None:
            return
        got = (self._part(vals, "pan", self.dp), self._part(vals, "tilt", self.dt))
        now = time.monotonic()
        if got != self.last:
            self.since = now if self.last is not None else 0.0
            self.last, self.out = got, None
        if self.out is None:
            still = max(0.0, min(1.0, (now - self.since - 0.25) / 0.6))
            p, t = self.m.send(*got, still=still)
            if still >= 1:
                self.out = (p, t)
        else:
            p, t = self.out
        self.put(vals, "pan", p, self.dp)
        self.put(vals, "tilt", t, self.dt)
        for k in range(1, self.copies + 1):          # (a bar of heads: each tips as much more)
            key = f"tilt@{k}"
            if vals.get(key) is not None:
                self.put(vals, key, max(0.0, min(1.0, self._part({"tilt": vals[key]}, "tilt", self.dt) + t - got[1])), self.dt)

    def show(self, pan, tilt):
        """What the real light does, as the drawn light pointing at the same spot."""
        if pan is None or tilt is None:
            return pan, tilt
        p, t = self.m.show(pan, tilt)
        return round(p, 4), round(t, 4)


class _Hold:
    """The light being matched (or shown a spot): sent straight there."""

    def __init__(self, head: dict, wire, to: match.Match):
        self.wire, self.to, self.dp, self.dt = wire, to, max(1, attr_domain(head, "pan")), max(1, attr_domain(head, "tilt"))

    def send(self, vals: dict) -> None:
        for k in [k for k in vals if k.split("@")[0] in ("pan", "tilt", "pan_fine", "tilt_fine")]:
            vals.pop(k)
        _Sender.put(vals, "pan", self.wire[0], self.dp)
        _Sender.put(vals, "tilt", self.wire[1], self.dt)

    def show(self, _pan, _tilt):
        p, t = self.to.show(*match.unflip(self.to.fit, *self.wire))
        return round(p, 4), round(t, 4)


class MatchMixin:
    # ------------------------------------------------------------------
    # the drawn light, and the real one
    # ------------------------------------------------------------------
    def _match_light(self, h: dict) -> match.Light:
        """Head h as it is drawn: the frame app/room/match.py works in."""
        hang, d = venue_mod.hang_of(h), fixture_kind.describe(h)
        yaw = math.radians(self._head_yaw(h))
        c, s = math.cos(yaw), math.sin(yaw)

        def out(v):
            x, y, z = venue_mod.hang_turn(hang, v)
            return x * c + z * s, y, -x * s + z * c

        def into(v):
            return venue_mod.hang_unturn(hang, (v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c))
        off = h.get("align") or {}                  # (an older show's line-up: part of how it is drawn)
        op, ot = float(off.get("pan") or 0), float(off.get("tilt") or 0)
        p0, p1, t0, t1 = self._aim_span(h)
        origin = self._beam_ray(h, 0.0, 0.0)[0]
        return match.Light(origin, out, (p0 + op, p1 + op, t0 + ot, t1 + ot), d["type"] == "scanner",
                           ((p1 - p0) / max(1, attr_domain(h, "pan")), (t1 - t0) / max(1, attr_domain(h, "tilt"))), into)

    def _match_fit(self, h: dict) -> dict:
        """What is known of the real light, its flips included."""
        return {**match.START, **{k: v for k, v in (h.get("match") or {}).items() if k in match.START},
                **match.from_orient(h.get("orient"))}

    def _ceiling_m(self) -> float:
        return venue_mod.dims(self.venue)[2] or 8.0

    def _matchers(self) -> dict:
        """{head_no: what turns its values into the real light's}, for the
        lights that are matched and those the session holds."""
        ses = self.__dict__.get("matching")
        rows = [h for h in self.patch if h.get("match") and h.get("x") is not None and "pan" in h["map"] and "tilt" in h["map"]]
        if not rows and not (ses and ses.get("wire")):
            return {}
        key = (self.patch_rev, self._ceiling_m(), tuple((h["head_no"], h["x"], h["y"], h["z"], self._head_yaw(h), venue_mod.hang_of(h),
                                                         str(h["match"]), str(h.get("align"))) for h in rows),
               str(ses["wire"]) if ses else "")
        cache = self.__dict__.get("_match_cache")
        if cache and cache[0] == key:
            return cache[1]
        kept = self.__dict__.setdefault("_match_senders", {})
        out = {}
        for h, k in zip(rows, key[2]):
            old = kept.get(h["head_no"])
            if not old or old[0] != (k, key[1], h.get("model"), h.get("mode")):
                old = kept[h["head_no"]] = ((k, key[1], h.get("model"), h.get("mode")),
                                            _Sender(match.Match(self._match_light(h), self._match_fit(h), key[1]), h))
            out[h["head_no"]] = old[1]
        for n, wire in ((ses or {}).get("wire") or {}).items():
            h = next((x for x in self.patch if x["head_no"] == n), None)
            if h:
                fit = ses["fit"] if n == ses.get("head") else self._match_fit(h)
                out[n] = _Hold(h, wire, match.Match(self._match_light(h), fit, key[1]))
        self._match_cache = (key, out)
        return out

    # ------------------------------------------------------------------
    # the marks
    # ------------------------------------------------------------------
    def _match_places(self) -> list[list[float]]:
        """Four places on the floor to put a mark: where the lights play, well
        apart, clear of what stands there - and easy to find with a tape
        measure (whole and half metres from the wall and the stage)."""
        v = venue_mod.normalise(self.venue)
        old = [p for p in v.get("marks") or []]
        if len(old) >= 3:
            return old
        b = venue_mod.bounds(v)
        if not venue_mod.dims(v)[0]:
            xs, zs = [float(h.get("x") or 0) for h in self.patch] or [0], [float(h.get("z") or 0) for h in self.patch] or [0]
            b = {"x0": min(xs) - 3, "x1": max(xs) + 3, "z0": min(zs), "z1": max(zs) + 6}
        floor = next((z for k in ("dancefloor", "standing") for z in v.get("zones") or [] if z.get("kind") == k and z.get("points")), None)
        front = self._stage_front(v, b)
        if floor:
            xs, zs = [p[0] for p in floor["points"]], [p[1] for p in floor["points"]]
            x0, x1, z0, z1 = max(b["x0"], min(xs)), min(b["x1"], max(xs)), max(front, min(zs)), min(b["z1"], max(zs))
        else:
            x0, x1, z0, z1 = b["x0"], b["x1"], front, b["z1"]
        w, d = x1 - x0, z1 - z0
        want = [(x0 + w * fx, z0 + d * fz) for fx, fz in ((0.2, 0.18), (0.8, 0.72), (0.8, 0.18), (0.2, 0.72))]
        return [self._clear_place(v, b, front, *p) for p in want]

    @staticmethod
    def _stage_front(v: dict, b: dict) -> float:
        """How far into the room the stage comes (or the back wall)."""
        st = v.get("stage")
        return max(b["z0"], float(st["z"]) + float(st["depth"])) if st else b["z0"]

    def _clear_place(self, v, b, front, x, z):
        """The nearest half-metre place with nothing standing on it."""
        left = b["x0"]

        def free(x, z):
            if not (b["x0"] + 0.4 <= x <= b["x1"] - 0.4 and front + 0.4 <= z <= b["z1"] - 0.4):
                return False
            for o in v.get("objects") or []:
                a = math.radians(float(o.get("rot") or 0))
                dx, dz = x - float(o["x"]), z - float(o["z"])
                u, w = dx * math.cos(a) - dz * math.sin(a), dx * math.sin(a) + dz * math.cos(a)
                if abs(u) < float(o.get("w") or 0) / 2 + 0.3 and abs(w) < float(o.get("d") or 0) / 2 + 0.3 and float(o.get("y") or 0) < 2:
                    return False
            return not any(zn.get("kind") == "keepout" and _inside(zn["points"], x, z) for zn in v.get("zones") or [] if zn.get("points"))
        gx, gz = round((x - left) * 2) / 2 + left, round((z - front) * 2) / 2 + front
        spots = sorted(((gx + i / 2, gz + j / 2) for i in range(-6, 7) for j in range(-6, 7)), key=lambda p: math.dist(p, (x, z)))
        x, z = next((p for p in spots if free(*p)), (gx, gz))
        return [round(x, 2), round(z, 2)]

    def _mark_words(self, p) -> dict:
        """Where a mark is, as one measures it: from the nearer side wall, and
        from the stage (or the back wall)."""
        v = venue_mod.normalise(self.venue)
        b = venue_mod.bounds(v)
        front = self._stage_front(v, b)
        known = bool(venue_mod.dims(v)[0])
        left, right = p[0] - b["x0"], b["x1"] - p[0]
        side = ("left wall", left) if left <= right else ("right wall", right)
        if not known:
            side = ("the middle, " + ("left" if p[0] < 0 else "right"), abs(p[0]))
        return {"side": side[0], "side_m": round(side[1], 2),
                "deep": "stage" if v.get("stage") else "back wall", "deep_m": round(p[1] - front if known or v.get("stage") else p[1], 2)}

    # ------------------------------------------------------------------
    # the session
    # ------------------------------------------------------------------
    def _match_movers(self) -> list[dict]:
        return [h for h in self.patch if "pan" in h["map"] and "tilt" in h["map"] and h.get("x") is not None
                and self._head_class(h) == "light"]

    def matching_public(self) -> dict | None:
        """The session as the screens show it (the desk's and the phone's)."""
        ses = self.__dict__.get("matching")
        if not ses:
            return None
        if time.monotonic() - ses["at"] > FAR:       # forgotten about: the lights go back to the show
            self.matching = None
            return None
        by = {h["head_no"]: h for h in self.patch}
        out = {"step": ses["step"], "marks": [{"x": p[0], "z": p[1], **self._mark_words(p)} for p in ses["marks"]],
               "heads": [{"n": n, "name": by[n].get("name") or f"Light {n}", "got": sorted(ses["got"].get(n) or {}),
                          "todo": ses["todo"].get(n) or [], "off": (by[n].get("match") or {}).get("off")}
                         for n in ses["heads"] if n in by]}
        if ses["step"] == "aim":
            out.update(head=ses["head"], mark=ses["mark"], aim=[round(c, 3) for c in ses["aim"]], first=ses["first"],
                       ways=ses["ways"], again=ses["head"] in ses["bad"])
        if ses["step"] == "check":
            out.update(spot=ses["spot"], news=self._match_news(ses["heads"]))
        return out

    def _match_session(self, step=None) -> dict:
        ses = self.__dict__.get("matching")
        if not ses:
            raise ValueError("matching is not running - open Match the real room")
        if step and ses["step"] != step:
            raise ValueError("no light is waiting at a mark" if step == "aim" else "put the marks down first")
        ses["at"] = time.monotonic()
        return ses

    def _a_match_room(self, step="start", **kw):
        """Match the desk to the real room: point each real light at a few
        marks on the floor and the desk learns how it really hangs.  `step`:
        start (heads: which, default all moving lights), marks (marks: [[x, z]],
        where they are), go (the first light at the first mark; or head / mark),
        move (right / away: metres the beam goes to the right and away from
        the stage), other (the light turns the other way: try the next),
        skip (this mark can't be reached), back, check (x, z: every light at
        one spot), stop."""
        return {**self._match_step(step, **kw), "matching": self.matching_public()}

    def _match_step(self, step="start", heads=None, marks=None, head=None, mark=None, right=0.0, away=0.0, x=None, z=None, **_):
        step = str(step or "start").lower()
        if step == "start":
            movers = self._match_movers()
            if heads not in (None, "", []):
                want = {int(n) for n in (heads if isinstance(heads, (list, tuple)) else [heads])}
                movers = [h for h in movers if h["head_no"] in want]
            if not movers:
                raise ValueError("no moving lights to match - add some that pan and tilt")
            # truss by truss, along each: neighbours hang alike
            movers.sort(key=lambda h: (str((h.get("mount") or {}).get("rig") or f"~{h['z']}"), float(h["x"]), h["head_no"]))
            self.matching = {"step": "marks", "marks": self._match_places(), "heads": [h["head_no"] for h in movers], "got": {}, "todo": {},
                             "wire": {}, "fit": dict(match.START), "head": None, "mark": 0, "aim": [0.0, 0.0], "first": True, "ways": 0,
                             "bad": [], "spot": None, "at": time.monotonic()}
            return {"summary": f"{len(movers)} light(s) to match: put {len(self.matching['marks'])} marks on the floor"}
        if step == "stop":
            self.matching = None
            return {"summary": "matching closed"}
        ses = self._match_session()
        if step == "marks":
            pts = [[round(float(p[0]), 2), round(float(p[1]), 2)] for p in marks or [] if isinstance(p, (list, tuple)) and len(p) >= 2]
            if marks:
                if len(pts) < 2:
                    raise ValueError("two marks at least, four are best")
                ses["marks"], ses["got"], ses["todo"] = pts[:6], {}, {}
            ses.update(step="marks", wire={}, head=None)
            return {"summary": f"{len(ses['marks'])} marks"}
        if step == "go":
            return self._match_go(ses, head, mark)
        if step == "check":
            return self._match_check(ses, x, z)
        ses = self._match_session("aim")
        h = self._head(ses["head"])
        if step == "move":
            return self._match_move(ses, h, float(right or 0), float(away or 0))
        if step == "other":
            return self._match_other(ses, h)
        if step == "skip":
            todo = ses["todo"][ses["head"]]
            todo[:] = [i for i in todo if i != ses["mark"]]
            return self._match_next(ses, "left out")
        if step == "back":
            return self._match_back(ses)
        raise ValueError("step is start, marks, go, move, other, skip, back, check or stop")

    # -- a light at a mark ------------------------------------------------
    def _match_kin(self, ses: dict, h: dict) -> dict | None:
        """How the lights beside it (same truss, matched already) really hang."""
        rig = (h.get("mount") or {}).get("rig")
        if not rig:
            return None
        rows = [o["match"] for o in self.patch if o is not h and o.get("match") and (o.get("mount") or {}).get("rig") == rig
                and len(ses["got"].get(o["head_no"]) or {}) >= 2]
        if not rows:
            return None
        return {k: tuple(sum(r[k][i] for r in rows) / len(rows) for i in range(n)) for k, n in (("at", 3), ("lean", 2))}

    def _match_start_fit(self, ses: dict, h: dict) -> dict:
        """What to go by before the first mark: what it knew, or how the
        lights like it on this rig turned out to hang."""
        fit = self._match_fit(h)
        if h.get("match"):
            return fit
        like = [o for o in self.patch if o is not h and o.get("match") and ses["got"].get(o["head_no"])
                and venue_mod.hang_of(o) == venue_mod.hang_of(h)]
        same = [o for o in like if (o.get("model"), o.get("mode")) == (h.get("model"), h.get("mode"))]
        if same:
            # (its zero is its own; which way round it hangs and turns is not)
            o = self._match_fit(same[-1])
            turn = min((0.0, 90.0, -90.0), key=lambda a: abs(a - o["pan"]))
            fit.update({k: o[k] for k in ("swap", "pan_back", "tilt_back", "pan_x", "tilt_x")}, pan=turn)
        kin = self._match_kin(ses, h)
        if kin:
            fit.update(kin)
        return fit

    def _match_marks_for(self, ses: dict, h: dict, fit: dict) -> list[int]:
        """The marks this light can light well, furthest apart first."""
        li = self._match_light(h)
        good = []
        for i, (x, z) in enumerate(ses["marks"]):
            flat = math.hypot(x - li.origin[0], z - li.origin[2]) / max(0.5, li.origin[1])
            w = match.turn_to(li, fit, (x, 0.0, z))
            miss = match.misses(li, [{"at": (x, 0.0, z), "wire": match.flip(fit, *w)}], fit)[0]
            if miss < 0.3 and flat < 3.2:            # (flatter than that the beam is a long smear)
                # (straight in front of it, or beside it, two ways of hanging
                # look the same: not the mark to begin with)
                p = math.radians(match._angles(li, match.START, (x - li.origin[0], -li.origin[1], z - li.origin[2]))[0])
                good.append((abs(flat - 0.8) + (0 if min(abs(math.sin(p)), abs(math.cos(p))) > 0.25 else 2), i))
        if not good:
            return list(range(len(ses["marks"])))[:2]
        out = [min(good)[1]]       # (the first: well under it, but not straight down)
        rest = [i for _f, i in good if i != out[0]]
        while rest:
            far = max(rest, key=lambda i: min(math.dist(ses["marks"][i], ses["marks"][j]) for j in out))
            out.append(far)
            rest.remove(far)
        return out

    def _match_go(self, ses, head=None, mark=None) -> dict:
        if head in (None, ""):
            head = next((n for n in ses["heads"] if not ses["got"].get(n)), ses["heads"][0])
        h = self._head(int(head))
        if h["head_no"] not in ses["heads"]:
            raise ValueError(f"light {head} is not one of these")
        n = h["head_no"]
        if ses["step"] == "marks":
            v = venue_mod.normalise(self.venue)      # the room keeps its marks: they are there next time
            v["marks"] = [list(p) for p in ses["marks"]]
            self.venue = v
        ses["step"] = "aim"
        ses["head"], ses["spot"] = n, None
        got = ses["got"].setdefault(n, {})
        ses["fit"] = self._match_solve(ses, h) if got else self._match_start_fit(ses, h)
        if mark not in (None, ""):
            ses["todo"][n] = [int(mark)]
        elif not ses["todo"].get(n):
            ses["todo"][n] = [i for i in self._match_marks_for(ses, h, ses["fit"]) if i not in got]
            if not ses["todo"][n]:                   # done before: all over again
                got.clear()
                ses["todo"][n] = self._match_marks_for(ses, h, ses["fit"])
        ses["ways"], ses["tried"] = 0, []
        self._match_point(ses, h, ses["todo"][n][0])
        return {"summary": f"{h.get('name') or f'light {n}'} at mark {ses['mark'] + 1}"}

    def _match_point(self, ses, h, mark: int) -> None:
        ses["mark"], ses["aim"] = mark, list(ses["marks"][mark])
        ses["first"] = not ses["got"].get(h["head_no"])
        self._match_send(ses, h)

    def _match_send(self, ses, h) -> None:
        li, fit = self._match_light(h), ses["fit"]
        near = ses.get("near") if ses.get("near_head") == h["head_no"] else (0.0, 0.0)
        f = match.turn_to(li, fit, (ses["aim"][0], 0.0, ses["aim"][1]), near)
        ses["near"], ses["near_head"] = match._degrees(li, fit, *f), h["head_no"]
        wire = match.flip(fit, *f)
        # (as the cable will carry it: an 8-bit light moves in steps)
        doms = [max(1, attr_domain(h, r)) for r in ("pan", "tilt")]
        ses["wire"] = {h["head_no"]: tuple(round(w * d) / d for w, d in zip(wire, doms))}

    def _match_move(self, ses, h, right: float, away: float) -> dict:
        was = dict(ses["wire"])
        lim = 25.0
        for _try in range(12):
            ses["aim"] = [max(-60.0, min(60.0, ses["aim"][0] + max(-lim, min(lim, right)))),
                          max(-60.0, min(60.0, ses["aim"][1] + max(-lim, min(lim, away))))]
            self._match_send(ses, h)
            if ses["wire"] != was or not (right or away):
                break                               # (a coarse light: on until it really takes a step)
        return {"summary": "moved"}

    def _match_solve(self, ses, h, now=None, only=False) -> dict:
        li = self._match_light(h)
        rows = [{"at": (ses["marks"][i][0], 0.0, ses["marks"][i][1]), "wire": w} for i, w in sorted((ses["got"].get(h["head_no"]) or {}).items())]
        now = now or {k: ses["fit"][k] for k in ("swap", "pan_back", "tilt_back", "pan_x", "tilt_x")}
        # (tidy: a light hung back to front goes to its marks by the same way
        # round as it will later: the other way its small errors turn over too)
        return match.tidy(li, match.solve(li, rows, now, self._match_kin(ses, h), only))

    def _match_other(self, ses, h) -> dict:
        """It isn't near the mark, or the arrows send it the wrong way: this
        light hangs or turns another way than was thought.  Each way there is,
        one after the other, until one fits - like at the optician's."""
        li = self._match_light(h)
        got = ses["got"].get(h["head_no"])
        to = tuple(ses["marks"][ses["mark"]])

        def seen(fit):
            """Where that way sends it, and how the arrows would move it."""
            return [v for dx, dz in ((0, 0), (1, 0), (0, 1)) for v in match.flip(fit, *match.turn_to(li, fit, (to[0] + dx, 0.0, to[1] + dz)))]
        ses["tried"].append(seen(ses["fit"]))
        for k in range(8):
            ses["ways"] += 1
            turn, back, swap = [(180, 0, 0), (0, 1, 0), (180, 1, 0), (0, 0, 1), (180, 0, 1), (0, 1, 1), (180, 1, 1), (0, 0, 0)][(ses["ways"] - 1) % 8]
            fit = {**ses["fit"], "swap": bool(swap), "pan_back": bool(back), "tilt_back": False, "pan": float(turn), "tilt": 0.0}
            fit = match.tidy(li, fit)
            if got:
                fit = self._match_solve(ses, h, {k: fit[k] for k in ("swap", "pan_back", "tilt_back", "pan_x", "tilt_x")}, only=True)
            way = seen(fit)
            if all(max(abs(a - b) for a, b in zip(way, w)) > 0.015 for w in ses["tried"]) or k == 7:
                break                               # (a way that does what another did shows nothing)
        if k == 7:
            ses["tried"], ses["ways"] = [], 0
        ses["fit"], ses["aim"], ses["near_head"] = fit, list(to), None
        self._match_send(ses, h)
        return {"summary": "another way round: is it near the mark now?"}

    def _a_match_here(self, **_):
        """The real beam is on the mark: the desk learns from it and goes on
        to the light's next mark, or to the next light once it is sure."""
        return {**self._match_kept(), "matching": self.matching_public()}

    def _match_kept(self) -> dict:
        ses = self._match_session("aim")
        h, i = self._head(ses["head"]), ses["mark"]
        got = ses["got"].setdefault(h["head_no"], {})
        got[i] = ses["wire"][h["head_no"]]
        miss = math.dist(ses["aim"], ses["marks"][i])      # how far it was moved by hand
        ses["fit"] = self._match_solve(ses, h)
        fit, li = ses["fit"], self._match_light(h)
        rest = match.misses(li, [{"at": (ses["marks"][k][0], 0.0, ses["marks"][k][1]), "wire": w} for k, w in got.items()], ses["fit"])
        kin = self._match_kin(ses, h)
        n = len(got)
        doubt = n >= 2 and max(rest) > 0.35
        sure = n >= (2 if kin else 3) and miss <= SURE[min(3, n)] and not doubt and ses["fit"]["doubt"] < 8
        name = h.get("name") or f"light {h['head_no']}"
        todo = ses["todo"].setdefault(h["head_no"], [])
        todo[:] = [] if sure else [k for k in todo if k != i]
        if not todo and n >= 2 and max(rest) > BAD:
            return self._match_bad(ses, h, name)
        # how close it comes: what it was out by on a mark it had not seen, or what is left
        off = max(max(rest), miss if sure else (min(miss, 0.25) if n < 3 else max(rest)))
        h["match"] = _round(fit, off=round(min(9.9, off), 3), marks=n)
        orient = match.to_orient(fit)
        if orient:
            h["orient"] = orient
        else:
            h.pop("orient", None)
        self.patch_rev += 1
        return self._match_next(ses, f"{name} matched" if not todo else f"mark {i + 1} kept")

    def _match_bad(self, ses, h, name) -> dict:
        """Its marks can't all be true (one was pressed for the wrong cross):
        once more from the start, and if they still disagree it is left as drawn."""
        n = h["head_no"]
        h.pop("match", None)
        self.patch_rev += 1
        ses["got"][n].clear()
        if n in ses["bad"]:
            return self._match_next(ses, f"{name} left as drawn")
        ses["bad"].append(n)
        ses["todo"].pop(n, None)
        self._match_go(ses, n)
        return {"summary": f"{name}: its marks don't agree - once more", "head": n, "mark": ses["mark"], "again": True}

    def _match_next(self, ses, said: str) -> dict:
        n = ses["head"]
        h = self._head(n)
        todo = ses["todo"].get(n) or []
        if todo:
            ses["tried"], ses["ways"] = [], 0
            self._match_point(ses, h, todo[0])
            return {"summary": said, "head": n, "mark": ses["mark"]}
        k = ses["heads"].index(n)
        rest = [m for m in ses["heads"][k + 1:] + ses["heads"][:k] if not ses["got"].get(m) and m not in ses["todo"]]
        if rest:
            got = self._match_go(ses, rest[0])
            return {**got, "summary": f"{said}; {got['summary']}"}
        return {**self._match_check(ses), "summary": f"{said}: every light has been at its marks"}

    def _match_back(self, ses) -> dict:
        """The mark before this one, again."""
        n, got = ses["head"], ses["got"].get(ses["head"]) or {}
        if got:
            i = list(got)[-1]
            got.pop(i)
            ses["todo"][n] = [i] + [k for k in ses["todo"].get(n) or [] if k != i]
        else:
            k = ses["heads"].index(n)
            done = [m for m in ses["heads"][:k] if ses["got"].get(m)]
            if not done:
                raise ValueError("this is the first one")
            ses["todo"].pop(n, None)
            n = ses["head"] = done[-1]
            i = list(ses["got"][n])[-1]
            ses["got"][n].pop(i)
            ses["todo"][n] = [i]
        h = self._head(n)
        ses["fit"] = self._match_solve(ses, h) if ses["got"].get(n) else self._match_start_fit(ses, h)
        ses["tried"], ses["ways"] = [], 0
        self._match_point(ses, h, i)
        return {"summary": f"mark {i + 1} again"}

    # -- does it land? -----------------------------------------------------
    def _match_check(self, ses, x=None, z=None) -> dict:
        """Every light at one spot, to see that they meet there."""
        if x in (None, "") or z in (None, ""):
            m = ses["marks"]
            x, z = sum(p[0] for p in m) / len(m), sum(p[1] for p in m) / len(m)
        ses.update(step="check", spot=[round(float(x), 2), round(float(z), 2)], head=None, wire={})
        for n in ses["heads"]:
            h = self._head(n)
            if h.get("match"):
                fit = self._match_fit(h)
                ses["wire"][n] = match.flip(fit, *match.turn_to(self._match_light(h), fit, (ses["spot"][0], 0.0, ses["spot"][1])))
        return {"summary": f"{len(ses['wire'])} light(s) at one spot"}

    def _match_news(self, heads) -> list[str]:
        """What the lights say about the rig: a truss that hangs lower than drawn."""
        by, out = {}, []
        for h in self.patch:
            if h["head_no"] in heads and h.get("match") and h["match"].get("marks", 0) >= 2:
                by.setdefault((h.get("mount") or {}).get("rig"), []).append(h["match"]["at"])
        for rid, rows in by.items():
            r = venue_mod.rig(self.venue, rid) if rid else None
            if not r or len(rows) < 2:
                continue
            x, y, z = (sum(a[i] for a in rows) / len(rows) for i in range(3))
            bits = [f"{abs(v) * 100:.0f} cm {pos if v > 0 else neg}" for v, pos, neg in
                    ((y, "higher", "lower"), (z, "further from the stage", "nearer the stage"), (x, "further right", "further left")) if abs(v) >= 0.08]
            if bits:
                out.append(f"{r.get('name') or 'A truss'} really hangs {', '.join(bits[:-1])}{' and ' if len(bits) > 1 else ''}{bits[-1]} than drawn. The lights allow for it.")
        return out

    def _a_match_forget(self, heads=None, **_):
        """Take lights as they are drawn again: what matching learned of them goes."""
        rows = self._cmd_rows(heads) if heads else self._require_selection()
        rows = [h for h in rows if h.get("match") or h.get("align")]
        for h in rows:
            for k in ("match", "align", "align_marks"):
                h.pop(k, None)
        self.patch_rev += 1
        return {"heads": [h["head_no"] for h in rows], "summary": f"{len(rows)} light(s) as drawn again"}

    # -- into the output -----------------------------------------------------
    def _match_overrides(self, out: dict) -> None:
        """While matching: the light at its mark is on, alone, open and white."""
        ses = self.__dict__.get("matching")
        if not ses or not ses["wire"]:
            return
        for h in self.patch:
            if self._head_class(h) != "light":
                continue
            o = out.setdefault(h["head_no"], {})
            if h["head_no"] not in ses["wire"]:
                o["kill"] = True
                continue
            for k in ("cap", "kill", "scale", "strobe"):
                o.pop(k, None)
            o["level"] = 100
            sets = o.setdefault("set", {})
            sets.update(self._white_values(h))
            gate = self._shutter_role(h)
            if gate:
                sets[gate] = self._open_value(h, gate)

