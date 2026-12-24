"""The room a rig lives in: walls, floor, ceiling, stage, zones, rigging.

All coordinates are metres.  x runs across the room (0 is the centre line),
y is up (0 is the floor), and z runs from the back wall behind the stage
towards the audience; the stage's front edge sits at a positive z.

Rigging is anything a light can be put on: truss, pipes, towers, ladders,
stands and floor bases.  Each is a segment from `a` to `b`, so one model
covers a 12 m truss span, a vertical tower and a tripod stand.  A head that
is *mounted* stores the rig id and how far along it sits (`t`, 0..1), so
moving a truss carries its lights with it.

Pure data in, pure data out: no engine state here, so it is tested directly.
"""
from __future__ import annotations

import copy
import math
import re

VERSION = 2

RIG_KINDS = ("truss", "pipe", "tower", "ladder", "stand", "base")
OBJECT_KINDS = ("dj_booth", "bar", "speaker", "sub", "pillar", "screen",
                "riser", "balcony", "wall", "table", "door", "mark",
                "drape", "panels",
                # club furniture: a half-round bar, tables, VIP seating
                "bar_curve", "high_table", "half_table", "couch", "vip_booth",
                "armchair", "stool", "rope", "plant",
                # a part of the room where the haze is thicker (the 3D only:
                # nothing solid, beams pass through it)
                "haze",
                # a video projector: throws a picture or a clip onto the room
                "projector")
# half-round pieces: `w` across their straight side, `d` how far the
# counter / seat reaches in from the curve; at rot 0 the curve is on the
# far side (+z), the open side towards the stage (a booth's seats face it)
CURVED = ("bar_curve", "vip_booth", "half_table")
# a sensible size (w, d, h m) for a piece added without one
OBJECT_SIZE = {"mark": (0.4, 0.4, 0.02), "bar_curve": (6.0, 0.8, 1.1), "high_table": (0.7, 0.7, 1.1),
               "half_table": (1.2, 0.6, 0.75), "couch": (2.2, 0.9, 0.8), "vip_booth": (2.6, 0.6, 0.95),
               "armchair": (0.9, 0.85, 0.8), "stool": (0.4, 0.4, 0.75), "rope": (5.0, 0.3, 1.0),
               "plant": (0.6, 0.6, 1.6), "table": (1.6, 1.6, 0.75), "bar": (6.0, 0.8, 1.1),
               "haze": (4.0, 4.0, 3.0), "projector": (0.5, 0.45, 0.22)}
DRAPE_GREY = "#6e7076"          # a pro visualiser's grey: drapes and the stage deck
DECK_GREY = "#55575d"
ZONE_KINDS = ("dancefloor", "standing", "seating", "bar", "dj", "foh",
              "vip", "backstage", "stage",
              # no beams there, ever (a wall, the bar staff, the DJ's eyes):
              # app/engine_zones.py holds every light off it
              "keepout")
CEILINGS = ("flat", "open", "none")
# what the walls are made of, and the colour each comes in until one is
# chosen (drawn by web/js/stage/surfaces.js WALL_FINISH)
WALLS = {"plaster": "#3a3d45", "brick": "#7d4234", "concrete": "#6b6e73", "wood": "#8b6238",
         "drape": "#1d1e23", "metal": "#5c636d", "tiles": "#b9bec4"}
# the sky over a venue with no roof (web/js/stage/sky.js); or the
# operator's own 360-degree photo, "picture:upload:<id>" / "picture:<link>"
SKIES = ("night", "city", "dusk", "overcast", "day")
CROWD_STYLES = ("simple", "varied")

# Default cross-section of each rig kind (m), and whether lights on it hang.
RIG_SIZE = {"truss": 0.3, "pipe": 0.05, "tower": 0.3, "ladder": 0.3,
            "stand": 0.05, "base": 0.4}
_LIMIT = 200.0                               # no coordinate beyond this


def _num(value, fallback=0.0, lo=-_LIMIT, hi=_LIMIT) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return float(fallback)
    if math.isnan(v) or math.isinf(v):
        return float(fallback)
    return max(lo, min(hi, v))


def _point(raw, fallback=(0.0, 0.0, 0.0)) -> list[float]:
    if isinstance(raw, dict):
        raw = [raw.get("x"), raw.get("y"), raw.get("z")]
    if not isinstance(raw, (list, tuple)) or len(raw) != 3:
        raw = fallback
    return [round(_num(raw[0], fallback[0]), 3),
            round(_num(raw[1], fallback[1], 0.0), 3),
            round(_num(raw[2], fallback[2]), 3)]


def _text(value, default="", limit=60) -> str:
    return (str(value).strip() if value is not None else "")[:limit] or default


def _colour(value, default) -> str:
    v = str(value or "").strip()
    if len(v) == 7 and v.startswith("#"):
        try:
            int(v[1:], 16)
            return v.lower()
        except ValueError:
            pass
    return default


def _polygon(raw) -> list[list[float]]:
    pts = []
    for p in raw or []:
        if isinstance(p, dict):
            p = [p.get("x"), p.get("z")]
        if isinstance(p, (list, tuple)) and len(p) >= 2:
            pts.append([round(_num(p[0]), 3), round(_num(p[1]), 3)])
    return pts if len(pts) >= 3 else []


# ---------------------------------------------------------------------------
# normalising
# ---------------------------------------------------------------------------
def empty() -> dict:
    return {"version": VERSION, "name": "", "auto": True,
            "room": {"width": 0.0, "depth": 0.0, "height": 0.0, "back": -1.0,
                     "cx": 0.0,
                     "outline": [], "ceiling": "flat", "floor": "concrete",
                     "wall": "plaster", "wall_colour": "#3a3d45"},
            "stage": None, "zones": [], "rigging": [], "objects": [],
            "cameras": [], "crowd": {"style": "varied", "density": 0.45,
                                     "show": True},
            "underlay": None, "shell": None, "orient": {}, "marks": [], "seq": 0}


def _next_id(v: dict, prefix: str) -> str:
    v["seq"] = int(v.get("seq") or 0) + 1
    return f"{prefix}{v['seq']}"


MAX_AREAS = 12


def _clean_areas(raw) -> list[dict]:
    """Parts of the room with a ceiling of their own (lower under a
    mezzanine, higher over the dance floor): [{id, name, points, height}]."""
    out = []
    for i, a in enumerate(raw if isinstance(raw, list) else []):
        if not isinstance(a, dict):
            continue
        pts = _polygon(a.get("points"))
        if not pts:
            continue
        ident = _text(a.get("id"), "", 12) or f"c{i + 1}"
        while any(x["id"] == ident for x in out):
            ident += "b"
        out.append({"id": ident, "name": _text(a.get("name"), f"Ceiling {i + 1}", 40) or f"Ceiling {i + 1}",
                    "points": pts, "height": round(_num(a.get("height"), 3.0, 1.8, 60), 3)})
        if len(out) >= MAX_AREAS:
            break
    return out


