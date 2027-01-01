"""The rig as pixels: every cell of a pixel bar or panel (a light with its
colour channels repeated - red@1 .. red@12) is a pixel of its own, at its
own place in the room; any other colour light is one pixel where it hangs.

Effects that paint across the room use them:

* **gradient** - two or more colours across the room in a direction (left
  to right, from the stage out, up, centre out, round the room), still or
  scrolling.
* **media** - a picture (or the frames of a video the browser plays) laid
  over the rig: seen from the front (x across, height up) or from above
  (x across, depth down), each pixel takes the colour under it.

Pure: positions in metres in, colours out.
"""
from __future__ import annotations

import base64
import math
import re

from app.connect import merge

COLOUR_ROLES = ("red", "green", "blue", "white", "amber", "uv", "lime", "cyan", "magenta", "yellow")
# metres between the cells of a bar when the fixture file doesn't say
CELL_PITCH = 0.083
SPACES = ("left-right", "right-left", "stage-out", "back-in", "up", "down", "centre-out", "outside-in", "around")
VIEWS = ("front", "top", "panel", "wall")
MAX_MEDIA = 96 * 96


def cells(head: dict) -> int:
    """How many colour cells a light has (1 for an ordinary light)."""
    reps = merge._repeated(head.get("map") or [])
    return max([reps.get(r, 0) for r in COLOUR_ROLES] + [1])


# --- LED panels: cells in a grid -------------------------------------------
# A bar's cells are a line; a panel's (a 5 x 5 matrix, a 6 x 6 tile) are a
# grid, and which cell is which depends on how the panel is wired: row by
# row, or snaking (row 1 left to right, row 2 back right to left), from a
# corner.  The light keeps its layout in `grid` ({cols, rows, order, start,
# pitch}); without one a matrix / panel light with a square number of cells
# is taken to be square, and anything else a line.
ORDERS = ("rows", "snake", "cols", "snake_cols")
STARTS = ("tl", "tr", "bl", "br")
GRID_PITCH = 0.1                 # metres between a panel's cells when not told
_PANEL_KINDS = ("matrix", "wash_panel", "blinder")


