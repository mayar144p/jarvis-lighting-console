"""Ready-made rooms: a club, a basement, a tent, a concert stage... each with its stage,
rigging, furniture and zones, at the size asked for."""
from __future__ import annotations

import copy
import math

from app.room.venue import (
    DECK_GREY, DRAPE_GREY, WALLS, _clean_object, _clean_rig, _clean_zone, _num, _rect, empty, normalise,
    zone_centroid,
)


def _truss(v, name, x0, x1, y, z, kind="truss"):
    return _clean_rig({"kind": kind, "name": name, "a": [x0, y, z], "b": [x1, y, z]}, v)


def _tower(v, name, x, z, top, kind="tower"):
    return _clean_rig({"kind": kind, "name": name, "a": [x, 0, z], "b": [x, top, z]}, v)


def _obj(v, kind, name, x, z, w, d, h, y=0.0, rot=0.0):
    return _clean_object({"kind": kind, "name": name, "x": x, "z": z, "w": w,
                          "d": d, "h": h, "y": y, "rot": rot}, v)


def _zone(v, kind, name, x0, z0, x1, z1, density=-1):
    return _clean_zone({"kind": kind, "name": name, "points": _rect(x0, z0, x1, z1),
                        "density": density}, v)


def _club(v, W, D, H):
    """A club: DJ riser at the back, dance floor, bar at the far end."""
    v["room"].update({"width": W, "depth": D, "height": H, "back": -1.5,
                      "ceiling": "flat", "floor": "concrete"})
    sw, sd = min(8.0, W * 0.5), min(4.0, D * 0.2)
    v["stage"] = {"x": 0.0, "z": 0.0, "width": sw, "depth": sd, "height": 0.8,
                  "colour": "#1f2026"}
    top = H - 0.7
    bar = max(sd + D * 0.6, D - 1.5 - 1.6)       # the bar: room for the staff between it and the wall
    rigs = [
        _truss(v, "Upstage truss", -sw / 2, sw / 2, top - 0.3, 0.4),
        _truss(v, "Front truss", -W * 0.4, W * 0.4, top, sd + 0.6),
        _truss(v, "Mid truss", -W * 0.42, W * 0.42, top, sd + D * 0.25),
        _truss(v, "Rear truss", -W * 0.42, W * 0.42, top, sd + D * 0.48),
        _tower(v, "Tower SL", -sw / 2 - 0.6, sd + 0.2, top - 0.6),
        _tower(v, "Tower SR", sw / 2 + 0.6, sd + 0.2, top - 0.6),
    ]
    objs = [
        _obj(v, "dj_booth", "DJ booth", 0, sd * 0.5, 3.0, 1.0, 1.05, y=0.8),
        _obj(v, "speaker", "Stack SL", -sw / 2 - 0.9, sd - 0.4, 1.1, 1.0, 2.3),
        _obj(v, "speaker", "Stack SR", sw / 2 + 0.9, sd - 0.4, 1.1, 1.0, 2.3),
        _obj(v, "bar", "Bar", 0, bar, min(10.0, W * 0.6), 0.8, 1.1),
        _obj(v, "mark", "DJ", 0, sd * 0.25, 0.5, 0.5, 0.02, y=0.8),
    ]
    zones = [
        _zone(v, "dj", "DJ", -sw / 2, 0, sw / 2, sd),
        _zone(v, "dancefloor", "Dance floor", -W * 0.44, sd + 0.8, W * 0.44, sd + D * 0.55, 0.7),
        _zone(v, "bar", "Bar", -W * 0.44, bar - 2.2, W * 0.44, bar - 0.5, 0.35),
    ]
    return rigs, objs, zones


