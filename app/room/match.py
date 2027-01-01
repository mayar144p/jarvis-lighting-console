"""Where a real light really hangs, worked out from pointing it.

The operator puts a light's real beam on a few marks on the floor.  Each time
the desk knows two things: where the mark is, and how far the light had to
turn and tip to get there.  From a handful of those there is one place, one
turn and one lean of the light that fits them all - and then the desk knows
the real light, not the one on the drawing.

What is looked for, and what is thought likely before a mark is kept:

    pan, tilt   where its zero is: anything / a few degrees
    at          how far it hangs from where it is drawn: some decimetres
    lean        how far its base is off level: a degree or two
    flips       pan or tilt running backwards, or the two swapped
    travel      a light that turns further than its file says

With one mark only the zero can be told, with three or more all of it: what
the marks can't tell stays as drawn (each unknown is held to its likely
value, more loosely the more the marks insist).

Pure sums: no engine, no patch (app/engine/match.py feeds it).
"""
from __future__ import annotations

import math

# what is likely, one standard deviation
LIKELY = {"tilt": 6.0, "at": 0.35, "lean": 1.5, "travel": 0.25}
KIN = {"at": 0.08, "lean": 0.6}      # beside a light on the same truss
LIMIT = {2: 8.0, 3: 14.0, 4: 20.0}   # more doubt than this: something else is the matter
READING = 0.4            # how well a person puts a beam on a cross, degrees
TRAVEL_PAN, TRAVEL_TILT = (360, 450, 540, 630), (180, 220, 270)      # what real lights have
FLIPS = ((False, False), (True, False), (False, True), (True, True))   # (swap, pan backwards)


def unit(p: float, t: float, scanner: bool = False) -> tuple[float, float, float]:
    """The way a beam points in the light's own frame, pan / tilt in radians."""
    if scanner:
        return math.cos(t) * math.sin(p), -math.sin(t), math.cos(t) * math.cos(p)
    return math.sin(t) * math.sin(p), math.cos(t), math.sin(t) * math.cos(p)


def lean(v, a: float, b: float):
    """`v` with the light's base tipped `a` degrees forward and `b` sideways."""
    x, y, z = v
    a, b = math.radians(a), math.radians(b)
    c, s = math.cos(b), math.sin(b)
    x, y = x * c - y * s, x * s + y * c
    c, s = math.cos(a), math.sin(a)
    return x, y * c - z * s, y * s + z * c


def unlean(v, a: float, b: float):
    x, y, z = v
    a, b = math.radians(a), math.radians(b)
    c, s = math.cos(a), math.sin(a)
    y, z = y * c + z * s, -y * s + z * c
    c, s = math.cos(b), math.sin(b)
    return x * c + y * s, -x * s + y * c, z


def _solve(m: list[list[float]], v: list[float]) -> list[float] | None:
    """m x = v (small, by elimination)."""
    n = len(v)
    m = [row[:] + [v[i]] for i, row in enumerate(m)]
    for i in range(n):
        k = max(range(i, n), key=lambda r: abs(m[r][i]))
        if abs(m[k][i]) < 1e-14:
            return None
        m[i], m[k] = m[k], m[i]
        for r in range(i + 1, n):
            f = m[r][i] / m[i][i]
            for c in range(i, n + 1):
                m[r][c] -= f * m[i][c]
    x = [0.0] * n
    for i in reversed(range(n)):
        x[i] = (m[i][n] - sum(m[i][c] * x[c] for c in range(i + 1, n))) / m[i][i]
    return x


class Light:
    """What the desk knows of one light: where it is drawn, how it turns its
    own frame into the room's and back (`out`, `into`), and how far it travels."""

    def __init__(self, origin, out, travel, scanner=False, step=(0.0, 0.0), into=None):
        self.origin, self.out, self.into, self.scanner = origin, out, into, scanner
        self.travel = travel                         # (pan from, to, tilt from, to), degrees
        self.err = max(READING, max(step) / 2)       # an 8-bit light can't be put closer

    def ray(self, wire, fit):
        """(from, way) of its beam in the room with `wire` (pan, tilt) sent,
        0..1 as on the cable, if it is as `fit` says."""
        fp, ft = unflip(fit, *wire)
        p0, p1, t0, t1 = self.travel
        pm, ph = (p0 + p1) / 2, (p1 - p0) / 2 * fit["pan_x"]
        tm, th = (t0 + t1) / 2, (t1 - t0) / 2 * fit["tilt_x"]
        p = pm + (fp * 2 - 1) * ph + fit["pan"]
        t = tm + (ft * 2 - 1) * th + fit["tilt"]
        way = self.out(lean(unit(math.radians(p), math.radians(t), self.scanner), *fit["lean"]))
        return tuple(o + d for o, d in zip(self.origin, fit["at"])), way