def _factor(n: int) -> tuple[int, int]:
    """cols, rows as square as n allows (cols >= rows)."""
    best = (n, 1)
    for r in range(1, int(math.isqrt(n)) + 1):
        if n % r == 0:
            best = (n // r, r)
    return best


def grid_of(head: dict) -> dict:
    """{cols, rows, order, start, pitch} of a light's cells."""
    n = cells(head)
    g = head.get("grid") if isinstance(head.get("grid"), dict) else None
    if g and int(g.get("cols") or 0) * int(g.get("rows") or 0) == n:
        return {"cols": int(g["cols"]), "rows": int(g["rows"]),
                "order": g.get("order") if g.get("order") in ORDERS else "rows",
                "start": g.get("start") if g.get("start") in STARTS else "tl",
                "pitch": float(g.get("pitch") or GRID_PITCH), "set": True}
    if n >= 4:
        try:
            from app.lights import fixture_kind
            kind = fixture_kind.describe(head).get("type")
        except Exception:                 # noqa: BLE001 - a guess, never a failure
            kind = ""
        if kind in _PANEL_KINDS:
            c, r = _factor(n)
            if r > 1:
                return {"cols": c, "rows": r, "order": "rows", "start": "tl", "pitch": GRID_PITCH, "set": False}
    return {"cols": n, "rows": 1, "order": "rows", "start": "tl", "pitch": CELL_PITCH, "set": False}


def cell_xy(k: int, g: dict) -> tuple[int, int]:
    """Cell k (1-based, as the light is wired) -> (col, row) on the panel
    as you look at its front, row 0 at the top."""
    cols, rows = g["cols"], g["rows"]
    i = k - 1
    if g["order"] in ("cols", "snake_cols"):
        c, r = divmod(i, rows)
        if g["order"] == "snake_cols" and c % 2:
            r = rows - 1 - r
    else:
        r, c = divmod(i, cols)
        if g["order"] == "snake" and r % 2:
            c = cols - 1 - c
    if g["start"] in ("tr", "br"):
        c = cols - 1 - c
    if g["start"] in ("bl", "br"):
        r = rows - 1 - r
    return c, r


def units(heads: list[dict]) -> list[dict]:
    """[{n, k, x, y, z}] - k is the cell (None for a one-cell light).  A
    bar's cells run along it (its yaw), centred on where it hangs; a
    panel's are a grid facing the room (col / row / cols / rows too)."""
    out = []
    for h in heads:
        roles = h.get("map") or []
        if not any(r in roles for r in COLOUR_ROLES):
            continue
        x, y, z = float(h.get("x") or 0), float(h.get("y") or 0), float(h.get("z") or 0)
        n = cells(h)
        if n <= 1:
            out.append({"n": h["head_no"], "k": None, "x": x, "y": y, "z": z})
            continue
        rot = h.get("rot") if isinstance(h.get("rot"), (list, tuple)) else [0, 0]
        yaw = math.radians(float(rot[0] or 0))
        ax, az = math.cos(yaw), -math.sin(yaw)
        g = grid_of(h)
        p = g["pitch"]
        for k in range(1, n + 1):
            c, r = cell_xy(k, g)
            off = (c - (g["cols"] - 1) / 2.0) * p
            up = ((g["rows"] - 1) / 2.0 - r) * p
            out.append({"n": h["head_no"], "k": k, "x": x + ax * off, "y": y + up, "z": z + az * off,
                        "col": c, "row": r, "cols": g["cols"], "rows": g["rows"], "pitch": p})
    return out


def along(us: list[dict], space: str) -> list[float]:
    """Each unit's place 0..1 in a direction through the room."""
    if not us:
        return []
    cx = sum(u["x"] for u in us) / len(us)
    cz = sum(u["z"] for u in us) / len(us)
    metric = {
        "left-right": lambda u: u["x"], "right-left": lambda u: -u["x"],
        "stage-out": lambda u: u["z"], "back-in": lambda u: -u["z"],
        "up": lambda u: u["y"], "down": lambda u: -u["y"],
        "centre-out": lambda u: math.hypot(u["x"] - cx, u["z"] - cz),
        "outside-in": lambda u: -math.hypot(u["x"] - cx, u["z"] - cz),
        "around": lambda u: (math.atan2(u["z"] - cz, u["x"] - cx) + math.pi) / (2 * math.pi),
    }.get(space) or (lambda u: u["x"])
    vals = [metric(u) for u in us]
    lo, hi = min(vals), max(vals)
    if hi - lo < 1e-6:
        return [i / max(1, len(us) - 1) for i in range(len(us))]
    return [(v - lo) / (hi - lo) for v in vals]


def plane(us: list[dict], view: str) -> list[tuple[float, float]]:
    """Each unit's (u, v) 0..1 on a picture laid over the rig: from the
    front (u across, v from the top down) or from above (v from the stage
    out)."""
    if not us:
        return []
    xs = [u["x"] for u in us]
    ys = [u["z"] if view == "top" else u["y"] for u in us]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    w, hgt = max(x1 - x0, 1e-6), max(y1 - y0, 1e-6)
    out = []
    for x, y in zip(xs, ys):
        u = (x - x0) / w if x1 - x0 > 1e-6 else 0.5
        v = (y - y0) / hgt if y1 - y0 > 1e-6 else 0.5
        out.append((u, v if view == "top" else 1.0 - v))
    return out


def _rgb(hexcol: str) -> tuple[int, int, int]:
    s = hexcol.lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    return int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)


def gradient_at(colours: list[str], f: float) -> tuple[int, int, int]:
    """The colour at f (0..1) through the stops."""
    stops = [_rgb(c) for c in colours] or [(255, 255, 255)]
    if len(stops) == 1:
        return stops[0]
    f = max(0.0, min(1.0, f)) * (len(stops) - 1)
    i = min(int(f), len(stops) - 2)
    t = f - i
    a, b = stops[i], stops[i + 1]
    return tuple(int(round(a[j] + (b[j] - a[j]) * t)) for j in range(3))


def scroll(pos: float, offset: float) -> float:
    """A place moved along by `offset` rounds and folded back (there and
    back again), so a scrolling gradient never jumps."""
    u = (pos + offset) % 2.0
    return u if u <= 1.0 else 2.0 - u