def _small_club(v, W, D, H):
    v["room"].update({"width": W, "depth": D, "height": H, "back": -1.0,
                      "ceiling": "flat", "floor": "wood"})
    v["stage"] = {"x": 0.0, "z": 0.0, "width": min(4.0, W * 0.4), "depth": 2.2,
                  "height": 0.3, "colour": "#1f2026"}
    top = H - 0.25
    rigs = [_truss(v, "Pipe 1", -W * 0.4, W * 0.4, top, 1.6, "pipe"),
            _truss(v, "Pipe 2", -W * 0.4, W * 0.4, top, D * 0.4, "pipe"),
            _truss(v, "Pipe 3", -W * 0.4, W * 0.4, top, D * 0.62, "pipe")]
    objs = [_obj(v, "dj_booth", "DJ booth", 0, 1.1, 2.2, 0.8, 1.0, y=0.3),
            _obj(v, "speaker", "Speaker L", -W * 0.4, 0.8, 0.6, 0.6, 1.6),
            _obj(v, "speaker", "Speaker R", W * 0.4, 0.8, 0.6, 0.6, 1.6),
            _obj(v, "bar", "Bar", W / 2 - 0.6, D * 0.65, 0.8, D * 0.45, 1.1, rot=0)]
    zones = [_zone(v, "dancefloor", "Dance floor", -W * 0.42, 2.6, W * 0.3, D * 0.7, 0.75)]
    return rigs, objs, zones


def _basement(v, W, D, H):
    """A basement club: a low ceiling, pillars down the room, the DJ on a
    low riser against the back wall, pipes between the pillars."""
    v["room"].update({"width": W, "depth": D, "height": H, "back": -1.0,
                      "ceiling": "flat", "floor": "concrete"})
    v["stage"] = {"x": 0.0, "z": 0.0, "width": min(5.0, W * 0.4), "depth": 2.0,
                  "height": 0.25, "colour": "#1f2026"}
    top = H - 0.2
    rigs = [_truss(v, f"Pipe {i + 1}", -W * 0.42, W * 0.42, top, z, "pipe")
            for i, z in enumerate((1.4, D * 0.35, D * 0.6))]
    objs = [_obj(v, "dj_booth", "DJ booth", 0, 1.0, 2.2, 0.8, 1.0, y=0.25),
            _obj(v, "speaker", "Speaker L", -W * 0.35, 0.6, 0.6, 0.6, 1.5),
            _obj(v, "speaker", "Speaker R", W * 0.35, 0.6, 0.6, 0.6, 1.5),
            _obj(v, "bar", "Bar", 0, D - 2.2, W * 0.45, 0.8, 1.1, rot=0)]
    for i, z in enumerate((D * 0.3, D * 0.55)):
        for s, x in (("L", -W * 0.22), ("R", W * 0.22)):
            objs.append(_obj(v, "pillar", f"Pillar {s}{i + 1}", x, z, 0.5, 0.5, H))
    zones = [_zone(v, "dancefloor", "Dance floor", -W * 0.4, 2.4, W * 0.4, D * 0.62, 0.8)]
    return rigs, objs, zones


def _rounded_rect(x0, z0, x1, z1, r, step=15):
    """A rectangle's corners with each one rounded (radius r), as a list."""
    r = max(0.0, min(r, (x1 - x0) / 2, (z1 - z0) / 2))
    pts = []
    for cx, cz, a0 in ((x1 - r, z0 + r, -90), (x1 - r, z1 - r, 0), (x0 + r, z1 - r, 90), (x0 + r, z0 + r, 180)):
        for k in range(0, 91, step):
            a = math.radians(a0 + k)
            pts.append([round(cx + r * math.cos(a), 3), round(cz + r * math.sin(a), 3)])
    return pts


