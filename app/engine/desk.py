"""Desk tools: highlight and solo (find the lights you are working on),
park (a light held where it is - dark, or as it is now - whatever the
cues say), group masters (a fader per group).

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import time

from app.engine.base import _truthy
from app.engine.support import HTP_ROLES
from app.connect.merge import FX_OUTPUT_ROLES


class DeskMixin:
    # -- highlight / solo -------------------------------------------------
    def _a_highlight(self, state=None, solo=None, **_):
        """The selected lights at full, open white on top of everything
        (solo: and every other light dark) - to find them.  Off again
        leaves the show as it was; nothing is recorded."""
        hl = self.__dict__.setdefault("highlight", {"on": False, "solo": False})
        if solo is not None:
            hl["solo"] = _truthy(solo)
        hl["on"] = (not hl["on"]) if state is None else _truthy(state)
        what = "solo" if hl["solo"] else "highlight"
        return {"highlight": dict(hl), "summary": f"{what} {'on' if hl['on'] else 'off'}"}

    # -- park -------------------------------------------------------------
    def _a_park(self, heads=None, mode="dark", **_):
        """Park lights: `dark` (held off whatever runs) or `hold` (frozen as
        they are now).  Saved with the show; unpark lets them go."""
        nums = [int(n) for n in heads] if heads else [h["head_no"] for h in self._require_selection()]
        by_no = {h["head_no"]: h for h in self.patch}
        nums = [n for n in nums if n in by_no]
        if not nums:
            raise ValueError("which lights?")
        mode = str(mode or "dark").lower()
        if mode not in ("dark", "hold"):
            raise ValueError("mode is dark or hold")
        parked = self.__dict__.setdefault("parked", {})
        if mode == "hold":
            # what they are doing right now, as the wire has it
            now = time.monotonic()
            prog = self._programmer_now(now)
            pbs = self._active_playbacks(now)
            fxv = self._fx_values(now, rig=True)
            over = self._override_vals(skip_parked=True)
            for n in nums:
                bare = {k: v for k, v in by_no[n].items() if k != "orient"}    # (turned round on the way out, once)
                vals = self._resolve_head(bare, prog, pbs, fxv.get(n), over.get(n))
                parked[str(n)] = {"mode": "hold", "values": {r: int(v) for r, v in vals.items()
                                                             if isinstance(v, (int, float))}}
        else:
            for n in nums:
                parked[str(n)] = {"mode": "dark"}
        return {"parked": sorted(int(k) for k in parked),
                "summary": f"parked {len(nums)} light(s) {'dark' if mode == 'dark' else 'as they are'}"}

    def _a_unpark(self, heads=None, all=False, **_):
        parked = self.__dict__.setdefault("parked", {})
        if _truthy(all):
            n = len(parked)
            parked.clear()
            return {"parked": [], "summary": f"unparked {n} light(s)"}
        nums = [int(n) for n in heads] if heads else [h["head_no"] for h in self._require_selection()]
        gone = [n for n in nums if parked.pop(str(n), None) is not None]
        return {"parked": sorted(int(k) for k in parked), "summary": f"unparked {len(gone)} light(s)"}

    @staticmethod
    def _clean_parked(raw) -> dict:
        out = {}
        for k, p in (raw or {}).items() if isinstance(raw, dict) else []:
            try:
                n = int(k)
            except (TypeError, ValueError):
                continue
            if isinstance(p, dict) and p.get("mode") == "hold":
                vals = {str(r): int(v) for r, v in (p.get("values") or {}).items() if isinstance(v, (int, float))}
                out[str(n)] = {"mode": "hold", "values": vals}
            else:
                out[str(n)] = {"mode": "dark"}
        return out

    # -- group masters ----------------------------------------------------
    def _a_group_master(self, group=None, level=None, **_):
        """A group's master: its lights at `level`% of whatever they do."""
        g = next((x for x in self.groups if x["n"] == int(group)), None) if group is not None else None
        if g is None:
            raise ValueError(f"no group {group!r}")
        lv = max(0, min(100, int(round(float(level if level is not None else 100)))))
        if lv >= 100:
            g.pop("master", None)
        else:
            g["master"] = lv
        # the fader moved last decides for a light in more than one group
        g["master_seq"] = max([int(x.get("master_seq") or 0) for x in self.groups] + [0]) + 1
        return {"group": g["n"], "master": lv, "summary": f"{g['name']} at {lv}%"}

    def _a_desk_strobe(self, hz=0, heads=None, **_):
        """Strobe the selection by flashing its level from the desk, like
        the Strobe all button: works on every light, even one whose strobe
        channel the file describes wrongly (#105).  hz 0 stops it; Clear
        stops it too."""
        hz = max(0.0, min(25.0, float(hz or 0)))
        ns = [int(n) for n in (heads if heads is not None else self.selected)]
        if not ns:
            raise ValueError("select some lights first")
        known = {h["head_no"] for h in self.patch}
        on = self.__dict__.setdefault("desk_strobe", {})
        for n in ns:
            if n not in known:
                raise ValueError(f"no light #{n}")
            if hz:
                on[n] = round(hz, 2)
            else:
                on.pop(n, None)
        return {"desk_strobe": dict(on), "summary": f"desk strobe {hz:g} Hz on {len(ns)} light(s)" if hz
                else f"desk strobe off on {len(ns)} light(s)"}

    # -- into the overrides ----------------------------------------------
    def _desk_overrides(self, out: dict, skip_parked: bool = False) -> None:
        lights = [h for h in self.patch if self._head_class(h) == "light"]
        desk = self.__dict__.get("desk_strobe") or {}
        faders = self._strobe_fader_hz() if desk else {}
        for n, hz in desk.items():
            o = out.setdefault(n, {})
            o["strobe"] = max(o.get("strobe") or 0, faders.get(n, hz))
        # group masters: a share of the level, like the grand master.  A
        # light in two groups follows the group whose fader was moved last
        # (it does not take both: 50% and 50% is not 25%)
        last: dict[int, tuple[int, int]] = {}
        for g in self.groups:
            seq = g.get("master_seq") or (0 if g.get("master") is not None else None)
            if seq is None:
                continue
            for n in g["heads"]:
                if n not in last or seq >= last[n][0]:
                    last[n] = (seq, g.get("master", 100))
        for n, (_seq, m) in last.items():
            if m < 100 and not (out.get(n) or {}).get("flash"):
                o = out.setdefault(n, {})
                o["scale"] = round(o.get("scale", 100) * m / 100.0, 1)
        # fader tiles for some lights: their brightness, or a master
        vals = self.__dict__.get("fader_vals")
        if vals:
            by = {h["head_no"]: h for h in self.patch}
            for b in self.quick:
                v = vals.get(b["id"])
                c = b.get("control") or {}
                if v is None or b["kind"] != "fader" or c.get("what") != "lights" or c.get("mode") == "speed":
                    continue
                for n in self._quick_heads(b):
                    o = out.setdefault(n, {})
                    if c.get("mode") == "strobe":
                        continue        # read by the strobe buttons that follow it (_strobe_fader_hz)
                    if c.get("mode") == "master":
                        if v < 100 and not o.get("flash"):
                            o["scale"] = round(o.get("scale", 100) * v / 100.0, 1)
                    elif v > 0:
                        o["level"] = max(o.get("level") or 0, v)
                        head = by.get(n)
                        gate = self._shutter_role(head) if head else None
                        if gate and not any(r in HTP_ROLES for r in head["map"]):
                            o.setdefault("set", {})[gate] = self._open_value(head, gate)
        hl = self.__dict__.get("highlight")
        if hl and hl.get("on"):
            sel = set(self.selected)
            for h in lights:
                o = out.setdefault(h["head_no"], {})
                if h["head_no"] in sel:
                    o["level"] = 100
                    o.pop("cap", None)
                    o.pop("kill", None)
                    o.pop("scale", None)
                    sets = o.setdefault("set", {})
                    sets.update(self._white_values(h))
                    gate = self._shutter_role(h)
                    if gate:
                        sets[gate] = self._open_value(h, gate)
                elif hl.get("solo"):
                    o["kill"] = True
        if skip_parked:
            return
        for key, p in (self.__dict__.get("parked") or {}).items():
            n = int(key)
            o = out.setdefault(n, {})
            if p["mode"] == "dark":
                o["kill"] = True
                continue
            vals = p.get("values") or {}
            level = max([v for r, v in vals.items() if r in HTP_ROLES] or [None], key=lambda x: -1 if x is None else x)
            if level is not None:
                o["level"] = o["cap"] = int(level)
            o.pop("kill", None)
            o.pop("scale", None)
            # (whether an effect or a laser may come out stays the FX layer's: armed, fired)
            fx = {r: v for r, v in (o.get("set") or {}).items() if r.startswith("_") or r in FX_OUTPUT_ROLES}
            o["set"] = {**{r: v for r, v in vals.items() if r not in HTP_ROLES and r not in FX_OUTPUT_ROLES}, **fx}

    # -- colour matching ----------------------------------------------------
    # LEDs differ between brands: one maker's "red" is orange next to
    # another's.  A model's own gain per emitter (red 88%, green 100%...)
    # is kept with the fixture (every light of that model and mode) and
    # applied as the frame is written, so cues, effects and buttons all
    # come out matched - the 3D view keeps showing the colour asked for.
    CAL_ROLES = ("red", "green", "blue", "white", "amber", "uv", "lime", "cyan", "magenta", "yellow")

    def _colour_cal(self) -> dict:
        """{head_no: {role: gain 0..1}} for the lights with a calibration."""
        key = (self.patch_rev, self.__dict__.get("_cal_rev", 0))
        cache = self.__dict__.get("_cal_cache")
        if cache and cache[0] == key:
            return cache[1]
        out = {}
        for h in self.patch:
            model = self.head_ranges(h).get("_model") or {}
            cal = model.get("colour_cal") or {}
            gains = {r: float(g) for r, g in cal.items() if r in self.CAL_ROLES and 0 <= float(g) < 0.999}
            if model.get("screen_colours"):
                # "real colours like the screen": the screen's colour values
                # are gamma-coded, an LED's light is not - orange / purple /
                # pink came out yellowish / pale on the real light
                gains["_curve"] = self.SCREEN_GAMMA
            if gains:
                out[h["head_no"]] = gains
        self._cal_cache = (key, out)
        return out

    SCREEN_GAMMA = 2.2
    _GAMMA_LUT: dict = {}

    @classmethod
    def _gamma(cls, v: int, gamma: float) -> int:
        lut = cls._GAMMA_LUT.get(gamma)
        if lut is None:
            lut = cls._GAMMA_LUT[gamma] = [int(round(255 * (i / 255.0) ** gamma)) for i in range(256)]
        return lut[v]

    def _write_colour_cal(self, frames: dict) -> None:
        cal = self._colour_cal()
        if not cal:
            return
        for h in self.patch:
            gains = cal.get(h["head_no"])
            buf = frames.get(h["universe"]) if gains else None
            if buf is None:
                continue
            roles = h["map"]
            base = h["address"] - 1
            curve = gains.get("_curve")
            for i, role in enumerate(roles):
                g = gains.get(role)
                pos = base + i
                if curve and role in self.CAL_ROLES and 0 <= pos < len(buf):
                    buf[pos] = self._gamma(buf[pos], curve)
                if g is None or not 0 <= pos < len(buf):
                    continue
                if i + 1 < len(roles) and roles[i + 1] == role + "_fine" and pos + 1 < len(buf):
                    v = int(((buf[pos] << 8) | buf[pos + 1]) * g)
                    buf[pos], buf[pos + 1] = v >> 8, v & 0xFF
                else:
                    buf[pos] = int(buf[pos] * g)

    def _a_colour_cal(self, head=None, reset=False, screen=None, **gains):
        """Match this model's colours to the rest of the rig: a gain per
        emitter, 0-100 (red=88 takes its red down to 88%).  Saved with the
        fixture for every light of that model and mode; reset=true forgets it."""
        if head is None:
            sel = self._require_selection()
            head = sel[0]["head_no"]
        h = self._head(int(head))
        have = [r for r in self.CAL_ROLES if r in h["map"]]
        if not have:
            raise ValueError("this light has no colour emitters to match")
        cur = dict((self.head_ranges(h).get("_model") or {}).get("colour_cal") or {})
        if _truthy(reset):
            cur = {}
        for r, v in gains.items():
            if r in have and v is not None:
                cur[r] = round(max(0.0, min(100.0, float(v))) / 100.0, 3)
        cur = {r: g for r, g in cur.items() if g < 0.999}
        from app.lights import fixtures
        fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"),
                              "_model", "colour_cal", cur or None)
        if screen is not None or _truthy(reset):
            on = _truthy(screen) and not _truthy(reset)
            fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"),
                                  "_model", "screen_colours", True if on else None)
        fixtures.invalidate_cache()
        self._drop_fixture_caches()
        self._cal_rev = self.__dict__.get("_cal_rev", 0) + 1
        same = sum(1 for x in self.patch if (x.get("manufacturer"), x.get("model"), x.get("mode"))
                   == (h.get("manufacturer"), h.get("model"), h.get("mode")))
        said = ", ".join(f"{r} {round(g * 100)}%" for r, g in cur.items()) or "as it comes"
        screen_on = bool((self.head_ranges(h).get("_model") or {}).get("screen_colours"))
        return {"head": h["head_no"], "emitters": have, "cal": {r: round(cur.get(r, 1.0) * 100) for r in have},
                "screen": screen_on,
                "summary": f"{h.get('model')} ({same} light(s)): {said}" + ("; colours like the screen" if screen_on else "")}

    def _a_colour_cal_get(self, head=None, **_):
        """A model's colour matching (percent per emitter)."""
        if head is None:
            head = self._require_selection()[0]["head_no"]
        h = self._head(int(head))
        have = [r for r in self.CAL_ROLES if r in h["map"]]
        cur = (self.head_ranges(h).get("_model") or {}).get("colour_cal") or {}
        return {"head": h["head_no"], "model": h.get("model"), "emitters": have,
                "cal": {r: round(float(cur.get(r, 1.0)) * 100) for r in have},
                "screen": bool((self.head_ranges(h).get("_model") or {}).get("screen_colours"))}

    # -- teach a wheel ------------------------------------------------------
    TEACH_ROLES = ("wheel", "wheel2", "gobo", "gobo2", "prism")

    def _a_teach_slots(self, head=None, role="wheel", slots=None, clear=False, **_):
        """A wheel the fixture file doesn't describe, taught on the real
        light: `slots` [{name, value, hex?}] as found stepping through it.
        Each slot gets the range up to the next one; saved with the fixture
        for every light of that model and mode.  clear=true forgets it."""
        if head is None:
            head = self._require_selection()[0]["head_no"]
        h = self._head(int(head))
        role = str(role or "wheel")
        if role not in self.TEACH_ROLES or role not in h["map"]:
            raise ValueError(f"this light has no {role} to teach")
        from app.lights import fixtures
        if _truthy(clear):
            fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"), role, "slots", None)
            fixtures.invalidate_cache()
            self._drop_fixture_caches()
            return {"slots": [], "summary": f"{h.get('model')}: {role} back to the file's"}
        rows = []
        for st in slots or []:
            if not isinstance(st, dict) or st.get("value") is None:
                continue
            name = str(st.get("name") or "").strip()[:30]
            if not name:
                continue
            row = {"name": name, "value": int(max(0, min(255, float(st["value"]))))}
            hx = str(st.get("hex") or "")
            if len(hx) == 7 and hx.startswith("#"):
                row["hex"] = hx.lower()
            rows.append(row)
        rows.sort(key=lambda r: r["value"])
        if len(rows) < 2:
            raise ValueError("teach at least two positions")
        if len({r["value"] for r in rows}) < len(rows):
            raise ValueError("two names on the same value")
        out = []
        for i, r in enumerate(rows):
            lo = 0 if i == 0 else (rows[i - 1]["value"] + r["value"]) // 2 + 1
            hi = 255 if i == len(rows) - 1 else (r["value"] + rows[i + 1]["value"]) // 2
            out.append({**r, "from": lo, "to": hi, "slot": i + 1, "taught": True})
        fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"), role, "slots", out)
        fixtures.invalidate_cache()
        self._drop_fixture_caches()
        return {"slots": out, "summary": f"{h.get('model')}: {len(out)} {role} position(s) taught"}