def clean_media(w, h, data: str, frames: int = 1) -> tuple[int, int, bytes]:
    """A picture as the browser sends it: w x h RGB bytes, base64.  A
    drawing with frames has them one under another (each 1..96 high)."""
    w, h, frames = int(w), int(h), max(1, int(frames or 1))
    if not (1 <= w <= 96 and 1 <= h <= 96 * frames) or h % frames:
        raise ValueError("a picture is 1..96 pixels each way (the browser makes it small)")
    try:
        raw = base64.b64decode(str(data), validate=True)
    except (ValueError, TypeError):
        raise ValueError("the picture's pixels aren't base64") from None
    if len(raw) != w * h * 3:
        raise ValueError(f"a {w}x{h} picture is {w * h * 3} bytes, not {len(raw)}")
    return w, h, raw


FITS = ("fit", "fill", "stretch")
MAX_SHAPED = 96                   # a video frame sent for a wall: at most this each way


def fit_uv(u: float, v: float, pw: int, ph: int, tw: int, th: int, fit: str) -> tuple[float, float] | None:
    """(u, v) on a tw x th screen (a wall, a panel) -> where to look on a
    pw x ph picture: "fit" shows all of it (black bars where the shapes
    differ: None there), "fill" covers the screen (the edges cropped),
    "stretch" squashes it to the screen."""
    if fit == "stretch" or pw * th == ph * tw:
        return u, v
    pa, ta = pw / ph, tw / th
    wider = pa > ta
    if fit == "fill":
        wider = not wider
    if wider:                              # the picture's height is scaled
        v = (v - 0.5) * (pa / ta) + 0.5
    else:
        u = (u - 0.5) * (ta / pa) + 0.5
    if fit == "fit" and not (0.0 <= u <= 1.0 and 0.0 <= v <= 1.0):
        return None
    return u, v


def shaped_size(tw: int, th: int) -> tuple[int, int]:
    """The size a playing video's frames are sent at for a tw x th screen:
    its pixels, at most MAX_SHAPED each way (same shape)."""
    k = min(1.0, MAX_SHAPED / max(tw, th, 1))
    return max(1, int(round(tw * k))), max(1, int(round(th * k)))


def sample(w: int, h: int, raw: bytes, u: float, v: float) -> tuple[int, int, int]:
    """The colour under (u, v), blended between the four nearest pixels."""
    x = max(0.0, min(1.0, u)) * (w - 1)
    y = max(0.0, min(1.0, v)) * (h - 1)
    x0, y0 = int(x), int(y)
    x1, y1 = min(x0 + 1, w - 1), min(y0 + 1, h - 1)
    fx, fy = x - x0, y - y0

    def px(i, j):
        o = (j * w + i) * 3
        return raw[o], raw[o + 1], raw[o + 2]
    a, b, c, d = px(x0, y0), px(x1, y0), px(x0, y1), px(x1, y1)
    return tuple(int(round((a[k] * (1 - fx) + b[k] * fx) * (1 - fy) + (c[k] * (1 - fx) + d[k] * fx) * fy))
                 for k in range(3))


# --- matrix effects (as QLC+'s RGB matrices) --------------------------------
# A pattern over a canvas of pixels: the selected lights seen from the front
# (a panel's cells, a bar's cells, every par one pixel), or each panel on
# its own (`each`).  t is the effect's own clock in rounds (speed, the Speed
# master, or locked to the beat); colours are the effect's 1-4 colours (the
# second is the background, black when not given).
MATRIX = {
    "stripes": "Stripes moving across",
    "wipe": "Fill and empty, one side to the other",
    "plasma": "Plasma (soft moving blobs)",
    "waves": "Waves of colour",
    "sparkle": "Sparkle (random pixels)",
    "balls": "Bouncing balls",
    "circles": "Rings from the centre",
    "checker": "Checkerboard, swapping",
    "chase": "One pixel at a time (a chase through the cells)",
    "text": "Scrolling text",
}
DIRECTIONS = ("left", "right", "up", "down")