def _tent(v, W, D, H):
    """A festival tent: a big rounded top, the stage across one end, a
    front-of-house riser, towers either side of the stage."""
    v["room"].update({"width": W, "depth": D, "height": H, "back": -1.0,
                      "ceiling": "flat", "floor": "grass",
                      "outline": _rounded_rect(-W / 2, -1.0, W / 2, D - 1.0, min(W, D) * 0.3)})
    sw = min(14.0, W * 0.55)
    v["stage"] = {"x": 0.0, "z": 0.0, "width": sw, "depth": 6.0, "height": 1.4,
                  "colour": "#1f2026"}
    top = H - 1.2
    rigs = [_truss(v, "Stage front truss", -sw / 2, sw / 2, top - 1.0, 5.6),
            _truss(v, "Stage mid truss", -sw / 2, sw / 2, top - 1.0, 3.0),
            _truss(v, "Upstage truss", -sw / 2, sw / 2, top - 1.0, 0.6),
            _truss(v, "Audience truss", -W * 0.3, W * 0.3, top, D * 0.45),
            _tower(v, "Tower L", -sw / 2 - 1.2, 5.0, top - 1.0),
            _tower(v, "Tower R", sw / 2 + 1.2, 5.0, top - 1.0)]
    objs = [_obj(v, "dj_booth", "DJ booth", 0, 2.5, 3.0, 1.0, 1.05, y=1.4),
            _obj(v, "speaker", "PA L", -sw / 2 - 1.2, 6.6, 1.2, 1.0, 3.0),
            _obj(v, "speaker", "PA R", sw / 2 + 1.2, 6.6, 1.2, 1.0, 3.0),
            _obj(v, "riser", "Front of house", 0, D * 0.72, 3.0, 2.5, 0.4),
            _obj(v, "bar", "Bar", 0, D - 3.0, W * 0.4, 0.8, 1.1, rot=0)]
    zones = [_zone(v, "dancefloor", "Dance floor", -W * 0.38, 7.5, W * 0.38, D * 0.68, 0.85)]
    return rigs, objs, zones


