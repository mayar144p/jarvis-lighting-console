"""The zones a room asks for, worked out from what stands in it: the DJ's
place round the booth, the bar with room for the staff, the VIP corner round
its couches, tables as seating, and the dance floor as the biggest open piece
of floor there is.  Pure sums on a venue (app/room/venue.py): nothing is changed.
"""
from __future__ import annotations

import math

from app.room import venue as venue_mod

_VIP = ("vip_booth", "couch", "armchair", "half_table")
_TABLES = ("table", "high_table")
_NOT_IN_THE_WAY = ("mark", "haze", "projector", "door", "drape", "panels", "screen", "wall")
_CELL = 0.25


def _box(o: dict, grow: float = 0.0) -> list[float]:
    """[x0, z0, x1, z1] of a thing standing in the room, turned as it is."""
    a = math.radians(float(o.get("rot") or 0))
    c, s = abs(math.cos(a)), abs(math.sin(a))
    w, d = float(o.get("w") or 1), float(o.get("d") or 1)
    if o.get("kind") in venue_mod.CURVED:
        d = max(d, w / 2)                        # (a half-round reaches half its width in)
    hw, hd = (w * c + d * s) / 2 + grow, (w * s + d * c) / 2 + grow
    return [o["x"] - hw, o["z"] - hd, o["x"] + hw, o["z"] + hd]


def _join(boxes: list[list[float]]) -> list[float]:
    return [min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)]


def _apart(a, b) -> float:
    return math.hypot(max(0.0, a[0] - b[2], b[0] - a[2]), max(0.0, a[1] - b[3], b[1] - a[3]))


def _clusters(boxes: list[list[float]], near: float) -> list[list[list[float]]]:
    """The boxes in bunches: each within `near` metres of another in its bunch."""
    out: list[list[list[float]]] = []
    for b in boxes:
        mine = [g for g in out if any(_apart(b, q) <= near for q in g)]
        for g in mine:
            out.remove(g)
        out.append([b] + [q for g in mine for q in g])
    return out


def _overlap(a, b) -> float:
    return max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(0.0, min(a[3], b[3]) - max(a[1], b[1]))


def _open_floor(room: list[float], outline: list, full: list[list[float]], near: tuple[float, float] | None):
    """The biggest open rectangle of floor, on a 25 cm grid (one close to the
    booth is worth more than one tucked away behind the bar)."""
    nx, nz = int((room[2] - room[0]) / _CELL), int((room[3] - room[1]) / _CELL)
    if nx < 6 or nz < 6 or nx * nz > 400000:
        return None
    if nx * nz > 40000:                          # an arena: coarser, as exact as it needs
        k = math.ceil(math.sqrt(nx * nz / 40000))
        cell = _CELL * k
        nx, nz = int((room[2] - room[0]) / cell), int((room[3] - room[1]) / cell)
    else:
        cell = _CELL
    free = []
    for j in range(nz):
        z = room[1] + (j + 0.5) * cell
        row = []
        rows = [b for b in full if b[1] < z < b[3]]
        for i in range(nx):
            x = room[0] + (i + 0.5) * cell
            ok = not any(b[0] < x < b[2] for b in rows)
            row.append(ok and (len(outline) < 3 or venue_mod.point_in_polygon(x, z, outline)))
        free.append(row)
    best, high = None, [0] * nx
    for j in range(nz):
        for i in range(nx):
            high[i] = high[i] + 1 if free[j][i] else 0
        stack: list[int] = []
        for i in range(nx + 1):
            cur = high[i] if i < nx else 0
            while stack and high[stack[-1]] >= cur:
                h = high[stack.pop()]
                left = stack[-1] + 1 if stack else 0
                w = i - left
                if not h or not w:
                    continue
                box = [room[0] + left * cell, room[1] + (j - h + 1) * cell, room[0] + i * cell, room[1] + (j + 1) * cell]
                worth = w * h * cell * cell * (0.6 + 0.4 * min(w, h) / max(w, h))
                if near:
                    far = _apart(box, [near[0], near[1], near[0], near[1]])
                    worth *= 1 / (1 + far / 12)
                if best is None or worth > best[0]:
                    best = (worth, box)
            stack.append(i)
    return best[1] if best else None


