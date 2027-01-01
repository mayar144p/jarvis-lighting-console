"""The programmer: attributes, effects, palettes and presets.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import json

from app.lights import fixture_kind
from app.effects import fxlib as fxlib_mod
from app.effects import motion as motion_mod
from app.engine.base import (
    PALETTE_KINDS,
    PRESET_ROLES,
    _is_int,
    _truthy,
)
from app.engine.support import BEAM_ROLES, COLOUR_ROLES, HTP_ROLES
from app.engine.whole import PART_WORDS, PARTS


class ProgrammerMixin:
    # the "In the programmer" bar's groups (anything else is "other")
    ATTR_GROUPS = {
        "intensity": HTP_ROLES | {"shutter", "strobe"},
        "colour": COLOUR_ROLES | {"wheel", "macro"},
        "position": frozenset({"pan", "tilt", "speed"}),
        "beam": BEAM_ROLES - {"shutter", "strobe"},
    }

    @classmethod
    def attr_group(cls, role: str) -> str:
        base = role.split("@", 1)[0]                  # one head of a multi-head light
        base = base[:-5] if base.endswith("_fine") else base
        return next((g for g, rs in cls.ATTR_GROUPS.items() if base in rs), "other")

    def _a_clear_attrs(self, group="colour", heads=None, **_):
        """Drop ONE kind of value from the programmer - just the colour, just
        the position... - keeping the rest (the bar's x per group).  Clearing
        position also stops the movement effects."""
        g = str(group or "").lower()
        if g not in (*self.ATTR_GROUPS, "other"):
            raise ValueError(f"not an attribute group: {group}")
        wanted = {int(x) for x in heads} if heads else set(self.programmer)
        n = 0
        for no in list(self.programmer):
            if no not in wanted:
                continue
            row = self.programmer[no]
            for role in [r for r in row if self.attr_group(r) == g]:
                row.pop(role)
                n += 1
            if not row:
                self.programmer.pop(no)
        fx_n = 0
        if g == "position":
            keep = [f for f in self.fx if f.get("lib") not in motion_mod.ALL_KINDS]
            fx_n = len(self.fx) - len(keep)
            self.fx = keep
        return {"cleared": n, "fx": fx_n, "summary": f"{g} cleared ({n} values)"}

    def _a_clear_programmer(self, **_):
        self._prog_fade = None
        n = sum(len(v) for v in self.programmer.values())
        self.programmer.clear()
        self.__dict__.pop("desk_strobe", None)
        # CLEAR drops the effects you started too - not a cue's, a button's
        # or a timeline clip's: those belong to their playback / button
        mine = {f["id"] for f in self._programmer_fx() if not f.get("live")}
        fx_n = len(mine)
        self.fx = [f for f in self.fx if f["id"] not in mine]
        return {"cleared": n, "fx": fx_n, "summary": "programmer cleared"}


    # --- palettes --------------------------------------------------------
    def _a_record_palette(self, kind=None, name="", palette=None, **_):
        key = str(kind or "").strip().lower()
        if key not in PALETTE_KINDS:
            raise ValueError(f"kind must be one of {sorted(PALETTE_KINDS)}")
        heads = self._require_selection()
        attrs = PALETTE_KINDS[key]
        # Each light keeps ITS OWN values (a "Fan out" or an "X" lands right
        # on every light, as on a pro desk); the most common value is the
        # palette's own, for a light it was not recorded on.
        votes: dict[str, dict] = {}
        per: dict[str, dict] = {}
        disagree = 0
        for h in heads:
            row = {k: v for k, v in self.programmer.get(h["head_no"],
                                                        {}).items()
                   if k in attrs}
            if not row:
                continue
            per[str(h["head_no"])] = dict(row)
            for role, value in row.items():
                votes.setdefault(role, {}).setdefault(repr(value), 0)
                votes[role][repr(value)] += 1
        if not votes:
            raise ValueError(f"programmer holds no {key} values")
        values: dict[str, object] = {}
        for role, tally in votes.items():
            top = max(tally.values())
            if top < sum(tally.values()):
                disagree += 1
            try:
                values[role] = json.loads(
                    max(tally.items(), key=lambda kv: kv[1])[0])
            except (TypeError, ValueError):
                continue
        if not values:
            raise ValueError(f"programmer holds no {key} values")
        if palette and not str(palette).strip().isdigit():
            # recorded over by its name ("Halloween · purple"): the cues made from it follow
            hit = self._by_number_or_name(self.palettes[key], palette)
            if hit is None:
                raise ValueError(f"no {key} palette {palette!r}")
            palette = hit["n"]
        n = int(palette) if palette else len(self.palettes[key]) + 1
        old_entry = next((p for p in self.palettes[key] if p["n"] == n), None)
        label = str(name).strip() or (old_entry or {}).get("name") or f"{key.title()} {n}"
        entry = {"n": n, "name": label, "values": values}
        if disagree:
            entry["per"] = per                 # the lights differ: each its own
        if key == "colour":
            # its tile's colour: from a light that mixes when one does (a
            # wheel light only gets near it - Pink would read magenta, UV
            # blue), else the wheel light's own step
            mixes = ("red", "green", "blue", "cyan", "magenta", "yellow")
            first = next((h for h in heads if any(k in per.get(str(h["head_no"]), {}) for k in mixes)), None) \
                or next((h for h in heads if str(h["head_no"]) in per), None)
            if first is not None:
                try:
                    entry["hex"] = self._hex_for(first, per[str(first["head_no"])])
                except (KeyError, TypeError, ValueError):
                    pass
        for i, old in enumerate(self.palettes[key]):
            if old["n"] == n:
                self.palettes[key][i] = entry
                break
        else:
            self.palettes[key].append(entry)
        # recorded over: the cues made from it follow
        moved = self._palette_to_cues(key, entry) if old_entry is not None else 0
        note = " (each light keeps its own)" if disagree else ""
        if moved:
            note += f"; {moved} cue(s) that use it follow"
        return {"kind": key, "n": n, "name": label, "disagree": disagree, "per_light": bool(disagree),
                "roles": sorted(values), "cues": moved,
                "summary": f"saved the {key} {label}{note}"}

    def _a_palette_edit(self, kind=None, palette=None, name=None, delete=False, **_):
        """Rename a palette, or delete it (the cues keep their values)."""
        key = str(kind or "").strip().lower()
        if key not in PALETTE_KINDS:
            raise ValueError(f"kind must be one of {sorted(PALETTE_KINDS)}")
        entry = self._by_number_or_name(self.palettes[key], palette)
        if entry is None:
            raise ValueError(f"no {key} palette {palette!r}")
        if _truthy(delete):
            self.palettes[key] = [p for p in self.palettes[key] if p is not entry]
            for pb in self.playbacks:              # its cues keep their values, unlinked
                for cue in pb.get("stack") or []:
                    if cue.get("refs"):
                        refs = {h: {r: ref for r, ref in rr.items() if ref != [key, entry["n"]]}
                                for h, rr in cue["refs"].items()}
                        cue["refs"] = {h: rr for h, rr in refs.items() if rr}
            return {"kind": key, "n": entry["n"], "summary": f"deleted the saved {key} {entry['name']}"}
        new = str(name or "").strip()[:32]
        if not new:
            raise ValueError("it needs a name")
        entry["name"] = new
        return {"kind": key, "n": entry["n"], "summary": f"the saved {key} is now called {new}"}

    DEFAULT_COLOURS = (("White", "#ffffff"), ("Red", "#ff0000"), ("Amber", "#ff8c00"), ("Yellow", "#ffe000"),
                       ("Green", "#00ff00"), ("Cyan", "#00ffff"), ("Blue", "#0000ff"), ("Pink", "#ff7fbf"),
                       ("Magenta", "#ff00ff"), ("UV", "#5a00ff"))

    def _a_palette_defaults(self, kind="colour", **_):
        """The usual palettes for this rig, each light its own values: the
        colours (White, Red, Amber...), positions (Centre, Down, Out, and a
        fan / cross over the dance floor) or beams (Narrow, Mid, Wide).
        One that already exists by name is left as it is."""
        key = str(kind or "").strip().lower()
        if key not in PALETTE_KINDS:
            raise ValueError(f"kind must be one of {sorted(PALETTE_KINDS)}")
        keep_prog = {h: dict(r) for h, r in self.programmer.items()}
        keep_sel = list(self.selected)
        keep_refs = self.__dict__.get("prog_refs")
        have = {str(p.get("name", "")).lower() for p in self.palettes[key]}
        made: list[str] = []

        def heads_with(*roles):
            return [h["head_no"] for h in self.patch if any(r in h["map"] for r in roles)]

        def one(name, heads, apply):
            if name.lower() in have or not heads:
                return
            self.programmer = {}
            self.selected = list(heads)
            try:
                apply()
                if self.programmer:
                    self._a_record_palette(kind=key, name=name)
                    made.append(name)
            except ValueError:
                pass
        try:
            if key == "colour":
                lights = heads_with("red", "wheel", "cyan", "colour_macro")
                for name, hexc in self.DEFAULT_COLOURS:
                    one(name, lights, lambda hexc=hexc: self._a_set_colour(hex=hexc))
            elif key == "position":
                movers = heads_with("pan")
                movers = [n for n in movers if "tilt" in self._head(n)["map"]]
                depth = float(((self.venue or {}).get("room") or {}).get("depth") or 10.0)
                one("Centre", movers, lambda: self._a_set_position(pan=128, tilt=128, unit="255"))

                def down():
                    for n in movers:
                        h = self._head(n)
                        self._a_aim_at(x=float(h.get("x") or 0), y=0.0, z=float(h.get("z") or 0), heads=[n])
                one("Down", movers, down)
                one("Out", movers, lambda: self._a_aim_at(x=0.0, y=1.5, z=depth))
                one("Spread out", movers, lambda: self._a_aim_spot(formation="fan"))
                one("Cross", movers, lambda: self._a_aim_spot(formation="cross"))
            else:
                zooms = heads_with("zoom")
                for name, v in (("Narrow", 0), ("Mid", 128), ("Wide", 255)):
                    one(name, zooms, lambda v=v: self._a_set_attribute(attribute="zoom", value=v))
        finally:
            self.programmer = keep_prog
            self.selected = keep_sel
            if keep_refs is not None:
                self.__dict__["prog_refs"] = keep_refs
        if not made:
            raise ValueError(f"no {key}s to add: they are there already, or no light here can do them")
        return {"kind": key, "made": made, "summary": f"saved {len(made)} {key}s: {', '.join(made)}"}

    def _palette_row(self, entry: dict, head: dict) -> dict:
        """What a palette gives one light: its own values when it was
        recorded on it, else the palette's own - only the channels it has,
        a colour in the way this light makes its colours."""
        own = (entry.get("per") or {}).get(str(head["head_no"]))
        src = own if own else (entry.get("values") or {})
        return {**{r: v for r, v in src.items() if r in (head.get("map") or [])}, **self._fit_colour(head, src, entry.get("hex"))}

    def _palettes_on(self) -> list:
        """The palettes the whole selection holds right now, [kind, n]: each
        light with what it was given (a tile is lit by it)."""
        refs = self.__dict__.get("prog_refs") or {}
        heads = [h for h in self.patch if h["head_no"] in set(self.selected)]
        out = []
        for ref in sorted({tuple(r) for h in heads for r in (refs.get(h["head_no"]) or {}).values()}):
            entry = next((p for p in self.palettes.get(ref[0]) or [] if p["n"] == ref[1]), None)
            rows = [(self.programmer.get(h["head_no"]) or {}, self._palette_row(entry, h)) for h in heads] if entry else []
            if any(row for _, row in rows) and all(prog.get(r) == v for prog, row in rows for r, v in row.items()):
                out.append(list(ref))
        return out

    def _palette_refs(self, values: dict) -> dict:
        """{head: {role: [kind, n]}} for the values that still are what a
        palette gave them (included and not changed since): a cue recorded
        from them follows the palette when it is recorded over."""
        refs = self.__dict__.get("prog_refs") or {}
        out: dict[str, dict] = {}
        for h, row in values.items():
            for role, ref in (refs.get(int(h)) or {}).items():
                if role not in row:
                    continue
                entry = next((p for p in self.palettes.get(ref[0]) or [] if p["n"] == ref[1]), None)
                head = self._head(int(h)) if entry else None
                if head and self._palette_row(entry, head).get(role) == row[role]:
                    out.setdefault(str(h), {})[role] = [ref[0], ref[1]]
        return out

    def _palette_to_cues(self, key: str, entry: dict) -> int:
        """A palette recorded over: every cue that took values from it
        gets the new ones (as on a pro desk)."""
        moved = 0
        for pb in self.playbacks:
            for cue in pb.get("stack") or []:
                refs = cue.get("refs") or {}
                hit = False
                new_vals = {int(k): dict(v) for k, v in (cue.get("values") or {}).items()}
                new_refs = {h: dict(r) for h, r in refs.items()}
                for h, roles in refs.items():
                    try:
                        head = self._head(int(h))
                    except (ValueError, KeyError):
                        continue
                    row = self._palette_row(entry, head)
                    for role, ref in roles.items():
                        if ref[0] != key or ref[1] != entry["n"]:
                            continue
                        if role in row:
                            new_vals.setdefault(int(h), {})[role] = row[role]
                        else:
                            new_refs[h].pop(role, None)
                        hit = True
                if hit:
                    cue["values"] = new_vals
                    cue["refs"] = {h: r for h, r in new_refs.items() if r}
                    moved += 1
        return moved

    @staticmethod
    def _by_number_or_name(rows: list[dict], ref) -> dict | None:
        """A palette or preset by its number, or by its name (any case)."""
        if ref is None or ref == "":
            return None
        if _is_int(ref):
            return next((p for p in rows if p["n"] == int(ref)), None)
        want = str(ref).strip().lower()
        return next((p for p in rows
                     if str(p.get("name", "")).strip().lower() == want), None)

    def _a_include_palette(self, kind=None, n=None, palette=None, **_):
        key = str(kind or "").strip().lower()
        if key not in PALETTE_KINDS:
            raise ValueError(f"kind must be one of {sorted(PALETTE_KINDS)}")
        ref = n if n is not None else palette
        entry = self._by_number_or_name(self.palettes[key], ref)
        if entry is None:
            raise ValueError(f"no {key} palette {ref!r}")
        # The SELECTION decides who gets it - there is no longer a list of
        # heads baked into the entry, so the bug this replaces (a disjoint
        # selection falling through and writing to the recorded heads) is
        # not possible to express any more, rather than merely guarded.
        heads = self._require_selection()
        applied, skipped = 0, []
        refs = self.__dict__.setdefault("prog_refs", {})
        for h in heads:
            row = self._palette_row(entry, h)
            if not row:
                skipped.append(h["head_no"])
                continue
            self.programmer.setdefault(h["head_no"], {}).update(row)
            refs.setdefault(h["head_no"], {}).update({r: [key, entry["n"]] for r in row})
            applied += 1
        if not applied:
            raise ValueError(
                f"{entry['name']} has nothing for the selected head(s) - "
                f"they have none of: {', '.join(sorted(entry.get('values') or {}))}")
        return {"kind": key, "n": entry["n"], "heads": applied,
                "skipped": skipped,
                "summary": (f"included {key} {entry['name']} on {applied} head(s)"
                            + (f"; {len(skipped)} had no matching channel"
                               if skipped else ""))}

    # --- presets ----------------------------------------------------------
    LOOK_PARTS = ("intensity", "colour", "position", "beam", "other", "fx")

    def _look_hexes(self, heads: list[dict], values_of) -> list[str]:
        """Up to three colours a look shows, for its tile."""
        out: list[str] = []
        for h in heads:
            v = values_of(h) or {}
            hexc = None
            if any(r in v for r in ("red", "green", "blue")):
                hexc = "#%02x%02x%02x" % tuple(max(0, min(255, int(v.get(c, 0)))) for c in ("red", "green", "blue"))
            elif "wheel" in v:
                for slot in (self.head_ranges(h).get("wheel") or {}).get("slots") or []:
                    if slot["from"] <= int(v["wheel"]) <= slot["to"] and slot.get("hex"):
                        hexc = slot["hex"]
                        break
            if hexc and hexc not in out:
                out.append(hexc)
            if len(out) >= 3:
                break
        return out

    def _a_record_preset(self, name="", preset=None, include=None, **_):
        """Save a LOOK: the selection's programmer (or every light the
        programmer holds, with nothing selected) under a name - colour,
        position, beam, level and the effects running on those lights,
        or just the parts in `include`.  One tap on it brings the whole
        thing back.  Re-recording an existing number overwrites it."""
        parts = set(self.LOOK_PARTS if not include else
                    [str(x).lower() for x in (include if isinstance(include, (list, tuple)) else [include])])
        bad = parts - set(self.LOOK_PARTS)
        if bad:
            raise ValueError(f"include is any of {', '.join(self.LOOK_PARTS)}")
        if self.selected:
            heads = self._require_selection()
        else:
            nums = {n for n, row in self.programmer.items() if row} | \
                {n for f in self.fx if f.get("lib") for n in f.get("heads") or []}
            heads = [h for h in self.patch if h["head_no"] in nums]
            if not heads:
                raise ValueError("programmer is empty - set something first")
        nums = {h["head_no"] for h in heads}
        values: dict[str, object] = {}
        used: list[int] = []
        own: dict[int, dict] = {}
        for h in heads:
            row = {r: v for r, v in (self.programmer.get(h["head_no"]) or {}).items()
                   if r.split("@", 1)[0] in PRESET_ROLES and self.attr_group(r) in parts}
            if not row:
                continue
            used.append(h["head_no"])
            own[h["head_no"]] = row
            for role, value in row.items():
                votes = values.setdefault(role, {})
                votes.setdefault(repr(value), 0)
                votes[repr(value)] += 1
        fx = []
        if "fx" in parts:
            for f in self.fx:
                if f.get("lib") in fxlib_mod.FX and nums & set(f.get("heads") or []) and len(fx) < 6:
                    fx.append({"name": f["lib"], "params": dict(f.get("params") or {})})
                    used.extend(n for n in f["heads"] if n in nums and n not in used)
        if not values and not fx:
            raise ValueError("programmer is empty - set something first")
        collapsed: dict[str, object] = {}
        for role, tally in values.items():
            try:
                collapsed[role] = json.loads(
                    max(tally.items(), key=lambda kv: kv[1])[0])
            except (TypeError, ValueError):
                continue
        # what a light holds that is not what most of them do (its own aim, the
        # second colour; None: nothing, though it could): each comes back as it was
        each = {}
        for h in heads:
            row = own.get(h["head_no"])
            if row:
                d = {r: row.get(r) for r in collapsed if row.get(r) != collapsed[r] and r.split("@", 1)[0] in h["map"]}
                if d:
                    each[str(h["head_no"])] = d
        n = int(preset) if preset else max([p["n"] for p in self.presets] or [0]) + 1
        label = str(name).strip()[:32] or f"Look {n}"
        groups = sorted({self.attr_group(r) for r in collapsed})
        tags = [{"intensity": "Level", "colour": "Colour", "position": "Position", "beam": "Beam",
                 "other": "Other"}[g] for g in groups]
        tags += [fxlib_mod.FX[f["name"]]["label"] for f in fx]
        entry = {"n": n, "name": label, "values": collapsed,
                 "heads": len(used), "head_list": sorted(set(used)), "fx": fx,
                 "hexes": self._look_hexes([h for h in heads if h["head_no"] in used],
                                           lambda h: self.programmer.get(h["head_no"])),
                 "tags": tags,
                 # what kinds of light it was made on: at another venue it can
                 # play on "any light of these types"
                 "types": sorted({fixture_kind.describe(h)["type"] for h in heads if h["head_no"] in used})}
        if each:
            entry["each"] = each
        kinds = {}
        for h in heads:
            if h["head_no"] in used:
                d = fixture_kind.describe(h)
                kinds[d["type"]] = d.get("label") or d["type"].replace("_", " ").title()
        entry["type_labels"] = [kinds[t] for t in entry["types"]]
        for i, old in enumerate(self.presets):
            if old["n"] == n:
                self.presets[i] = entry
                break
        else:
            self.presets.append(entry)
        return {"n": n, "name": label, "heads": len(used), "fx": len(fx),
                "roles": sorted(collapsed),
                "summary": f"saved look {label} ({len(used)} light(s)"
                           + (f", {len(fx)} effect(s)" if fx else "") + ")"}

    def _look_type_heads(self, entry: dict) -> list[dict]:
        """Every patched light of the kinds a look was made on."""
        types = set(entry.get("types") or [])
        if not types:
            return []
        return [h for h in self.patch if fixture_kind.describe(h)["type"] in types]

    def _a_include_preset(self, n=None, preset=None, on=None, parts=None, **_):
        """Play a look: on the selection, or - with nothing selected - on the
        lights it was saved from (or, when those aren't patched here, on
        every light of the same kinds).  on="types" plays it on every light
        of those kinds.  Its effects start too, taking over from effects of
        the same kind already on those lights.  `parts`: only its level,
        colour, position, beam or effects (whole.PARTS)."""
        part = self._parts_of(parts)
        ref = n if n is not None else preset
        entry = self._by_number_or_name(self.presets, ref)
        if entry is None:
            raise ValueError(f"no preset {ref!r}")
        if on == "types":
            heads = self._look_type_heads(entry)
            if not heads:
                raise ValueError(f"no lights of the kinds {entry['name']} was made on")
        elif self.selected:
            heads = self._require_selection()
        else:
            want = set(entry.get("head_list") or [])
            heads = [h for h in self.patch if h["head_no"] in want] or self._look_type_heads(entry)
            if not heads:
                raise ValueError(f"select the lights for {entry['name']} first")
        applied, skipped = 0, []
        each = entry.get("each") or {}
        for h in heads:
            src = {**(entry.get("values") or {}), **(each.get(str(h["head_no"])) or {})}
            row = {r: v for r, v in src.items() if v is not None and r.split("@", 1)[0] in (h.get("map") or [])}
            row.update(self._fit_colour(h, src, None if str(h["head_no"]) in each else next(iter(entry.get("hexes") or []), None)))
            row = self._part_row(row, part)
            if not row:
                continue
            self.programmer.setdefault(h["head_no"], {}).update(row)
            applied += 1
        nums = sorted(h["head_no"] for h in heads)
        started = 0
        for item in (entry.get("fx") or []) if "fx" in part else []:
            group = (fxlib_mod.FX.get(item["name"]) or {}).get("group")
            self.fx = [f for f in self.fx if not (f.get("lib") and set(f.get("heads") or []) & set(nums)
                                                  and (fxlib_mod.FX.get(f["lib"]) or {}).get("group") == group)]
            try:
                self._a_run_fx_named(item["name"], item.get("params") or {}, None, nums, None)
                started += 1
            except ValueError:
                pass
        for h in heads:
            if not any(r in (h.get("map") or []) for r in (entry.get("values") or {})) and not self._fit_colour(h, entry.get("values") or {}):
                skipped.append(h["head_no"])
        if not applied and not started:
            raise ValueError(f"{entry['name']} has nothing of that for these lights" if parts else f"{entry['name']} has nothing for the selected lights")
        return {"n": entry["n"], "name": entry["name"], "heads": applied or len(nums),
                "skipped": skipped, "fx": started,
                "summary": (f"{' and '.join(PART_WORDS[p] for p in PARTS if p in part)} of " if parts else "") + f"look {entry['name']} on {applied or len(nums)} light(s)"
                           + (f" + {started} effect(s)" if started else "")
                           + (f"; {len(skipped)} had no matching channel" if skipped and applied else "")}

    def _a_rename_preset(self, n=None, preset=None, name="", **_):
        entry = self._by_number_or_name(self.presets, n if n is not None else preset)
        if entry is None:
            raise ValueError(f"no look {n or preset!r}")
        new = str(name or "").strip()[:32]
        if not new:
            raise ValueError("a look needs a name")
        entry["name"] = new
        return {"n": entry["n"], "summary": f"renamed to {new}"}

    def _a_delete_preset(self, n=None, preset=None, **_):
        num = int(n if n is not None else preset or 0)
        before = len(self.presets)
        self.presets = [p for p in self.presets if p["n"] != num]
        if len(self.presets) == before:
            raise ValueError(f"no preset {num}")
        return {"n": num, "summary": f"deleted preset {num}"}