# 5 x 7 letters: each is 5 columns, the low bit at the top
_FONT = {
    " ": (0, 0, 0, 0, 0), "!": (0, 0, 95, 0, 0), "-": (8, 8, 8, 8, 8), ".": (0, 96, 96, 0, 0),
    ":": (0, 54, 54, 0, 0), "?": (2, 1, 81, 9, 6), "'": (0, 5, 3, 0, 0), "&": (54, 73, 85, 34, 80),
    "0": (62, 81, 73, 69, 62), "1": (0, 66, 127, 64, 0), "2": (66, 97, 81, 73, 70), "3": (33, 65, 69, 75, 49),
    "4": (24, 20, 18, 127, 16), "5": (39, 69, 69, 69, 57), "6": (60, 74, 73, 73, 48), "7": (1, 113, 9, 5, 3),
    "8": (54, 73, 73, 73, 54), "9": (6, 73, 73, 41, 30),
    "A": (126, 17, 17, 17, 126), "B": (127, 73, 73, 73, 54), "C": (62, 65, 65, 65, 34), "D": (127, 65, 65, 34, 28),
    "E": (127, 73, 73, 73, 65), "F": (127, 9, 9, 9, 1), "G": (62, 65, 73, 73, 122), "H": (127, 8, 8, 8, 127),
    "I": (0, 65, 127, 65, 0), "J": (32, 64, 65, 63, 1), "K": (127, 8, 20, 34, 65), "L": (127, 64, 64, 64, 64),
    "M": (127, 2, 12, 2, 127), "N": (127, 4, 8, 16, 127), "O": (62, 65, 65, 65, 62), "P": (127, 9, 9, 9, 6),
    "Q": (62, 65, 81, 33, 94), "R": (127, 9, 25, 41, 70), "S": (70, 73, 73, 73, 49), "T": (1, 1, 127, 1, 1),
    "U": (63, 64, 64, 64, 63), "V": (31, 32, 64, 32, 31), "W": (63, 64, 56, 64, 63), "X": (99, 20, 8, 20, 99),
    "Y": (7, 8, 112, 8, 7), "Z": (97, 81, 73, 69, 67),
}


def text_columns(text: str) -> list[int]:
    """The text as columns of 7 bits, a blank column between letters."""
    cols: list[int] = []
    for ch in str(text or "").upper()[:60]:
        cols.extend(_FONT.get(ch, _FONT["?"]))
        cols.append(0)
    return cols or [0]


def _hash01(*xs) -> float:
    h = 2166136261
    for x in xs:
        h = ((h ^ (int(x) & 0xFFFFFFFF)) * 16777619) & 0xFFFFFFFF
    return h / 0xFFFFFFFF


def _mix(a, b, f):
    f = max(0.0, min(1.0, f))
    return tuple(int(round(a[i] + (b[i] - a[i]) * f)) for i in range(3))


def _dir_pos(u: float, v: float, direction: str) -> float:
    return {"left": 1.0 - u, "right": u, "up": 1.0 - v, "down": v}.get(direction, u)


def clean_matrix(effect, colours=None, direction="right", size=None, text="", each=False) -> dict:
    """A matrix effect's settings, checked."""
    effect = str(effect or "").lower()
    if effect not in MATRIX:
        raise ValueError(f"the pattern is one of {', '.join(MATRIX)}")
    raw = colours if isinstance(colours, (list, tuple)) else [c for c in str(colours or "").split(",") if c.strip()]
    hexes = []
    for c in raw[:4]:
        c = str(c).strip()
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", c):
            raise ValueError(f"colours are #rrggbb, not {c!r}")
        hexes.append(c.lower())
    if not hexes:
        hexes = ["#ffffff"]
    direction = str(direction or "right")
    if direction not in DIRECTIONS:
        raise ValueError(f"direction is one of {', '.join(DIRECTIONS)}")
    p = {"effect": effect, "colours": hexes, "direction": direction,
         "size": max(0.05, min(1.0, float(size))) if size not in (None, "") else 0.3,
         "each": bool(each)}
    if effect == "text":
        t = str(text or "").strip()[:60]
        if not t:
            raise ValueError("what should the text say?")
        p["text"] = t
    return p


# --- a video wall: panels side by side, one picture across them ---------------
MAX_WALL = 256                    # pixels each way; past that it isn't a wall