def suggest(v: dict) -> list[dict]:
    """[{kind, name, points, there}]: `there` = the room has that zone already."""
    w, d, _h = venue_mod.dims(v)
    if not w or not d:
        return []
    b = venue_mod.bounds(v)
    room = [b["x0"], b["z0"], b["x1"], b["z1"]]
    outline = [(float(p[0]), float(p[1])) for p in ((v.get("room") or {}).get("outline") or [])
               if isinstance(p, (list, tuple)) and len(p) >= 2]
    objs = [o for o in v.get("objects") or [] if float(o.get("y") or 0) < 2.0]
    found: list[tuple[str, str, list[float]]] = []

    def add(kind: str, names: str, boxes: list[list[float]]) -> None:
        for i, q in enumerate(sorted(boxes, key=lambda q: (q[1], q[0]))):
            q = [max(q[0], room[0]), max(q[1], room[1]), min(q[2], room[2]), min(q[3], room[3])]
            # what is left between it and a wall belongs to it (behind the bar)
            for k, wall in enumerate(room):
                if abs(q[k] - wall) < 0.6:
                    q[k] = wall
            if q[2] - q[0] > 0.4 and q[3] - q[1] > 0.4:
                found.append((kind, names if len(boxes) == 1 else f"{names} {i + 1}", q))

    booths = [_box(o, 0.6) for o in objs if o["kind"] == "dj_booth"]
    st = v.get("stage")
    if booths:
        behind = [[q[0], q[1] - 0.9, q[2], q[3] - 0.3] for q in booths]        # the DJ stands behind it
        add("dj", "DJ", _clusters_joined(behind, 1.0))
    if st and st.get("width"):
        deck = [st["x"] - st["width"] / 2, st["z"], st["x"] + st["width"] / 2, st["z"] + st["depth"]]
        if not booths:
            found.append(("stage", "Stage", deck))
    else:
        deck = None
    bars = _clusters_joined([_box(o, 0.7) for o in objs if o["kind"] in ("bar", "bar_curve")], 0.0)
    add("bar", "Bar", bars)
    vip = _clusters_joined([_box(o, 0.45) for o in objs if o["kind"] in _VIP], 1.2)
    add("vip", "VIP", [q for q in vip if not any(_overlap(q, r) > 0.5 * _area(q) for r in bars)])
    free_tables = [_box(o, 0.6) for o in objs if o["kind"] in _TABLES]
    free_tables = [q for q in free_tables if not any(_overlap(q, r) > 0.3 * _area(q) for r in vip + bars)]
    add("seating", "Tables", [g for g in _clusters_joined(free_tables, 1.6)])

    full = [q[2] for q in found] + [_box(o, 0.15) for o in objs if o["kind"] not in _NOT_IN_THE_WAY]
    if deck:
        full.append([deck[0], deck[1], deck[2], deck[3] + 0.5])
    at = venue_mod.orientation(v)["booth"]
    m = 0.5 if min(room[2] - room[0], room[3] - room[1]) > 6 else 0.2
    inner = [room[0] + m, room[1] + m, room[2] - m, room[3] - m]
    floor = _open_floor(inner, outline, full, (at[0], at[2]))
    if floor and _area(floor) >= 4 and min(floor[2] - floor[0], floor[3] - floor[1]) >= 1.5:
        found.insert(0, ("dancefloor", "Dance floor", floor))

    have = [(z["kind"], _join([[p[0], p[1], p[0], p[1]] for p in z["points"]])) for z in v.get("zones") or [] if z.get("points")]
    same = {"dancefloor": ("dancefloor", "standing"), "stage": ("stage", "dj"), "seating": ("seating", "vip"), "vip": ("vip", "seating")}
    out = []
    for kind, name, q in found:
        q = [round(c, 2) for c in q]
        there = any(k in same.get(kind, (kind,)) and _overlap(q, r) > 0.15 * min(_area(q), _area(r)) for k, r in have)
        out.append({"kind": kind, "name": name, "there": there,
                    "points": [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]]})
    return out


def _area(q) -> float:
    return max(0.0, q[2] - q[0]) * max(0.0, q[3] - q[1])


def _clusters_joined(boxes: list[list[float]], near: float) -> list[list[float]]:
    return [_join(g) for g in _clusters(boxes, near)]
