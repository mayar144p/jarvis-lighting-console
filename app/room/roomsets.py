"""Sets for the room: a corner of it placed in one go (Arrange, Add).

A VIP corner, a bar with its stools, a DJ booth with its speakers.  Each is
ordinary pieces that share a `group`, so they move and turn as one until
they are taken apart.  Drawn round (0, 0), as at rot 0: the back of the VIP
corner and of the bar is towards the far wall (+z), the DJ faces it.
"""
from __future__ import annotations

import math

from app.room import venue as venue_mod


VELVET = "#3b3242"            # a dark plum: a club's own seats, not a toy's


def _p(kind, name, x, z, w, d, h, y=0.0, rot=0.0, **more) -> dict:
    return {"kind": kind, "name": name, "x": x, "z": z, "w": w, "d": d, "h": h, "y": y, "rot": rot, **more}


def _vip() -> list[dict]:
    return [_p("couch", "VIP couch", -0.1, 1.6, 2.6, 0.95, 0.8, colour=VELVET),
            _p("couch", "VIP couch, side", 2.1, -0.05, 2.2, 0.95, 0.8, rot=-90, colour=VELVET),
            _p("armchair", "Armchair", -1.95, 0.35, 0.9, 0.85, 0.8, rot=80, colour=VELVET),
            _p("table", "Low table", 0.15, 0.2, 1.0, 1.0, 0.45),
            _p("plant", "Plant", 2.1, 1.65, 0.6, 0.6, 1.7),
            _p("rope", "VIP rope", 0.75, -1.8, 3.7, 0.3, 1.0)]


def _couch() -> list[dict]:
    return [_p("couch", "VIP couch", 0, 0.55, 2.4, 0.95, 0.8, colour=VELVET), _p("table", "Low table", 0, -0.65, 0.9, 0.9, 0.45)]


def _bar() -> list[dict]:
    return [_p("bar", "Bar", 0, 0.45, 5.0, 0.8, 1.1),
            *(_p("stool", f"Bar stool {i + 1}", -2.05 + i * 0.82, -0.4, 0.4, 0.4, 0.75) for i in range(6))]


def _dj(on_stage: bool = False) -> list[dict]:
    up = 0.0 if on_stage else 0.4
    out = [] if on_stage else [_p("riser", "DJ riser", 0, 0, 4.0, 2.4, 0.4)]
    out += [_p("dj_booth", "DJ booth", 0, 0.35, 2.6, 0.9, 1.05, y=up), _p("mark", "DJ", 0, -0.55, 0.5, 0.5, 0.02, y=up)]
    for side, x in (("L", -2.75), ("R", 2.75)):
        out += [_p("sub", f"Sub {side}", x, 0.55, 1.1, 0.9, 0.7), _p("speaker", f"Speaker {side}", x, 0.5, 0.75, 0.7, 1.5, y=0.7)]
    return out


# key: (name, what is in it, its pieces)
SETS = {
    "vip": ("VIP corner", "two couches, an armchair, a low table, a plant and a rope", _vip),
    "couch": ("Couch and table", "one couch and a low table: a small VIP spot", _couch),
    "bar": ("Bar with stools", "a 5 m bar and six stools", _bar),
    "dj": ("DJ booth with speakers", "a riser, the booth, a speaker on a sub each side", _dj),
}


def turned(x: float, z: float, deg: float) -> tuple[float, float]:
    """A point turned about (0, 0), the way an object's `rot` turns it."""
    a = math.radians(deg)
    return x * math.cos(a) - z * math.sin(a), x * math.sin(a) + z * math.cos(a)


def extent(pieces: list[dict]) -> tuple[float, float, float, float]:
    """(x0, z0, x1, z1) of the pieces on the floor, each as it is turned."""
    box = [math.inf, math.inf, -math.inf, -math.inf]
    for p in pieces:
        c, s = abs(math.cos(math.radians(p.get("rot") or 0))), abs(math.sin(math.radians(p.get("rot") or 0)))
        w, d = (p["w"] * c + p["d"] * s) / 2, (p["w"] * s + p["d"] * c) / 2
        box = [min(box[0], p["x"] - w), min(box[1], p["z"] - d), max(box[2], p["x"] + w), max(box[3], p["z"] + d)]
    return tuple(box)


