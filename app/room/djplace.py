"""Where the DJ stands: at a wall, in a corner, anywhere - always facing the room.

The booth in the 3D is the one truth.  Everything else goes by it: the maps,
"left" and "right", the DJ's zone, and the lights that point at the DJ.
Turned the way an object's `rot` turns it: at 0 the DJ looks along +z (from
the stage end to the audience).
"""
from __future__ import annotations

import math

from app.room import roomsets
from app.room import venue as venue_mod

# where it can be put, seen on the plan (the back wall at the top)
PLACES = ("back-left", "back", "back-right", "left", "middle", "right", "front-left", "front", "front-right")
_WAY = {"back": (0, -1), "front": (0, 1), "left": (-1, 0), "right": (1, 0),
        "back-left": (-1, -1), "back-right": (1, -1), "front-left": (-1, 1), "front-right": (1, 1)}
# room for whoever plays, behind a booth that stands on its own
BEHIND = 0.9
GAP = 0.1                    # off the wall


def outline(v: dict) -> list:
    pts = (v.get("room") or {}).get("outline")
    if pts and len(pts) >= 3:
        return [[float(a), float(b)] for a, b in pts]
    b = venue_mod.bounds(v)
    return venue_mod._rect(b["x0"], b["z0"], b["x1"], b["z1"])


def facing(rot: float) -> tuple[float, float]:
    """The way something turned by `rot` looks: (x, z)."""
    a = math.radians(rot or 0)
    return -math.sin(a), math.cos(a)


def rot_to(fx: float, fz: float) -> float:
    """The turn that makes it look that way, -180..180."""
    return round(math.degrees(math.atan2(-fx, fz)), 1) + 0.0


def booth(v: dict) -> dict | None:
    return next((o for o in v.get("objects") or [] if o.get("kind") == "dj_booth"), None)


def booth_front(o: dict, centre=None) -> float:
    """The way the DJ faces, degrees as venue.orientation counts them (0: along
    +z, 90: along +x).  An older room's booth along a side wall was drawn
    deep instead of turned: that one looks to the middle of the room."""
    if float(o.get("d") or 0) > float(o.get("w") or 0) * 1.2 and centre is not None:
        side = centre[0] - float(o["x"])
        if abs(side) > 0.3:
            return 90.0 if side > 0 else 270.0
    fx, fz = facing(float(o.get("rot") or 0))
    return round(math.degrees(math.atan2(fx, fz)) % 360, 1)


# ------------------------------------------------------------------ the unit
def unit(v: dict, one: dict) -> list[dict]:
    """The booth and what goes with it: its set, else the riser under it and
    the mark behind it, when they are on their own too."""
    objs = v.get("objects") or []
    if one.get("group"):
        return [o for o in objs if o.get("group") == one["group"]]
    out = [one]
    for o in objs:
        if o is one or o.get("group"):
            continue
        near = math.hypot(o["x"] - one["x"], o["z"] - one["z"])
        if o["kind"] == "mark" and near < 1.6 and str(o.get("name") or "").strip().lower() in ("dj", ""):
            out.append(o)
        elif o["kind"] == "riser" and near < 1.0 and max(o["w"], o["d"]) <= 7 and abs(o.get("y", 0) + o["h"] - one.get("y", 0)) < 0.05:
            out.append(o)
    return out


def box(pieces: list[dict], one: dict) -> tuple[float, float, float, float]:
    """(left, back, right, front) of the pieces, metres from the booth as it
    is turned: x to its side, z the way it looks."""
    local = []
    for p in pieces:
        x, z = roomsets.turned(p["x"] - one["x"], p["z"] - one["z"], -(one.get("rot") or 0))
        local.append({**p, "x": x, "z": z, "rot": (p.get("rot") or 0) - (one.get("rot") or 0)})
    x0, z0, x1, z1 = roomsets.extent([p for p in local if p["kind"] != "mark"])
    if not any(p["kind"] == "riser" for p in pieces):
        z0 = min(z0, -float(one["d"]) / 2 - BEHIND)
    return x0, z0, x1, z1


def _inside(pts, x, z, rot, b) -> bool:
    x0, z0, x1, z1 = b
    n = 6
    for i in range(n + 1):
        t = i / n
        for lx, lz in ((x0 + (x1 - x0) * t, z0), (x0 + (x1 - x0) * t, z1), (x0, z0 + (z1 - z0) * t), (x1, z0 + (z1 - z0) * t)):
            px, pz = roomsets.turned(lx, lz, rot)
            if not venue_mod.point_in_polygon(x + px, z + pz, pts):
                return False
    return True


def _middle(pts) -> tuple[float, float]:
    a = cx = cz = 0.0
    for (x0, z0), (x1, z1) in zip(pts, pts[1:] + pts[:1]):
        k = x0 * z1 - x1 * z0
        a, cx, cz = a + k, cx + (x0 + x1) * k, cz + (z0 + z1) * k
    if abs(a) < 1e-6:
        return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    return cx / (3 * a), cz / (3 * a)


