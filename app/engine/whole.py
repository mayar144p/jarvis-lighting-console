"""One change, everywhere in the show.

The show keeps what every light does in many places: the cues, the saved
looks and palettes, the buttons, the effects made of steps and the songs'
timelines.  What is here changes all of them in one go, as one undo step:

- `light_like`: a light does what another light does - now, or in the whole
  show (a new light joins a finished show; a colour goes from light to light).
- `swap_colour`: one colour becomes another, wherever it is used;
  `show_colours` says which colours the show has.
- `cues_edit` / `copy_cue`: several cues at once, a cue once more or in
  another list; `include_cue`: a part of a cue, on the lights now.

`whole_change` answers the screen's "what would this do?": how much it would
change and pictures of the cues before and after, from a copy of the desk.

Nothing here writes into a row, a list or a cue it found: each is replaced by
a changed copy, so an undo step taken before still holds what was.

Part of the Engine class (see app/engine/core.py): a mixin.
"""
from __future__ import annotations

import copy
import re
import time

from app.effects import colournames
from app.connect import merge
from app.effects import fxlib as fxlib_mod
from app.engine.base import VDIM, _copy_playbacks, attr_domain
from app.engine.support import COLOUR_ROLES, HTP_ROLES

PARTS = ("intensity", "colour", "position", "beam", "other", "fx")
PART_WORDS = {"intensity": "level", "colour": "colour", "position": "position", "beam": "beam", "other": "other channels", "fx": "effects"}
AIMS = ("spot", "same", "mirror")
SMOOTH = {"zoom", "focus", "iris", "frost"}      # from one end to the other on every light: a share of it fits any light
SAME_COLOUR = 26.0              # how near two colours are to count as one, of 442 (black to white)
PIC_CUES = 6                    # cues pictured before and after
HEX = re.compile(r"#[0-9a-fA-F]{6}\Z")


def _rgb(hexcol: str) -> tuple[int, int, int]:
    return int(hexcol[1:3], 16), int(hexcol[3:5], 16), int(hexcol[5:7], 16)


def _full(hexcol: str) -> tuple[float, ...]:
    """A colour at its brightest: a dimmed blue is the same blue."""
    rgb = _rgb(hexcol)
    top = max(rgb)
    return tuple(c * 255.0 / top for c in rgb) if top else (0.0, 0.0, 0.0)


def _near(a: str, b: str) -> bool:
    return sum((x - y) ** 2 for x, y in zip(_full(a), _full(b), strict=True)) ** 0.5 <= SAME_COLOUR


def _as_deep(new: str, old: str) -> str:
    """The new colour as deep as the old one was mixed."""
    k = max(_rgb(old)) / 255.0
    return "#%02x%02x%02x" % tuple(int(round(c * k)) for c in _full(new)) if k < 0.995 else new.lower()


def _word(hexcol: str) -> str:
    """A colour's plain name: pure red is red, not "deep red"."""
    name = colournames.colour_name("#%02x%02x%02x" % tuple(int(c) for c in _full(hexcol)))
    return name[5:].capitalize() if name.startswith("Deep ") else name