def ceiling_at(v: dict, x: float, z: float) -> float:
    """The ceiling's height over (x, z): an area's own (the last drawn
    wins where they overlap), else the room's."""
    room = (v or {}).get("room") or {}
    h = float(room.get("height") or 0) or bounds(v)["h"]
    for a in reversed(room.get("areas") or []):
        if point_in_polygon(x, z, a["points"]):
            return float(a["height"])
    return h


def ceiling_over(v: dict, pts) -> float:
    """The lowest ceiling over any of `pts` ([x, y, z] or (x, z)) and the
    line between the first two (a truss may cross a lower area)."""
    xz = [(p[0], p[2]) if len(p) >= 3 else (p[0], p[1]) for p in pts]
    if len(xz) >= 2:
        (ax, az), (bx, bz) = xz[0], xz[1]
        xz += [(ax + (bx - ax) * k / 8, az + (bz - az) * k / 8) for k in range(1, 8)]
    return min(ceiling_at(v, x, z) for x, z in xz)


def _clean_room(raw: dict) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    ceiling = str(raw.get("ceiling") or "flat")
    room = {
        "width": round(_num(raw.get("width"), 0, 0, _LIMIT), 3),
        "depth": round(_num(raw.get("depth"), 0, 0, _LIMIT), 3),
        "height": round(_num(raw.get("height"), 0, 0, 60), 3),
        "back": round(_num(raw.get("back"), -1.0), 3),
        "cx": round(_num(raw.get("cx"), 0.0), 3),
        "outline": _polygon(raw.get("outline")),
        "ceiling": ceiling if ceiling in CEILINGS else "flat",
        "floor": _text(raw.get("floor"), "concrete", 20),
        "wall": raw.get("wall") if raw.get("wall") in WALLS else "plaster",
        "wall_colour": _colour(raw.get("wall_colour"), WALLS.get(raw.get("wall"), WALLS["plaster"])),
        "areas": _clean_areas(raw.get("areas")),
        "sky": _sky(raw.get("sky")),
        "sky_turn": round(_num(raw.get("sky_turn"), 0.0, -3600, 3600) % 360, 1),
    }
    if room["outline"]:
        # A traced room: its box is the outline's extent.
        xs = [p[0] for p in room["outline"]]
        zs = [p[1] for p in room["outline"]]
        room.update({"width": round(max(xs) - min(xs), 3),
                     "depth": round(max(zs) - min(zs), 3),
                     "back": round(min(zs), 3),
                     "cx": round((max(xs) + min(xs)) / 2, 3)})
    return room


def _sky(value) -> str:
    """The sky (SKIES), or a 360-degree picture kept on the desk or by link."""
    s = str(value or "").strip()
    if s in SKIES:
        return s
    if s.startswith("picture:"):
        ref = s[len("picture:"):]
        if re.fullmatch(r"upload:[A-Za-z0-9_-]{1,64}", ref) or re.fullmatch(r"https?://[^\s\"'<>]{1,280}", ref):
            return s
    return "night"