START = {"pan": 0.0, "tilt": 0.0, "at": (0.0, 0.0, 0.0), "lean": (0.0, 0.0), "pan_x": 1.0, "tilt_x": 1.0,
         "swap": False, "pan_back": False, "tilt_back": False}


def _pack(fit):
    return [fit["pan"], fit["tilt"], *fit["at"], *fit["lean"], math.log(fit["pan_x"]), math.log(fit["tilt_x"])]


def _unpack(x, fit):
    return {**fit, "pan": x[0], "tilt": x[1], "at": tuple(x[2:5]), "lean": tuple(x[5:7]),
            "pan_x": math.exp(x[7]), "tilt_x": math.exp(x[8])}


def _miss(light, marks, fit):
    """For each mark, how far (degrees, three ways) the beam points beside it."""
    out = []
    for m in marks:
        o, d = light.ray(m["wire"], fit)
        w = [m["at"][i] - o[i] for i in range(3)]
        n = math.sqrt(sum(c * c for c in w)) or 1.0
        out += [math.degrees(d[i] - w[i] / n) for i in range(3)]
    return out


def _fit_once(light, marks, start, free, mid, hold):
    """Least squares from `start`, only the unknowns in `free` moving, each
    held (`hold`, one standard deviation) to what is likely (`mid`)."""
    x = _pack(start)

    def terms(x):
        r = [v / light.err for v in _miss(light, marks, _unpack(x, start))]
        return r + [(x[i] - mid[i]) / hold[i] for i in free if hold[i]]
    r = terms(x)
    cost, damp = sum(v * v for v in r), 1e-3
    for _ in range(60):
        jac = []
        for i in free:
            h = 1e-4 if i > 1 else 1e-3
            y = x[:]
            y[i] += h
            jac.append([(a - b) / h for a, b in zip(terms(y), r)])
        n = len(free)
        jtj = [[sum(a * b for a, b in zip(jac[i], jac[j])) for j in range(n)] for i in range(n)]
        g = [-sum(a * b for a, b in zip(jac[i], r)) for i in range(n)]
        for _try in range(8):
            step = _solve([[v + (damp * (jtj[i][i] + 1e-9) if i == j else 0) for j, v in enumerate(row)] for i, row in enumerate(jtj)], g)
            if step is None:
                damp *= 10
                continue
            y = x[:]
            for i, s in zip(free, step):
                y[i] += s
            y[7], y[8] = max(-1.2, min(1.2, y[7])), max(-1.2, min(1.2, y[8]))
            ry = terms(y)
            c = sum(v * v for v in ry)
            if c < cost:
                gain, x, r, cost, damp = cost - c, y, ry, c, max(1e-9, damp / 5)
                break
            damp *= 6
        else:
            break
        if gain < 1e-9 * (1 + cost):
            break
    fit = _unpack(x, start)
    fit["pan"] = (fit["pan"] + 180.0) % 360.0 - 180.0
    return cost, fit


def rms(light, marks, fit) -> float:
    """How far the beam points beside the marks, degrees, all in all."""
    r = _miss(light, marks, fit)
    return math.sqrt(sum(v * v for v in r) / max(1, len(marks)))


def misses(light, marks, fit) -> list[float]:
    """How far from each mark the beam lands on its level, metres."""
    out = []
    for m in marks:
        o, d = light.ray(m["wire"], fit)
        k = (m["at"][1] - o[1]) / d[1] if abs(d[1]) > 1e-6 else -1
        out.append(math.dist((o[0] + d[0] * k, o[2] + d[2] * k), (m["at"][0], m["at"][2])) if k > 0 else 99.0)
    return out


