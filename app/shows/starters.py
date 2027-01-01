"""Starter looks: a dozen good looks worked out for the lights that are here.

Each recipe is played on a copy of the desk (engine/peek.py `_stand_in`), with
the engine's own actions, so it uses what this rig has: the moving lights are
aimed in this room, a light that makes no colour gets a level, a rig with no
moving lights isn't offered the looks made of them.  Nothing reaches the
lights; what is kept is saved as ordinary looks, and as buttons
(engine/starters.py).
"""
from __future__ import annotations

from app.lights import fixture_kind
from app.effects import fxlib
from app.room import venue as venue_mod

WHITE, WARM, TUNGSTEN = "#ffffff", "#ffd8a8", "#ffb46b"


class Rig:
    """The lights of the desk `s`, by what they do, from left to right."""

    def __init__(self, s):
        self.s, v = s, venue_mod.normalise(s.venue)
        lights = [h for h in s.patch if s._head_class(h) == "light"]
        lights.sort(key=lambda h: (float(h.get("x") or 0), h["head_no"]))
        kind = {h["head_no"]: fixture_kind.describe(h)["type"] for h in lights}
        self.hits = [h for h in lights if kind[h["head_no"]] in ("strobe", "blinder")]
        rest = [h for h in lights if h not in self.hits]
        self.movers = [h for h in rest if "pan" in h["map"] and "tilt" in h["map"]]
        self.still = [h for h in rest if h not in self.movers]
        self.all = rest
        self.colours = any(self._makes_colour(h) for h in rest)
        b = venue_mod.bounds(v)
        st = v.get("stage")
        front = st["z"] + st["depth"] if st else b["z0"] + 2
        zone = next((z for z in v["zones"] if z["kind"] in ("dancefloor", "standing", "seating")), None)
        pts = zone["points"] if zone else [[b["x0"], front], [b["x1"], b["z1"]]]
        xs, zs = [p[0] for p in pts], [p[1] for p in pts]
        self.floor = ((min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2, (max(xs) - min(xs)) / 2, (max(zs) - min(zs)) / 2)
        self.stage = (st["x"], st["height"], st["z"] + st["depth"] * 0.45) if st else (self.floor[0], 0.0, front)
        self.box, self.high = b, min(b["h"], 9.0)

    @staticmethod
    def _makes_colour(h) -> bool:
        m = set(h["map"])
        return {"red", "green", "blue"} <= m or {"cyan", "magenta", "yellow"} <= m or "wheel" in m or "hue" in m

    # -- what a recipe is made of ----------------------------------------
    def _on(self, heads):
        self.s.selected = [h["head_no"] for h in heads]
        return bool(heads)

    def level(self, heads, pct):
        if self._on(heads):
            self.s._a_set_intensity(level=pct)

    def colour(self, heads, *hexes, across=False):
        """One colour, several by turns, or a run of them from left to right."""
        by: dict[str, list] = {}
        for i, h in enumerate(heads):
            if across:
                c = _between(hexes, i / max(1, len(heads) - 1))
            else:
                # (mirrored about the middle: the two sides match)
                c = hexes[min(i, len(heads) - 1 - i) % len(hexes)]
            by.setdefault(c, []).append(h)
        for c, hs in by.items():
            able = [h for h in hs if self._makes_colour(h)]
            if self._on(able):
                try:
                    self.s._a_set_colour(hex=c)
                except ValueError:
                    pass        # (a colour wheel nobody named yet: these stay as they are, the look goes on)

    def aim(self, where):
        """Every moving light at its own spot: where(u, light), u -1 (left) to 1."""
        n = len(self.movers)
        pts = {h["head_no"]: list(where((2 * i / (n - 1) - 1) if n > 1 else 0.0, h)) for i, h in enumerate(self.movers)}
        if pts:
            self.s._a_aim_at(points=pts)

    def run(self, name, heads, **params):
        able = [h for h in heads if name in fxlib.available(h.get("map") or [])]
        if self._on(able):
            self.s._a_run_fx(name=name, params=params)

    # -- shapes in the air -----------------------------------------------
    def fan(self, wide=0.95):
        """Side by side over the floor, opening out."""
        cx, cz, w, _d = self.floor
        self.aim(lambda u, h: (cx + u * w * wide, 0.0, cz + abs(u) * 0.8))

    def cross(self):
        """Each light to the other side."""
        cx, cz, w, d = self.floor
        self.aim(lambda u, h: (cx - u * w * 0.8, 0.0, cz + d * 0.25))

    def columns(self):
        """Straight down."""
        self.aim(lambda u, h: (h["x"], 0.0, h["z"] + 0.05))

    def over(self):
        """Over the heads to the back of the room, opened wide."""
        b, cx = self.box, self.floor[0]
        half = (b["x1"] - b["x0"]) / 2
        self.aim(lambda u, h: (cx + u * half * 0.95, self.high * (0.55 + 0.25 * (1 - abs(u))), b["z1"]))


def _between(hexes, t: float) -> str:
    t = max(0.0, min(1.0, t)) * (len(hexes) - 1)
    i = min(int(t), len(hexes) - 2)
    a, b = ([int(x[k:k + 2], 16) for k in (1, 3, 5)] for x in (hexes[i], hexes[i + 1]))
    return "#" + "".join(f"{round(p + (q - p) * (t - i)):02x}" for p, q in zip(a, b))


def _warm(r):
    r.level(r.all, 60)
    r.colour(r.still, TUNGSTEN, WARM)
    r.colour(r.movers, WARM)
    r.fan(0.7)


def _sunset(r):
    r.level(r.still, 85)
    r.level(r.movers, 75)
    r.colour(r.still, "#ffa000", "#ff3c00", "#ff0070", across=True)
    r.colour(r.movers, "#ff9a3c", "#ff2a55", across=True)
    r.fan()


def _ice(r):
    r.level(r.still, 45)
    r.level(r.movers, 100)
    r.colour(r.still, "#3aa8ff")
    r.colour(r.movers, WHITE)
    r.over()


def _blue(r):
    r.level(r.still, 100)
    r.level(r.movers, 80)
    r.colour(r.still, "#0020ff")
    r.colour(r.movers, "#00a0ff")
    r.fan()


def _duo(r):
    r.level(r.all, 100)
    r.colour(r.still, "#1030ff", "#ff00a0")
    r.colour(r.movers, "#ff00a0", "#1030ff")
    r.cross()


def _red(r):
    r.level(r.still, 55)
    r.level(r.movers, 100)
    r.colour(r.all, "#ff0000")
    r.columns()


def _stage(r):
    r.level(r.still, 25)
    r.level(r.movers, 90)
    r.colour(r.still, "#0030ff")
    r.colour(r.movers, WARM)
    x, y, z = r.stage
    r.aim(lambda u, h: (x + u * 0.8, y + 0.9, z))


def _sweep(r):
    r.level(r.still, 60)
    r.level(r.movers, 100)
    r.colour(r.still, "#0058ff")
    r.colour(r.movers, "#00ffd0")
    r.fan(0.5)
    r.run("pan_sweep", r.movers, speed=0.06, size=28, spread=180)


def _acid(r):
    r.level(r.all, 100)
    r.colour(r.still, "#5a00ff")
    r.colour(r.movers, "#40ff00")
    r.cross()
    r.run("tilt_bounce", r.movers, speed=0.12, size=16, spread=360)


def _rainbow(r):
    r.level(r.all, 100)
    r.fan()
    r.run("rainbow", r.all, speed=0.15, spread=360)
    r.run("circle", r.movers, speed=0.1, size=16, spread=360)


def _party(r):
    r.level(r.all, 100)
    r.fan(0.8)
    r.run("colour_chase", r.all, colours=["#ff0030", "#ffb000", "#00c8ff", "#c000ff"], beats=1, spread=360)
    r.run("figure_eight", r.movers, speed=0.16, size=24, spread=360)


def _full(r):
    r.level(r.all, 100)
    r.level(r.hits, 100)
    r.colour(r.all + r.hits, WHITE)
    r.fan()


# key, name, what it is for, what it needs (colour, movers), its recipe:
# from the doors opening to the biggest moment
LOOKS = [
    ("warm", "Warm welcome", "Doors open: soft, warm, every pool on the floor", "", _warm),
    ("sunset", "Sunset", "Amber to pink across the room", "colour", _sunset),
    ("blue", "Deep blue", "A blue room, lighter beams over the floor", "colour", _blue),
    ("ice", "Ice", "White beams over the heads, a cold wash", "colour movers", _ice),
    ("stage", "All on the stage", "Every beam on the stage, the room down", "movers", _stage),
    ("duo", "Blue and pink", "Two colours, the beams crossing", "colour", _duo),
    ("red", "Red columns", "Beams straight down, all red", "colour", _red),
    ("sweep", "Slow sweep", "Turquoise beams sweeping from side to side", "colour movers", _sweep),
    ("acid", "Green cut", "Green beams nodding through violet", "colour movers", _acid),
    ("rainbow", "Rainbow", "Every colour running through the rig", "colour", _rainbow),
    ("party", "Party", "Four colours, on the beat, beams in figure eights", "colour", _party),
    ("full", "Everything white", "The big moment: all of it, full", "", _full),
]


def offered(r: Rig) -> list[tuple]:
    have = {"colour": r.colours, "movers": bool(r.movers)}
    return [x for x in LOOKS if r.all and all(have[n] for n in x[3].split())]


def play(s, key: str) -> tuple[set[int], str]:
    """The look `key` put on the stand-in `s`: (its lights, its name)."""
    one = next((x for x in LOOKS if x[0] == key), None)
    if one is None:
        raise ValueError(f"no starter look {key!r}")
    r = Rig(s)
    if one not in offered(r):
        raise ValueError(f"{one[1]} needs lights this rig hasn't got")
    one[4](r)
    s.selected = []
    return {n for n, row in s.programmer.items() if row} | {n for f in s.fx for n in f.get("heads") or []}, one[1]