def _clean_stage(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    w = _num(raw.get("width"), 0, 0, _LIMIT)
    d = _num(raw.get("depth"), 0, 0, _LIMIT)
    if w <= 0 or d <= 0:
        return None
    return {"x": round(_num(raw.get("x")), 3), "z": round(_num(raw.get("z")), 3),
            "width": round(w, 3), "depth": round(d, 3),
            "height": round(_num(raw.get("height"), 0.6, 0, 10), 3),
            "colour": _colour(raw.get("colour"), DECK_GREY)}


def _clean_item(raw: dict, v: dict, kinds: tuple, prefix: str,
                default_kind: str) -> dict | None:
    if not isinstance(raw, dict):
        return None
    kind = str(raw.get("kind") or default_kind).strip().lower()
    if kind not in kinds:
        return None
    item = {"id": _text(raw.get("id"), "", 24) or _next_id(v, prefix),
            "kind": kind, "name": _text(raw.get("name"), "", 40)}
    return item


def _clean_rig(raw: dict, v: dict) -> dict | None:
    item = _clean_item(raw, v, RIG_KINDS, "r", "truss")
    if not item:
        return None
    kind = item["kind"]
    a = _point(raw.get("a"))
    b = _point(raw.get("b"), tuple(a))
    if kind in ("tower", "ladder", "stand") and a == b:
        b = [a[0], a[1] + 3.0, a[2]]
    item.update({"a": a, "b": b,
                 "size": round(_num(raw.get("size"), RIG_SIZE[kind], 0.02, 2), 3)})
    # the library piece it is (app/riglib.py) and the shape it belongs to
    for key in ("model", "group"):
        val = _text(raw.get(key), "", 24)
        if val:
            item[key] = val
    # a curved piece: how far it turns from end to end, degrees round the
    # vertical (an arc of a circle, a spiral, an S): drawn as a smooth
    # curve, its lights placed along the curve
    bend = round(_num(raw.get("bend"), 0.0, -179.0, 179.0), 3)
    if bend and kind in ("truss", "pipe", "ladder"):
        item["bend"] = bend
    return item


def _clean_object(raw: dict, v: dict) -> dict | None:
    item = _clean_item(raw, v, OBJECT_KINDS, "o", "riser")
    if not item:
        return None
    item.update({
        "x": round(_num(raw.get("x")), 3), "z": round(_num(raw.get("z")), 3),
        "y": round(_num(raw.get("y"), 0, 0, 60), 3),
        "w": round(_num(raw.get("w"), 1, 0.05, _LIMIT), 3),
        "d": round(_num(raw.get("d"), 1, 0.05, _LIMIT), 3),
        "h": round(_num(raw.get("h"), 1, 0.01, 60), 3),
        "rot": round(_num(raw.get("rot"), 0, -360, 360), 2),
        "colour": _colour(raw.get("colour"), ""),
    })
    if not item["colour"]:
        del item["colour"]
    # the set it belongs to (app/roomsets.py): moved and turned as one
    tag = _text(raw.get("group"), "", 24)
    if tag:
        item["group"] = tag
    if item["kind"] in ("screen", "panels", "projector"):
        # what the LED screen (or the projector) shows: the rig's colours, nothing, or a clip
        c = _text(raw.get("content"), "rig", 300)
        # (ndi:<source>: live video from the network, shown by the desktop app)
        item["content"] = c if c in ("rig", "off") or c.startswith(("clip:", "image:", "ndi:")) else "rig"
    if item["kind"] == "projector":
        # how bright (lumens), how wide it throws (the distance over the
        # picture's width), the picture's shape, and how far it tips up (+)
        # or down (-)
        item["lm"] = round(_num(raw.get("lm"), 10000, 300, 60000))
        item["throw"] = round(_num(raw.get("throw"), 1.6, 0.3, 8.0), 2)
        item["aspect"] = round(_num(raw.get("aspect"), 16 / 9, 1.0, 3.0), 3)
        item["tilt"] = round(_num(raw.get("tilt"), 0, -89, 89), 1)
    if item["kind"] == "drape":
        # a pleated curtain: `w` wide, `h` high, folds `fold` m apart, `d` deep
        item["fold"] = round(_num(raw.get("fold"), 0.4, 0.1, 2.0), 3)
    if item["kind"] == "haze":
        # how much thicker the haze is in there (0.05 a hint .. 1 a cloud)
        item["density"] = round(_num(raw.get("density"), 0.6, 0.05, 1.0), 2)
    if item["kind"] in CURVED:
        # how much of a circle: 180 a half-round, up to 300 nearly closed
        item["arc"] = round(_num(raw.get("arc"), 180, 60, 300), 1)
        item["d"] = round(min(item["d"], item["w"] / 2), 3)
    if item["kind"] == "panels":
        # LED panels in a grid over w x h: each `tile` m square, `gap` m apart
        item["tile"] = round(_num(raw.get("tile"), 0.5, 0.2, 3.0), 3)
        item["gap"] = round(_num(raw.get("gap"), 0.15, 0.0, 3.0), 3)
    return item


def _clean_zone(raw: dict, v: dict) -> dict | None:
    item = _clean_item(raw, v, ZONE_KINDS, "z", "standing")
    if not item:
        return None
    pts = _polygon(raw.get("points"))
    if not pts:
        return None
    item.update({"points": pts,
                 "y": round(_num(raw.get("y"), 0, 0, 60), 3),
                 "density": round(_num(raw.get("density"), -1, -1, 1), 3)})
    if item["kind"] == "keepout":
        # a keep-out has no crowd; made by pointing (it grows when pointed
        # again nearby) or a whole wall
        item["density"] = 0.0
        if raw.get("pointed"):
            item["pointed"] = True
        if raw.get("wall") in ("left", "right", "back", "front"):
            item["wall"] = raw["wall"]
    return item


def _clean_camera(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    name = _text(raw.get("name"), "", 30)
    if not name:
        return None
    return {"name": name, "pos": _point(raw.get("pos"), (0, 4, 18)),
            "target": _point(raw.get("target"), (0, 2, 4))}


def _from_v1(raw: dict) -> dict:
    """The old {width_m, depth_m, height_m, surfaces} room."""
    v = empty()
    w = _num(raw.get("width_m"), 0, 0)
    d = _num(raw.get("depth_m"), 0, 0)
    h = _num(raw.get("height_m"), 0, 0)
    v["name"] = _text(raw.get("name"), "")
    if w > 0 or d > 0 or h > 0 or raw.get("surfaces"):
        v["auto"] = False
        w, d = w or 10.0, d or 8.0
        v["room"].update({"width": round(max(w + 4, 10), 3),
                          "depth": round(d + 12, 3),
                          "height": round(h or 7.0, 3), "back": -1.0})
        v["stage"] = {"x": 0.0, "z": 0.0, "width": w, "depth": d,
                      "height": 0.0, "colour": "#26272c"}
    for s in raw.get("surfaces") or []:
        if not isinstance(s, dict):
            continue
        try:
            a = [float(s["x1"]), float(s["y1"]), float(s["z1"])]
            b = [float(s["x2"]), float(s["y2"]), float(s["z2"])]
        except (KeyError, TypeError, ValueError):
            continue
        if str(s.get("kind") or "").lower() == "truss":
            rig = _clean_rig({"kind": "truss", "a": a, "b": b}, v)
            if rig:
                v["rigging"].append(rig)
        else:
            length = math.hypot(b[0] - a[0], b[2] - a[2])
            obj = _clean_object({
                "kind": "wall", "x": (a[0] + b[0]) / 2, "z": (a[2] + b[2]) / 2,
                "w": max(0.1, length), "d": 0.1,
                "h": max(0.5, (v["room"]["height"] or 4) * 0.6),
                "rot": -math.degrees(math.atan2(b[2] - a[2], b[0] - a[0])),
                "colour": s.get("color")}, v)
            if obj:
                v["objects"].append(obj)
    return v


def normalise(raw) -> dict:
    """Any stored venue (v1, v2, partial, junk) -> a clean v2 venue."""
    if not isinstance(raw, dict) or not raw:
        return empty()
    if int(raw.get("version") or 1) < 2:
        return _from_v1(raw)
    v = empty()
    v["seq"] = int(_num(raw.get("seq"), 0, 0, 1e6))
    v["name"] = _text(raw.get("name"), "")
    v["template"] = _text(raw.get("template"), "", 30)
    v["room"] = _clean_room(raw.get("room"))
    v["auto"] = bool(raw.get("auto")) or not (v["room"]["width"] and v["room"]["depth"])
    v["stage"] = _clean_stage(raw.get("stage"))
    seen: set[str] = set()

    def unique(item):
        if not item or item["id"] in seen:
            if item:
                item["id"] = _next_id(v, item["id"][0])
            else:
                return None
        seen.add(item["id"])
        return item

    v["rigging"] = [r for r in (unique(_clean_rig(x, v)) for x in raw.get("rigging") or []) if r]
    v["objects"] = [o for o in (unique(_clean_object(x, v)) for x in raw.get("objects") or []) if o]
    v["zones"] = [z for z in (unique(_clean_zone(x, v)) for x in raw.get("zones") or []) if z]
    v["cameras"] = [c for c in (_clean_camera(x) for x in raw.get("cameras") or []) if c][:12]
    crowd = raw.get("crowd") if isinstance(raw.get("crowd"), dict) else {}
    style = str(crowd.get("style") or "varied")
    v["crowd"] = {"style": style if style in CROWD_STYLES else "varied",
                  "density": round(_num(crowd.get("density"), 0.45, 0, 1), 3),
                  "show": crowd.get("show") is not False}
    v["underlay"] = clean_underlay(raw.get("underlay"))
    v["shell"] = clean_shell(raw.get("shell"))
    v["orient"] = clean_orient(raw.get("orient"))
    # the crosses taped on the floor to match the lights by (app/engine_match.py)
    v["marks"] = [[round(_num(p[0], 0, -100, 100), 2), round(_num(p[1], 0, -100, 100), 2)]
                  for p in raw.get("marks") or [] if isinstance(p, (list, tuple)) and len(p) >= 2][:6]
    return v


def clean_orient(raw) -> dict:
    """Where the operator said the DJ booth and the middle of the room are
    ([x, z]) and which way the DJ faces (degrees: 0 = towards +z, the
    audience in every template; 90 = towards +x).  Only what was set."""
    raw = raw if isinstance(raw, dict) else {}
    out: dict = {}
    for k in ("booth", "centre"):
        p = raw.get(k)
        if isinstance(p, (list, tuple)) and len(p) == 2:
            out[k] = [round(_num(p[0]), 3), round(_num(p[1]), 3)]
    if raw.get("front") not in (None, ""):
        out["front"] = round(_num(raw["front"], 0, -720, 720) % 360, 1)
    return out


def orientation(v: dict) -> dict:
    """The room from the DJ's side: the booth [x, y, z] (the DJ's eyes), the
    middle of the room [x, z] and the way the DJ faces (degrees, see
    clean_orient), each as set, else worked out: the booth from a DJ booth,
    a mark, a DJ zone or the stage; the middle from the dance floor (or the
    room); the front from the booth towards the middle."""
    v = v if isinstance(v, dict) else {}
    o = v.get("orient") or {}
    objs = v.get("objects") or []
    zones = v.get("zones") or []
    booth = stands = None
    if o.get("booth"):
        booth = [o["booth"][0], 1.7, o["booth"][1]]
    else:
        ob = next((x for x in objs if x.get("kind") == "dj_booth"), None) \
            or next((x for x in objs if x.get("kind") == "mark"), None)
        zn = next((z for z in zones if z.get("kind") == "dj" and z.get("points")), None)
        st = v.get("stage")
        if ob:
            booth = [ob["x"], float(ob.get("y") or 0) + 1.7, ob["z"]]
            stands = ob if ob.get("kind") == "dj_booth" else None
        elif zn:
            cx, cz = zone_centroid(zn)
            booth = [cx, 1.7, cz]
        elif st:
            booth = [st["x"], st["height"] + 1.7, st["z"] + st["depth"] * 0.4]
    if o.get("centre"):
        centre = list(o["centre"])
    else:
        fl = next((z for z in zones if z.get("kind") in ("dancefloor", "standing") and z.get("points")), None)
        if fl:
            centre = [round(c, 3) for c in zone_centroid(fl)]
        else:
            b = bounds(v)
            centre = [round((b["x0"] + b["x1"]) / 2, 3), round((b["z0"] + b["z1"]) / 2, 3)]
    if booth is None:
        booth = [centre[0], 1.7, bounds(v)["z0"] + 1.0]
    if "front" in o:
        front = float(o["front"])
    else:
        dx, dz = centre[0] - booth[0], centre[1] - booth[2]
        front = round(math.degrees(math.atan2(dx, dz)) % 360, 1) if math.hypot(dx, dz) > 0.3 else 0.0
        if stands:                                 # a booth looks the way it is turned (not at a wall: an old one never turned)
            from app import djplace
            turned = djplace.booth_front(stands, centre)
            if math.hypot(dx, dz) < 2 or abs((turned - front + 180) % 360 - 180) <= 100:
                front = turned
    return {"booth": [round(c, 3) for c in booth], "centre": centre, "front": front,
            "set": sorted(o)}


def dj_frame(v: dict) -> tuple[tuple[float, float], tuple[float, float]]:
    """(forward, right) unit vectors on the floor (x, z) as the DJ sees it."""
    a = math.radians(orientation(v)["front"])
    fwd = (math.sin(a), math.cos(a))
    return fwd, (-fwd[1], fwd[0])


def clean_underlay(raw) -> dict | None:
    if not isinstance(raw, dict) or not raw.get("id"):
        return None
    ident = "".join(ch for ch in str(raw["id"]) if ch.isalnum())[:64]
    if not ident:
        return None
    return {"id": ident,
            "x": round(_num(raw.get("x")), 3), "z": round(_num(raw.get("z")), 3),
            "width": round(_num(raw.get("width"), 10, 0.1, _LIMIT), 3),
            "aspect": round(_num(raw.get("aspect"), 1, 0.01, 100), 5),
            "rot": round(_num(raw.get("rot"), 0, -360, 360), 2),
            "opacity": round(_num(raw.get("opacity"), 0.6, 0, 1), 3),
            "show": raw.get("show") is not False}


SHELL_TYPES = ("glb", "gltf", "obj", "stl", "dae")


def clean_shell(raw) -> dict | None:
    """A 3D model of the room (from SketchUp, Blender, a CAD program)
    shown around the rig: where it sits, how it is turned and scaled."""
    if not isinstance(raw, dict) or not raw.get("id"):
        return None
    ident = "".join(ch for ch in str(raw["id"]) if ch.isalnum())[:64]
    kind = str(raw.get("type") or "").lower()
    if not ident or kind not in SHELL_TYPES:
        return None
    return {"id": ident, "type": kind, "name": _text(raw.get("name"), "Room model", 60),
            "x": round(_num(raw.get("x")), 3), "y": round(_num(raw.get("y"), 0, -_LIMIT, _LIMIT), 3),
            "z": round(_num(raw.get("z")), 3),
            "rot": round(_num(raw.get("rot"), 0, -360, 360), 2),
            "scale": round(_num(raw.get("scale"), 1, 0.00001, 1000), 6),
            "upright": bool(raw.get("upright")),
            "opacity": round(_num(raw.get("opacity"), 1, 0.05, 1), 3),
            "show": raw.get("show") is not False}


# ---------------------------------------------------------------------------
# questions about a venue
# ---------------------------------------------------------------------------
def dims(v: dict) -> tuple[float, float, float]:
    """(width, depth, height) of the room; zeros when there is none."""
    r = (v or {}).get("room") or {}
    return (float(r.get("width") or 0), float(r.get("depth") or 0),
            float(r.get("height") or 0))


def bounds(v: dict) -> dict:
    """The room's box: x0..x1, z0..z1, height.  Generous when undrawn."""
    w, d, h = dims(v)
    if not w or not d:
        return {"x0": -36.0, "x1": 36.0, "z0": -4.0, "z1": 56.0, "h": 16.0}
    room = (v or {}).get("room") or {}
    back = float(room.get("back") or 0)
    cx = float(room.get("cx") or 0)
    return {"x0": cx - w / 2, "x1": cx + w / 2, "z0": back, "z1": back + d,
            "h": h or 20.0}


def rig(v: dict, ident: str) -> dict | None:
    for r in (v or {}).get("rigging") or []:
        if r["id"] == ident:
            return r
    return None


# How a light is mounted (a pro desk's hang types): which way its base
# faces, as the turn from a light standing on the floor (its base down, its
# front - the display - to the audience) to how it is mounted, before it is
# turned to face along its truss.  Rows of a 3 x 3 matrix (x across, y up,
# z towards the audience); the 3D has the same table (web/js/stage/look.js).
HANGS = ("hung", "standing", "bottom_front", "top_front", "bottom_rear", "top_rear", "boom_left", "boom_right")
HANG_BASE = {
    "standing": ((1, 0, 0), (0, 1, 0), (0, 0, 1)),
    "hung": ((-1, 0, 0), (0, -1, 0), (0, 0, 1)),            # upside down under a bar
    "bottom_front": ((1, 0, 0), (0, 0, -1), (0, 1, 0)),      # on its back, its head towards the audience
    "top_front": ((-1, 0, 0), (0, 0, 1), (0, 1, 0)),         # ...the same, turned over (display up)
    "top_rear": ((1, 0, 0), (0, 0, 1), (0, -1, 0)),          # its head towards the back of the stage
    "bottom_rear": ((-1, 0, 0), (0, 0, -1), (0, -1, 0)),
    "boom_left": ((0, -1, 0), (1, 0, 0), (0, 0, 1)),         # on its side, its head to the left
    "boom_right": ((0, 1, 0), (-1, 0, 0), (0, 0, 1)),        # ...to the right (as the audience sees it)
}


HANG_LABEL = {"hung": "Hung", "standing": "Standing", "bottom_front": "Bottom front", "top_front": "Top front",
              "bottom_rear": "Bottom rear", "top_rear": "Top rear", "boom_left": "Boom left", "boom_right": "Boom right"}


def hang_of(h: dict) -> str:
    """How a light is mounted: one of HANGS (its stance when it is simply
    hung or standing)."""
    special = h.get("hang")
    if special in HANG_BASE and special not in ("hung", "standing"):
        return special
    hung = (h.get("stance") == "hang") if h.get("stance") else h.get("kind") == "truss"
    return "hung" if hung else "standing"


def hang_turn(name: str, v) -> tuple[float, float, float]:
    """A direction in the light's own frame, turned as it is mounted."""
    m = HANG_BASE.get(name) or HANG_BASE["standing"]
    return tuple(m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2] for i in range(3))


def hang_unturn(name: str, v) -> tuple[float, float, float]:
    """A direction in the room (before the truss turn) in the light's own frame."""
    m = HANG_BASE.get(name) or HANG_BASE["standing"]
    return tuple(m[0][i] * v[0] + m[1][i] * v[1] + m[2][i] * v[2] for i in range(3))


def bend_of(r: dict) -> float:
    """How far a curved piece turns, degrees (0: straight)."""
    try:
        return float(r.get("bend") or 0.0)
    except (TypeError, ValueError):
        return 0.0


def curve_point(r: dict, t: float) -> list[float]:
    """The point `t` (0..1) of the way along a piece.  A curved one is an
    arc in plan through both ends, turning `bend` degrees (positive: the
    heading atan2(dz, dx) grows), its height going evenly from end to end -
    the same sum as the 3D (web/js/stage/venue.js curvePoint)."""
    a, b = r["a"], r["b"]
    t = max(0.0, min(1.0, float(t)))
    y = a[1] + (b[1] - a[1]) * t
    dx, dz = b[0] - a[0], b[2] - a[2]
    chord = math.hypot(dx, dz)
    th = math.radians(bend_of(r))
    if abs(th) < 1e-6 or chord < 1e-9:
        return [a[0] + dx * t, y, a[2] + dz * t]
    rad = chord / (2.0 * math.sin(th / 2.0))
    phi0 = math.atan2(dz, dx) - th / 2.0
    return [a[0] + rad * (math.sin(phi0 + th * t) - math.sin(phi0)), y,
            a[2] + rad * (math.cos(phi0) - math.cos(phi0 + th * t))]


def curve_nearest(r: dict, p) -> tuple[float, list[float]]:
    """The point of a piece nearest `p` (along its curve when it is curved):
    (t, point).  The 3D's editor finds it the same way."""
    a, b = r["a"], r["b"]
    if not bend_of(r):
        ab = [b[i] - a[i] for i in range(3)]
        den = sum(c * c for c in ab)
        t = 0.0 if den < 1e-9 else max(0.0, min(1.0, sum((p[i] - a[i]) * ab[i] for i in range(3)) / den))
        return t, [a[i] + ab[i] * t for i in range(3)]
    n = 48
    best = min(range(n + 1), key=lambda k: math.dist(curve_point(r, k / n), p))
    lo, hi = max(0.0, (best - 1) / n), min(1.0, (best + 1) / n)
    for _ in range(30):                          # narrow it down (the distance has one dip here)
        m1, m2 = lo + (hi - lo) / 3, hi - (hi - lo) / 3
        if math.dist(curve_point(r, m1), p) <= math.dist(curve_point(r, m2), p):
            hi = m2
        else:
            lo = m1
    t = (lo + hi) / 2
    return t, curve_point(r, t)


def curve_heading(r: dict, t: float) -> float:
    """Which way a piece runs at `t`, radians of atan2(dz, dx)."""
    dx, dz = r["b"][0] - r["a"][0], r["b"][2] - r["a"][2]
    th = math.radians(bend_of(r))
    return math.atan2(dz, dx) - th / 2.0 + th * max(0.0, min(1.0, float(t)))


def is_vertical(r: dict) -> bool:
    a, b = r["a"], r["b"]
    return abs(b[1] - a[1]) > max(abs(b[0] - a[0]), abs(b[2] - a[2]))


def rig_angle(r: dict, t: float | None = None) -> float | None:
    """Which way a horizontal rig runs, in degrees round the vertical (0 =
    along +x, as the 3D turns a light's holder): None for a tower or pole.
    A curved piece runs a different way at each point: `t` says where."""
    if is_vertical(r):
        return None
    dx, dz = r["b"][0] - r["a"][0], r["b"][2] - r["a"][2]
    if math.hypot(dx, dz) < 1e-6:
        return None
    if t is not None and bend_of(r):
        return math.degrees(-curve_heading(r, t))
    return math.degrees(math.atan2(-dz, dx))


def fold90(a: float) -> float:
    """An angle folded into (-90, 90]: a straight truss is the same truss
    whichever end it was drawn from."""
    a = ((a + 90.0) % 180.0) - 90.0
    return 90.0 if a == -90.0 else a


def length(r: dict) -> float:
    """How long a piece is (along its curve, when it is curved)."""
    a, b = r["a"], r["b"]
    th = math.radians(bend_of(r))
    if abs(th) < 1e-6:
        return math.dist(a, b)
    chord = math.hypot(b[0] - a[0], b[2] - a[2])
    flat = chord * (th / 2.0) / math.sin(th / 2.0)
    return math.hypot(flat, b[1] - a[1])


def default_orient(r: dict) -> str:
    """Hung under a horizontal bar; upright on a stand, base or tower."""
    if r["kind"] in ("base", "stand") or is_vertical(r):
        return "stand"
    return "hang"


def mount_position(r: dict, t: float, orient: str | None = None) -> dict:
    """Where a head on rig `r` at `t` sits, and which way up."""
    t = max(0.0, min(1.0, float(t)))
    a = r["a"]
    p = curve_point(r, t)
    if not orient and is_vertical(r):
        # clamped to a tower or pole: hung (yoke up) once it is up high -
        # standing upright at 4 m it couldn't tilt down to the floor
        orient = "hang" if p[1] >= 2.0 else "stand"
    orient = orient or default_orient(r)
    half = r["size"] / 2
    if is_vertical(r):
        # clamped to the face of a tower, towards the audience
        p[2] += half + 0.12
        if r["kind"] == "stand" and t >= 0.999:
            p[2] -= half + 0.12
    elif r["kind"] == "base":
        p[1] = a[1]
    elif orient == "hang":
        p[1] -= half + 0.05
    else:
        p[1] += half
    return {"x": round(p[0], 3), "y": round(max(0.0, p[1]), 3),
            "z": round(p[2], 3), "orient": orient}


def nearest_rig(v: dict, x: float, y: float, z: float,
                reach: float = 0.8) -> tuple[dict, float, float] | None:
    """The rig a point is closest to, within `reach` m: (rig, t, distance)."""
    best = None
    p = (x, y, z)
    for r in (v or {}).get("rigging") or []:
        t, q = curve_nearest(r, p)                  # on its curve, when it is curved
        dist = math.dist(p, q)
        if dist <= reach + r["size"] / 2 and (best is None or dist < best[2]):
            best = (r, t, dist)
    return best


def free_slots(r: dict, taken: list[float], count: int,
               spacing: float) -> list[float]:
    """`count` positions along a rig (t values), outward from its middle,
    at least `spacing` metres from every taken one."""
    span = length(r)
    if span < 1e-6:
        return [0.5] * count if not taken else []
    if is_vertical(r):
        # towers and stands: from the top down
        order = [1.0 - i * spacing / span for i in range(int(span / spacing) + 1)]
    else:
        n = int(span / spacing)
        order = []
        for k in range(n * 2 + 1):
            step = (k + 1) // 2
            off = step * spacing * (1 if k % 2 else -1) if k else 0.0
            t = 0.5 + off / span
            if 0.03 <= t <= 0.97:
                order.append(t)
    out: list[float] = []
    gap = spacing * 0.8 / span
    for t in order:
        if len(out) >= count:
            break
        if any(abs(t - u) < gap for u in taken + out):
            continue
        out.append(round(t, 4))
    return out


def zone_centroid(z: dict) -> tuple[float, float]:
    pts = z["points"]
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def _nearest_inside(x: float, z: float, pts: list, inset: float) -> tuple[float, float]:
    """The point on a room outline nearest (x, z), pulled `inset` inwards."""
    best, bx, bz = None, x, z
    n = len(pts)
    for i in range(n):
        (x0, z0), (x1, z1) = pts[i], pts[(i + 1) % n]
        dx, dz = x1 - x0, z1 - z0
        t = max(0.0, min(1.0, ((x - x0) * dx + (z - z0) * dz) / ((dx * dx + dz * dz) or 1e-9)))
        px, pz = x0 + dx * t, z0 + dz * t
        d = (px - x) ** 2 + (pz - z) ** 2
        if best is None or d < best:
            best, bx, bz = d, px, pz
    cx = sum(p[0] for p in pts) / n
    cz = sum(p[1] for p in pts) / n
    ln = ((cx - bx) ** 2 + (cz - bz) ** 2) ** 0.5 or 1.0
    return bx + (cx - bx) / ln * inset, bz + (cz - bz) / ln * inset


def fit_inside(v: dict, margin: float = 0.2) -> int:
    """After the room is reshaped, bring rigging and objects that ended up
    outside it (or above the ceiling) back in; a truss keeps its length
    and slides in whole when it fits.  Returns how many were moved."""
    w, d, _h = dims(v)
    if not w or not d:
        return 0
    b = bounds(v)
    top = lambda a, bb: ceiling_over(v, [a, bb]) - 0.1  # noqa: E731
    outline = [(float(p[0]), float(p[1])) for p in ((v.get("room") or {}).get("outline") or [])
               if isinstance(p, (list, tuple)) and len(p) >= 2]
    lo_x, hi_x, lo_z, hi_z = b["x0"] + margin, b["x1"] - margin, b["z0"] + margin, b["z1"] - margin

    def inside(x, z):
        if not (lo_x <= x <= hi_x and lo_z <= z <= hi_z):
            return False
        return point_in_polygon(x, z, outline) if len(outline) >= 3 else True

    def pull(x, z):
        x, z = min(hi_x, max(lo_x, x)), min(hi_z, max(lo_z, z))
        if len(outline) >= 3 and not point_in_polygon(x, z, outline):
            x, z = _nearest_inside(x, z, outline, margin)
        return round(x, 3), round(z, 3)

    moved = 0
    for r in v.get("rigging") or []:
        moved += _fit_rig(r, inside, pull, (lo_x, hi_x, lo_z, hi_z), top)
    for o in v.get("objects") or []:
        if inside(o["x"], o["z"]):
            continue
        o["x"], o["z"] = pull(o["x"], o["z"])
        moved += 1
    for zn in v.get("zones") or []:
        # a dance floor / stage zone left outside the new walls comes in
        # too (the crowd stands on it), squeezed to fit when it's bigger
        pts = [list(q) for q in zn.get("points") or []]
        if not pts or all(inside(q[0], q[1]) for q in pts):
            continue
        zn["points"] = [list(pull(q[0], q[1])) for q in pts]
        moved += 1
    return moved


def scale_zones(old: dict, new: dict) -> int:
    """When the room is resized, its zones (dance floor, stage, bar...)
    scale with it, keeping their place in the room - clamping squashed a
    dance floor outside a smaller room into a line."""
    ow, od, _ = dims(old)
    nw, nd, _ = dims(new)
    if not (ow and od and nw and nd) or (ow, od) == (nw, nd):
        return 0
    ob, nb = bounds(old), bounds(new)
    sx = (nb["x1"] - nb["x0"]) / ((ob["x1"] - ob["x0"]) or 1)
    sz = (nb["z1"] - nb["z0"]) / ((ob["z1"] - ob["z0"]) or 1)
    n = 0
    for zn in new.get("zones") or []:
        pts = zn.get("points") or []
        if not pts:
            continue
        zn["points"] = [[round(nb["x0"] + (q[0] - ob["x0"]) * sx, 3), round(nb["z0"] + (q[1] - ob["z0"]) * sz, 3)]
                        for q in pts]
        n += 1
    return n


def _room_fns(v: dict, margin: float = 0.2):
    """(inside, pull, box, top) for the room, or None when it has no size."""
    w, d, _h = dims(v)
    if not w or not d:
        return None
    b = bounds(v)
    top = lambda a, bb: ceiling_over(v, [a, bb]) - 0.1  # noqa: E731
    outline = [(float(p[0]), float(p[1])) for p in ((v.get("room") or {}).get("outline") or [])
               if isinstance(p, (list, tuple)) and len(p) >= 2]
    lo_x, hi_x, lo_z, hi_z = b["x0"] + margin, b["x1"] - margin, b["z0"] + margin, b["z1"] - margin

    def inside(x, z):
        if not (lo_x <= x <= hi_x and lo_z <= z <= hi_z):
            return False
        return point_in_polygon(x, z, outline) if len(outline) >= 3 else True

    def pull(x, z):
        x, z = min(hi_x, max(lo_x, x)), min(hi_z, max(lo_z, z))
        if len(outline) >= 3 and not point_in_polygon(x, z, outline):
            x, z = _nearest_inside(x, z, outline, margin)
        return round(x, 3), round(z, 3)
    return inside, pull, (lo_x, hi_x, lo_z, hi_z), top


def keep_rig_inside(v: dict, r: dict) -> bool:
    """Bring one rig inside the room (and under its ceiling); True if moved."""
    fns = _room_fns(v)
    if not fns:
        return False
    inside, pull, box, top = fns
    return bool(_fit_rig(r, inside, pull, box, top))


def _fit_rig(r: dict, inside, pull, box, top) -> int:
    lo_x, hi_x, lo_z, hi_z = box
    a, bb = list(r["a"]), list(r["b"])
    if callable(top):
        top = top(a, bb)
    if inside(a[0], a[2]) and inside(bb[0], bb[2]) and max(a[1], bb[1]) <= top:
        return 0
    # slide the whole piece in first, so it keeps its length
    sx = (lo_x - min(a[0], bb[0]) if min(a[0], bb[0]) < lo_x else 0) or \
         (hi_x - max(a[0], bb[0]) if max(a[0], bb[0]) > hi_x else 0)
    sz = (lo_z - min(a[2], bb[2]) if min(a[2], bb[2]) < lo_z else 0) or \
         (hi_z - max(a[2], bb[2]) if max(a[2], bb[2]) > hi_z else 0)
    for p in (a, bb):
        p[0], p[2] = p[0] + sx, p[2] + sz
        p[0], p[2] = pull(p[0], p[2])              # still out (too long, or an L-room corner)
        p[1] = round(min(p[1], top), 3)
    r["a"], r["b"] = a, bb
    return 1


def shape_transform(v: dict, r: dict, turn: float | None = None, new_length: float | None = None,
                    ceiling: bool = False) -> list[tuple[str, dict]]:
    """A curved shape changed as a whole (one of its pieces can't be turned
    or resized on its own without breaking the curve): turned about its
    middle, scaled so that piece is `new_length` long, or hung just under the
    ceiling.  [(id, {a, b})] for every piece."""
    members = [m for m in (v.get("rigging") or []) if r.get("group") and m.get("group") == r["group"]] or [r]
    pts = [m[k] for m in members for k in ("a", "b")]
    cx = sum(q[0] for q in pts) / len(pts)
    cz = sum(q[2] for q in pts) / len(pts)
    now = length(r)
    k = float(new_length) / now if new_length and now > 1e-6 else 1.0
    c, sn = (math.cos(math.radians(turn)), math.sin(math.radians(turn))) if turn else (1.0, 0.0)
    dy = 0.0
    if ceiling:
        top = max(max(m["a"][1], m["b"][1]) for m in members)
        h = ceiling_over(v, pts) if dims(v)[2] else 6.0
        dy = h - float(r.get("size") or 0.3) / 2 - 0.05 - top

    def move(q):
        x, z = (q[0] - cx) * k, (q[2] - cz) * k
        return [round(cx + x * c - z * sn, 3), round(max(0.0, q[1] + dy), 3), round(cz + x * sn + z * c, 3)]
    out = [(m["id"], {"a": move(m["a"]), "b": move(m["b"])}) for m in members]
    # the whole shape slid inside the room as one (a piece pushed in on its
    # own would break the curve)
    fns = _room_fns(v)
    if fns:
        lo_x, hi_x, lo_z, hi_z = fns[2]
        xs = [p[0] for _i, ch in out for p in (ch["a"], ch["b"])]
        zs = [p[2] for _i, ch in out for p in (ch["a"], ch["b"])]
        if max(xs) - min(xs) > hi_x - lo_x or max(zs) - min(zs) > hi_z - lo_z:
            raise ValueError("the shape would be bigger than the room")
        sx = (lo_x - min(xs)) if min(xs) < lo_x else (hi_x - max(xs)) if max(xs) > hi_x else 0.0
        sz = (lo_z - min(zs)) if min(zs) < lo_z else (hi_z - max(zs)) if max(zs) > hi_z else 0.0
        if sx or sz:
            for _i, ch in out:
                for p in (ch["a"], ch["b"]):
                    p[0], p[2] = round(p[0] + sx, 3), round(p[2] + sz, 3)
    return out


def rig_transform(v: dict, r: dict, turn: float | None = None, length: float | None = None,
                  orient: str | None = None, ceiling: bool = False) -> dict:
    """A rig turned about its middle (degrees, seen from above), resized,
    stood up as a pole / laid flat, or hung just under the ceiling.
    Returns the new {a, b}."""
    a, b = list(r["a"]), list(r["b"])
    mid = [(a[i] + b[i]) / 2 for i in range(3)]
    half = [(b[i] - a[i]) / 2 for i in range(3)]
    ln = math.sqrt(sum(c * c for c in half)) * 2 or 1.0
    if orient == "vertical":
        half = [0.0, ln / 2, 0.0]               # a pole: stands on the floor
        mid[1] = ln / 2
    elif orient == "horizontal":
        flat = math.hypot(half[0], half[2])
        half = [half[0] / flat * ln / 2, 0.0, half[2] / flat * ln / 2] if flat > 1e-6 else [ln / 2, 0.0, 0.0]
    if turn:
        c, sn = math.cos(math.radians(turn)), math.sin(math.radians(turn))
        half = [half[0] * c - half[2] * sn, half[1], half[0] * sn + half[2] * c]
    if length:
        k = float(length) / ln
        half = [x * k for x in half]
        if orient == "vertical" or abs(half[1]) > max(abs(half[0]), abs(half[2])):
            mid[1] = max(mid[1], abs(half[1]))   # a pole keeps its foot on the floor
    if ceiling:
        h = (ceiling_over(v, [[mid[i] - half[i] for i in range(3)], [mid[i] + half[i] for i in range(3)]])
             if dims(v)[2] else 6.0)
        mid[1] = h - float(r.get("size") or 0.3) / 2 - 0.05 - abs(half[1])
    a = [round(mid[i] - half[i], 3) for i in range(3)]
    b = [round(mid[i] + half[i], 3) for i in range(3)]
    a[1], b[1] = max(0.0, a[1]), max(0.0, b[1])
    return {"a": a, "b": b}


def point_in_polygon(x: float, z: float, pts: list) -> bool:
    inside = False
    j = len(pts) - 1
    for i in range(len(pts)):
        xi, zi = pts[i]
        xj, zj = pts[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / ((zj - zi) or 1e-9) + xi:
            inside = not inside
        j = i
    return inside


def describe(v: dict) -> dict:
    """A compact summary for the AI and the doctor."""
    w, d, h = dims(v)
    rigs = []
    for r in v.get("rigging") or []:
        a, b = r["a"], r["b"]
        rigs.append({"id": r["id"], "kind": r["kind"], "name": r["name"],
                     "height": round((a[1] + b[1]) / 2, 2),
                     "z": round((a[2] + b[2]) / 2, 2),
                     "x": [round(min(a[0], b[0]), 2), round(max(a[0], b[0]), 2)],
                     "length": round(length(r), 2), "vertical": is_vertical(r),
                     **{k: r[k] for k in ("group", "model") if r.get(k)}})
    zones = []
    for z in v.get("zones") or []:
        cx, cz = zone_centroid(z)
        xs = [p[0] for p in z["points"]]
        zs = [p[1] for p in z["points"]]
        zones.append({"id": z["id"], "kind": z["kind"], "name": z["name"],
                      "centre": [round(cx, 2), round(cz, 2)],
                      "size": [round(max(xs) - min(xs), 2), round(max(zs) - min(zs), 2)]})
    s = v.get("stage")
    o = orientation(v)
    return {"name": v.get("name") or v.get("template") or "", "room": [w, d, h],
            "dj_booth": [o["booth"][0], o["booth"][2]], "middle": o["centre"], "dj_faces_deg": o["front"],
            "ceiling": (v.get("room") or {}).get("ceiling"),
            "stage": ({"front_z": round(s["z"] + s["depth"], 2), "width": s["width"],
                       "depth": s["depth"], "height": s["height"]} if s else None),
            "rigging": rigs, "zones": zones,
            "objects": [{"kind": o["kind"], "x": o["x"], "z": o["z"]}
                        for o in v.get("objects") or [] if o["kind"] != "mark"],
            "marks": [{"name": o["name"], "x": o["x"], "z": o["z"]}
                      for o in v.get("objects") or [] if o["kind"] == "mark"]}


# ---------------------------------------------------------------------------
# templates
# ---------------------------------------------------------------------------
def _rect(x0, z0, x1, z1):
    return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]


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
    from .zonefinder import suggest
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


# ---------------------------------------------------------------------------
# edits (pure: take a venue, return the changed venue)
# ---------------------------------------------------------------------------
def add_item(v: dict, raw: dict) -> tuple[dict, dict]:
    v = normalise(copy.deepcopy(v))
    kind = str((raw or {}).get("kind") or "").lower()
    raw = dict(raw or {})
    raw.pop("id", None)
    if kind in RIG_KINDS:
        item = _clean_rig(raw, v)
        keep_rig_inside(v, item)                # never outside the walls or through the ceiling
        v["rigging"].append(item)
    elif kind in OBJECT_KINDS:
        item = _clean_object(raw, v)
        v["objects"].append(item)
    elif kind in ZONE_KINDS:
        item = _clean_zone(raw, v)
        if not item:
            raise ValueError("a zone needs at least three points")
        v["zones"].append(item)
    else:
        raise ValueError(f"unknown venue item kind {kind!r}")
    v["auto"] = False if dims(v)[0] else v["auto"]
    return v, item


def find(v: dict, ident: str) -> tuple[str, int] | None:
    for key in ("rigging", "objects", "zones"):
        for i, item in enumerate(v.get(key) or []):
            if item["id"] == ident:
                return key, i
    return None


def update_item(v: dict, ident: str, changes: dict) -> tuple[dict, dict]:
    v = normalise(copy.deepcopy(v))
    where = find(v, ident)
    if not where:
        raise ValueError(f"no venue item {ident!r}")
    key, i = where
    # (what a zone is for can change: a VIP corner that becomes a dance floor)
    fixed = ("id",) if key == "zones" else ("id", "kind")
    merged = {**v[key][i], **{k: val for k, val in (changes or {}).items()
                              if k not in fixed}, "id": ident}
    clean = {"rigging": _clean_rig, "objects": _clean_object,
             "zones": _clean_zone}[key](merged, v)
    if not clean:
        raise ValueError("that change would leave the item invalid")
    clean["id"] = ident
    if key == "rigging":
        keep_rig_inside(v, clean)
    v[key][i] = clean
    return v, clean


def remove_item(v: dict, ident: str) -> dict:
    v = normalise(copy.deepcopy(v))
    where = find(v, ident)
    if not where:
        raise ValueError(f"no venue item {ident!r}")
    key, i = where
    del v[key][i]
    return v