def solve(light: Light, marks: list[dict], now: dict | None = None, near: dict | None = None, only: bool = False) -> dict:
    """The light as the marks say it is.  `marks`: [{at: (x, y, z), wire:
    (pan, tilt)}]; `now`: how it is thought to hang (START's keys); `near`:
    {at, lean} of lights on the same truss, already matched - it will be much
    the same; `only`: it does turn as `now` says, no other way is tried.
    Gives START's keys and `rms` (degrees still beside the marks)."""
    base = {**START, **(now or {}), }
    mid = [0.0] * 7 + [math.log(base["pan_x"]), math.log(base["tilt_x"])]
    hold = [None, LIKELY["tilt"], *[LIKELY["at"]] * 3, *[LIKELY["lean"]] * 2, *[LIKELY["travel"]] * 2]
    if near:
        mid[2:7] = [*near["at"], *near["lean"]]
        hold[2:7] = [KIN["at"]] * 3 + [KIN["lean"]] * 2
    n = len(marks)
    free = [0, 1, 2, 3, 4, 5, 6]

    def run(start, free):
        return _fit_once(light, marks, start, free, mid, hold)

    def best(flips):
        got = []
        for swap, back in flips:
            for turn in (0.0, 180.0, 90.0, -90.0):
                got.append(run({**base, "swap": swap, "pan_back": back, "pan": turn, "tilt": 0.0, "at": tuple(mid[2:5]),
                                "lean": tuple(mid[5:7])}, [0, 1]))
        got.sort(key=lambda g: g[0])
        # (the likeliest few with everything free: a wrong place can hide which way it turns)
        return min((run(g[1], free) for g in got[:4]), key=lambda g: g[0])
    as_set = (base["swap"], base["pan_back"])
    cost, fit = best([as_set])
    if not only and n >= 2 and cost > LIMIT[min(n, 4)]:
        # it doesn't fit: does it turn the other way, or are the two swapped?
        c2, f2 = best([f for f in FLIPS if f != as_set])
        if c2 < cost * 0.35:
            cost, fit = c2, f2
    if not only and n >= 3 and cost > LIMIT[min(n, 4)] * 1.6:
        # does it turn further, or less far, than its file says?
        p, t = light.travel[1] - light.travel[0], light.travel[3] - light.travel[2]
        ways = {as_set, (fit["swap"], fit["pan_back"])}
        got = [run({**base, "swap": w[0], "pan_back": w[1], "pan": turn, "tilt": 0.0, "pan_x": px / p, "tilt_x": tx / t}, [0, 1])
               for w in ways for px in TRAVEL_PAN for tx in TRAVEL_TILT for turn in (0.0, 180.0, 90.0, -90.0)]
        got.sort(key=lambda g: g[0])
        c3, f3 = min((run(g[1], free + [7, 8]) for g in got[:6]), key=lambda g: g[0])
        if c3 + 6 < cost * 0.6:
            cost, fit = c3, f3
    return {**fit, "rms": rms(light, marks, fit), "doubt": cost}


# ---------------------------------------------------------------------------
# what is sent, and what is shown
# ---------------------------------------------------------------------------
def tidy(light: Light, fit: dict) -> dict:
    """The same light said another way: one hung back to front is a light
    whose tilt runs backwards.  Its pan then stays near where it was asked
    for, not half a turn away at the end of its travel."""
    if light.scanner or abs(fit["pan"]) <= 90:
        return fit
    t0, t1 = light.travel[2], light.travel[3]
    return {**fit, "pan": fit["pan"] - math.copysign(180.0, fit["pan"]), "tilt": -fit["tilt"] - (t0 + t1),
            "tilt_back": not fit["tilt_back"]}


def _angles(light, fit, way):
    """(pan, tilt) degrees of a light that is as `fit` says, to point `way`."""
    x, y, z = unlean(light.into(way), *fit["lean"])
    n = math.sqrt(x * x + y * y + z * z) or 1.0
    p = math.degrees(math.atan2(x, z))
    if light.scanner:
        return p, math.degrees(math.asin(max(-1.0, min(1.0, -y / n))))
    return p, math.degrees(math.acos(max(-1.0, min(1.0, y / n))))


def _part(light, fit, p, t):
    """Those degrees as 0..1 of the light's travel (as the desk counts it)."""
    p0, p1, t0, t1 = light.travel
    return (0.5 + (p - fit["pan"] - (p0 + p1) / 2) / ((p1 - p0) * fit["pan_x"] or 1),
            0.5 + (t - fit["tilt"] - (t0 + t1) / 2) / ((t1 - t0) * fit["tilt_x"] or 1))


def _degrees(light, fit, fp, ft):
    p0, p1, t0, t1 = light.travel
    return ((p0 + p1) / 2 + (fp - 0.5) * (p1 - p0) * fit["pan_x"] + fit["pan"],
            (t0 + t1) / 2 + (ft - 0.5) * (t1 - t0) * fit["tilt_x"] + fit["tilt"])


def _nearest(light, fit, p, t, near):
    """The way to turn to (p, t) closest to `near`, within its travel:
    (pan, tilt) as 0..1, and those degrees."""
    ways = [(p, t)] if light.scanner else [(p + k, t) for k in (-720, -360, 0, 360, 720)] \
        + [(p + 180 + k, -t) for k in (-720, -360, 0, 360)]
    ways.sort(key=lambda w: abs(w[0] - near[0]) + abs(w[1] - near[1]))
    first = None
    for w in ways:
        f = _part(light, fit, *w)
        if -0.002 <= f[0] <= 1.002 and -0.002 <= f[1] <= 1.002:
            return (min(1.0, max(0.0, f[0])), min(1.0, max(0.0, f[1]))), w
        first = first or (f, w)
    f, w = first
    return (min(1.0, max(0.0, f[0])), min(1.0, max(0.0, f[1]))), w