# (what a booth can stand on, over or in front of)
_FREE = {"mark", "rope", "screen", "led_wall", "door", "balcony", "riser", "projector", "window", "plant"}


def _corners(x, z, rot, b) -> list:
    return [(x + px, z + pz) for px, pz in (roomsets.turned(lx, lz, rot) for lx, lz in ((b[0], b[1]), (b[2], b[1]), (b[2], b[3]), (b[0], b[3])))]


def _apart(p: list, q: list) -> bool:
    """Whether two turned boxes (four corners each) are clear of each other."""
    for s in (p, q):
        for (ax, az), (bx, bz) in zip(s[:2], s[1:3]):
            nx, nz = bz - az, ax - bx
            u, w = [x * nx + z * nz for x, z in p], [x * nx + z * nz for x, z in q]
            if max(u) <= min(w) + 1e-6 or max(w) <= min(u) + 1e-6:
                return True
    return False


def in_the_way(v: dict, but: set) -> list:
    """What stands on the floor (four corners each) besides the pieces `but`."""
    return [_corners(o["x"], o["z"], float(o.get("rot") or 0), (-o["w"] / 2, -o["d"] / 2, o["w"] / 2, o["d"] / 2))
            for o in v.get("objects") or [] if o["id"] not in but and o["kind"] not in _FREE and float(o.get("y") or 0) < 2.0]


def stand(v: dict, b: tuple, at: str, but=()) -> tuple[float, float, float]:
    """(x, z, rot) for a booth whose things reach `b` (see box) at a place of
    the room: its back to that wall, or into that corner, looking into the
    room.  Where a stage, speakers or a bar stand there, the nearest free
    spot along the wall (`but`: the ids of its own pieces)."""
    x, z, rot = _stand(v, b, at)
    if at == "middle":
        return x, z, rot
    pts, solid, st = outline(v), in_the_way(v, set(but)), v.get("stage")
    deck = _corners(st["x"], st["z"], 0, (-st["width"] / 2, 0, st["width"] / 2, st["depth"])) if st and st.get("width") else None

    def free(x, z):
        me = _corners(x, z, rot, b)
        # (on the stage as a whole, or off it)
        up = deck and all(deck[0][0] - 0.05 <= px <= deck[1][0] + 0.05 and deck[0][1] - 0.05 <= pz <= deck[2][1] + 0.05 for px, pz in me)
        return all(_apart(me, q) for q in solid) and (not deck or up or _apart(me, deck))
    if free(x, z):
        return x, z, rot
    ux, uz = _WAY[at]
    ways = [(0, -uz), (-ux, 0)] if ux and uz else [(-uz, ux), (uz, -ux)]     # out of the corner along either wall; both ways along a wall
    for i in range(1, 60):
        for wx, wz in ways:
            nx, nz = x + wx * i * 0.25, z + wz * i * 0.25
            if _inside(pts, nx, nz, rot, b) and free(nx, nz):
                return round(nx, 2), round(nz, 2), rot
    return x, z, rot


def _stand(v: dict, b: tuple, at: str) -> tuple[float, float, float]:
    if at not in PLACES:
        raise ValueError("where is " + ", ".join(PLACES))
    pts = outline(v)
    mx, mz = _middle(pts)
    if at == "middle":
        return round(mx, 2), round(mz, 2), 0.0
    ux, uz = _WAY[at]
    if ux and uz:                                        # the corner itself, and into the room from there
        x1, z1 = max(p[0] for p in pts) - min(p[0] for p in pts), max(p[1] for p in pts) - min(p[1] for p in pts)
        cx, cz = max(pts, key=lambda p: ux * p[0] / (x1 or 1) + uz * p[1] / (z1 or 1))
        fx, fz = -ux / math.sqrt(2), -uz / math.sqrt(2)
    else:                                                # straight from the middle to that wall
        best = None
        for (ax, az), (bx, bz) in zip(pts, pts[1:] + pts[:1]):
            ex, ez = bx - ax, bz - az
            den = ux * ez - uz * ex
            if abs(den) < 1e-9:
                continue
            t, k = ((ax - mx) * ez - (az - mz) * ex) / den, ((ax - mx) * uz - (az - mz) * ux) / den
            if t > 0 and -1e-6 <= k <= 1 + 1e-6 and (best is None or t > best):
                best = t
        cx, cz = mx + ux * (best or 0), mz + uz * (best or 0)
        fx, fz = -float(ux), -float(uz)
    rot = rot_to(fx, fz)
    # out of the wall until all of it is in the room
    t = GAP - b[1]
    for _ in range(200):
        x, z = cx + fx * t, cz + fz * t
        if _inside(pts, x, z, rot, b):
            return round(x + fx * (GAP if ux and uz else 0), 2), round(z + fz * (GAP if ux and uz else 0), 2), rot
        t += 0.05
    return round(cx + fx * (GAP - b[1]), 2), round(cz + fz * (GAP - b[1]), 2), rot


# ------------------------------------------------------------ what it stands on
def ground(v: dict, x: float, z: float) -> float:
    st = v.get("stage")
    if st and st.get("height") and abs(x - st["x"]) <= st["width"] / 2 and st["z"] <= z <= st["z"] + st["depth"]:
        return float(st["height"])
    return 0.0