class WholeMixin:
    # ------------------------------------------------------------------
    # the places in a show
    # ------------------------------------------------------------------
    def _button_sets(self) -> list[tuple[dict, str]]:
        """Every set of buttons, the ones in use first: (where, key)."""
        sets = self._profiles().get("sets") or {}
        return [(self.__dict__, "quick")] + [(s, "quick") for s in sets.values() if isinstance(s, dict) and s.get("quick")]

    def _parts_of(self, parts) -> set[str]:
        if not parts:
            return set(PARTS)
        want = {str(p).lower() for p in (parts if isinstance(parts, (list, tuple, set)) else [parts])}
        want = {"intensity" if p == "level" else "fx" if p in ("effects", "effect") else p for p in want}
        if want - set(PARTS):
            raise ValueError(f"the parts are {', '.join(PARTS)}")
        return want

    def _part_row(self, row: dict, parts: set[str]) -> dict:
        """The values of a row that belong to these parts."""
        return {r: v for r, v in (row or {}).items() if ("intensity" if r == VDIM else self.attr_group(r)) in parts}

    # ------------------------------------------------------------------
    # what one light holds, on another light
    # ------------------------------------------------------------------
    def _row_like(self, src: dict, dst: dict, row: dict, aim: str = "spot") -> dict:
        """The values light `src` has in `row`, as light `dst` says the same
        thing: its own channels, its own way to make a colour, and pointing
        where `aim` says - at the same `spot`, the `same` way, or the
        `mirror` image of it."""
        same = src["map"] == dst["map"] and (src.get("manufacturer"), src.get("model"), src.get("mode")) == \
            (dst.get("manufacturer"), dst.get("model"), dst.get("mode"))
        have = set(dst["map"])
        cells = merge._repeated(dst["map"])
        out: dict = {}
        colour: dict = {}
        for role, v in (row or {}).items():
            base, _, cell = str(role).partition("@")
            if v is None or base in ("pan", "tilt"):
                continue
            if cell and int(cell) > cells.get(base, 0):
                continue
            if base in HTP_ROLES or role == VDIM:
                if same or role in have or (cell and base in have):
                    out[role] = v
                elif not cell:
                    out.update(self._level_values(dst, int(v)))
            elif self.attr_group(base) == "colour":
                colour[role] = v
            elif base in ("shutter", "strobe") and not same:
                if base in have and int(v) == self._open_value(src, base):
                    out[role] = self._open_value(dst, base)
            elif base in have and (same or base in SMOOTH or self.attr_group(base) in ("position", "other")):
                a, b = attr_domain(src, base), attr_domain(dst, base)
                out[role] = v if a == b else int(round(float(v) / a * b))
        if colour:
            out.update(colour if same else self._colour_like(src, dst, colour))
        out.update(self._aim_like(src, dst, row, aim, same))
        return out

    def _colour_like(self, src: dict, dst: dict, colour: dict) -> dict:
        have = set(dst["map"])
        plain = {r: v for r, v in colour.items() if "@" not in r} or \
            {r.split("@")[0]: v for r, v in colour.items() if r.endswith("@1")}
        way = self._colour_way(dst["map"])
        whites = [r for r in ("white", "amber", "uv", "lime") if plain.get(r)]
        if way and way & set(plain) and "wheel" not in way and not [r for r in whites if r not in have]:
            # the same way to mix: as it is, its own whites out
            cells = merge._repeated(dst["map"])
            out = {r: v for r, v in {**plain, **colour}.items()
                   if r.partition("@")[0] in have and int(r.partition("@")[2] or 1) <= cells.get(r.partition("@")[0], 1)}
            for r in ("white", "amber", "uv", "lime"):
                if r in have and r not in out and not any(k.startswith(r + "@") for k in out):
                    out[r] = 0
            idle = self._macro_idle(dst)
            if idle is not None and "wheel" not in plain:
                out["wheel"] = idle
            return out
        return self._colour_values(dst, self._hex_for(src, plain)) if plain else {}

    def _aim_like(self, src: dict, dst: dict, row: dict, aim: str, same: bool) -> dict:
        """Pan and tilt for `dst`, from what `src` has in `row`."""
        out = {}
        moves = {r: v for r, v in (row or {}).items() if r.partition("@")[0] in ("pan", "tilt") and v is not None}
        cells = merge._repeated(dst["map"])
        for r, v in moves.items():
            base, _, cell = r.partition("@")
            if base in dst["map"] and (not cell or int(cell) <= cells.get(base, 0)):
                a, b = attr_domain(src, base), attr_domain(dst, base)
                out[r] = v if a == b else int(round(float(v) / a * b))
        if not {"pan", "tilt"} <= set(moves) or not {"pan", "tilt"} <= set(dst["map"]) or not {"pan", "tilt"} <= set(src["map"]):
            return out
        deg = self._head_deg(src, moves)
        if aim != "same":
            hit = self._beam_hit(src, *deg)
            if hit is not None and max(abs(hit[0] - src["x"]), abs(hit[1] - src["z"])) < 200:
                x, z = hit
                if aim == "mirror":
                    # as in a mirror that stands half way between the two lights
                    x = float(src["x"]) + float(dst["x"]) - x
                s = self._aim_solve(dst, x, 0.0, z, near=deg if aim == "spot" else (-deg[0], deg[1]), closest=True)
                if s is not None:
                    return {**out, **self._deg_row(dst, s[2], s[3])}
            if aim == "mirror":                        # it never lands on the floor: its angles, turned round
                deg = (-deg[0], deg[1])
        if aim == "mirror" or (not same and self._aim_span(src) != self._aim_span(dst)):
            out.update(self._deg_row(dst, *deg))
        return out

    def _deg_row(self, h: dict, pan: float, tilt: float) -> dict:
        pmin, pmax, tmin, tmax = self._aim_span(h)
        frac = lambda v, lo, hi: max(0.0, min(1.0, (v - lo) / ((hi - lo) or 1)))  # noqa: E731
        return {"pan": int(round(frac(pan, pmin, pmax) * attr_domain(h, "pan"))),
                "tilt": int(round(frac(tilt, tmin, tmax) * attr_domain(h, "tilt")))}

    def _row_now(self, n: int) -> dict:
        """What a light is told now: the cues that are up, the programmer on top."""
        row: dict = {}
        for level, vals in reversed(self._active_playbacks(time.monotonic())):
            for role, v in ((vals or {}).get(n) or {}).items():
                base = str(role).split("@")[0]
                row[role] = max(int(row.get(role) or 0), int(round(v * level / 100))) if base in HTP_ROLES or role == VDIM else v
        row.update(self.programmer.get(n) or {})
        return row

    # ------------------------------------------------------------------
    # a light does what another does
    # ------------------------------------------------------------------
    def _a_light_like(self, heads=None, like=None, parts=None, where="now", aim="spot", **_):
        """`heads` (or the selection) do what light `like` does: `where`
        "now" (its values and effects, in the programmer) or "show" (in every
        cue, look, palette, button, effect and group it is in).  `parts`: only
        its level, colour, position, beam or effects.  `like` can be as many
        lights as `heads`: the first does as the first, and so on.  `aim`: a
        moving light points at the same "spot", the "same" way, or as its
        "mirror" image."""
        aim, where = str(aim or "spot"), str(where or "now")
        if aim not in AIMS:
            raise ValueError(f"aim is {', '.join(AIMS)}")
        if where not in ("now", "show"):
            raise ValueError("where is now or show")
        want = self._parts_of(parts)
        rows = self._cmd_rows(heads)
        likes = [self._head(int(x)) for x in (like if isinstance(like, (list, tuple)) else [like]) if x not in (None, "")]
        if not likes:
            raise ValueError("say which light to do as")
        pairs = [(likes[i % len(likes)], h) for i, h in enumerate(rows)]
        pairs = [(s, d) for s, d in pairs if s["head_no"] != d["head_no"]]
        if not pairs:
            raise ValueError("a light already does what it does itself: pick another one")
        pairs = [(s, d) for s, d in pairs if self._head_class(d) == self._head_class(s)] or pairs
        done = self._like_now(pairs, want, aim) if where == "now" else self._like_show(pairs, want, aim, parts is None or want == set(PARTS))
        who = f"light {pairs[0][1]['head_no']}" if len(pairs) == 1 else f"{len(pairs)} lights"
        as_who = f"light {likes[0]['head_no']}" if len({s["head_no"] for s, _d in pairs}) == 1 else f"lights {min(s['head_no'] for s, _d in pairs)}-{max(s['head_no'] for s, _d in pairs)}"
        what = "" if want == set(PARTS) else " (" + ", ".join(PART_WORDS[p] for p in PARTS if p in want) + ")"
        return {"heads": [d["head_no"] for _s, d in pairs], "like": [s["head_no"] for s, _d in pairs], "where": where, "changed": done,
                "summary": f"{who} as {as_who}{what}" + (": " + self._places_text(done) if where == "show" else "")}

    @staticmethod
    def _places_text(done: dict) -> str:
        words = (("cues", "cue"), ("looks", "look"), ("palettes", "saved palette"), ("buttons", "button"), ("steps", "step effect"),
                 ("songs", "timeline"), ("groups", "group"))
        bits = [f"{done[k]} {w}{'' if done[k] == 1 else 's'}" for k, w in words if done.get(k)]
        return "nothing in the show uses it yet" if not bits else bits[0] if len(bits) == 1 else ", ".join(bits[:-1]) + " and " + bits[-1]

    def _like_now(self, pairs, want, aim) -> dict:
        took = 0
        rows = [(d, self._part_row(self._row_like(s, d, self._part_row(self._row_now(s["head_no"]), want), aim), want)) for s, d in pairs]
        for d, row in rows:
            if row:
                self.programmer[d["head_no"]] = {**(self.programmer.get(d["head_no"]) or {}), **row}
                took += 1
        n = 0
        if "fx" in want:
            ends = {}
            for s, d in pairs:
                ends.setdefault(s["head_no"], []).append(d["head_no"])
            new = []
            for f in self.fx:
                mine = f.get("heads") or []
                join = [x for s in mine for x in ends.get(s, []) if x not in mine]
                if join and not f.get("live"):
                    f = {**f, "heads": self._joined(mine, ends)}
                    n += 1
                new.append(f)
            self.fx = new
        if not took and not n:
            raise ValueError("that light has nothing on of its own now: give it a colour, a level or an aim first")
        return {"lights": took, "effects": n}

    @staticmethod
    def _joined(heads, ends: dict) -> list[int]:
        """The lights with the new ones beside those they do as."""
        out: list[int] = []
        have = {int(h) for h in heads}
        for h in heads:
            out.append(int(h))
            for x in ends.get(int(h), []):
                if x not in have:
                    have.add(x)
                    out.append(x)
        return out

    def _like_show(self, pairs, want, aim, whole: bool) -> dict:
        ends: dict[int, list[int]] = {}
        for s, d in pairs:
            ends.setdefault(s["head_no"], []).append(d["head_no"])
        done = dict.fromkeys(("cues", "looks", "palettes", "buttons", "steps", "songs", "groups"), 0)

        def rows_of(values: dict, key=int) -> dict | None:
            """A table of rows by light, with the new lights' rows in it.
            Where the light they do as has nothing, theirs stay as they were."""
            out = None
            for s, d in pairs:
                row = self._part_row(values.get(key(s["head_no"])) or {}, want)
                if not row:
                    continue
                old = values.get(key(d["head_no"])) or {}
                keep = {r: v for r, v in old.items() if r not in self._part_row(old, want)}
                new = {**keep, **self._row_like(s, d, row, aim)}
                if new != old:
                    out = dict(values) if out is None else out
                    out[key(d["head_no"])] = new
            return out

        def lists(holder: dict, *names) -> dict | None:
            """A target or an effect with the lights it names, joined."""
            new = None
            for k in names:
                if isinstance(holder.get(k), list) and set(ends) & {int(h) for h in holder[k]}:
                    got = self._joined(holder[k], ends)
                    if got != holder[k]:
                        new = {**(new or holder), k: got}
            return new

        # the palettes first: a cue that follows one takes the light's row from it
        for kind, group in (("colour", "colour"), ("position", "position"), ("beam", "beam")):
            for i, p in enumerate(self.palettes.get(kind) or []):
                if group in want and p.get("per") and (got := rows_of(p["per"], str)) is not None:
                    self.palettes[kind][i] = {**p, "per": got}
                    done["palettes"] += 1
        for i, p in enumerate(self.presets):
            on = [s for s, _d in pairs if s["head_no"] in (p.get("head_list") or [])]
            if not on:
                continue
            each, base = dict(p.get("each") or {}), p.get("values") or {}
            for s, d in pairs:
                if s not in on:
                    continue
                full = {**base, **(each.get(str(s["head_no"])) or {})}
                row = self._row_like(s, d, self._part_row({r: v for r, v in full.items() if v is not None}, want), aim)
                old = {**base, **(each.get(str(d["head_no"])) or {})} if d["head_no"] in (p.get("head_list") or []) else {}
                row = {**{r: v for r, v in old.items() if v is not None and r not in self._part_row(old, want)}, **row}
                own = {r: row.get(r) for r in {*base, *row} if row.get(r) != base.get(r) and r.split("@", 1)[0] in d["map"]}
                each.pop(str(d["head_no"]), None)
                if own:
                    each[str(d["head_no"])] = own
            nums = self._joined(p["head_list"], ends)
            new = {**p, "head_list": sorted(nums), "heads": len(nums)}
            new.pop("each", None)
            if each:
                new["each"] = each
            if new != p:
                self.presets[i] = new
                done["looks"] += 1
        for pb in self.playbacks:
            for i, cue in enumerate(pb.get("stack") or []):
                new = dict(cue)
                got = rows_of(cue.get("values") or {})
                if got is not None:
                    new["values"] = got
                    refs = {h: dict(r) for h, r in (cue.get("refs") or {}).items()}
                    for s, d in pairs:
                        # (a value from a palette still follows it)
                        old = {r: v for r, v in (refs.pop(str(d["head_no"]), None) or {}).items() if r not in self._part_row({r: 1}, want)}
                        for kind, n in sorted({(ref[0], ref[1]) for r, ref in (refs.get(str(s["head_no"])) or {}).items() if self._part_row({r: 1}, want)}):
                            pal = next((p for p in self.palettes.get(kind) or [] if p["n"] == n), None)
                            row = self._palette_row(pal, d) if pal else {}
                            if row:
                                got[d["head_no"]] = {**(got.get(d["head_no"]) or {}), **row}
                                old.update({r: [kind, n] for r in row})
                        if old:
                            refs[str(d["head_no"])] = old
                    new.pop("refs", None)
                    if refs:
                        new["refs"] = refs
                if "fx" in want and cue.get("fx"):
                    new["fx"] = [lists(f, "heads") or f for f in cue["fx"]]
                if new != cue:
                    pb["stack"][i] = new
                    done["cues"] += 1
        for holder, key in self._button_sets():
            for i, b in enumerate(holder[key]):
                new = dict(b)
                if whole:
                    for k in ("target", "control"):
                        if isinstance(b.get(k), dict) and (got := lists(b[k], "heads")):
                            new[k] = got
                    if (b.get("control") or {}).get("target") and (got := lists(b["control"]["target"], "heads")):
                        new["control"] = {**new["control"], "target": got}
                    if b.get("steps"):
                        new["steps"] = [{**st, "args": lists(st.get("args") or {}, "heads") or st.get("args") or {}} for st in b["steps"]]
                if b.get("values") and (got := rows_of(b["values"], str)) is not None:
                    new["values"] = got
                if new != b:
                    holder[key][i] = new
                    done["buttons"] += 1
        steps = self._steps()
        for i, f in enumerate(steps):
            got = [{**st, "values": r} if st.get("values") and (r := rows_of(st["values"], str)) is not None else st for st in f.get("steps") or []]
            if got != f.get("steps"):
                steps[i] = {**f, "steps": got}
                done["steps"] += 1
        if whole:
            for doc in [self.timeline] + [s.get("timeline") or {} for s in self._songs()]:
                hit = 0
                for tr in doc.get("tracks") or []:
                    for i, c in enumerate(tr.get("clips") or []):
                        if isinstance(c.get("target"), dict) and (got := lists(c["target"], "heads")):
                            tr["clips"][i] = {**c, "target": got}
                            hit = 1
                done["songs"] += hit
            for i, g in enumerate(self.groups):
                if (got := lists(g, "heads")):
                    self.groups[i] = got
                    done["groups"] += 1
        # what is playing now takes them in too
        self._resync_cue_fx()
        return done

    # ------------------------------------------------------------------
    # one colour becomes another
    # ------------------------------------------------------------------
    def _row_hexes(self, head: dict | None, row: dict) -> dict[str, str]:
        """{"" or "@k": colour} for the colours a row mixes."""
        cells: dict[str, dict] = {}
        for r, v in (row or {}).items():
            base, at, cell = str(r).partition("@")
            if v is not None and (base in COLOUR_ROLES or base == "wheel"):
                cells.setdefault(at + cell, {})[base] = v
        out = {}
        for cell, vals in cells.items():
            # (a row that names no way to mix a colour - only a white - is a white)
            h = head or {"head_no": 0, "map": sorted(vals)}
            if not (self._colour_way(vals) or vals.get("white")):
                continue
            if head and self._colour_way(head["map"]) == self._MIXES[0] and not {"red", "green", "blue"} & set(vals):
                continue
            hexc = self._hex_for(h, vals)
            if hexc and max(_rgb(hexc)) > 12:
                out[cell] = hexc.lower()
        return out

    def _recolour_row(self, head: dict | None, row: dict, old: list[str], new: str) -> dict | None:
        """The row with these colours turned into the new one (None: it has none)."""
        out = None
        for cell, hexc in self._row_hexes(head, row).items():
            if not any(_near(hexc, o) for o in old):
                continue
            h = head or {"head_no": 0, "map": sorted({r.partition("@")[0] for r in row})}
            got = self._colour_values(h, _as_deep(new, hexc))
            out = dict(row) if out is None else out
            out.update({r + cell: v for r, v in got.items() if not cell or r + cell in row})
        return out if out != row else None

    def _recolour_any(self, x, old: list[str], new: str):
        """The same for the colours written in an effect's settings."""
        if isinstance(x, str):
            return _as_deep(new, x) if HEX.match(x) and max(_rgb(x)) > 12 and any(_near(x, o) for o in old) else x
        if isinstance(x, dict):
            return {k: self._recolour_any(v, old, new) for k, v in x.items()}
        return [self._recolour_any(v, old, new) for v in x] if isinstance(x, list) else x

    def _hexes_in(self, x) -> list[str]:
        if isinstance(x, str):
            return [x.lower()] if HEX.match(x) and max(_rgb(x)) > 12 else []
        return [h for v in (x.values() if isinstance(x, dict) else x if isinstance(x, list) else ()) for h in self._hexes_in(v)]

    @staticmethod
    def _renamed(name, old: list[str], new: str):
        """A thing called only by its colour ("Blue") is called by the new one."""
        low = str(name or "").strip().lower()
        its = colournames._NAMED.get(low) or colournames._COLOR_HEX.get(low)
        if not its or low not in {_word(o).lower() for o in old} | {colournames._name_of(o) for o in old}:
            return name
        return _word(new)

    def _a_swap_colour(self, old=None, new=None, playback=None, cues=None, **_):
        """A colour (or several shades: `old` is one or more #rrggbb) becomes
        `new` in the whole show - cues, looks, saved colours, buttons and
        effects - or only in these `cues` of one cue list."""
        olds = [h for h in (colournames._to_hex(x) or "" for x in (old if isinstance(old, (list, tuple)) else [old])) if h]
        to = colournames._to_hex(new)
        if not olds or not to:
            raise ValueError("say the colour to change and the new one, as #rrggbb")
        some = {int(c) for c in cues} if cues else None
        heads = {h["head_no"]: h for h in self.patch}
        done = dict.fromkeys(("cues", "looks", "palettes", "buttons", "steps"), 0)

        def table(values: dict) -> dict | None:
            got = {n: r for n, row in (values or {}).items()
                   if isinstance(row, dict) and (r := self._recolour_row(heads.get(int(n)), row, olds, to)) is not None}
            return {**values, **got} if got else None

        for pb in self.playbacks:
            if some is not None and pb["n"] != int(playback or 1):
                continue
            for i, cue in enumerate(pb.get("stack") or []):
                if some is not None and cue["n"] not in some:
                    continue
                new_cue = dict(cue)
                got = table(cue.get("values") or {})
                if got:
                    new_cue["values"] = got
                    if some is not None and cue.get("refs"):
                        # only here: these cues no longer follow the saved colour
                        refs = {h: {r: v for r, v in rr.items() if got.get(int(h), {}).get(r) == (cue["values"].get(int(h)) or {}).get(r)}
                                for h, rr in cue["refs"].items()}
                        new_cue["refs"] = {h: rr for h, rr in refs.items() if rr}
                if cue.get("fx"):
                    new_cue["fx"] = [{**f, "params": self._recolour_any(f.get("params") or {}, olds, to)} for f in cue["fx"]]
                    if new_cue["fx"] == cue["fx"]:
                        new_cue["fx"] = cue["fx"]
                if new_cue != cue:
                    new_cue["name"] = self._renamed(cue.get("name"), olds, to)
                    pb["stack"][i] = new_cue
                    done["cues"] += 1
        if some is None:
            self._swap_saved(olds, to, table, done)
        if not any(done.values()):
            raise ValueError("nothing in the show has that colour")
        self._resync_cue_fx()
        a = " and ".join(sorted({_word(o) for o in olds}))
        return {"changed": done, "old": olds, "new": to, "summary": f"{a} is now {_word(to).lower()}: " + self._places_text(done)}

    def _swap_saved(self, olds: list[str], to: str, table, done: dict) -> None:
        """The saved colours, the looks, the buttons and the steps."""
        for i, p in enumerate(self.palettes.get("colour") or []):
            new = dict(p)
            head = None
            hexc = str(p.get("hex") or "")
            if (row := self._recolour_row(head, p.get("values") or {}, olds, to)) is not None:
                new["values"] = row
            if (per := table(p.get("per") or {})) is not None:
                new["per"] = per
            if HEX.match(hexc) and any(_near(hexc, o) for o in olds):
                new["hex"] = _as_deep(to, hexc)
            if new != p:
                new["name"] = self._renamed(p.get("name"), olds, to)
                self.palettes["colour"][i] = new
                done["palettes"] += 1
        for i, p in enumerate(self.presets):
            head = next((h for h in self.patch if h["head_no"] in (p.get("head_list") or [])), None)
            new = dict(p)
            base = p.get("values") or {}
            # each light's whole colour, not only what differs from the others
            each = {}
            for n, own in (p.get("each") or {}).items():
                full = {r: v for r, v in {**base, **own}.items() if v is not None}
                each[n] = (own, self._recolour_row(next((h for h in self.patch if h["head_no"] == int(n)), None), full, olds, to) or full)
            row = self._recolour_row(head, base, olds, to)
            if row is not None:
                new["values"] = base = row
            if each:
                rows = {n: {r: full.get(r) for r in {*base, *full} if full.get(r) != base.get(r) and (r in own or full.get(r) is not None)}
                        for n, (own, full) in each.items()}
                new["each"] = {n: r for n, r in rows.items() if r}
                if not new["each"]:
                    new.pop("each")
            if p.get("fx"):
                new["fx"] = [{**f, "params": self._recolour_any(f.get("params") or {}, olds, to)} for f in p["fx"]]
            new["hexes"] = self._recolour_any(p.get("hexes") or [], olds, to)
            if new != p:
                new["name"] = self._renamed(p.get("name"), olds, to)
                self.presets[i] = new
                done["looks"] += 1
        for holder, key in self._button_sets():
            for i, b in enumerate(holder[key]):
                new = {**b, **{k: self._recolour_any(b[k], olds, to) for k in ("colour", "params", "fx_list", "steps") if b.get(k)}}
                if b.get("values") and (got := table(b["values"])) is not None:
                    new["values"] = got
                if b.get("attrs") and (row := self._recolour_row(None, b["attrs"], olds, to)) is not None:
                    new["attrs"] = row
                if new != b:
                    new["label"] = self._renamed(b.get("label"), olds, to)
                    holder[key][i] = new
                    done["buttons"] += 1
        steps = self._steps()
        for i, f in enumerate(steps):
            got = [{**st, "values": r} if st.get("values") and (r := table(st["values"])) is not None else st for st in f.get("steps") or []]
            if got != f.get("steps"):
                steps[i] = {**f, "steps": got}
                done["steps"] += 1

    def show_colours(self, playback=None, cues=None) -> list[dict]:
        """The colours in the show (or in some cues), the most used first:
        each with its name and how many cues, looks and buttons have it."""
        heads = {h["head_no"]: h for h in self.patch}
        found: list[dict] = []

        def add(where: str, ident, hexes) -> None:
            for hexc in hexes:
                row = next((f for f in found if _near(f["hex"], hexc)), None)
                if row is None:
                    row = {"hex": "#%02x%02x%02x" % tuple(int(round(c)) for c in _full(hexc)), "in": {}}
                    found.append(row)
                row["in"].setdefault(where, set()).add(ident)

        def rows(values: dict) -> list[str]:
            return [h for n, row in (values or {}).items() if isinstance(row, dict)
                    for h in self._row_hexes(heads.get(int(n)), {k: v for k, v in row.items() if v is not None}).values()]

        some = {int(c) for c in cues} if cues else None
        for pb in self.playbacks:
            if some is None or pb["n"] == int(playback or 1):
                for cue in pb.get("stack") or []:
                    if some is None or cue["n"] in some:
                        add("cues", (pb["n"], cue["n"]), dict.fromkeys(rows(cue.get("values")) + self._hexes_in([f.get("params") for f in cue.get("fx") or []])))
        if some is None:
            for p in self.presets:
                add("looks", p["n"], dict.fromkeys([h.lower() for h in p.get("hexes") or []] + self._hexes_in([f.get("params") for f in p.get("fx") or []])))
            for k, (holder, key) in enumerate(self._button_sets()):
                for b in holder[key]:
                    lit = [b.get("colour")] if b.get("colour") and b["kind"] in ("colour", "custom", "flash", "strobe") else []
                    add("buttons", (k, b["id"]), dict.fromkeys(rows(b.get("values")) + self._hexes_in([lit, b.get("params"), b.get("fx_list")])))
            for f in self._steps():
                add("steps", f["id"], dict.fromkeys(h for st in f.get("steps") or [] for h in rows(st.get("values"))))
            for p in self.palettes.get("colour") or []:
                if HEX.match(str(p.get("hex") or "")):
                    add("palettes", p["n"], [p["hex"].lower()])
        out = [{"hex": f["hex"], "name": _word(f["hex"]), "in": {k: len(v) for k, v in f["in"].items()}} for f in found]
        return sorted(out, key=lambda f: (-f["in"].get("cues", 0), -sum(f["in"].values())))

    # ------------------------------------------------------------------
    # several cues, a cue once more, part of a cue
    # ------------------------------------------------------------------
    def _some_cues(self, pb: dict, cues) -> list[int]:
        nums = sorted({int(c) for c in (cues if isinstance(cues, (list, tuple, set)) else [cues]) if c not in (None, "")})
        if not nums:
            raise ValueError("say which cues")
        if nums[0] < 1 or nums[-1] > len(pb["stack"]):
            raise ValueError(f"cue must be 1..{len(pb['stack'])}")
        return nums

    @staticmethod
    def _cues_text(nums: list[int]) -> str:
        if len(nums) == 1:
            return f"cue {nums[0]}"
        return f"cues {nums[0]}-{nums[-1]}" if nums == list(range(nums[0], nums[-1] + 1)) else "cues " + ", ".join(str(n) for n in nums)

    def _a_cues_edit(self, playback=None, cues=None, do="times", heads=None, parts=None, keep=True, **times):
        """The same change to several cues: `do` "times" (fade, hold, follow,
        delay, fan, times - as for one cue), "add" (what the programmer holds
        goes into each), "take" (`parts` of `heads`, or of every light, out of
        each) or "delete"."""
        pb = self._playback(playback if playback is not None else 1)
        nums = self._some_cues(pb, cues)
        do = str(do or "times").lower()
        said = self._cues_text(nums)
        if do == "times":
            give = {k: times[k] for k in ("fade", "hold", "follow", "delay", "fan", "fan_dir", "times") if k in times and (times[k] is not None or k == "follow")}
            if not give:
                raise ValueError("give a fade, a hold, a delay or a follow")
            if times.get("follow") and not pb["follow"].get("on"):
                # the list has to play by itself for that; the others go on waiting for GO
                for c in pb["stack"]:
                    if c["n"] not in nums:
                        c["follow_s"] = 0.0
                pb["follow"]["on"] = True
                self._sync_follow_thread()
            for n in nums:
                r = self._a_edit_cue(playback=pb["n"], cue=n, **give)
            what = r["summary"].split(": ", 1)[1]
            return {"playback": pb["n"], "cues": nums, "summary": f"{said}: {what}"}
        if do == "add":
            prog = {h: dict(r) for h, r in self.programmer.items()}
            refs, fx = copy.deepcopy(self.__dict__.get("prog_refs") or {}), list(self.fx)
            for n in nums:
                self.fx = list(fx)
                self._a_record_cue(playback=pb["n"], cue=n, mode="merge", keep=True)
            if not keep:
                self.programmer.clear()
            else:
                self.programmer, self.fx = prog, fx
                self.__dict__["prog_refs"] = refs
            return {"playback": pb["n"], "cues": nums, "summary": f"added to {said}"}
        if do == "take":
            want = self._parts_of(parts)
            only = {int(h) for h in heads} if heads else None
            changed = 0
            for n in nums:
                cue = pb["stack"][n - 1]
                values, refs = {}, {}
                for h, row in (cue.get("values") or {}).items():
                    gone = self._part_row(row, want) if only is None or int(h) in only else {}
                    left = {r: v for r, v in row.items() if r not in gone}
                    if left:
                        values[h] = left
                        if rr := {r: v for r, v in ((cue.get("refs") or {}).get(str(h)) or {}).items() if r in left}:
                            refs[str(h)] = rr
                new = {k: v for k, v in cue.items() if k != "refs"}
                new["values"] = values
                if refs:
                    new["refs"] = refs
                if "fx" in want and cue.get("fx"):
                    fx = [{**f, "heads": [h for h in f.get("heads") or [] if only is not None and h not in only]} for f in cue["fx"]]
                    new["fx"] = [f for f in fx if f["heads"]]
                    if not new["fx"]:
                        new.pop("fx")
                if new != cue:
                    pb["stack"][n - 1] = new
                    changed += 1
            what = "everything" if want == set(PARTS) else ", ".join(PART_WORDS[p] for p in PARTS if p in want)
            if not changed:
                raise ValueError(f"no {what} in {said}" + (" for those lights" if only else ""))
            self._resync_cue_fx()
            return {"playback": pb["n"], "cues": nums, "changed": changed,
                    "summary": f"took {what} out of {changed} cue{'' if changed == 1 else 's'}" + (f" for {len(only)} light{'' if len(only) == 1 else 's'}" if only else "")}
        if do == "delete":
            for n in reversed(nums):
                self._a_delete_cue(playback=pb["n"], cue=n)
            return {"playback": pb["n"], "cues": nums, "summary": f"deleted {said} from cue list {pb['n']}"}
        raise ValueError("do is times, add, take or delete")

    def _a_copy_cue(self, playback=None, cue=None, cues=None, to=None, at=None, **_):
        """A cue (or several) once more: right after itself, at place `at`,
        or in another cue list (`to`)."""
        pb = self._playback(playback if playback is not None else 1)
        nums = self._some_cues(pb, cues if cues else cue)
        dst = self._playback(to) if to not in (None, "") else pb
        same = dst is pb
        pos = int(at) if at not in (None, "") else (nums[-1] + 1 if same else len(dst["stack"]) + 1)
        pos = max(1, min(pos, len(dst["stack"]) + 1))
        new = []
        for i, n in enumerate(nums):
            c = copy.deepcopy(pb["stack"][n - 1])
            if pb.get("tracking") and i == 0 and not (same and pos == n + 1):
                # it carried on from the cues before it: here it says it all itself
                c["values"] = {h: dict(r) for h, r in self._tracked(pb, n - 1).items()}
            if same and not re.match(r"cue \d+$", str(c.get("name") or "").strip().lower()):
                c["name"] = self._next_name(c["name"], {x.get("name") for x in dst["stack"]} | {x.get("name") for x in new})
            new.append(c)
        dst["stack"][pos - 1:pos - 1] = new
        self._renumber(dst["stack"])
        if dst["index"] >= pos - 1:
            dst["index"] += len(new)
        where = f"at {pos}" if same else f"in {dst.get('name') or 'cue list ' + str(dst['n'])}, at {pos}"
        return {"playback": dst["n"], "cue": pos, "cues": len(dst["stack"]), "copied": nums, "summary": f"copied {self._cues_text(nums)}: {where}"}

    def _a_cues_from_looks(self, looks=None, playback=None, fade=2, **_):
        """Looks as cues, one each and in the order given (all of them when
        none are named), after the last cue of a list: cue list `playback`,
        else the first empty one."""
        want = [self._by_number_or_name(self.presets, n) for n in looks] if isinstance(looks, (list, tuple)) else list(self.presets)
        if not want or None in want:
            raise ValueError("pick the looks to make cues of")
        pb = self._playback(playback) if playback not in (None, "") else next((p for p in self.playbacks if not p["stack"]), None)
        if pb is None:
            raise ValueError("every cue list has cues in it: say which one they go after")
        new = []
        for look in want:                            # (all of them work before one is added)
            s = self._stand_in(bare=True)
            s._a_include_preset(n=look["n"])
            one = s.playbacks[0]
            one["stack"] = []
            s._a_record_cue(playback=one["n"], name=look["name"], fade=max(0.0, float(fade or 0)))
            new.append(copy.deepcopy(one["stack"][0]))
        first = len(pb["stack"]) + 1
        pb["stack"].extend(new)
        self._renumber(pb["stack"])
        return {"playback": pb["n"], "cue": first, "cues": len(pb["stack"]), "made": len(new),
                "summary": f"{len(new)} cue{'' if len(new) == 1 else 's'} made in {pb.get('name') or 'cue list ' + str(pb['n'])}"}

    @staticmethod
    def _next_name(name: str, taken: set) -> str:
        """"Chorus" once more is "Chorus 2", then "Chorus 3"."""
        m = re.match(r"(.*?)\s+(\d{1,3})$", str(name))
        base, k = (m.group(1), int(m.group(2))) if m else (str(name), 1)
        while f"{base} {k + 1}" in taken:
            k += 1
        return f"{base} {k + 1}"

    def _a_include_cue(self, playback=None, cue=None, parts=None, **_):
        """What a cue holds, in the programmer: all of it or only some
        `parts`, on the selected lights (or on every light in it)."""
        pb = self._playback(playback if playback is not None else 1)
        n = self._some_cues(pb, cue)[0]
        want = self._parts_of(parts)
        it = pb["stack"][n - 1]
        refs = self.__dict__.setdefault("prog_refs", {})
        only = set(self.selected) or None
        took = set()
        for h, row in self._tracked(pb, n - 1).items():
            h = int(h)
            part = self._part_row(row, want)
            if not part or only is not None and h not in only or not any(x["head_no"] == h for x in self.patch):
                continue
            self.programmer[h] = {**(self.programmer.get(h) or {}), **part}
            for r in part:
                if ref := ((it.get("refs") or {}).get(str(h)) or {}).get(r):
                    refs.setdefault(h, {})[r] = list(ref)
                else:
                    (refs.get(h) or {}).pop(r, None)
            took.add(h)
        fx = 0
        if "fx" in want:
            for f in it.get("fx") or []:
                on = [h for h in f.get("heads") or [] if only is None or h in only]
                if not on or f.get("pix") or f.get("steps") or f.get("name") not in fxlib_mod.FX:
                    continue
                self._a_run_fx_named(f["name"], dict(f.get("params") or {}), None, on, None)
                took |= set(on)
                fx += 1
        what = "all" if want == set(PARTS) else ", ".join(PART_WORDS[p] for p in PARTS if p in want)
        if not took:
            raise ValueError(f"cue {n} has no {what} for " + ("the selected lights" if only else "any light") if what != "all" else f"cue {n} has nothing for the selected lights")
        return {"playback": pb["n"], "cue": n, "heads": sorted(took), "fx": fx,
                "summary": f"{what} of cue {n} on {len(took)} light{'' if len(took) == 1 else 's'}"}

    # ------------------------------------------------------------------
    # what would it do?
    # ------------------------------------------------------------------
    WHOLE = {"light_like": _a_light_like, "swap_colour": _a_swap_colour, "cues_edit": _a_cues_edit}

    def whole_change(self, ask: dict) -> dict:
        """What one of these changes would do, tried on a copy of the desk:
        its summary, how much it changes, and a few of the cues before and
        after (`pics`: small pictures).  `why`: it can't be done."""
        name = str(ask.get("action") or "")
        if name not in self.WHOLE:
            raise ValueError("nothing to try")
        s = self._stand_in()
        with self.lock:
            s.playbacks = _copy_playbacks(self.playbacks)
            for k in ("presets", "palettes", "quick", "groups", "timeline", "songs", "step_fx", "quick_profiles"):
                if k in self.__dict__:
                    s.__dict__[k] = copy.deepcopy(self.__dict__[k])
        was = _copy_playbacks(s.playbacks)
        try:
            r = self.WHOLE[name](s, **(ask.get("params") or {}))
        except (ValueError, TypeError, KeyError) as e:
            return {"ok": False, "why": str(e), "changed": {}, "cues": []}
        out = []
        for old, new in zip(was, s.playbacks, strict=True):
            if len(old["stack"]) != len(new["stack"]):
                continue
            out += [(old["n"], c["n"], d.get("name")) for c, d in zip(old["stack"], new["stack"], strict=True)
                    if (c.get("values"), c.get("fx")) != (d.get("values"), d.get("fx"))]
        pics = []
        if ask.get("pics", True) and out:
            step = max(1.0, len(out) / PIC_CUES)               # spread over the show, not only its start
            for n, c, label in [out[int(i * step)] for i in range(min(PIC_CUES, len(out)))]:
                what = {"cue": c, "playback": n}
                try:
                    pics.append({"playback": n, "cue": c, "name": label, "before": self._look_pic(what), "after": s._look_pic(what)})
                except (ValueError, KeyError, RuntimeError):
                    continue
        return {"ok": True, "summary": r.get("summary"), "changed": r.get("changed"), "cues": len(out), "pics": pics,
                "spans": self._pic_spans() if pics else {}}