def flip(fit: dict, fp: float, ft: float) -> tuple[float, float]:
    """The desk's pan and tilt as the light's own cable wants them: each axis
    turned round that runs backwards, then the two swapped."""
    fp, ft = (1 - fp if fit["pan_back"] else fp), (1 - ft if fit["tilt_back"] else ft)
    return (ft, fp) if fit["swap"] else (fp, ft)


def unflip(fit: dict, fp: float, ft: float) -> tuple[float, float]:
    if fit["swap"]:
        fp, ft = ft, fp
    return (1 - fp if fit["pan_back"] else fp), (1 - ft if fit["tilt_back"] else ft)


def to_orient(fit: dict) -> dict:
    """The flips as a patched light keeps them (h["orient"]): swapped first,
    then what each CHANNEL runs backwards (app/connect/merge.py)."""
    pan, tilt = (fit["tilt_back"], fit["pan_back"]) if fit["swap"] else (fit["pan_back"], fit["tilt_back"])
    return {k: True for k, on in (("swap", fit["swap"]), ("invert_pan", pan), ("invert_tilt", tilt)) if on}


def from_orient(o: dict | None) -> dict:
    o = o or {}
    pan, tilt = bool(o.get("invert_pan")), bool(o.get("invert_tilt"))
    return {"swap": bool(o.get("swap")), "pan_back": tilt if o.get("swap") else pan, "tilt_back": pan if o.get("swap") else tilt}


def turn_to(light: Light, fit: dict, point, near=(0.0, 0.0)):
    """(pan, tilt) 0..1, before the flips, that put its beam on a point."""
    way = [point[i] - light.origin[i] - fit["at"][i] for i in range(3)]
    return _nearest(light, fit, *_angles(light, fit, way), near)[0]


class Match:
    """Between the light on the drawing and the real one, both ways.  `send`:
    what is asked of the drawn light (pan and tilt, 0..1), as the real one
    needs it to light the same spot.  `show`: the other way round."""

    def __init__(self, light: Light, fit: dict, ceiling: float = 6.0):
        self.light, self.fit, self.ceiling = light, {**START, **fit}, ceiling

    def _lands(self, o, d):
        """Where a beam ends: the floor, the ceiling, or a room's length away."""
        k = 15.0
        if d[1] < -1e-3:
            k = min(k, max(1.0, -o[1] / d[1]))
        elif d[1] > 1e-3:
            k = min(k, max(1.0, (self.ceiling - o[1]) / d[1]))
        return [o[i] + d[i] * k for i in range(3)]

    def send(self, fp: float, ft: float, still: float = 1.0):
        """`still` (0..1): how long it has stood.  A beam swinging through
        straight down would have to whirl round to pass exactly over the spot;
        while it moves there it takes the short way, and settles when it stops."""
        li, fit = self.light, self.fit
        p, t = _degrees(li, START, fp, ft)
        d = li.out(unit(math.radians(p), math.radians(t), li.scanner))
        to = self._lands(li.origin, d)
        way = [to[i] - li.origin[i] - fit["at"][i] for i in range(3)]
        pe, te = _angles(li, fit, way)
        f, (pr, tr) = _nearest(li, fit, pe, te, (p, t))
        s = abs(math.sin(math.radians(te)))
        if li.scanner or still >= 1 or s >= 0.17:
            return f
        w = max(0.0, min(1.0, (s - 0.03) / 0.14))
        w, side = w * w * (3 - 2 * w), math.cos(math.radians(min(90.0, abs(pr - p)))) ** 2
        w = max(still, w * (side + (1 - side) * w))
        p2 = p + (pr - p) * w
        # (the tilt that comes closest with that pan)
        x, z = s * math.sin(math.radians(pr)) * (1 if tr >= 0 else -1), s * math.cos(math.radians(pr)) * (1 if tr >= 0 else -1)
        t2 = math.degrees(math.asin(max(-1.0, min(1.0, x * math.sin(math.radians(p2)) + z * math.cos(math.radians(p2))))))
        if abs(tr) > 90:
            t2 = math.copysign(180.0, tr) - t2
        g = _part(li, fit, p2, t2)
        return (min(1.0, max(0.0, g[0])), min(1.0, max(0.0, g[1])))

    def show(self, fp: float, ft: float):
        li, fit = self.light, self.fit
        p, t = _degrees(li, fit, fp, ft)
        o = [li.origin[i] + fit["at"][i] for i in range(3)]
        to = self._lands(o, li.out(lean(unit(math.radians(p), math.radians(t), li.scanner), *fit["lean"])))
        way = [to[i] - li.origin[i] for i in range(3)]
        return _nearest(li, START, *_angles(li, START, way), (p, t))[0]
