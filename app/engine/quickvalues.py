"""What the buttons that are on send to the lights, and who wins on each light.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import time

from app.connect.merge import FX_OUTPUT_ROLES
from app.effects import fxlib as fxlib_mod
from app.engine.support import HTP_ROLES
from app.lights import fixture_kind


class QuickValuesMixin:
    @staticmethod
    def _fader_speed(v) -> float:
        """A speed fader's 0-100 as a speed: 50 is as set, 100 twice, 0 a tenth."""
        return round(max(0.1, float(v) / 50.0), 2)

    @staticmethod
    def _fader_hz(v) -> float:
        """A strobe fader's 0-100 as flashes a second: 1 to 30 (a light's
        own strobe; one without stops at 20)."""
        return round(1.0 + float(v) * 0.29, 1)

    def _strobe_fader_hz(self) -> dict:
        """{light: Hz} from the strobe-speed faders - where it is, else its
        default; a light under two follows the one moved last."""
        vals = self.__dict__.get("fader_vals") or {}
        seq = self.__dict__.get("fader_seq") or {}
        out, when = {}, {}
        for b in self.quick:
            c = b.get("control") or {}
            if b["kind"] != "fader" or c.get("what") != "lights" or c.get("mode") != "strobe":
                continue
            v = vals.get(b["id"], b.get("default", 31))
            t = seq.get(b["id"], 0)
            for n in self._quick_heads(b):
                if n not in out or t >= when[n]:
                    out[n], when[n] = self._fader_hz(v), t
        return out

    def _fader_speeds(self) -> list[tuple[set, float, int]]:
        """The speed faders that have been moved: (their lights, the speed,
        when - the last one moved wins where they share lights, like the
        group sliders for brightness; back at 1x it still wins)."""
        vals = self.__dict__.get("fader_vals")
        if not vals:
            return []
        seq = self.__dict__.get("fader_seq") or {}
        out = []
        for b in self.quick:
            v = vals.get(b["id"])
            c = b.get("control") or {}
            if v is None or b["kind"] != "fader" or c.get("what") != "lights" or c.get("mode") != "speed":
                continue
            out.append((set(self._quick_heads(b)), self._fader_speed(v), seq.get(b["id"], 0)))
        return out

    def _quick_heads(self, btn: dict) -> list[int]:
        t = btn.get("target") or {}
        heads = self._heads_for_target(t, fx=btn["kind"] in self.FX_BUTTONS)
        if btn["kind"] in ("kill", "blackout"):
            # a blackout darkens the lasers among its lights too
            by = {h["head_no"]: h for h in self.patch}
            heads = sorted(set(heads) | {n for n in self._target_heads(t) if self._head_class(by[n]) == "laser"})
        heads = self._split_heads(heads, t.get("split"))
        pat = t.get("pattern")
        if pat:
            heads = [n for i, n in enumerate(sorted(heads)) if pat[i % len(pat)] == "1"]
        return self._ordered(heads, btn.get("order"))

    @staticmethod
    def _ordered(heads: list[int], order) -> list[int]:
        """The lights in the order an effect runs through them: forward
        (number order), reverse, from the centre out, from the ends in."""
        heads = sorted(heads)
        if order == "reverse":
            return heads[::-1]
        if order in ("centre_out", "ends_in"):
            mid = (len(heads) - 1) / 2
            return sorted(heads, key=lambda n: (abs(heads.index(n) - mid) * (1 if order == "centre_out" else -1),
                                                heads.index(n)))
        return heads

    def _head_class(self, h: dict) -> str:
        """'light', 'laser' or 'sfx' (see fixlib.apply_fx)."""
        return fixture_kind.head_class(h)

    def _heads_for_target(self, t: dict, fx: bool = False) -> list[int]:
        """Heads for a target: {group}, {heads}, {type} or all.  A light
        button only ever reaches lights; an FX button only effects."""
        out = self._target_heads(t)
        by = {h["head_no"]: h for h in self.patch}
        # (an effects machine with its own LEDs takes a light button's colour too)
        return [n for n in out if (self._head_class(by[n]) != "light") == fx
                or (not fx and self._takes_light(by[n]))]

    def _target_heads(self, t: dict) -> list[int]:
        patched = [h["head_no"] for h in self.patch]
        if t.get("auto"):
            g = next((g for g in self._auto_groups() if g["key"] == t["auto"]), None)
            return list(g["heads"]) if g else []
        if t.get("group") is not None:
            for g in self.groups:
                if g["n"] == t["group"]:
                    return [h for h in g["heads"] if h in patched]
            return []
        if t.get("heads"):
            return [h for h in t["heads"] if h in patched]
        if t.get("type"):
            want = t["type"]
            return [h["head_no"] for h in self.patch
                    if fixture_kind.describe(h)["type"] == want
                    or fixture_kind.design_role(h) == want]
        return patched

    def _quick_cover(self, btn: dict) -> list[dict]:
        """Turn off what can't be on together with this button.  One that is
        only held (or a timed shot) lies over them: what it covers is kept, to
        come back when it goes off (_quick_uncover).  One that stays on takes
        their place - but one a finger still holds waits under it."""
        lasts = btn.get("mode") == "latch"
        keep: list[dict] = []
        for other in self._quick_rivals(btn):
            run = self.quick_active[other["id"]]
            keep += run.get("under") or []
            if not run.get("fx_layer"):
                keep.append({"id": other["id"], "owners": set(run.get("owners") or ()), "since": run["since"]})
            self._quick_off(other["id"], force=True)
        if lasts:
            held = {b["id"] for b in self.quick if b.get("mode") == "hold"}
            keep = [u for u in keep if u["id"] in held]
        return [u for u in keep if u["id"] != btn["id"] and u["owners"]]

    def _quick_uncover(self, under: list[dict]) -> None:
        """A button that covered others went off: they are on again, unless
        they were let go (or pressed) in the meantime."""
        for u in reversed(under or []):
            btn = next((b for b in self.quick if b["id"] == u["id"]), None)
            if btn is None or not u["owners"] or not (self.quick_active.get(u["id"]) or {"release_at": 1}).get("release_at"):
                continue
            rivals = self._quick_rivals(btn)
            if rivals:                              # (something newer is on: it waits under that)
                run = self.quick_active[rivals[0]["id"]]
                run["under"] = [u, *(run.get("under") or [])]
                continue
            for owner in u["owners"]:
                self._quick_on(u["id"], owner=owner)
            if u["id"] in self.quick_active:
                self.quick_active[u["id"]]["since"] = u["since"]

    def _quick_forget(self, key: str, owner: str | None = None) -> None:
        """A covered button let go by `owner` (or by all): it won't come back."""
        for run in self.quick_active.values():
            if any(u["id"] == key for u in run.get("under") or []):
                run["under"] = [u for u in ({**u, "owners": u["owners"] - {owner} if owner else set()}
                                            if u["id"] == key else u for u in run["under"]) if u["owners"]]

    def _quick_factor(self, btn: dict, run: dict, now: float) -> float:
        """0..1: how far in (fade-in) or still on (fade-out) a button is."""
        if run.get("release_at"):
            fo = float(btn.get("fade_out") or 0)
            left = 1.0 - (now - run["release_at"]) / fo if fo else 0.0
            return max(0.0, min(1.0, run.get("release_from", 1.0) * left))
        fi = float(btn.get("fade_in") or 0)
        return 1.0 if not fi else max(0.0, min(1.0, (now - run["since"]) / fi))

    FOCUS = {"strobe": ("strobe", "flash", "blackout", "kill"),
             "colour": ("colour", "fx:colour"), "effects": ("fx",),
             "movement": ("fx:position",)}

    def _quick_ranked(self, plan: list[dict], count: int, focus, movers: bool) -> list[dict]:
        """The `count` most useful of a page plan: the busking basics first
        (flash, strobe, blackout), then colours, a chase, movement, the
        same per type of light; `focus` keeps one family."""
        def fam(b):
            if b["kind"] == "fx":
                return "fx:" + (fxlib_mod.FX.get(b["fx"]) or {}).get("group", "")
            return b["kind"]
        f = str(focus or "").strip().lower().rstrip("s")
        f = {"color": "colour", "effect": "effects", "fx": "effects", "move": "movement", "mover": "movement",
             "position": "movement", "flash": "strobe", "colour": "colour", "strobe": "strobe",
             "movement": "movement"}.get(f, f)
        if f and f not in self.FOCUS:
            raise ValueError("focus is strobe, colour, effects or movement")
        if f == "movement" and not movers:
            raise ValueError("no moving lights are patched - nothing to move")
        pool = list(plan)
        if f == "movement" or (f == "effects" and movers):
            for name in ("circle", "figure_eight", "pan_sweep", "tilt_bounce", "fan_pan"):
                if movers and name in fxlib_mod.FX and not any(b.get("fx") == name for b in pool):
                    pool.append({"kind": "fx", "label": fxlib_mod.FX[name]["label"], "fx": name})
        if f == "colour":
            for name in ("colour_chase", "alternate", "fan"):
                if name in fxlib_mod.FX:
                    pool.append({"kind": "fx", "label": fxlib_mod.FX[name]["label"], "fx": name})
        if f:
            keep = self.FOCUS[f]
            pool = [b for b in pool if b["kind"] in keep or fam(b) in keep
                    or (b["kind"] == "fx" and "fx" in keep)]
        order = ["Flash all", "Strobe all", "Blackout (hold)", "All Red", "All Blue", "All White",
                 "Dimmer chase", "Circle", "Rainbow", "Slow strobe", "All Magenta", "Kill all",
                 "All Amber", "All Cyan", "Sparks", "GO list 1"]
        rank = {name: i for i, name in enumerate(order)}
        pool.sort(key=lambda b: rank.get(b["label"], len(order)))
        if not pool:
            raise ValueError("this rig has nothing for those buttons")
        return pool[:count]

    def _override_vals(self, skip_parked: bool = False, now: float | None = None) -> dict:
        """Per-head overrides from the quick buttons that are held now,
        from the FX layer (the only way an effect's output moves), from
        the sound, group masters, highlight and park - park last: a parked
        light stays where it was parked whatever else is going on."""
        self._quick_pending_tick()
        # the frame's own time: Windows' clock ticks every ~16 ms, so reading
        # it here saw "no time passed" right after an aim and the glide stood
        if self.__dict__.get("_glide"):
            self._aim_glide_tick(now)
        if self.__dict__.get("_pt_glides"):
            self._pt_glide_tick(now)
        out = self._quick_override_vals()
        # (a spark machine's heater is on whenever it is switched on - armed or not)
        if self.fx_runs or self.fx_armed_until or self._heaters_on():
            for n, sets in self._sfx_override_vals().items():
                out.setdefault(n, {}).setdefault("set", {}).update(sets)
        self._sound_overrides(out)
        self._desk_overrides(out, skip_parked=skip_parked)
        self._own_strobes(out)
        if self.__dict__.get("matching"):
            self._match_overrides(out)
        return out

    def _quick_override_vals(self) -> dict:
        if not self.quick_active:
            return {}
        self._quick_expire()
        by_id = {b["id"]: b for b in self.quick}
        out: dict[int, dict] = {}
        heads = {h["head_no"]: h for h in self.patch}
        faders = None
        for key, run in sorted(self.quick_active.items(), key=lambda kv: kv[1]["since"]):
            btn = by_id.get(key) or run.get("btn")
            if not btn:
                continue
            kind = btn["kind"]
            f = self._quick_factor(btn, run, time.monotonic())
            for n in run["heads"]:
                head = heads.get(n)
                if head is None:
                    continue
                o = out.setdefault(n, {})
                if kind in ("flash", "strobe"):
                    o["level"] = max(o.get("level") or 0, round(btn.get("level", 100) * (f if kind == "flash" else 1.0)))
                    if kind == "flash" and f > 0:
                        o["flash"] = True       # full: a group slider or master tile doesn't hold it down
                    if o.get("cap") is not None and kind == "flash":
                        o["cap"] = max(o["cap"], o["level"])      # pressed after a dimmer button: it flashes
                    gate = self._shutter_role(head)
                    if gate and not any(r in HTP_ROLES for r in head["map"]):
                        o.setdefault("set", {})[gate] = self._open_value(head, gate)
                    if kind == "strobe":
                        # the newest strobe button on a light sets its speed
                        # (like a colour); let go, the one under it is back
                        hz = btn.get("hz", 10)
                        if btn.get("follow_fader"):
                            if faders is None:
                                faders = self._strobe_fader_hz()
                            hz = faders.get(n, hz)
                        o["strobe"] = hz
                    if btn.get("colour"):
                        o.setdefault("set", {}).update(self._colour_values(head, btn["colour"]))
                elif kind == "colour":
                    o.setdefault("set", {}).update(self._colour_values(head, btn["colour"]))
                elif kind == "kill" and f < 1.0:
                    o["cap"] = round(100 * (1 - f)) if o.get("cap") is None else min(o["cap"], round(100 * (1 - f)))
                elif kind in ("kill", "blackout"):
                    o["kill"] = True
                elif kind == "custom":
                    self._quick_custom_over(btn, head, o, f)
        return out

    def _button_moves(self, btn: dict) -> bool:
        """Does the button run a movement (it drives pan / tilt itself)?"""
        names = [f"move:{btn.get('move')}"] if btn.get("kind") == "move" else \
            [btn.get("fx")] if btn.get("kind") == "fx" else [i.get("name") for i in btn.get("fx_list") or []]
        return any(n and self._fx_family(str(n)) == "position" for n in names)

    def _quick_move_item(self, item: dict) -> dict | None:
        """An effect on a button as it runs: "move:ID" becomes that one of My
        moves as it is now (None when it was deleted), the rest as they are."""
        if not str(item.get("name") or "").startswith("move:"):
            return item
        mv = next((m for m in self.moves if m["id"] == item["name"][5:]), None)
        return {"name": mv["lib"], "params": mv["params"]} if mv else None

    PIC_LIGHTS = 9                          # lights on a tile's picture

    def _quick_pic(self, btn: dict) -> dict | None:
        """What the small picture on a button shows: its lights left to right
        (at most nine, evenly picked), each in the colour the button gives it
        ("" = it keeps its own), and the effects it runs.  The screen draws
        them as beams."""
        if btn["kind"] not in self.LIGHT_KINDS:
            return None
        cache = self.__dict__.setdefault("_pic_cache", {})
        groups = [(g["n"], tuple(g.get("heads") or ())) for g in self.groups]
        key = (self.patch_rev, hash(tuple(groups)), hash(repr(btn)), tuple((m["id"], m["lib"]) for m in self.moves))
        hit = cache.get(btn["id"])
        if hit and hit[0] == key:
            return hit[1]
        rows = sorted((self._head(n) for n in self._quick_heads(btn)), key=lambda h: (h.get("x") or 0, h["head_no"]))
        if len(rows) > self.PIC_LIGHTS:
            step = (len(rows) - 1) / (self.PIC_LIGHTS - 1)
            rows = [rows[round(i * step)] for i in range(self.PIC_LIGHTS)]
        dots = []
        for h in rows:
            vals = (btn.get("values") or {}).get(str(h["head_no"])) or {}
            hx = btn.get("colour") or ""
            if any(self._family(r) == "colour" for r in vals):
                hx = self._hex_for(h, vals)
            dims = [v for r, v in vals.items() if r in HTP_ROLES]
            dots.append("#000000" if dims and not max(dims) else hx)
        if btn["kind"] == "fx":
            names = [btn["fx"]]
        else:
            items = [{"name": f"move:{btn['move']}"}] if btn["kind"] == "move" else btn.get("fx_list") or []
            names = [i["name"] for i in map(self._quick_move_item, items) if i]
        pic = {"lights": dots, "fx": names}
        cache[btn["id"]] = (key, pic)
        return pic

    def _quick_offset(self, btn: dict, heads: list[int]) -> dict:
        """{head: {pan, tilt}} a button's movement is moved by, as a
        fraction of each light's own travel (the button says degrees)."""
        off = btn.get("offset") or {}
        if not off:
            return {}
        out = {}
        for n in heads:
            h = self._head(n)
            row = {}
            for role, deg in off.items():
                if role not in h["map"]:
                    continue
                rng = self.role_range([h], role)
                if rng and rng.get("unit") == "degree" and rng["max"] != rng["min"]:
                    travel = rng["max"] - rng["min"]
                else:
                    travel = 540.0 if role == "pan" else 270.0       # a typical mover, when its file doesn't say
                row[role] = float(deg) / travel
            if row:
                out[n] = row
        return out

    def _quick_centre(self, btn: dict, heads: list[int]) -> dict:
        """{head: {pan, tilt}} the button's movement goes round (captured)."""
        vals = btn.get("values") or {}
        out = {}
        for n in heads:
            row = vals.get(str(n)) or {}
            c = {r: row[r] for r in self.MOVE_ROLES if r in row}
            c.update({k: v for k, v in row.items() if k.startswith("tilt@")})
            if c:
                out[n] = c
        return out

    def held_public(self) -> list[dict]:
        """The HOLD buttons on now: [{id, label, heads}] (the programmer
        shows them for the selected lights, with a Turn off)."""
        out = []
        for key, run in (self.quick_active or {}).items():
            btn = next((b for b in self.quick if b["id"] == key), None)
            if btn and btn.get("hold") and not run.get("release_at"):
                out.append({"id": key, "label": btn["label"], "heads": sorted(run.get("heads") or [])})
        return out

    def held_by_buttons(self) -> dict:
        """{head: (button label, {roles})} for the lights an active HOLD
        button holds: what it captured, and pan / tilt when it moves."""
        out: dict[int, tuple[str, set]] = {}
        if not self.quick_active:
            return out
        by_id = {b["id"]: b for b in self.quick}
        for key, run in self.quick_active.items():
            btn = by_id.get(key)
            if not btn or not btn.get("hold") or run.get("release_at"):
                continue
            moves = self._button_moves(btn)
            for n in run.get("heads") or []:
                roles = {r.split("@")[0] for r in ((btn.get("values") or {}).get(str(n)) or {})}
                roles |= set(btn.get("attrs") or {})
                if moves:
                    roles |= set(self.MOVE_ROLES)
                if btn.get("colour"):
                    roles.add("_colour")
                for item in btn.get("fx_list") or []:
                    grp = fxlib_mod.FX.get(item.get("name"), {}).get("group")
                    if grp == "colour":
                        roles.add("_colour")
                    elif grp == "dimmer":
                        roles.add("dimmer")
                if roles:
                    lbl, have = out.get(n, (btn["label"], set()))
                    out[n] = (lbl, have | roles)
        return out

    def _quick_custom_over(self, btn: dict, head: dict, o: dict, f: float = 1.0) -> None:
        """One custom button's part of a light's override.  Brightness never
        goes in as a forced value (that would skip blackout and the master):
        it becomes the button's level floor instead."""
        n = head["head_no"]
        sets = o.setdefault("set", {})
        level = btn.get("level")
        moving = self._button_moves(btn)
        for src in (btn.get("attrs") or {}, (btn.get("values") or {}).get(str(n)) or {}):
            for role, v in src.items():
                if moving and role.split("@")[0].removesuffix("_fine") in self.MOVE_ROLES:
                    continue                    # its own movement drives these
                if role in HTP_ROLES:
                    level = max(level or 0, int(v))
                elif role in head["map"]:
                    sets[role] = int(v)
        if btn.get("colour"):
            sets.update(self._colour_values(head, btn["colour"]))
        held_level = None
        if btn.get("hold"):
            vals = (btn.get("values") or {}).get(str(n)) or {}
            dims = [int(v) for r, v in vals.items() if r in HTP_ROLES]
            held_level = max(dims) if dims else None
        if level is not None or btn.get("hz"):
            if held_level is not None and f >= 1.0:
                # a button made from the programmer keeps ITS brightness: a
                # brighter cue underneath doesn't lift it (master and
                # blackout still apply after this) - and the newest such
                # button on a light sets it, brighter or dimmer, like its
                # colour; let go and the one under it is back
                o["level"] = o["cap"] = held_level
            elif level is not None:
                o["level"] = max(o.get("level") or 0, round(int(level) * f))
            gate = self._shutter_role(head)
            if gate and not any(r in HTP_ROLES for r in head["map"]) and (level or btn.get("hz")):
                sets[gate] = self._open_value(head, gate)
        if btn.get("hz"):
            o["strobe"] = btn["hz"]                       # the newest button's speed
        if btn.get("dim") is not None:
            dim = round(100 - (100 - btn["dim"]) * f)       # eases down to the dim level
            o["cap"] = min(o["cap"], dim) if o.get("cap") is not None else dim
        if btn.get("kill"):
            if f >= 1.0:
                o["kill"] = True
            else:
                cap = round(100 * (1 - f))
                o["cap"] = min(o["cap"], cap) if o.get("cap") is not None else cap
        if not sets:
            o.pop("set", None)

    def _gates(self) -> dict:
        """The value that closes each head's shutter, per the profile:
        0 unless the profile says 0 is already open (then None)."""
        cache = getattr(self, "_gate_cache", None)
        if cache and cache[0] == self.patch_rev:
            return cache[1]
        gates = {}
        for h in self.patch:
            role = self._shutter_role(h)
            if role is None:
                continue
            light_from = self._profile_levels(h)[1].get(role)
            gates[h["head_no"]] = None if light_from == 0 else 0
        self._gate_cache = (self.patch_rev, gates)
        return gates

    def _darks(self) -> dict:
        """{head_no: {"wheel": its "Blackout" slot}} for lights whose only way
        to dark is their colour channel (no dimmer, no colour LEDs)."""
        cache = getattr(self, "_dark_cache", None)
        if cache and cache[0] == self.patch_rev:
            return cache[1]
        darks = {}
        for h in self.patch:
            q = self.zero_question(h)
            if q and q["dark"]:
                darks[h["head_no"]] = {q["role"]: 0}       # the operator said 0 is dark
                continue
            if self._intensity_roles(h) or self._emitters(h) or "wheel" not in (h.get("map") or []):
                continue
            slot = next((x for x in self._wheel_slots(h) if self._DARK_SLOT.match(str(x.get("name") or ""))), None)
            if slot is not None:
                darks[h["head_no"]] = {"wheel": int(slot["value"])}
        self._dark_cache = (self.patch_rev, darks)
        return darks

    def _rests(self) -> dict:
        """{head_no: {gate role: open value}} for heads that HAVE a dimmer
        and a shutter whose open value is not 0: the shutter rests open
        unless something drives it, and the dimmer does the dark."""
        cache = getattr(self, "_rest_cache", None)
        if cache and cache[0] == self.patch_rev:
            return cache[1]
        rests = {}
        for h in self.patch:
            if not self._intensity_roles(h):
                continue
            role = self._shutter_role(h)
            if role is None:
                continue
            value = self._open_value(h, role)
            if value > 0:
                rests[h["head_no"]] = {role: value}
        # An LED head WITH a dimmer rests at white: the dimmer is the
        # brightness, and colour channels left at 0 make Full give no light at
        # all (a Chauvet Intimidator Wave 360 at full dimmer and RGBW 0 is
        # dark).  Anything that sets a colour - the picker, a look, a cue, an
        # effect - still wins; this is only what an untouched head shows.
        for h in self.patch:
            if self._head_class(h) != "light" or not self._intensity_roles(h):
                continue
            mix = [r for r in ("red", "green", "blue") if r in h["map"]]
            if len(mix) == 3:
                # as a GROUP: once anything sets any colour, none of this applies
                rests.setdefault(h["head_no"], {})["_mix"] = mix
        # a channel the operator found must sit at a value for the real light
        # to light (a lamp / "open" control the file did not mark) rests there
        for h in self.patch:
            if self._head_class(h) != "light":
                continue
            gate = self._shutter_role(h)
            for role, rng in self.head_ranges(h).items():
                if (role != gate and role in h["map"] and rng.get("open_user")
                        and rng.get("open_from") is not None):
                    rests.setdefault(h["head_no"], {})[role] = int(rng["open_from"])
        # an effect's output rests at its own "off" value
        for h in self.patch:
            for role in FX_OUTPUT_ROLES.intersection(h["map"]):
                off = (self.head_ranges(h).get(role) or {}).get("off_value") or 0
                rests.setdefault(h["head_no"], {})[role] = int(off)
            switch = self._laser_switch(h)
            if switch:                          # a laser's beam switch: off
                rests.setdefault(h["head_no"], {})["_laser_switch"] = switch
            if self._laser_unlocked(h):         # nobody knows its switch: nothing at all unless armed
                rests.setdefault(h["head_no"], {})["_laser_free"] = 1
        self._rest_cache = (self.patch_rev, rests)
        return rests

    # -- control tiles --------------------------------------------------------
    def _quick_tile(self, id, kind) -> dict:
        btn = next((b for b in self.quick if b["id"] == str(id)), None)
        if not btn or btn["kind"] != kind:
            raise ValueError(f"no {kind} tile {id!r}")
        return btn
