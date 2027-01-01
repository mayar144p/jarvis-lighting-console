"""Three things the programmer asks of the desk.

    Spread          one value - a level, a colour, pan, zoom, any channel -
                    spread across the selected lights, dragged live.  Each
                    light keeps its own value as the middle; the spread is
                    how far the ends are apart (-1..1 of the travel: below
                    0 it runs the other way).
    Effect pictures the library's effects on eight pretend lights, one round
                    of each, worked out by the very code that runs them: the
                    picture on a tile can't show anything else.
    Where is it     what plays a saved palette, look, effect or group - so
    used?           nothing is changed or deleted without knowing.
"""
from __future__ import annotations

import colorsys
import functools

from app.effects import fxlib as fxlib_mod
from app.effects import motion as motion_mod
from app.engine.base import VDIM, _attr_role, _clamp, attr_domain
from app.engine.support import HTP_ROLES

SHAPES = ("line", "centre", "alternate", "random")
ORDERS = ("room", "picked")
LEVEL_WORDS = ("level", "intensity", "dimmer")
COLOUR_WORDS = ("colour", "color", "hue")


def places(shape: str, heads: list[int]) -> dict[int, float]:
    """How much of the spread each light takes: the ends of a line are half
    of it either way; from the centre the middle stays and the ends move."""
    n = len(heads)
    out = {}
    for i, h in enumerate(heads):
        t = i / (n - 1) if n > 1 else 0.5
        if shape == "centre":
            out[h] = abs(2 * t - 1)
        elif shape == "alternate":
            out[h] = 0.5 if i % 2 else -0.5
        elif shape == "random":
            out[h] = ((h * 2654435761) % 1000) / 999.0 - 0.5
        else:
            out[h] = t - 0.5
    return out


def _shifted(vals: dict[int, float], top: float) -> dict[int, float]:
    """The whole spread moved back inside 0..top, its form kept, before
    anything is cut off: spreading lights at full gives a fade down from it,
    not half of them stuck at full."""
    lo, hi = min(vals.values()), max(vals.values())
    if hi > top:
        vals = {h: v - (hi - top) for h, v in vals.items()}
    elif lo < 0:
        vals = {h: v - lo for h, v in vals.items()}
    return vals


# ------------------------------------------------------------ effect pictures
PREVIEW_LIGHTS = 8
PREVIEW_FRAMES = 32
_ROLES = ("dimmer", "red", "green", "blue", "pan", "tilt", "gobo_rot", "prism", "zoom", "strobe", "shutter")
# seconds of one round, as each starts (a random one: two seconds of it)
# (a wave across them, where the effect starts with all lights alike)
_ACROSS = {"rainbow": 360.0, "breathe": 180.0, "pulse": 0.0}
_ROUND = {"rainbow": 6.0, "colour_chase": 1.5, "alternate": 1.0, "fan": 1.0}


def _round_s(name: str) -> float:
    if name in motion_mod.KINDS:
        return 8.0
    if name in _ROUND:
        return _ROUND[name]
    p = fxlib_mod.defaults(name)

    def frame(t):
        return [tuple(sorted(fxlib_mod.apply(name, {}, _ROLES, None, t, i, PREVIEW_LIGHTS).items())) for i in range(PREVIEW_LIGHTS)]
    probe = [0.013 + 0.171 * k for k in range(12)]
    for t in (0.25, 0.5, 1.0, 1.0 / max(0.01, p["speed"]), 2.0, 4.0):
        if all(frame(x) == frame(x + t) for x in probe):
            return t
    return 2.0


@functools.lru_cache(maxsize=1)
def fx_pictures() -> dict:
    """{effect: {secs, lights: channel -> frames x lights}} - only the
    channels it moves: c a colour, l a level 0-100, x / y the aim -1..1
    (y up), z a beam setting 0-1."""
    out = {}
    for name, spec in fxlib_mod.FX.items():
        secs = _round_s(name)
        rows: dict[str, list] = {}
        for f in range(PREVIEW_FRAMES):
            t = f / PREVIEW_FRAMES * secs
            line: dict[str, list] = {}
            for i in range(PREVIEW_LIGHTS):
                if name == "range":
                    line.setdefault("x", []).append(round(motion_mod.range_u(t / secs, {}, i, PREVIEW_LIGHTS) * 2 - 1, 2))
                    continue
                if name in motion_mod.KINDS:
                    x, y = motion_mod.shape(name, t / secs, {}, i, PREVIEW_LIGHTS)
                    if x is not None:
                        line.setdefault("x", []).append(round(x, 2))
                    if y is not None:
                        line.setdefault("y", []).append(round(y, 2))
                    continue
                v = fxlib_mod.apply(name, {}, _ROLES, {"spread": _ACROSS[name]} if name in _ACROSS else None, t, i, PREVIEW_LIGHTS)
                if "red" in v or "green" in v or "blue" in v:
                    line.setdefault("c", []).append("#%02x%02x%02x" % tuple(int(v.get(r) or 0) for r in ("red", "green", "blue")))
                if "dimmer" in v:
                    line.setdefault("l", []).append(round(v["dimmer"] / 2.55))
                if spec["group"] == "beam":
                    if name in ("strobe_random", "shutter_flicker"):
                        line.setdefault("l", []).append(100 if v else 12)
                    else:
                        line.setdefault("z", []).append(round(next(iter(v.values()), 0) / 255, 2))
            for k, r in line.items():
                rows.setdefault(k, []).append(r)
        out[name] = {"secs": secs, "lights": rows}
    return out