def wall_grid(us: list[dict]) -> tuple[list[tuple[int, int]], int, int] | None:
    """Every pixel's (column, row) on ONE grid across the panels, as they hang
    seen from the front (each panel's pixels where they really are, at the
    panels' pixel spacing), and the grid's size - None if they don't line up
    into a wall (no pixels, or too far apart to be one screen)."""
    if not us:
        return None
    heads = {u["n"] for u in us}
    pitch = min((u.get("pitch") or GRID_PITCH) for u in us)
    # along the wall: the way the pixels spread across the floor plan (a wall
    # turned to face a corner of the room works too), left to right as the
    # front view goes
    cx = sum(u["x"] for u in us) / len(us)
    cz = sum(u["z"] for u in us) / len(us)
    sxx = sum((u["x"] - cx) ** 2 for u in us)
    szz = sum((u["z"] - cz) ** 2 for u in us)
    sxz = sum((u["x"] - cx) * (u["z"] - cz) for u in us)
    ang = 0.5 * math.atan2(2 * sxz, sxx - szz) if sxx + szz > 1e-9 else 0.0
    dx, dz = math.cos(ang), math.sin(ang)
    if dx < -1e-9 or (abs(dx) < 1e-9 and dz < 0):
        dx, dz = -dx, -dz
    s = [(u["x"] - cx) * dx + (u["z"] - cz) * dz for u in us]
    s0 = min(s)
    y1 = max(u["y"] for u in us)
    cells = [(int(round((si - s0) / pitch)), int(round((y1 - u["y"]) / pitch))) for si, u in zip(s, us)]
    w = max(c for c, _ in cells) + 1
    h = max(r for _, r in cells) + 1
    if w > MAX_WALL or h > MAX_WALL or (len(heads) > 1 and len(set(cells)) < len(cells)):
        return None                    # two pixels on one spot: panels overlap, not a wall
    return cells, w, h


def wall_points(us: list[dict]) -> list[tuple[float, float]]:
    """(u, v) 0..1 of each pixel's centre on the wall's one picture (the front
    view when the lights don't make a wall)."""
    got = wall_grid(us)
    if got is None:
        return plane(us, "front")
    cells, w, h = got
    return [((c + 0.5) / w, (r + 0.5) / h) for c, r in cells]


def wall_layout(heads: list[dict], across: int) -> list[tuple[float, float, float]]:
    """Where each panel goes for a wall `across` panels wide, edge to edge,
    from where the first one hangs (its top left stays put), facing the way
    it faces: [(x, y, z)] in the panels' order."""
    if not heads:
        return []
    first = heads[0]
    rot = first.get("rot") if isinstance(first.get("rot"), (list, tuple)) else [0, 0]
    yaw = math.radians(float(rot[0] or 0))
    ax, az = math.cos(yaw), -math.sin(yaw)
    g0 = grid_of(first)
    w = max(grid_of(h)["cols"] * grid_of(h)["pitch"] for h in heads)
    hgt = max(grid_of(h)["rows"] * grid_of(h)["pitch"] for h in heads)
    # the first panel's top-left corner, along the wall and up
    left = -g0["cols"] * g0["pitch"] / 2.0
    top = g0["rows"] * g0["pitch"] / 2.0
    x0, y0, z0 = float(first.get("x") or 0), float(first.get("y") or 0), float(first.get("z") or 0)
    out = []
    for i, _h in enumerate(heads):
        c, r = i % across, i // across
        along = left + (c + 0.5) * w
        up = top - (r + 0.5) * hgt
        out.append((round(x0 + ax * along, 4), round(y0 + up, 4), round(z0 + az * along, 4)))
    return out


def panel_points(us: list[dict]) -> list[tuple[float, float]]:
    """Each pixel's (u, v) on its OWN panel (every panel shows the whole
    picture / pattern); a light that isn't a grid falls back to its place
    among the rest, seen from the front."""
    front = plane(us, "front")
    return [((x["col"] + 0.5) / x["cols"], (x["row"] + 0.5) / x["rows"]) if "col" in x and x.get("rows", 1) > 1
            else front[i] for i, x in enumerate(us)]


def grid_size(pts: list[tuple[float, float]]) -> tuple[int, int]:
    """How many distinct columns and rows the canvas has."""
    return (max(1, len({round(u, 3) for u, _ in pts})), max(1, len({round(v, 3) for _, v in pts})))