def _lounge(v, W, D, H):
    """A club with a VIP lounge: the DJ at the back, the dance floor ringed
    by high tables, a half-round bar in the middle of the room, VIP booths
    and couches along the walls behind a rope."""
    v["room"].update({"width": W, "depth": D, "height": H, "back": -1.0,
                      "ceiling": "flat", "floor": "wood"})
    sw, sd = min(6.0, W * 0.4), 3.0
    v["stage"] = {"x": 0.0, "z": 0.0, "width": sw, "depth": sd, "height": 0.6,
                  "colour": "#1f2026"}
    top = H - 0.5
    rigs = [_truss(v, "DJ truss", -sw / 2, sw / 2, top - 0.3, 0.6),
            _truss(v, "Floor truss front", -W * 0.36, W * 0.36, top, sd + 1.5),
            _truss(v, "Floor truss back", -W * 0.36, W * 0.36, top, sd + D * 0.3),
            *(_clean_rig({"kind": "pipe", "name": f"VIP pipe {s}", "a": [x, top + 0.2, sd + 2.0],
                          "b": [x, top + 0.2, sd + 10.0]}, v) for s, x in (("L", -W / 2 + 1.2), ("R", W / 2 - 1.2)))]
    floor_z0, floor_z1 = sd + 0.8, sd + D * 0.38
    objs = [_obj(v, "dj_booth", "DJ booth", 0, sd * 0.5, 2.6, 0.9, 1.05, y=0.6),
            _obj(v, "speaker", "Speaker L", -sw / 2 - 0.7, sd - 0.4, 0.8, 0.7, 1.8),
            _obj(v, "speaker", "Speaker R", sw / 2 + 0.7, sd - 0.4, 0.8, 0.7, 1.8),
            _obj(v, "mark", "DJ", 0, sd * 0.25, 0.5, 0.5, 0.02, y=0.6),
            # its curve towards the dance floor
            _obj(v, "bar_curve", "Round bar", 0, D * 0.68, 6.0, 0.8, 1.1, rot=180)]
    # high tables at the back corners of the dance floor, clear of the bar
    for i, (x, z) in enumerate(((-4.4, floor_z1 - 1.2), (-4.4, floor_z1 + 1.0), (4.4, floor_z1 - 1.2), (4.4, floor_z1 + 1.0))):
        objs.append(_obj(v, "high_table", f"High table {i + 1}", x, z, 0.7, 0.7, 1.1))
    # VIP booths and couches down both walls, behind a rope
    for side, sx in (("L", -1), ("R", 1)):
        wall_x = sx * (W / 2 - 1.3)
        for i, z in enumerate((sd + 3.0, sd + 6.0)):
            objs.append(_obj(v, "vip_booth", f"VIP booth {side}{i + 1}", wall_x, z, 2.6, 0.6, 0.95, rot=-90 * sx))
        objs.append(_obj(v, "couch", f"VIP couch {side}", sx * (W / 2 - 0.55), sd + 9.0, 2.2, 0.9, 0.8, rot=-90 * sx))
        objs.append(_obj(v, "half_table", f"Half table {side}", sx * (W / 2 - 1.5), sd + 9.0, 1.2, 0.6, 0.45, rot=90 * sx))
        objs.append(_obj(v, "rope", f"VIP rope {side}", sx * (W / 2 - 3.2), sd + 6.0, 8.0, 0.3, 1.0, rot=90))
        objs.append(_obj(v, "plant", f"Plant {side}", sx * (W / 2 - 0.5), sd + 1.2, 0.6, 0.6, 1.6))
    # stools round the bar's curve, on the room's side
    for i, a in enumerate((-60, -30, 0, 30, 60)):
        objs.append(_obj(v, "stool", f"Bar stool {i + 1}", 3.45 * math.sin(math.radians(a)),
                         D * 0.68 - 3.45 * math.cos(math.radians(a)), 0.4, 0.4, 0.75))
    zones = [_zone(v, "dj", "DJ", -sw / 2, 0, sw / 2, sd),
             _zone(v, "dancefloor", "Dance floor", -W * 0.32, floor_z0, W * 0.32, floor_z1, 0.75),
             _zone(v, "vip", "VIP left", -W / 2 + 0.2, sd + 1.5, -W / 2 + 3.0, sd + 10.5, 0.3),
             _zone(v, "vip", "VIP right", W / 2 - 3.0, sd + 1.5, W / 2 - 0.2, sd + 10.5, 0.3),
             _zone(v, "bar", "Bar", -4.5, D * 0.6, 4.5, D * 0.86, 0.4)]
    return rigs, objs, zones


def _warehouse(v, W, D, H):
    v["room"].update({"width": W, "depth": D, "height": H, "back": -2.0,
                      "ceiling": "open", "floor": "concrete"})
    sw, sd = min(14.0, W * 0.5), 7.0
    v["stage"] = {"x": 0.0, "z": 0.0, "width": sw, "depth": sd, "height": 1.4,
                  "colour": "#1b1c21"}
    top = H - 1.5
    g0, g1 = sd + 3.0, sd + 3.0 + min(14.0, D * 0.35)
    gx = min(8.0, W * 0.3)
    rigs = [
        _truss(v, "Stage front truss", -sw / 2 - 1, sw / 2 + 1, top, sd - 0.5),
        _truss(v, "Stage back truss", -sw / 2, sw / 2, top, 1.0),
        _tower(v, "Tower SL", -sw / 2 - 1.2, sd - 0.5, top),
        _tower(v, "Tower SR", sw / 2 + 1.2, sd - 0.5, top),
        _truss(v, "Grid front", -gx, gx, top, g0),
        _truss(v, "Grid back", -gx, gx, top, g1),
        _clean_rig({"kind": "truss", "name": "Grid left", "a": [-gx, top, g0], "b": [-gx, top, g1]}, v),
        _clean_rig({"kind": "truss", "name": "Grid right", "a": [gx, top, g0], "b": [gx, top, g1]}, v),
        _truss(v, "Grid centre", -gx, gx, top, (g0 + g1) / 2),
    ]
    objs = [_obj(v, "dj_booth", "DJ booth", 0, sd * 0.45, 4.0, 1.2, 1.1, y=1.4),
            _obj(v, "speaker", "Hang L", -sw / 2 - 2.2, sd, 1.2, 1.2, 3.4, y=2.5),
            _obj(v, "speaker", "Hang R", sw / 2 + 2.2, sd, 1.2, 1.2, 3.4, y=2.5),
            _obj(v, "sub", "Subs", 0, sd + 0.6, sw * 0.8, 1.0, 1.0),
            _obj(v, "riser", "FOH", 0, D * 0.72, 5.0, 3.0, 0.4),
            _obj(v, "mark", "DJ", 0, sd * 0.3, 0.5, 0.5, 0.02, y=1.4)]
    zones = [_zone(v, "dj", "Stage", -sw / 2, 0, sw / 2, sd),
             _zone(v, "dancefloor", "Floor", -W * 0.45, sd + 1.5, W * 0.45, D * 0.68, 0.8),
             _zone(v, "foh", "FOH", -2.5, D * 0.72 - 1.5, 2.5, D * 0.72 + 1.5),
             _zone(v, "bar", "Bar", -W * 0.45, D * 0.8, W * 0.45, D * 0.92, 0.3)]
    return rigs, objs, zones