def put(pieces: list[dict], x: float, z: float, rot: float, y: float = 0.0) -> list[dict]:
    out = []
    for p in pieces:
        px, pz = turned(p["x"], p["z"], rot)
        out.append({**p, "x": round(x + px, 3), "z": round(z + pz, 3), "y": round(p["y"] + y, 3),
                    "rot": round((p["rot"] + rot + 540) % 360 - 180, 2)})
    return out


def _free(v: dict, pieces: list[dict], stage_ok: bool) -> bool:
    x0, z0, x1, z1 = extent(pieces)
    room = v["room"]
    walls = room["outline"] or venue_mod._rect(*(venue_mod.bounds(v)[k] for k in ("x0", "z0", "x1", "z1")))
    if not all(venue_mod.point_in_polygon(x, z, walls) for x, z in ((x0, z0), (x1, z0), (x0, z1), (x1, z1))):
        return False
    s = v.get("stage")
    if s and not stage_ok and x0 < s["x"] + s["width"] / 2 and x1 > s["x"] - s["width"] / 2 and z0 < s["z"] + s["depth"] and z1 > s["z"]:
        return False
    for o in v["objects"]:
        if o["kind"] in ("mark", "haze", "projector", "drape", "balcony", "screen", "panels") or o["y"] > 2.2:
            continue
        a0, b0, a1, b1 = extent([o])
        if x0 < a1 and x1 > a0 and z0 < b1 and z1 > b0:
            return False
    return True


def build(v: dict, kind: str, x=None, z=None, rot=None) -> list[dict]:
    """The set's pieces, where asked, else where such a thing goes: a corner,
    along a wall, on the stage - the first place with nothing in the way."""
    if kind not in SETS:
        raise ValueError(f"the sets are {', '.join(SETS)}")
    make = SETS[kind][2]
    if x is not None and z is not None:
        return put(make(), float(x), float(z), float(rot or 0))
    b = venue_mod.bounds(v)
    x0, z0, x1, z1 = extent(make())
    back, side = max(abs(z0), abs(z1)) + 0.1, max(abs(x0), abs(x1)) + 0.1
    mid = ((b["x0"] + b["x1"]) / 2, (b["z0"] + b["z1"]) / 2)
    s = v.get("stage")
    if kind == "dj" and s and s["width"] >= 6.8 and s["depth"] >= 2.2:
        on = put(_dj(True), s["x"], s["z"] + s["depth"] / 2, 0, s["height"])
        if _free(v, on, True):
            return on
    if kind == "vip":
        spots = [(b["x1"] - side, b["z1"] - back, 0), (b["x0"] + back, b["z1"] - side, 90),
                 (b["x1"] - back, b["z0"] + side, -90), (b["x0"] + side, b["z0"] + back, 180)]
    elif kind in ("bar", "couch"):
        spots = [(b["x1"] - back, b["z0"] + (b["z1"] - b["z0"]) * k, -90) for k in (0.65, 0.45)] \
            + [(b["x0"] + back, b["z0"] + (b["z1"] - b["z0"]) * k, 90) for k in (0.65, 0.45)] + [(mid[0], b["z1"] - back, 0)]
    else:
        spots = [(mid[0], b["z0"] + back, 0), (b["x0"] + back, mid[1], -90), (b["x1"] - back, mid[1], 90), (mid[0], b["z1"] - back, 180)]
    spots += [(mid[0], b["z0"] + (b["z1"] - b["z0"]) * k, 0) for k in (0.5, 0.65, 0.8, 0.35)]
    for sx, sz, r in spots:
        got = put(make(), sx, sz, r)
        if _free(v, got, False):
            return got
    return put(make(), mid[0], mid[1], 0)