class SpreadMixin:
    # ---------------------------------------------------------------- spread
    def _spread_order(self, rows: list[dict], order: str) -> list[int]:
        """The lights across the room as you see it (left to right, or up a
        tower, or away from you), or as they were picked."""
        nums = [h["head_no"] for h in rows]
        if order == "room":
            for axis in ("x", "z", "y"):
                at = {h["head_no"]: float(h.get(axis) or 0.0) for h in rows}
                if max(at.values()) - min(at.values()) > 0.3:
                    return sorted(nums, key=lambda n: (at[n], n))
        picked = {int(n): i for i, n in enumerate(self.selected)}
        return sorted(nums, key=lambda n: picked.get(n, n))

    def _spread_now(self, h: dict, what: str, role: str | None):
        """What the light has now of it, as the spread counts it."""
        if what == "level":
            for r in sorted(self._intensity_roles(h)) or [VDIM]:
                return float(_clamp(self._move_now(h, r), 0, 100))
        if what == "colour":
            have = set(h["map"])
            if have & {"red", "green", "blue"}:
                rgb = [self._move_now(h, r) if r in have else 0 for r in ("red", "green", "blue")]
            elif have & {"cyan", "magenta", "yellow"}:
                rgb = [255 - self._move_now(h, r) if r in have else 0 for r in ("cyan", "magenta", "yellow")]
            else:
                rgb = [0, 0, 0]
            hh, ss, vv = colorsys.rgb_to_hsv(*(min(255, c) / 255.0 for c in rgb))
            # white or dark has no hue to turn: start it at red, full colour
            return (hh, ss, vv) if ss > 0.08 and vv > 0.02 else (0.0, 1.0, 1.0)
        return float(self._move_now(h, role))

    def _spread_sets(self, h: dict, what: str, role: str | None, v) -> dict:
        if what == "level":
            return self._level_values(h, int(_clamp(round(v), 0, 100)))
        if what == "colour":
            rgb = colorsys.hsv_to_rgb(v[0] % 1.0, v[1], v[2])
            return self._colour_values(h, "#%02x%02x%02x" % tuple(round(c * 255) for c in rgb))
        dom = attr_domain(h, role)
        val = int(_clamp(round(v), 0, dom))
        return {role: 256 if dom > 255 and 0 < val < 256 else val}

    def _a_spread(self, attribute="level", amount=None, step=None, shape="line", order="room", **_):
        """Spread one value across the selected lights: `attribute` level,
        colour (the hue), pan, tilt, zoom... any channel.  `amount` -1..1 is
        how far apart the ends are, as a share of the whole travel (`step`:
        that much more); 0 puts each light back where it was.  `shape` line,
        centre, alternate or random; `order` room (left to right) or picked."""
        word = str(attribute or "level").strip().lower()
        what = "level" if word in LEVEL_WORDS else "colour" if word in COLOUR_WORDS else "role"
        role = None if what != "role" else _attr_role(word) or word
        if role in HTP_ROLES:
            what, role = "level", None
        shape = str(shape or "line").lower()
        order = str(order or "room").lower()
        if shape not in SHAPES:
            raise ValueError("shape is " + ", ".join(SHAPES))
        if order not in ORDERS:
            raise ValueError("order is room or picked")
        rows = [h for h in self._require_selection()
                if (role in h["map"] if role else self._spread_sets(
                    h, what, None, 50.0 if what == "level" else (0.0, 1.0, 1.0)))]
        if len(rows) < 2:
            raise ValueError("a spread needs two lights or more" + (f" with {role.replace('_', ' ')}" if role else ""))
        key = (what, role, tuple(sorted(h["head_no"] for h in rows)))
        held = self.__dict__.get("_spread_held") or {}
        # the same drag goes on from the values it started with, as long as
        # nothing else has touched them since
        same = held.get("key") == key and all(
            (self.programmer.get(n) or {}).get(r) == v for n, row in held["set"].items() for r, v in row.items())
        base = held["base"] if same else {h["head_no"]: self._spread_now(h, what, role) for h in rows}
        was = held["amount"] if same else 0.0
        amt = float(amount) if amount is not None else was + float(step or 0.0)
        amt = max(-1.0, min(1.0, amt))
        place = places(shape, self._spread_order(rows, order))
        if what == "colour":
            vals = {n: (base[n][0] + amt * place[n], base[n][1], base[n][2]) for n in base}
        else:
            tops = {h["head_no"]: 100.0 if what == "level" else float(attr_domain(h, role)) for h in rows}
            share = {n: base[n] / tops[n] + amt * place[n] for n in base}
            if role not in ("pan", "tilt"):       # (an aim is held at the end of the travel, not moved off its mark)
                share = _shifted(share, 1.0)
            vals = {n: max(0.0, min(1.0, v)) * tops[n] for n, v in share.items()}
        done = {}
        for h in rows:
            n = h["head_no"]
            sets = self._spread_sets(h, what, role, vals[n])
            for r, v in sets.items():
                self._set_programmer(n, r, v)
            done[n] = {r: self.programmer[n][r] for r in sets}
        self._spread_held = {"key": key, "base": base, "amount": amt, "set": done}
        name = what if what != "role" else role.replace("_", " ")
        return {"attribute": name, "amount": round(amt, 4), "shape": shape, "order": order, "heads": len(rows),
                "summary": f"{name}: spread {round(abs(amt) * 100)}% across {len(rows)} lights" if abs(amt) > 0.004
                else f"{name}: no spread"}

    # ------------------------------------------------------- effect pictures
    def _a_fx_pictures(self, **_):
        """One round of every library effect on eight lights, for its tile."""
        return {"pictures": fx_pictures(), "frames": PREVIEW_FRAMES}

    # ------------------------------------------------------ where is it used?
    SAVED_KINDS = ("colour", "position", "beam", "look", "effect", "steps", "shape", "group")

    def _uses_fx(self, kind: str, ident: str, item: dict) -> bool:
        """Does an effect of a cue or a button come from this saved one?"""
        name = str(item.get("name") or "")
        if kind == "effect":
            return item.get("move") == ident or name == f"move:{ident}"
        if kind == "steps":
            return item.get("steps") == ident or name == f"step:{ident}"
        return name == f"shape:{ident}" or (name == "shape" and (item.get("params") or {}).get("shape") == ident)

    def _a_where_used(self, kind=None, id=None, **_):
        """What plays a saved palette (kind colour / position / beam), look,
        effect, steps, shape or group: every cue, button, clip and step."""
        kind = str(kind or "").lower()
        if kind not in self.SAVED_KINDS:
            raise ValueError("kind is " + ", ".join(self.SAVED_KINDS))
        palette = kind in ("colour", "position", "beam")
        ident = int(id) if palette or kind in ("look", "group") else str(id)
        uses: list[dict] = []

        def target(t) -> bool:
            return kind == "group" and isinstance(t, dict) and str(t.get("group")) == str(ident)

        for pb in self.playbacks:
            for cue in pb.get("stack") or []:
                hit = palette and any(ref[0] == kind and ref[1] == ident
                                      for roles in (cue.get("refs") or {}).values() for ref in roles.values())
                if hit or kind in ("effect", "steps", "shape") and any(self._uses_fx(kind, ident, f) for f in cue.get("fx") or []):
                    uses.append({"what": "cue", "name": cue.get("name") or f"Cue {cue['n']}", "playback": pb["n"], "cue": cue["n"],
                                 "where": f"{pb.get('name') or 'cue list ' + str(pb['n'])}, cue {cue['n']}"})
        mine = set()
        for b in self.quick:
            ctl = b.get("control") or {}
            if (kind == "look" and b.get("kind") == "preset" and b.get("preset") == ident
                    or kind == "effect" and b.get("kind") == "move" and b.get("move") == ident
                    or kind in ("effect", "steps", "shape") and any(self._uses_fx(kind, ident, i) for i in b.get("fx_list") or [])
                    or target(b.get("target")) or target(ctl) or target(ctl.get("target"))):
                mine.add(b["id"])
                uses.append({"what": "button", "name": b.get("label") or "Button", "page": b["page"], "slot": b["slot"],
                             "where": f"buttons page {b['page']}, place {b['slot']}"})
        # (a button's clip is the button's use, not this one's)
        docs = [("the timeline", self.timeline)] + [(f"the song {s['name']}", s.get("timeline") or {}) for s in self._songs()]
        for where, doc in docs:
            n = 0
            for tr in doc.get("tracks") or []:
                for c in tr.get("clips") or []:
                    n += bool(kind == "effect" and c.get("move") == ident or kind == "steps" and c.get("step") == ident
                              or target(c.get("target")))
            if n:
                uses.append({"what": "timeline", "name": where[0].upper() + where[1:], "where": f"{n} clip{'s' if n != 1 else ''}"})
        if palette:
            for f in self._steps():
                n = sum(1 for st in f.get("steps") or [] if (st.get("palette") or {}).get("kind") == kind and (st.get("palette") or {}).get("n") == ident)
                if n:
                    uses.append({"what": "steps", "name": f["name"], "id": f["id"], "where": f"{n} of its steps"})
        words = {"cue": "cue", "button": "button", "timeline": "timeline", "steps": "step effect"}
        counts = [(sum(1 for u in uses if u["what"] == k), w) for k, w in words.items()]
        text = " and ".join(f"{n} {w}{'s' if n != 1 else ''}" for n, w in counts if n)
        return {"kind": kind, "id": ident, "uses": uses, "summary": text or "nothing uses it"}