def _concert(v, W, D, H):
    v["room"].update({"width": W, "depth": D, "height": H, "back": -2.0,
                      "ceiling": "open", "floor": "concrete"})
    sw, sd = min(14.0, W * 0.6), 10.0
    v["stage"] = {"x": 0.0, "z": 0.0, "width": sw, "depth": sd, "height": 1.5,
                  "colour": DECK_GREY}
    top = H - 1.2
    rigs = [_truss(v, "Front truss", -sw / 2, sw / 2, top, sd - 0.8),
            _truss(v, "Mid truss", -sw / 2, sw / 2, top, sd * 0.55),
            _truss(v, "Back truss", -sw / 2, sw / 2, top, 1.2),
            _tower(v, "Tower SL", -sw / 2 - 1.0, sd - 0.8, top),
            _tower(v, "Tower SR", sw / 2 + 1.0, sd - 0.8, top),
            _truss(v, "FOH truss", -sw * 0.35, sw * 0.35, top - 1, sd + 8)]
    objs = [_obj(v, "riser", "Drum riser", 0, 3.5, 3.0, 2.5, 0.6, y=1.5),
            _obj(v, "riser", "FOH", 0, D * 0.65, 5.0, 3.0, 0.4),
            _obj(v, "mark", "Lead", 0, sd - 2.2, 0.5, 0.5, 0.02, y=1.5),
            # the back of the stage: a grey pleated drape, floor to the grid
            {**_obj(v, "drape", "Back drape", 0, 0.3, sw + 2.0, 0.25, H - 1.2), "colour": DRAPE_GREY, "fold": 0.45}]
    zones = [_zone(v, "stage", "Stage", -sw / 2, 0, sw / 2, sd),
             _zone(v, "standing", "Standing", -W * 0.45, sd + 1.5, W * 0.45, D * 0.6, 0.75),
             _zone(v, "foh", "FOH", -2.5, D * 0.65 - 1.5, 2.5, D * 0.65 + 1.5)]
    return rigs, objs, zones


