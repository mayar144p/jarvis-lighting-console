"""The lights know where the DJ is, also after the booth was moved.

A light pointed at the DJ, at the bar or at a VIP table is pointed at a PLACE,
but what is saved is its pan and tilt.  When the thing is moved in the room,
every saved position whose beam ends on it is worked out anew for where it
stands now: in the programmer, the saved positions and looks, the cues, the
steps of step effects and the quick buttons (every set of them).
"""
from __future__ import annotations

import math

from app.room import djplace
from app.room import venue as venue_mod
from app.engine.base import attr_domain

# a beam is "on" the thing when it passes this close to its middle, metres
ON_IT = {"dj_booth": 0.75, "bar": 0.8, "bar_curve": 1.0, "couch": 0.8, "vip_booth": 0.9}
TALL = {"dj_booth": 2.0}


class FollowMixin:
    def _follow_things(self, old: dict, v: dict) -> tuple[dict, list[dict]]:
        """Before a changed room is stored: what goes with a moved DJ, bar or
        seat.  (the venue, what moved)."""
        moves = djplace.moved(old, v)
        if not moves:
            return v, []
        dj = next((m for m in moves if m["kind"] == "dj_booth"), None)
        if dj:
            v = self._dj_companions(old, v, dj)
            o = dict(v.get("orient") or {})
            if o:                                             # the booth says where the DJ is, not an older press on a map
                o.pop("booth", None)
                o.pop("front", None)
                v["orient"] = o
        djplace.zones_along(old, v, moves)
        return venue_mod.normalise(v), moves

    @staticmethod
    def _dj_companions(old: dict, v: dict, m: dict) -> dict:
        """The riser under a booth and the DJ's mark behind it come along; off
        the stage it stands on the floor, on the stage on the stage."""
        was = {o["id"]: o for o in old.get("objects") or []}
        one = was[m["id"]]
        now = next(o for o in v["objects"] if o["id"] == m["id"])
        along = {o["id"] for o in djplace.unit(old, one)} - {m["id"]}
        rise = djplace.ground(v, now["x"], now["z"]) - djplace.ground(old, one["x"], one["z"])
        for o in v["objects"]:
            w = was.get(o["id"])
            if o["id"] in along and w and not w.get("group") and (o["x"], o["z"]) == (w["x"], w["z"]):
                x, z = djplace.carry(m, w["x"], w["z"])
                o["x"], o["z"] = round(x, 3), round(z, 3)
                o["rot"] = round((float(w.get("rot") or 0) + m["to"][2] - m["from"][2] + 540) % 360 - 180, 2)
            if rise and w and (o["id"] in along or o["id"] == m["id"]) and o.get("y") == w.get("y"):
                o["y"] = round(max(0.0, float(w.get("y") or 0) + rise), 3)
        return v

    # ------------------------------------------------------------------
    def _aim_follow(self, moves: list[dict]) -> dict:
        """Every saved position that was on a moved thing, on it again:
        {lights, places} (places: saved positions, looks, cues, step effects
        and buttons changed)."""
        if not moves:
            return {"lights": [], "places": 0}
        movers = {h["head_no"]: h for h in self.patch if "pan" in h["map"] and "tilt" in h["map"]}
        done: set[int] = set()
        memo: dict = {}

        def new_rows(values: dict) -> dict | None:
            out, any_ = {}, False
            for n, row in values.items():
                h = movers.get(int(n)) if str(n).lstrip("-").isdigit() else None
                got = self._follow_row(h, row, moves, memo) if h and isinstance(row, dict) else None
                if got:
                    done.add(h["head_no"])
                    any_ = True
                out[n] = got or row
            return out if any_ else None                      # (never changed in place: an Undo still holds the old ones)
        places = 0
        got = new_rows(self.programmer)
        if got:
            self.programmer = got
        for p in self.palettes.get("position") or []:         # (each light's own aim; one all of them share is "values")
            own = p.get("per") or {}
            rows = {**{str(n): p["values"] for n in movers if str(n) not in own}, **own}
            got = new_rows(rows)
            if got:
                p["per"] = {n: row for n, row in got.items() if n in own or row is not p["values"]}
                places += 1
        for p in self.presets:
            got = new_rows(p["values"]) if isinstance(p.get("values"), dict) else None
            if got:
                p["values"] = got
                places += 1
        for pb in self.playbacks:
            for cue in pb["stack"]:
                got = new_rows(cue.get("values") or {})
                if got:
                    cue["values"] = got
                    places += 1
        steps = []
        for fx in self._steps():                              # (a step that is a saved position follows by itself)
            new = [new_rows(st.get("values") or {}) for st in fx["steps"]]
            if any(new):
                fx = {**fx, "steps": [{**st, "values": got} if got else st for st, got in zip(fx["steps"], new)]}
                places += 1
            steps.append(fx)
        self.step_fx = steps

        def button(b: dict) -> dict:
            rows = dict(b.get("values") or {}) if b.get("kind") != "laser" else {}
            same = {r: v for r, v in (b.get("attrs") or {}).items() if r in ("pan", "tilt")}
            if same:                                          # one aim for all its lights: each gets its own now
                for n in self._quick_heads(b):
                    if n in movers:
                        rows[str(n)] = {**same, **(rows.get(str(n)) or {})}
            got = new_rows(rows)
            if not got:
                return b
            had = b.get("values") or {}
            return {**b, "values": {n: r for n, r in got.items() if n in had or r is not rows[n]}}

        def buttons(lst: list[dict]) -> list[dict]:
            nonlocal places
            out = [button(b) for b in lst]
            places += sum(a is not b for a, b in zip(lst, out))
            return out
        self.quick = buttons(self.quick)
        sets = self._profiles()["sets"]
        for name, s in list(sets.items()):                    # the other sets of buttons
            sets[name] = {**s, "quick": buttons(s.get("quick") or [])}
        self._quick_recentre()
        return {"lights": sorted(done), "places": places}

    def _follow_row(self, h: dict, row: dict, moves: list[dict], memo: dict) -> dict | None:
        if row.get("pan") is None or row.get("tilt") is None:
            return None
        dp, dt = max(1, attr_domain(h, "pan")), max(1, attr_domain(h, "tilt"))

        def part(role, dom):
            v = float(row[role])
            if dom > 255:
                v = v * 257 if 0 < v < 256 else v             # (an 8-bit value in a 16-bit light)
                if row.get(role + "_fine") is not None:
                    v = (int(v) >> 8 << 8) + float(row[role + "_fine"])
            return min(1.0, max(0.0, v / dom))
        fp, ft = part("pan", dp), part("tilt", dt)
        key = (h["head_no"], round(fp, 5), round(ft, 5))
        if key not in memo:
            memo[key] = self._follow_aim(h, fp, ft, moves)
        got = memo[key]
        if got is None:
            return None

        def put(out, role, frac, dom):
            v = int(round(max(0.0, min(1.0, frac)) * dom))
            out[role] = 256 if dom > 255 and 0 < v < 256 else v
            out.pop(role + "_fine", None)
        out = dict(row)
        put(out, "pan", got[0], dp)
        put(out, "tilt", got[1], dt)
        for k in [k for k in row if k.startswith("tilt@")]:   # (a bar of heads: each tips as much more)
            v = float(row[k])
            put(out, k, (v * 257 if dt > 255 and 0 < v < 256 else v) / dt + got[1] - ft, dt)
        return out

    def _follow_aim(self, h: dict, fp: float, ft: float, moves: list[dict]):
        pmin, pmax, tmin, tmax = self._aim_span(h)
        p, t = pmin + fp * (pmax - pmin), tmin + ft * (tmax - tmin)
        (ox, oy, oz), (dx, dy, dz) = self._beam_ray(h, p, t)
        for m in moves:
            x, z, _r = m["from"]
            flat = dx * dx + dz * dz
            if flat < 1e-6:                                   # straight down
                k = (m["y"][0] + 1.0 - oy) / dy if abs(dy) > 1e-6 else -1
            else:
                k = ((x - ox) * dx + (z - oz) * dz) / flat    # where it passes nearest
                if dy < -1e-6:                                # (or lands before that)
                    k = min(k, (m["y"][0] - oy) / dy)
            if k <= 0:
                continue
            qx, qy, qz = ox + dx * k, oy + dy * k, oz + dz * k
            up = qy - m["y"][0]
            if math.hypot(qx - x, qz - z) > ON_IT[m["kind"]] or not -0.1 <= up <= TALL.get(m["kind"], 1.4):
                continue
            nx, nz = djplace.carry(m, qx, qz)
            got = self._aim_solve(h, nx, m["y"][1] + max(0.0, up), nz, near=(p, t), closest=True)
            return (got[0], got[1]) if got else None
        return None

    # ------------------------------------------------------------------
    def _a_dj_place(self, at=None, turn=None, **_):
        """Put the DJ booth (and what goes with it: riser, speakers of its set,
        its zone) at a place of the room - back, front, left, right, a corner
        ("back-left"...) or the middle - its back to the wall, looking into
        the room; `turn`: turn it by that many degrees.  The lights that
        point at the DJ point at the new spot."""
        v = venue_mod.normalise(self.venue)
        one = djplace.booth(v)
        if one is None:
            raise ValueError("there is no DJ booth in this room yet: add one first (Room, Arrange, Add)")
        pieces = djplace.unit(v, one)
        ids = {o["id"] for o in pieces}
        if at in (None, ""):
            x, z, rot = one["x"], one["z"], float(one.get("rot") or 0) + float(turn or 0)
        else:
            x, z, rot = djplace.stand(v, djplace.box(pieces, one), str(at).strip().lower().replace(" ", "-").replace("center", "middle").replace("centre", "middle"), ids)
            rot += float(turn or 0)
        dr = rot - float(one.get("rot") or 0)
        rise = djplace.ground(v, x, z) - djplace.ground(v, one["x"], one["z"])
        m = {"from": (one["x"], one["z"], 0.0), "to": (x, z, dr)}
        for o in v["objects"]:
            if o["id"] in ids:
                nx, nz = djplace.carry(m, o["x"], o["z"])
                o.update(x=round(nx, 3), z=round(nz, 3), y=round(max(0.0, float(o.get("y") or 0) + rise), 3),
                         rot=round((float(o.get("rot") or 0) + dr + 540) % 360 - 180, 2))
        said = self._store_followed(v)
        where = {"middle": "in the middle"}.get(str(at), f"at the {str(at).replace('-', ' ')}" + (" corner" if "-" in str(at or "") else " wall")) \
            if at not in (None, "") else "turned"
        return self._venue_result(f"the DJ is {where}{said}", id=one["id"], orient=venue_mod.orientation(self.venue))

    def _store_followed(self, v: dict) -> str:
        """Store a changed room with everything that follows; what followed, in words."""
        v, moves = self._follow_things(self.venue, v)
        self._set_venue_doc(v)
        got = self._aim_follow(moves)
        n = len(got["lights"])
        if not n:
            return ""
        what = "the DJ" if any(m["kind"] == "dj_booth" for m in moves) else "it"
        return f"; {n} light(s) that pointed at {what} point there again" + (f", in {got['places']} saved place(s) too" if got["places"] else "")