# ------------------------------------------------------------ what goes along
# a thing in the room and the zone that belongs to it
ZONE_OF = {"dj_booth": "dj", "bar": "bar", "bar_curve": "bar", "couch": "vip", "vip_booth": "vip"}


def moved(old: dict, new: dict) -> list[dict]:
    """The booth, the bars and the seats that were moved or turned between two
    states of the same room: [{kind, id, from: (x, z, rot), to: (x, z, rot)}]."""
    was = {o["id"]: o for o in old.get("objects") or [] if o.get("kind") in ZONE_OF}
    out = []
    for o in new.get("objects") or []:
        w = was.get(o["id"])
        if not w or w["kind"] != o["kind"]:
            continue
        a, b = (w["x"], w["z"], float(w.get("rot") or 0)), (o["x"], o["z"], float(o.get("rot") or 0))
        if math.hypot(a[0] - b[0], a[1] - b[1]) > 0.02 or abs((b[2] - a[2] + 180) % 360 - 180) > 0.5:
            out.append({"kind": o["kind"], "id": o["id"], "from": a, "to": b, "y": (float(w.get("y") or 0), float(o.get("y") or 0))})
    return out


def carry(m: dict, x: float, z: float) -> tuple[float, float]:
    """A point that belongs to a moved thing, where it is after the move."""
    (ax, az, ar), (bx, bz, br) = m["from"], m["to"]
    px, pz = roomsets.turned(x - ax, z - az, br - ar)
    return bx + px, bz + pz


def _in_room(v: dict, pts: list) -> list:
    """The part of a zone that is inside the walls (turned into a corner, its
    own corners would stick out)."""
    area = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(pts, pts[1:] + pts[:1]))
    way = 1 if area > 0 else -1
    bends = [(b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) for a, b, c in zip(pts, pts[1:] + pts[:1], pts[2:] + pts[:2])]
    out = [list(p) for p in outline(v)]
    if min(x * way for x in bends) < -1e-6:                   # (a zone with a dent: left as it is)
        out = []
    for a, b in zip(pts, pts[1:] + pts[:1]):                 # the room, cut by each edge of the zone
        cut, side = [], lambda p, a=a, b=b: way * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]))
        for p, q in zip(out, out[1:] + out[:1]):
            s, t = side(p), side(q)
            if s >= 0:
                cut.append(p)
            if (s >= 0) != (t >= 0):
                k = s / (s - t)
                cut.append([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k])
        out = cut
    return [[round(x, 3), round(z, 3)] for x, z in (out if len(out) >= 3 else pts)]


def zones_along(old: dict, new: dict, moves: list[dict]) -> list[str]:
    """The zones of the moved things go with them (`new` is changed): the DJ's,
    the bar's, the VIP corner's.  A zone the DJ still stands in stays; one that
    is a whole stage stays a stage, and the DJ gets a zone of their own."""
    before = {z["id"]: z for z in old.get("zones") or []}
    names, done = [], set()
    for m in moves:
        kind = ZONE_OF[m["kind"]]
        x0, z0, _r = m["from"]
        x1, z1, rot = m["to"]
        for z in list(new.get("zones") or []):
            w = before.get(z["id"])
            if z["kind"] != kind or not w or z["id"] in done or w["points"] != z["points"]:
                continue                                      # (another kind, or changed by hand just now)
            cx, cz = venue_mod.zone_centroid(w)
            if not (venue_mod.point_in_polygon(x0, z0, w["points"]) or (kind == "bar" and math.hypot(cx - x0, cz - z0) < 4)):
                continue
            inside = venue_mod.point_in_polygon(x1, z1, w["points"])
            others = [o for o in new.get("objects") or [] if o["id"] != m["id"] and ZONE_OF.get(o["kind"]) == kind
                      and not any(q["id"] == o["id"] for q in moves) and venue_mod.point_in_polygon(o["x"], o["z"], w["points"])]
            if (inside and kind != "bar") or others:
                continue
            done.add(z["id"])
            xs, zs = [p[0] for p in w["points"]], [p[1] for p in w["points"]]
            if kind == "dj" and (max(xs) - min(xs)) * (max(zs) - min(zs)) > 22:
                z["kind"] = "stage"
                if str(z.get("name") or "").strip().lower() == "dj":
                    z["name"] = "Stage"
                bo = next(o for o in new["objects"] if o["id"] == m["id"])
                hw, hd = bo["w"] / 2 + 0.4, bo["d"] / 2
                pts = [roomsets.turned(a, b, rot) for a, b in ((-hw, -hd - 1.2), (hw, -hd - 1.2), (hw, hd + 0.4), (-hw, hd + 0.4))]
                new["zones"].append({"kind": "dj", "name": "DJ", "y": 0.0, "density": -1.0,
                                     "points": _in_room(new, [[x1 + a, z1 + b] for a, b in pts])})
            else:
                z["points"] = _in_room(new, [list(carry(m, a, b)) for a, b in w["points"]])
            names.append(z.get("name") or kind)
    return names