def _theatre(v, W, D, H):
    v["room"].update({"width": W, "depth": D, "height": H, "back": -1.0,
                      "ceiling": "flat", "floor": "wood"})
    sw, sd = min(12.0, W * 0.75), 8.0
    v["stage"] = {"x": 0.0, "z": 0.0, "width": sw, "depth": sd, "height": 1.0,
                  "colour": "#2b2320"}
    top = H - 1.5
    drape = {**_obj(v, "drape", "Back drape", 0, 0.3, sw, 0.2, top - 1.0), "colour": "#26272c", "fold": 0.35}
    rigs = [_truss(v, f"LX {i + 1}", -sw / 2, sw / 2, top, z, "pipe")
            for i, z in enumerate((1.5, 3.5, 5.5, 7.2))]
    rigs.append(_truss(v, "FOH bar", -sw * 0.45, sw * 0.45, top - 1.0, sd + 5.0))
    for s, x in (("SL", -sw / 2 - 0.5), ("SR", sw / 2 + 0.5)):
        rigs.append(_tower(v, f"Boom {s}", x, sd * 0.5, 3.0, "stand"))
    zones = [_zone(v, "stage", "Stage", -sw / 2, 0, sw / 2, sd),
             _zone(v, "seating", "Stalls", -W * 0.42, sd + 2.0, W * 0.42, D - 2.0, 0.6)]
    return rigs, [_obj(v, "mark", "Centre", 0, sd * 0.6, 0.5, 0.5, 0.02, y=1.0), drape], zones


def _ballroom(v, W, D, H):
    v["room"].update({"width": W, "depth": D, "height": H, "back": -1.0,
                      "ceiling": "flat", "floor": "wood"})
    v["stage"] = {"x": 0.0, "z": 0.0, "width": 6.0, "depth": 3.0, "height": 0.6,
                  "colour": "#24252b"}
    rigs = [_tower(v, "Stand SL", -4.0, 3.4, 3.2, "stand"),
            _tower(v, "Stand SR", 4.0, 3.4, 3.2, "stand"),
            _truss(v, "Stage truss", -3.5, 3.5, H - 1.0, 3.2)]
    # two rows of round tables, the middle ones a metre further back: as many
    # as the room has space for, clear of its walls
    n = max(1, min(4, int((W - 2.0) / 2.6)))
    step = min(4.0, (W - 2.8 - 1.8) / max(1, n - 1))
    last = D - 1.0 - 0.6 - 0.9 - 1.0
    rows = [12.0, min(16.0, last)] if last >= 14.3 else [min(12.0, last)]
    objs = [_obj(v, "table", f"Table {r * n + i + 1}", (i - (n - 1) / 2) * step, z + (0 < i < n - 1), 1.8, 1.8, 0.75)
            for r, z in enumerate(rows) for i in range(n)]
    zones = [_zone(v, "dancefloor", "Dance floor", -4, 4.5, 4, 9.5, 0.5),
             _zone(v, "seating", "Tables", -W * 0.42, 10.5, W * 0.42, D - 3, 0.35)]
    return rigs, objs, zones


def _outdoor(v, W, D, H):
    v["room"].update({"width": W, "depth": D, "height": H, "back": -1.0,
                      "ceiling": "none", "floor": "grass"})
    sw, sd = 12.0, 8.0
    v["stage"] = {"x": 0.0, "z": 0.0, "width": sw, "depth": sd, "height": 1.5,
                  "colour": "#1b1c21"}
    top = H - 0.5
    rigs = [_truss(v, "Roof front", -sw / 2, sw / 2, top, sd),
            _truss(v, "Roof back", -sw / 2, sw / 2, top, 0.5),
            _clean_rig({"kind": "truss", "name": "Roof left", "a": [-sw / 2, top, 0.5], "b": [-sw / 2, top, sd]}, v),
            _clean_rig({"kind": "truss", "name": "Roof right", "a": [sw / 2, top, 0.5], "b": [sw / 2, top, sd]}, v),
            _tower(v, "Leg DSL", -sw / 2, sd, top), _tower(v, "Leg DSR", sw / 2, sd, top),
            _tower(v, "Leg USL", -sw / 2, 0.5, top), _tower(v, "Leg USR", sw / 2, 0.5, top)]
    zones = [_zone(v, "standing", "Field", -W * 0.45, sd + 2, W * 0.45, D - 1, 0.6)]
    return rigs, [], zones


