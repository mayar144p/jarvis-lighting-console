"""Testing a light: what opens it, which mode it is in, how fast it moves, how bright it is.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import re

from app.connect import merge
from app.engine.base import _LEVELS_CACHE, _clamp, _truthy, attr_domain
from app.engine.support import HTP_ROLES
from app.lights import fixlib, fixture_kind, fixtures


# Light output for the 3D when a fixture's file doesn't say: lumens per watt
# by kind (an LED engine through its optics; a lamp PAR far less), and a
# whole light's typical output when even its wattage is unknown.
_LM_PER_W = {"moving_spot": 30, "moving_wash": 28, "moving_beam": 30, "moving_hybrid": 28,
             "moving_bar": 25, "par": 22, "par_can": 14, "profile": 40, "fresnel": 30,
             "wash_panel": 25, "cyc": 25, "bar": 22, "strobe": 40, "blinder": 18, "tube": 20,
             "matrix": 18, "followspot": 40, "scanner": 25, "effect": 15, "generic": 25}


_LM_TYPICAL = {"moving_spot": 6000, "moving_wash": 5000, "moving_beam": 4000, "moving_hybrid": 7000,
               "moving_bar": 3000, "par": 1500, "par_can": 3000, "profile": 5000, "fresnel": 3000,
               "wash_panel": 2500, "cyc": 2500, "bar": 1500, "strobe": 8000, "blinder": 4000,
               "tube": 600, "matrix": 1500, "followspot": 15000, "scanner": 2000, "effect": 800,
               "generic": 2000}


class LightTestMixin:
    def _drop_fixture_caches(self) -> None:
        """A profile was imported or edited: open values may have changed."""
        self._range_cache.clear()
        _LEVELS_CACHE.clear()
        self._gate_cache = None
        self._rest_cache = None
        self._hold_cache = None
        self._motion_cache = {}
        self._dark_cache = None

    # -- movement speed, for the visualiser ------------------------------
    def _motion_of(self, head: dict) -> dict:
        """{pan_s, tilt_s} measured for this model, or {} (type defaults)."""
        cache = getattr(self, "_motion_cache", None)
        if cache is None:
            cache = self._motion_cache = {}
        key = (head.get("manufacturer") or "", head.get("model") or "")
        if key not in cache:
            try:
                cache[key] = fixtures.get_motion(self.db_path, *key) or {}
            except Exception:                # the visual is an enhancement
                cache[key] = {}
        return cache[key]

    # -- light output, for the visualiser --------------------------------
    def _photo_of(self, head: dict) -> dict:
        """How much light this model puts out, for the 3D: {lm, lm_from,
        watts, lens, beam}.  Lumens are the operator's correction, else the
        fixture file's, else an estimate from its wattage and kind (else the
        kind's typical output); lens is the file's [min, max] degrees, beam
        the operator's corrected angle."""
        cache = getattr(self, "_photo_cache", None)
        if cache is None:
            cache = self._photo_cache = {}
        key = (head.get("manufacturer") or "", head.get("model") or "")
        if key not in cache:
            try:
                fx = self._fixture_db(*key) or {}
                ph = fixlib.physical(fx.get("source") or "")
            except Exception:                    # the visual is an enhancement
                ph = {}
            try:
                mine = fixtures.get_output(self.db_path, *key) or {}
            except Exception:
                mine = {}
            kind = fixture_kind.describe(head).get("type") or "generic"
            watts = ph.get("watts")
            if mine.get("lm"):
                lm, src = float(mine["lm"]), "yours"
            elif ph.get("lm"):
                lm, src = float(ph["lm"]), "file"
            elif watts:
                lm, src = watts * _LM_PER_W.get(kind, 25), "estimate"
            else:
                lm, src = float(_LM_TYPICAL.get(kind, 2000)), "estimate"
            out = {"lm": round(max(50.0, min(lm, 80000.0))), "lm_from": src}
            if watts:
                out["watts"] = watts
            if ph.get("lens"):
                out["lens"] = ph["lens"]
            if mine.get("beam"):
                out["beam"] = mine["beam"]
            cache[key] = out
        return cache[key]

    def _a_output_get(self, head=None, **_):
        """This model's light output in the 3D: lumens (and where they come
        from: the fixture file, an estimate or yours) and its beam angle."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        p = self._photo_of(h)
        d = fixture_kind.describe(h)
        beam = d.get("beam") or {}
        return {"photo": p, "kind": d.get("label") or "", "type_beam": [beam.get("min"), beam.get("max")],
                "summary": f"{h.get('model')}: {p['lm']} lumens ({p['lm_from']})"}

    def _a_output_set(self, head=None, lumens=None, beam=None, clear=False, **_):
        """Correct how much light this fixture model puts out in the 3D
        (lumens, from its data sheet) and / or its beam angle (degrees).
        Applies to every head of the same model; clear goes back to the
        fixture file (or the estimate)."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        key = (h.get("manufacturer") or "", h.get("model") or "")
        if _truthy(clear):
            fixtures.set_output(self.db_path, *key, None, None)
            self._photo_cache = {}
            return {"photo": self._photo_of(h), "summary": f"{h.get('model')}: light output back to the fixture file"}
        cur = fixtures.get_output(self.db_path, *key) or {}
        lm = cur.get("lm")
        if lumens not in (None, ""):
            lm = float(lumens)
            if not 50 <= lm <= 80000:
                raise ValueError("lumens must be 50 to 80000")
        ang = cur.get("beam")
        if beam not in (None, ""):
            ang = float(beam)
            if not 0.5 <= ang <= 170:
                raise ValueError("the beam angle must be 0.5 to 170 degrees")
        fixtures.set_output(self.db_path, *key, lm, ang)
        self._photo_cache = {}
        self.patch_rev = getattr(self, "patch_rev", 0) + 1
        p = self._photo_of(h)
        return {"photo": p, "summary": f"{h.get('model')}: {p['lm']} lumens"
                + (f", {ang:g} degree beam" if ang else "") + " in the 3D"}

    def _a_motion_set(self, head=None, pan_s=None, tilt_s=None, clear=False, **_):
        """Store how long this fixture model takes for a full pan and a
        full tilt at top speed (seconds), so the visualiser moves it at
        the real speed.  Applies to every head of the same model."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        if _truthy(clear):
            fixtures.set_motion(self.db_path, h.get("manufacturer"), h.get("model"), None, None)
            self._motion_cache = {}
            return {"summary": f"{h.get('model')}: movement back to defaults"}
        vals = {}
        for key, v in (("pan_s", pan_s), ("tilt_s", tilt_s)):
            if v is None or v == "":
                vals[key] = self._motion_of(h).get(key)
                continue
            f = float(v)
            if not 0.2 <= f <= 60:
                raise ValueError(f"{key.split('_')[0]} time must be 0.2 to 60 seconds")
            vals[key] = round(f, 2)
        fixtures.set_motion(self.db_path, h.get("manufacturer"), h.get("model"),
                            vals["pan_s"], vals["tilt_s"])
        self._motion_cache = {}
        parts = [f"{k.split('_')[0]} {v:g} s" for k, v in vals.items() if v]
        return {"motion": vals, "summary": f"{h.get('model')}: full " + ", ".join(parts)}

    def _open_known(self, head: dict, role: str) -> bool:
        """Does Haze KNOW which value opens this shutter (file, profile
        or the operator), rather than assuming 0?"""
        rng = self.head_ranges(head).get(role) or {}
        return (rng.get("open_from") is not None
                or self._profile_levels(head)[1].get(role) not in (None, 0)
                or bool(rng.get("strobe_ranges")))

    def _gate_info(self, h: dict) -> dict | None:
        """{role, open, known} for a light with a shutter/strobe channel."""
        role = self._shutter_role(h)
        if role is None or self._head_class(h) != "light":
            return None
        return {"role": role, "open": self._open_value(h, role), "known": self._open_known(h, role),
                "tested": self._tested(h)}

    # -- "Test this light": catch a bad fixture file at setup, not at the gig
    def _open_candidates(self, h: dict, role: str) -> list[int]:
        """Shutter values worth trying, most likely first: the file's own
        'open' ranges, then its other steady ranges, then the values
        manufacturers commonly use."""
        caps = (self.head_ranges(h).get(role) or {}).get("caps") or []
        out: list[int] = []
        words_open = re.compile(r"\bopen\b|\bon\b|no strobe|strobe off|shutter open", re.I)
        steady = re.compile(r"strobe|pulse|random|closed|\boff\b|blackout|reset|sound|effect", re.I)
        for lo, hi, text in caps:
            if words_open.search(str(text)) and not re.search(r"clos", str(text), re.I):
                out.append((int(lo) + int(hi)) // 2)
        for lo, hi, text in caps:
            if not steady.search(str(text)):
                out.append((int(lo) + int(hi)) // 2)
        out += [0, 5, 8, 12, 20, 32, 255, 250, 128, 64]
        seen, uniq = set(), []
        for v in out:
            v = int(_clamp(v, 0, 255))
            if v not in seen:
                seen.add(v)
                uniq.append(v)
        return uniq[:14]

    _HUNT_SKIP = {"pan", "tilt", "speed", "red", "green", "blue", "white", "amber", "uv",
                  "cyan", "magenta", "yellow", "cto", "lime", "indigo"}

    def _hunt_list(self, h: dict) -> list[dict]:
        """When the shutter values did not light it: every other channel,
        one at a time, at the value most likely to mean lamp on / open
        (from its own ranges) and at full - the operator watches the real
        light.  Catches a shutter the file did not name as one, a lamp-on
        control, and a mode whose channels sit elsewhere."""
        gate = self._shutter_role(h)
        ranges = self.head_ranges(h)
        lit = set(self._intensity_roles(h))
        out = []
        for role in dict.fromkeys(h["map"]):
            if (role in self._HUNT_SKIP or role in lit or role.endswith("_fine") or role == gate
                    or role.startswith("_") or role in ("raw", "unused")):
                continue
            vals = []
            for lo, hi, text in (ranges.get(role) or {}).get("caps") or []:
                t = str(text).lower()
                if re.search(r"\b(open|on|lamp on|no strobe|strobe off)\b", t) and "clos" not in t:
                    vals.append((int(lo) + int(hi)) // 2)
            vals.append(255)
            for v in list(dict.fromkeys(vals))[:2]:
                out.append({"role": role, "value": v, "label": (ranges.get(role) or {}).get("label") or role})
        return out[:24]

    def _test_slots(self, h: dict) -> list[dict]:
        """Every DMX channel of the head: its label, role, address and the
        byte on the wire now - the light test's channel faders."""
        labels = fixtures.mode_channels(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"))
        buf = self.build_frames().get(h["universe"])
        base = int(h["address"]) - 1
        return [{"n": i + 1, "abs": base + i + 1, "role": role,
                 "label": (labels[i] if i < len(labels) else "") or role,
                 "value": int(buf[base + i]) if buf is not None and base + i < len(buf) else 0}
                for i, role in enumerate(h["map"])]

    def _tested(self, h: dict) -> bool:
        return bool((self.head_ranges(h).get("_model") or {}).get("tested"))

    def _a_light_test(self, head=None, step="start", value=None, hex=None, role=None, slot=None, **_):
        """Drive one head through the setup test: start (full, open,
        white, centred), open (try a shutter value), pan / tilt (a
        position 0..1), colour (a hex), end (give it back)."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        if self._head_class(h) != "light":
            raise ValueError("lasers and effects are tested from their own tabs, armed")
        n = h["head_no"]
        saved = self.__dict__.setdefault("_test_saved", {})
        step = str(step)
        gate = self._shutter_role(h)
        if step == "end":
            self.__dict__.get("_test_hunt", {}).pop(n, None)
            self.__dict__.get("_test_raw", {}).pop(n, None)
            if n in saved:
                before = saved.pop(n)
                if before:
                    self.programmer[n] = before
                else:
                    self.programmer.pop(n, None)
            return {"summary": f"#{n} back to what it was doing"}
        if n not in saved:
            saved[n] = dict(self.programmer.get(n) or {})
        if step == "start":
            self.programmer[n] = {}
            for role, v in {**self._level_values(h, 100), **self._white_values(h)}.items():
                self._set_programmer(n, role, v)
            for axis in ("pan", "tilt"):
                if axis in h["map"]:
                    self._set_programmer(n, axis, attr_domain(h, axis) // 2)
            if "speed" in h["map"]:
                fast_first = (self.head_ranges(h).get("speed") or {}).get("fast_first")
                self._set_programmer(n, "speed", 0 if fast_first is not False else 255)
            if gate:
                self._set_programmer(n, gate, self._open_value(h, gate))
            colour = [r for r in ("red", "green", "blue", "wheel", "cyan") if r in h["map"]]
            reps = merge._repeated(h["map"])
            strobe = None
            if gate and ((self.head_ranges(h).get(gate) or {}).get("strobe_ranges") or gate == "strobe"):
                strobe = self.strobe_steps(h, gate)
            return {"head": n, "model": h.get("model"), "gate": gate,
                    # the light's own modes, to match the one set on the light
                    "modes": self._model_modes(h), "fixture_id": self._fixture_id_of(h),
                    "heads": max([reps.get("tilt", 1), reps.get("pan", 1), reps.get("red", 1), 1]),
                    "strobe": strobe,
                    "open": self._open_value(h, gate) if gate else None,
                    "open_known": self._open_known(h, gate) if gate else True,
                    "candidates": self._open_candidates(h, gate) if gate else [],
                    "hunt": self._hunt_list(h),
                    # its colour-macro channel's 0 says nothing: ask
                    "zero": self.zero_question(h),
                    "slots": self._test_slots(h),
                    "pan": "pan" in h["map"], "tilt": "tilt" in h["map"],
                    "colour": bool(colour), "mixing": "red" in h["map"] or "cyan" in h["map"],
                    "channels": len(h["map"]), "mode": h.get("mode"),
                    "address": f"{h['universe']}.{h['address']}",
                    "summary": f"#{n} lit white and centred for the test"}
        if step == "open":
            if not gate:
                raise ValueError("this light has no shutter channel")
            self._set_programmer(n, gate, int(_clamp(value, 0, 255)))
            return {"summary": f"shutter at {int(_clamp(value, 0, 255))}"}
        if step in ("pan", "tilt"):
            if step not in h["map"]:
                raise ValueError(f"this light has no {step}")
            frac = max(0.0, min(1.0, float(value if value is not None else 0.5)))
            self._set_programmer(n, step, int(round(attr_domain(h, step) * frac)))
            return {"summary": f"{step} to {round(frac * 100)}%"}
        if step == "raw":
            # one DMX channel of this head, straight to the wire (slot 1 =
            # its start address): finds what the REAL light needs even when
            # the file's channel list, or its mode, is wrong
            live = self.__dict__.setdefault("_test_raw", {})
            if value is None and slot is None:
                live.pop(n, None)
                return {"summary": "channel faders off"}
            s = int(slot or 0)
            if not 1 <= s <= len(h["map"]):
                raise ValueError(f"slot is 1..{len(h['map'])}")
            if value is None:
                live.get(n, {}).pop(s, None)
                return {"summary": f"channel {s} back to the show"}
            v = int(_clamp(value, 0, 255))
            live.setdefault(n, {})[s] = v
            return {"summary": f"channel {s} (DMX {int(h['address']) + s - 1}) at {v}"}
        if step == "keep":
            # what the faders found, kept for the model: a named channel
            # becomes its role's rest/open value, an unnamed one is held
            live = dict(self.__dict__.get("_test_raw", {}).get(n) or {})
            if not live:
                raise ValueError("move a channel fader first")
            kept, hold = [], {}
            for s, v in sorted(live.items()):
                role = h["map"][s - 1]
                if role in ("raw", "unused"):
                    hold[str(s)] = v
                elif role in HTP_ROLES or role in ("pan", "tilt", "speed") or role.endswith("_fine"):
                    continue                      # the show drives these
                else:
                    fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"),
                                          h.get("mode"), role, "open_from", v)
                kept.append(f"ch {s} = {v}")
            if hold:
                old = (self.head_ranges(h).get("_model") or {}).get("hold") or {}
                fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"),
                                      h.get("mode"), "_model", "hold", {**old, **hold})
            fixtures.invalidate_cache()
            self._drop_fixture_caches()
            return {"kept": kept, "summary": f"{h.get('model')}: kept " + (", ".join(kept) or "nothing")}
        if step == "channel":
            # one other channel at a value; the one tried before goes back
            role = str(role or "")
            if role and role not in h["map"]:
                raise ValueError(f"this light has no {role} channel")
            start = self.__dict__.setdefault("_test_hunt", {})
            prev = start.pop(n, None)
            if prev:
                prole, pval = prev
                if pval is None:
                    (self.programmer.get(n) or {}).pop(prole, None)
                else:
                    self._set_programmer(n, prole, pval)
            if not role or value is None:
                return {"summary": "channels back"}
            start[n] = (role, (self.programmer.get(n) or {}).get(role))
            self._set_programmer(n, role, int(_clamp(value, 0, 255)))
            return {"summary": f"{role} at {int(_clamp(value, 0, 255))}"}
        if step == "colour":
            for role, v in self._colour_values(h, str(hex or "#ffffff")).items():
                self._set_programmer(n, role, v)
            return {"summary": f"colour {hex}"}
        if step == "strobe":
            # fast / slow / off, from the light's own strobe range
            if not gate:
                raise ValueError("this light has no strobe")
            steps = self.strobe_steps(h, gate)
            speed = str(value or "off")
            if speed not in steps:
                raise ValueError("strobe is fast, medium, slow or off")
            self._set_programmer(n, gate, steps[speed])
            return {"summary": f"strobe {speed} ({gate} {steps[speed]})"}
        raise ValueError("step is start, open, channel, raw, keep, pan, tilt, colour, strobe or end")

    def _model_modes(self, h: dict) -> list[dict]:
        """[{name, channels}] for every mode of this light's model."""
        try:
            with fixtures.db(self.db_path) as conn:
                fid = self._fixture_id_of(h, conn)
                if fid is None:
                    return []
                rows = conn.execute("SELECT name, channel_count FROM modes WHERE fixture_id = ? ORDER BY id",
                                    (fid,)).fetchall()
            return [{"name": r["name"], "channels": r["channel_count"]} for r in rows]
        except Exception:                  # noqa: BLE001 - a nicety: the test still runs
            return []

    def _fixture_id_of(self, h: dict, conn=None):
        def look(c):
            r = c.execute("SELECT id FROM fixtures WHERE manufacturer = ? AND model = ? ORDER BY id DESC LIMIT 1",
                          (h.get("manufacturer"), h.get("model"))).fetchone()
            return r["id"] if r else None
        try:
            if conn is not None:
                return look(conn)
            with fixtures.db(self.db_path) as c:
                return look(c)
        except Exception:                  # noqa: BLE001
            return None

    def _a_light_tested(self, head=None, light=True, move=True, colour=True, strobe=True, **_):
        """Record the result: a model that passed is not asked about again."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        ok = _truthy(light) and _truthy(move) and _truthy(colour) and _truthy(strobe)
        fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"),
                              "_model", "tested", bool(ok))
        fixtures.invalidate_cache()
        advice = []
        if not _truthy(light):
            advice.append("It never lit: check its DMX address and cable, that it is in DMX mode, "
                          "and (on a discharge lamp) that the lamp is struck.")
        if not _truthy(move) or not _truthy(colour):
            advice.append(f"Moved or coloured wrongly: the light's channel mode must match the desk's "
                          f"({h.get('mode')}, {len(h['map'])} channels) - set it on the light's "
                          f"menu, or re-add it in the mode the light shows.")
        if not _truthy(strobe) and _truthy(move) and _truthy(colour):
            advice.append("The strobe was wrong but the rest was right: its file may describe the strobe "
                          "wrongly - report it (right-click the light -> Report a problem with this light…) so it's fixed for everyone.")
        return {"tested": ok, "advice": advice,
                "summary": f"{h.get('model')}: " + ("passed the test" if ok else "needs attention")}

    def _a_zero_dark(self, head=None, dark=None, **_):
        """The answer to "with its colour channel at 0, is the real light
        dark?", kept for every head of the same model and mode.
        dark=None forgets it."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        q = self.zero_question(h)
        if q is None:
            raise ValueError(f"{h.get('model')}: its file already says what 0 does - nothing to ask")
        ans = None if dark is None else _truthy(dark)
        fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"), h.get("mode"),
                              "_model", "zero_dark", ans)
        fixtures.invalidate_cache()
        self._drop_fixture_caches()
        what = ("forgotten" if ans is None else
                "dark at 0: Full lights it, Out and Blackout darken it" if ans else
                "lit at 0 (its open white)")
        return {"dark": ans, "summary": f"{h.get('model')}: {what}"}

    def _a_remember_open(self, head=None, value=None, role=None, **_):
        """The value that opens this light's shutter, found on the real
        light: saved for every head of the same model and mode, so Full
        lights it from now on."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        if role:
            if role not in h["map"]:
                raise ValueError(f"this light has no {role} channel")
        else:
            role = self._shutter_role(h)
        if role is None:
            raise ValueError("this light has no shutter or strobe channel")
        if value is None:
            value = (self.programmer.get(h["head_no"]) or {}).get(role)
        if value is None:
            raise ValueError("slide the shutter until the light comes on first")
        v = int(_clamp(value, 0, 255))
        fixtures.set_override(self.db_path, h.get("manufacturer"), h.get("model"),
                              h.get("mode"), role, "open_from", v)
        fixtures.invalidate_cache()
        self._drop_fixture_caches()
        return {"summary": f"{h.get('model')}: {role} opens at {v} - Full will light it"}

    def _a_motion_get(self, head=None, **_):
        """This model's measured full pan/tilt times (null = type default)."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        m = self._motion_of(h)
        return {"motion": {"pan_s": m.get("pan_s"), "tilt_s": m.get("tilt_s")},
                "axes": [a for a in ("pan", "tilt") if a in h["map"]],
                "summary": f"{h.get('model')}: " + (", ".join(
                    f"{k[:-2]} {v:g} s" for k, v in m.items() if v) or "not calibrated")}

    def _a_motion_test(self, head=None, axis="pan", to="start", **_):
        """Calibration move: one head's pan (or tilt) to one end of its
        travel at top speed, the other axis centred and the lamp open.
        The head's own programmer values are restored by motion_test_end."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        axis = str(axis)
        if axis not in ("pan", "tilt") or axis not in h["map"]:
            raise ValueError(f"this fixture has no {axis}")
        n = h["head_no"]
        saved = self.__dict__.setdefault("_motion_saved", {})
        if n not in saved:
            saved[n] = dict(self.programmer.get(n) or {})
        other = "tilt" if axis == "pan" else "pan"
        full = attr_domain(h, axis)
        self._set_programmer(n, axis, 0 if str(to) == "start" else full)
        if other in h["map"]:
            self._set_programmer(n, other, attr_domain(h, other) // 2)
        if "speed" in h["map"]:
            fast_first = (self.head_ranges(h).get("speed") or {}).get("fast_first")
            self._set_programmer(n, "speed", 0 if fast_first is not False else 255)
        for role, v in self._level_values(h, 100).items():
            self._set_programmer(n, role, v)
        gate = self._shutter_role(h)
        if gate:                              # lit and steady, never strobing
            self._set_programmer(n, gate, self._open_value(h, gate))
        return {"summary": f"#{n} {axis} to the {'start' if str(to) == 'start' else 'end'}"}

    def _a_motion_test_end(self, head=None, **_):
        """Give the head back exactly what it had before the test."""
        if head is None:
            raise ValueError("head is required")
        h = self._head(head)
        n = h["head_no"]
        saved = self.__dict__.setdefault("_motion_saved", {})
        if n in saved:
            before = saved.pop(n)
            if before:
                self.programmer[n] = before
            else:
                self.programmer.pop(n, None)
        return {"summary": f"#{n} back to what it was doing"}