def matrix_frame(p: dict, pts: list[tuple[float, float]], t: float, size: tuple[int, int] | None = None) -> list[tuple[int, int, int]]:
    """Each pixel's colour at time t (rounds)."""
    cols = [_rgb(c) for c in p.get("colours") or ["#ffffff"]]
    a = cols[0]
    bg = cols[1] if len(cols) > 1 else (0, 0, 0)
    eff, d, sz = p["effect"], p.get("direction", "right"), float(p.get("size", 0.3))
    out = []
    if eff == "text":
        gc, gr = size or grid_size(pts)
        tc = text_columns(p.get("text", ""))
        span = len(tc) + gc
        shift = int(t * 8) % span                  # 8 columns a round
        for u, v in pts:
            ci = int(min(gc - 1, u * gc))
            ri = int(min(6, v * 7)) if gr >= 7 else int(min(6, (v * gr + 0.5) * 7 / gr))
            x = ci + shift - gc
            on = 0 <= x < len(tc) and (tc[x] >> ri) & 1
            out.append(a if on else bg)
        return out
    gc, gr = size or grid_size(pts)
    rank = {}
    if eff == "chase":
        rank = {j: n for n, j in enumerate(sorted(range(len(pts)), key=lambda j: (pts[j][1], pts[j][0])))}
    for i, (u, v) in enumerate(pts):
        if eff == "stripes":
            f = (_dir_pos(u, v, d) - t) / max(sz, 0.05)
            band = int(f // 1) % len(cols) if len(cols) > 2 else int(f // 1) % 2
            out.append(cols[band] if len(cols) > 2 else (a if band == 0 else bg))
        elif eff == "wipe":
            ph = t % 2.0
            x = _dir_pos(u, v, d)
            out.append(a if (x <= ph if ph <= 1.0 else x > ph - 1.0) else bg)
        elif eff == "plasma":
            k = 2 + 6 * (1 - sz)
            val = (math.sin(u * k + t * 2 * math.pi) + math.sin(v * k * 0.8 - t * 3.1)
                   + math.sin((u + v) * k * 0.6 + t * 4.3) + math.sin(math.hypot(u - .5, v - .5) * k * 1.4 - t * 5)) / 8 + 0.5
            out.append(gradient_at(p["colours"] if len(cols) > 1 else [p["colours"][0], "#000000"], val))
        elif eff == "waves":
            val = 0.5 + 0.5 * math.sin((_dir_pos(u, v, d) / max(sz, .05) - t) * 2 * math.pi)
            out.append(_mix(bg, a, val))
        elif eff == "sparkle":
            step = int(t * 12)
            on = _hash01(i, step) < sz * 0.5
            out.append(cols[int(_hash01(i, step, 7) * len(cols[:1] + cols[2:])) % len(cols[:1] + cols[2:])] if on and len(cols) > 2 else (a if on else bg))
        elif eff == "balls":
            n = max(1, int(1 + sz * 5))
            best = 9.0
            for b in range(n):
                bx = abs(((t * (0.37 + 0.23 * b) + _hash01(b, 1)) % 2.0) - 1.0)
                by = abs(((t * (0.29 + 0.17 * b) + _hash01(b, 2)) % 2.0) - 1.0)
                best = min(best, math.hypot((u - bx) * gc / max(gc, gr), (v - by) * gr / max(gc, gr)))
            r = 0.5 / max(gc, gr) + 0.12
            out.append(_mix(bg, a, 1.0 - best / r) if best < r else bg)
        elif eff == "circles":
            dist = math.hypot(u - 0.5, v - 0.5) * 1.4
            out.append(a if int((dist / max(sz, 0.05)) - t * 2) % 2 == 0 else bg)
        elif eff == "checker":
            # (squares of whole pixels: 1, 2 or 4 across for Fine, Medium, Big)
            side = max(1, round(sz * 7))
            ci, ri = int(min(gc - 1, u * gc + 1e-6)) // side, int(min(gr - 1, v * gr + 1e-6)) // side
            out.append(a if (ci + ri + int(t * 2)) % 2 == 0 else bg)
        elif eff == "chase":
            cur = int(t * len(pts)) % max(1, len(pts))
            out.append(a if rank[i] == cur else bg)
        else:
            out.append(a)
    return out