TEMPLATES = {
    "club": ("Club", (16.0, 22.0, 5.5), _club),
    "small_club": ("Small club / bar", (10.0, 14.0, 3.6), _small_club),
    "lounge": ("Club with VIP lounge", (18.0, 24.0, 5.0), _lounge),
    "basement": ("Basement club", (12.0, 18.0, 3.0), _basement),
    "warehouse": ("Warehouse rave", (30.0, 40.0, 9.0), _warehouse),
    "tent": ("Festival tent", (30.0, 40.0, 12.0), _tent),
    "concert": ("Concert stage", (24.0, 32.0, 11.0), _concert),
    "theatre": ("Theatre", (16.0, 26.0, 9.0), _theatre),
    "ballroom": ("Ballroom / event", (20.0, 24.0, 5.0), _ballroom),
    "outdoor": ("Outdoor stage", (24.0, 30.0, 9.0), _outdoor),
}


# what is in each room, in a line (the cards of Make the room)
_TEMPLATE_ABOUT = {
    "club": "DJ on a stage, three trusses, a bar at the back",
    "small_club": "A low stage, pipes to hang from, a bar down the side",
    "lounge": "VIP booths behind a rope, a round bar, high tables",
    "basement": "Low ceiling, pillars, pipes close over the floor",
    "warehouse": "A wide stage and a truss grid over the crowd",
    "tent": "A round big top on grass, a stage across one end",
    "concert": "A deep stage, three trusses, a drape behind the band",
    "theatre": "Bars over the stage, booms at its sides, rows of seats",
    "ballroom": "Round tables, a dance floor, a small stage",
    "outdoor": "A roofed stage in a field, open sky",
}


# each room's walls: their finish, and a colour where it isn't the finish's own
_TEMPLATE_WALLS = {
    "club": ("concrete", "#4c4f55"), "small_club": ("brick", None), "lounge": ("wood", None), "basement": ("brick", "#5e4a43"),
    "warehouse": ("metal", None), "tent": ("drape", "#8f8a7c"), "concert": ("drape", None), "theatre": ("drape", "#4a1a1f"),
    "ballroom": ("plaster", "#7a7062"),
}


def template(name: str, width=None, depth=None, height=None) -> dict:
    key = str(name or "club").strip().lower().replace(" ", "_")
    if key not in TEMPLATES:
        raise ValueError(f"unknown venue template {name!r}; "
                         f"try: {', '.join(TEMPLATES)}")
    label, (w0, d0, h0), build = TEMPLATES[key]
    W = _num(width, w0, 4, 120) if width else w0
    D = _num(depth, d0, 4, 160) if depth else d0
    H = _num(height, h0, 2.2, 40) if height else h0
    v = empty()
    v["auto"] = False
    v["name"] = label
    v["template"] = key
    rigs, objs, zones = build(v, W, D, H)
    wall, colour = _TEMPLATE_WALLS.get(key, ("plaster", None))
    v["room"].update({"wall": wall, "wall_colour": colour or WALLS[wall]})
    v["rigging"] = [r for r in rigs if r]
    v["objects"] = [o for o in objs if o]
    v["zones"] = [z for z in zones if z]
    v = normalise(copy.deepcopy(v))
    # the DJ's place, the bar and the VIP corners: where their furniture stands
    from app.room.zonefinder import suggest
    found = [z for z in suggest({**v, "zones": []}) if z["kind"] in ("dj", "bar", "vip")]
    for z in v["zones"]:
        cx, cz = zone_centroid(z)
        mine = [f for f in found if f["kind"] == z["kind"]]
        if mine:
            near = min(mine, key=lambda f: math.hypot(zone_centroid(f)[0] - cx, zone_centroid(f)[1] - cz))
            z["points"] = [list(p) for p in near["points"]]
            found.remove(near)
    return v


def template_list() -> list[dict]:
    return [{"key": k, "name": label, "size": list(size), "about": _TEMPLATE_ABOUT.get(k, ""),
             "wall": None if k == "outdoor" else _TEMPLATE_WALLS.get(k, ("plaster", None))[0]}
            for k, (label, size, _) in TEMPLATES.items()]
