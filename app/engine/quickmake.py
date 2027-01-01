"""Making a button and changing it: from the programmer, from a list, its name, its looks.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import math
import time

from app.connect.merge import FX_OUTPUT_ROLES
from app.effects import fxlib as fxlib_mod, motion as motion_mod, pixels as pix_mod
from app.engine.base import _attr_role, _clamp, _fclamp, _hex_or_none, _truthy
from app.engine.support import HTP_ROLES, LASER_ROLES, ROLES
from app.lights import fixture_kind


class QuickMakeMixin:
    # ------------------------------------------------------------------
    # quick buttons: instant, MagicQ-style executor buttons
    # ------------------------------------------------------------------
    QUICK_KINDS = ("flash", "strobe", "colour", "kill", "fx", "go",
                   "release", "preset", "blackout",
                   # one of "My moves", by id (an edit to the move reaches it)
                   "move",
                   # anything at once: level / dim / colour / strobe /
                   # captured values / attributes / effects, on any lights
                   "custom",
                   # special effects: their own buttons, never a light's
                   "sfx", "fog", "laser", "fxkill", "arm",
                   # several things in a row (app/engine/several.py)
                   "several",
                   # control tiles on the buttons page: a fader, a pan/tilt
                   # pad, the tempo, a cue list, the effects' emergency stop
                   "fader", "xy", "tempo", "cuelist", "estop",
                   # page tiles: a heading, a jump to another page, a folder
                   # (opens a page, with a way back)
                   "label", "page", "folder")

    # buttons that do one thing and are done: no timer, no radio group
    ONE_SHOT_BUTTONS = frozenset({"go", "release", "preset", "arm", "fxkill", "several",
                                  "fader", "xy", "tempo", "cuelist", "estop", "label", "page", "folder"})

    FADER_OF = ("master", "speed", "playback", "group", "lights")

    LIGHT_FADERS = ("level", "master", "speed", "strobe")

    SPLITS = ("odd", "even", "left", "right")

    # the order an effect runs through its lights (the wave's direction)
    ORDERS = ("forward", "reverse", "centre_out", "ends_in")

    # what a button made from the programmer keeps
    KEEPS = ("intensity", "colour", "position", "beam")

    KEEP_WORDS = {"intensity": "Brightness", "colour": "Colour", "position": "Position", "beam": "Beam"}

    QUICK_PAGES = 32

    QUICK_SIZES = ("wide", "tall", "big")

    QUICK_ICONS = ("bolt", "sun", "moon", "star", "heart", "fire", "snow", "drop", "music",
                   "strobe", "spin", "sparkle", "eye", "stop", "up", "down",
                   "play", "pause", "wave", "circle", "beam", "smoke", "laser", "bulb",
                   "palette", "target", "crown", "diamond", "zap", "rocket", "mic", "party", "list")

    # how a tile LOOKS (saved with the button; none of it changes what it does)
    QUICK_SHAPES = ("rounded", "square", "pill", "circle")

    # outline: as the page has them; lights: the picture of the lights, always;
    # solid: its colour and its name, no picture
    QUICK_FILLS = ("outline", "lights", "solid", "glow")

    QUICK_ALIGN = ("left", "center", "right")   # a title's words

    QUICK_WORDS = 160                     # the most a title or note holds

    QUICK_TEXT = ("s", "m", "l", "xl")

    # the named sizes of old shows, as width x height
    SIZE_WH = {"wide": (2, 1), "tall": (1, 2), "big": (2, 2)}

    STYLE_KEYS = ("tint", "shape", "fill", "text", "align", "plain", "blink", "icon_only", "icon", "w", "h", "size")

    # a page's grid: buttons across, rows, row height (more across = smaller)
    QUICK_SLOTS = 144                     # the most a page can hold (12 x 12, 8 x 18...)

    QUICK_SUGGEST = 48                    # the most "Suggest buttons" puts on a page

    LAYOUT_DEFAULT = {"cols": 8, "rows": 3, "height": "fit"}

    def _quick_clean(self, raw: dict, page: int, slot: int) -> dict:
        kind = str(raw.get("kind") or "flash").lower()
        if kind not in self.QUICK_KINDS:
            raise ValueError(f"button kind must be one of {', '.join(self.QUICK_KINDS)}")
        mode = str(raw.get("mode") or ("hold" if kind in ("flash", "strobe", "kill", "blackout",
                                                          "sfx", "laser") else
                                       "latch" if kind in ("colour", "fx", "arm") else "tap")).lower()
        if mode not in ("hold", "latch", "tap"):
            raise ValueError("mode is hold, latch or tap")
        target = raw.get("target") if isinstance(raw.get("target"), dict) else {"all": True}
        clean_t: dict = {}
        if target.get("group") is not None:
            g = target["group"]
            if isinstance(g, str) and not g.strip().isdigit():
                # a group by its name ("My group") as well as its number
                hit = next((x for x in self.groups if str(x.get("name") or "").lower() == g.strip().lower()), None)
                if hit is None:
                    raise ValueError(f"no group called {g!r}")
                g = hit["n"]
            clean_t["group"] = int(g)
        elif target.get("auto"):
            clean_t["auto"] = str(target["auto"])[:40]
        elif target.get("heads"):
            clean_t["heads"] = sorted({int(h) for h in target["heads"]})[:512]
        elif target.get("type"):
            clean_t["type"] = str(target["type"])[:30]
        else:
            clean_t["all"] = True
        split = str(target.get("split") or "").lower()
        if split:
            if split not in self.SPLITS:
                raise ValueError(f"split is one of {', '.join(self.SPLITS)}")
            clean_t["split"] = split
        # a pattern over the lights in number order: "1100" = 2 on, 2 off
        pat = str(target.get("pattern") or "").strip()
        if pat:
            if not (2 <= len(pat) <= 8 and set(pat) <= {"0", "1"} and "1" in pat):
                raise ValueError("a pattern is 2-8 of 1 (on) and 0 (off), e.g. 1100")
            clean_t["pattern"] = pat
        btn = {"id": f"q{page}-{slot}", "page": page, "slot": slot,
               "label": str(raw.get("label") or kind.title())[:24] if kind != "label" else self._quick_words(raw.get("label")),
               "kind": kind, "mode": mode, "target": clean_t,
               "colour": _hex_or_none(raw.get("colour"))}
        # how the button LOOKS and BEHAVES, for every kind that stays on
        tint = _hex_or_none(raw.get("tint"))
        if tint:
            btn["tint"] = tint
        # the line under its name: the operator's own words, or nothing
        note = str(raw.get("note") or "").strip()[:40]
        if note:
            btn["note"] = note
        # its effects' own speed, and whether the Speed master moves them
        if kind in ("fx", "move", "custom"):
            if raw.get("rate") not in (None, "", 1, "1", 1.0):
                btn["rate"] = self._quick_rate_value(raw.get("rate"))
            if raw.get("free"):
                btn["free"] = True
        # a MIDI note (0-127) that plays it, from a pad or keyboard
        if raw.get("midi") not in (None, ""):
            note = int(_clamp(raw.get("midi"), -1, 128))
            if not 0 <= note <= 127:
                raise ValueError("a MIDI note is 0 to 127")
            btn["midi"] = note
        self._quick_clean_style(raw, btn)
        if raw.get("quant") not in (None, "", "page", "desk"):
            try:
                q = float(raw["quant"])
            except (TypeError, ValueError):
                q = -1.0
            if q not in self.QUANTS:
                raise ValueError("quant (fire on the beat) is 0 (as pressed), 0.5, 1, 2, 4, 8, 16 or 32 beats")
            btn["quant"] = q
        if kind in self.LIGHT_KINDS and _truthy(raw.get("base", False)):
            btn["base"] = True              # the show's base look: off takes its lights' colour buttons
        if kind not in self.ONE_SHOT_BUTTONS:
            if raw.get("exclusive") not in (None, ""):
                btn["exclusive"] = str(raw["exclusive"]).strip()[:20] or None
                if not btn["exclusive"]:
                    btn.pop("exclusive")
            if kind not in self.FX_BUTTONS and raw.get("seconds") not in (None, "", 0, "0"):
                btn["seconds"] = _fclamp(raw.get("seconds"), 0.1, 3600)
        if kind == "custom":
            self._quick_clean_custom(raw, btn)
        # a button made from the programmer HOLDS its lights: while it is on
        # the programmer can't change what it holds (turn it off first)
        if kind in ("custom", "fx", "move") and _truthy(raw.get("hold")):
            btn["hold"] = True
            if isinstance(raw.get("keeps"), str) and raw["keeps"].strip():
                btn["keeps"] = raw["keeps"].strip()[:80]
        # a key on the keyboard (one letter or digit) that plays it
        key = str(raw.get("key") or "").strip().lower()[:1]
        if key and key.isalnum():
            btn["key"] = key
        # brightness fades: in when pressed, out when let go
        if kind in ("flash", "custom", "kill"):
            for f in ("fade_in", "fade_out"):
                if raw.get(f) not in (None, "", 0, "0"):
                    try:
                        v = float(raw.get(f))
                    except (TypeError, ValueError):
                        raise ValueError(f"not a number: {raw.get(f)!r}") from None
                    btn[f] = round(min(30.0, max(0.05, v)), 2)
        if kind == "flash":
            btn["level"] = int(_clamp(raw.get("level", 100), 0, 100))
        if kind == "strobe":
            btn["hz"] = _fclamp(raw.get("hz", 10), 1, 30)
            # its speed from the strobe-speed fader on its lights (a group's
            # own strobe), or always its own Hz (a show strobe at 10 Hz)
            btn["follow_fader"] = _truthy(raw.get("follow_fader", False))
        if kind == "colour" and not btn["colour"]:
            raise ValueError("a colour button needs a colour")
        if kind == "fx":
            name, params = self._quick_fx_item(str(raw.get("fx") or ""), raw.get("params"))
            btn["fx"] = name
            if params:
                btn["params"] = params
        if kind in ("go", "release"):
            btn["playback"] = int(_clamp(raw.get("playback", 1), 1, len(self.playbacks) or 10))
            if raw.get("cue") not in (None, ""):
                btn["cue"] = int(raw["cue"])
        if kind == "preset":
            btn["preset"] = int(raw.get("preset") or 0)
        if kind == "fader":
            c = raw.get("control") if isinstance(raw.get("control"), dict) else {}
            what = str(c.get("what") or "master")
            if what not in self.FADER_OF:
                raise ValueError(f"a fader is one of {', '.join(self.FADER_OF)}")
            btn["control"] = {"what": what}
            if what in ("playback", "group"):
                btn["control"]["n"] = int(_clamp(c.get("n", 1), 1, 999))
            if what == "lights":
                # some lights' own fader: their brightness (lifts them from
                # dark, like a flash held at that level), a master (a share
                # of whatever they do), the speed of their effects and moves,
                # or how fast a strobe on them flashes
                mode = c.get("mode")
                btn["control"]["mode"] = mode if mode in self.LIGHT_FADERS else "level"
            if raw.get("default") not in (None, ""):
                # where its ↺ puts it back (the operator's own, 0-100)
                btn["default"] = int(_clamp(raw["default"], 0, 100))
            btn["mode"] = "tap"
        if kind == "cuelist":
            btn["playback"] = int(_clamp(raw.get("playback", 1), 1, len(self.playbacks) or 10))
            btn["mode"] = "tap"
        if kind in ("xy", "tempo", "estop"):
            btn["mode"] = "tap"
        if kind == "several":
            btn["steps"] = self._clean_steps_row(raw.get("steps") or [])
            if not btn["steps"]:
                raise ValueError("add at least one thing for this button to do")
            if any(s["action"] == "quick_press" and s["args"].get("id") == btn["id"] for s in btn["steps"]):
                raise ValueError("a button can't press itself")
            btn["mode"] = "tap"
        if kind == "move":
            mid = str(raw.get("move") or "")
            if not mid:
                raise ValueError("a saved-effect button needs one of the saved effects")
            btn["move"] = mid
        if kind in ("sfx", "fog", "laser") and raw.get("seconds") not in (None, ""):
            btn["seconds"] = _fclamp(raw.get("seconds"), 0.2, 600)
        if kind == "sfx" and raw.get("height") not in (None, ""):
            btn["height"] = _fclamp(raw.get("height"), 0, 100)     # a spark fountain's height
        if kind in self.PAGE_TILES:
            btn["mode"] = "tap"
            btn["target"] = {"all": True}
            if kind != "label":
                if raw.get("to_page") in (None, ""):
                    raise ValueError("a go-to-page or folder button needs the page it opens")
                btn["to_page"] = int(_clamp(raw["to_page"], 1, self.QUICK_PAGES))
                # and on the way: turn off what this page has on (preshow ->
                # show), and turn on some buttons (the show page's start)
                if _truthy(raw.get("release_here")):
                    btn["release_here"] = True
                ons = [str(x)[:12] for x in (raw.get("turn_on") or []) if str(x).strip()][:8]
                if ons:
                    btn["turn_on"] = ons
        if kind == "label" and raw.get("sits") == "side":
            btn["sits"] = "side"            # a name at the start of its row, not over the row below
        if kind == "label" and raw.get("align") not in (None, ""):
            if raw["align"] not in self.QUICK_ALIGN:
                raise ValueError(f"align is one of {', '.join(self.QUICK_ALIGN)}")
            btn["align"] = raw["align"]
        if slot > self.QUICK_SLOTS:
            btn["at"] = self._quick_at(raw.get("at"))
        if kind in ("fx", "move", "custom"):
            order = str(raw.get("order") or "forward").lower()
            if order not in self.ORDERS:
                raise ValueError(f"order is one of {', '.join(self.ORDERS)}")
            if order != "forward":
                btn["order"] = order
            off = raw.get("offset") if isinstance(raw.get("offset"), dict) else {}
            clean_o = {r: round(_fclamp(off[r], -540, 540), 1) for r in ("pan", "tilt")
                       if off.get(r) not in (None, "", 0, "0")}
            if clean_o:
                btn["offset"] = clean_o
        if kind == "custom" and isinstance(raw.get("keep"), (list, tuple)):
            keep = [k for k in self.KEEPS if k in raw["keep"]]
            if keep and len(keep) < len(self.KEEPS):
                btn["keep"] = keep
        if kind == "fog":
            btn["level"] = int(_clamp(raw.get("level", 100), 1, 100))
            btn.setdefault("seconds", 10.0)
        if kind == "laser" and isinstance(raw.get("values"), dict):
            btn["values"] = {str(k): int(_clamp(v, 0, 255)) for k, v in raw["values"].items()
                             if str(k) in LASER_ROLES}
        return btn

    def _quick_fx_item(self, name: str, rp) -> tuple[str, dict]:
        """One effect a button runs, checked: a library effect with its
        knobs, a roam (its zones), a saved shape or a step effect."""
        rp = rp if isinstance(rp, dict) else {}
        if name == "roam":
            # a roam made on the Effects tab: its zones, speed, size, beat
            zones = rp.get("zones") if isinstance(rp.get("zones"), list) else [rp.get("zones")] if rp.get("zones") else []
            zones = [str(z)[:40] for z in zones if z][:8]
            if not zones:
                raise ValueError("a roam button needs its zones")
            from app.room import roomsense as _rs
            from app.engine.roam import _ZONES_TL
            # a show being read in keeps its buttons as saved - a zone since
            # taken out of the room is said when the button is pressed, not
            # by the button silently gone
            found = [] if getattr(_ZONES_TL, "loading", False) else self._roam_zones(zones)
            if not getattr(_ZONES_TL, "loading", False):
                kinds = {z["id"]: z["kind"] for z in (_rs.zones(self.venue or {}))}
                bad = [z["name"] for z in found if kinds.get(z["id"]) in _rs.NO_ROAM]
                if bad:
                    raise ValueError(f"a roam button can't go over the {', '.join(bad)} (the DJ's eyes, the bar staff, "
                                     "the performers) - pick the dance floor or the crowd")
            p = {"zones": zones, "speed": _fclamp(rp.get("speed", 1.0), 0.05, 8),
                 "size": _fclamp(rp.get("size", 1.0), 0.2, 1.0)}
        elif name.startswith("shape:"):
            if not any(s["id"] == name[6:] for s in self._shapes()):
                raise ValueError(f"no shape {name[6:]!r}")
            p = {"speed": _fclamp(rp.get("speed", 0.25), 0.005, 2.0),
                 "size": _fclamp(rp.get("size", 30), 1, 270),
                 "spread": _fclamp(rp.get("spread", 0), 0, 720),
                 "direction": -1.0 if float(rp.get("direction") or 1) < 0 else 1.0}
        elif name.startswith("step:"):
            # one of the show's step effects (Effects tab -> New step effect…)
            if not any(f["id"] == name[5:] for f in self._steps()):
                raise ValueError(f"no step effect {name[5:]!r}")
            p = {}
        elif name.startswith("move:"):
            # one of My moves, by its id (an edit to the move reaches it)
            return name[:40], {}
        elif name.startswith("pix:"):
            # a painting: a gradient, a picture or drawing, a pixel pattern
            if name[4:] not in self.PIX_KINDS:
                raise ValueError(f"unknown painting {name[4:]!r}")
            p = {str(k): v for k, v in rp.items() if not str(k).startswith("_")
                 and isinstance(v, (str, int, float, bool, list)) and k not in ("heads", "group")}
            if name == "pix:matrix":
                pix_mod.clean_matrix(p.get("effect"), p.get("colours"), p.get("direction", "right"),
                                     p.get("size"), p.get("text", ""), p.get("each"))
            return name, p
        else:
            name = name.lower()
            if name not in fxlib_mod.FX:
                raise ValueError(f"unknown effect {name!r}")
            return name, self._quick_fx_params(name, rp)
        if rp.get("beats") not in (None, "", 0):
            p["beats"] = self._clean_beats(rp["beats"])
        return name, p

    def _quick_fx_params(self, name: str, params) -> dict:
        """The effect's own knobs a button keeps (speed, size, arc...)."""
        if not isinstance(params, dict):
            return {}
        known = fxlib_mod.defaults(name)
        out = {}
        if _truthy(params.get("across")):
            out["across"] = 1.0                 # a wave through a multi-head light's heads
        if isinstance(params.get("cells"), dict):
            # each head's own from / to (run_fx cleans them again)
            cells = {str(k): {a: float(x) for a, x in c.items() if a in ("pan_a", "pan_b", "tilt_a", "tilt_b")
                              and isinstance(x, (int, float)) and not isinstance(x, bool)}
                     for k, c in list(params["cells"].items())[:16] if str(k).isdigit() and isinstance(c, dict)}
            if any(cells.values()):
                out["cells"] = {k: c for k, c in cells.items() if c}
        if name in fxlib_mod.COLOUR_FX and params.get("colours"):
            cols = fxlib_mod.clean_colours(params["colours"])
            if cols:
                out["colours"] = cols           # its own colours to go through
        for k, v in params.items():
            if k in known and v not in (None, ""):
                try:
                    out[k] = float(v)
                except (TypeError, ValueError):
                    raise ValueError(f"not a number for {k}: {v!r}") from None
        return out

    def _quick_clean_custom(self, raw: dict, btn: dict) -> None:
        """A custom button: any mix of level, dim, colour, strobe, blackout,
        the same value on an attribute of every light, values captured
        per light, and up to four running effects."""
        if raw.get("level") not in (None, ""):
            btn["level"] = int(_clamp(raw["level"], 0, 100))
        if raw.get("dim") not in (None, ""):
            btn["dim"] = int(_clamp(raw["dim"], 0, 100))
        if raw.get("hz") not in (None, "", 0, "0"):
            btn["hz"] = _fclamp(raw["hz"], 0.5, 30)
        if _truthy(raw.get("kill")):
            btn["kill"] = True
        keep = lambda r: r in ROLES and r not in FX_OUTPUT_ROLES \
            and r not in ("unused", "raw") and not r.startswith(("laser_", "fx_"))
        attrs = raw.get("attrs") if isinstance(raw.get("attrs"), dict) else {}
        clean_a = {}
        for k, v in attrs.items():
            role = _attr_role(k) or str(k)
            if keep(role):
                clean_a[role] = int(_clamp(v, 0, 65535))
        if clean_a:
            btn["attrs"] = clean_a
        values = raw.get("values") if isinstance(raw.get("values"), dict) else {}
        clean_v: dict = {}
        for n, row in list(values.items())[:512]:
            if not isinstance(row, dict):
                continue
            r = {str(k): int(_clamp(v, 0, 65535)) for k, v in row.items() if keep(str(k))}
            if r:
                clean_v[str(int(n))] = r
        if clean_v:
            btn["values"] = clean_v
        fx_list = []
        for item in (raw.get("fx_list") or [])[:4]:
            if not isinstance(item, dict):
                continue
            name, params = self._quick_fx_item(str(item.get("name") or ""), item.get("params"))
            fx_list.append({"name": name, "params": params})
        if fx_list:
            btn["fx_list"] = fx_list
        if not any(k in btn for k in ("level", "dim", "hz", "kill", "attrs", "values", "fx_list")) \
                and not btn.get("colour"):
            raise ValueError("a custom button needs something to do: a level, a colour, "
                             "a strobe, a look captured from the programmer or an effect")

    def _quick_capture(self, raw: dict, live: bool = False) -> dict:
        """Fill a custom button from what the programmer holds now for its
        lights: every value (colour, position, gobo...) and the effects
        running on them (circles, chases...) - make it on stage, then
        make it a button."""
        t = raw.get("target") if isinstance(raw.get("target"), dict) else {}
        if not t or t.get("all"):
            heads = [n for n in self.programmer if self.programmer.get(n)] or \
                [n for f in self.fx for n in f.get("heads", [])]
        else:
            heads = self._target_heads(t)
        heads = sorted(set(heads))
        values = {}
        # live: what the lights show now - the cues up on the faders under
        # the programmer (a colour or a level from a cue counts too)
        under: dict[int, dict] = {}
        if live:
            for level, vals in reversed(self._active_playbacks(time.monotonic())):
                for k, row in (vals or {}).items():
                    try:
                        n = int(k)
                    except (TypeError, ValueError):
                        continue
                    if n not in heads or not level:
                        continue
                    dst = under.setdefault(n, {})
                    for role, v in (row or {}).items():
                        base = str(role).split("@")[0]
                        if base in HTP_ROLES:
                            dst[role] = max(dst.get(role, 0), int(round(v * level / 100)))
                        else:
                            dst[role] = v
        for n in heads:
            row = dict(under.get(n) or {})
            row.update(self.programmer.get(n) or {})
            if row:
                values[str(n)] = row
        fx_list = []
        # the programmer's own effects only: one another button (or the
        # timeline) is running on the same lights belongs to that button -
        # taken in, a colour button also ran the other's wave, and every
        # save of a button added another copy
        owned = {i for run in self.quick_active.values() for i in (run.get("fx_ids") or [])}
        for f in self.fx:
            if f.get("live") or f["id"] in owned:
                continue
            if not set(f.get("heads") or []) & set(heads) or len(fx_list) >= 4:
                continue
            p = {k: v for k, v in (f.get("params") or {}).items() if not str(k).startswith("_")}
            if f.get("roam"):
                # a roam keeps its zones (by id: they survive a rename)
                fx_list.append({"name": "roam", "params": dict(p, zones=[z["id"] for z in f["roam"]])})
            elif f.get("lib") == "shape" and p.get("shape"):
                fx_list.append({"name": "shape:" + str(p.pop("shape")), "params": p})
            elif f.get("lib") in fxlib_mod.FX:
                fx_list.append({"name": f["lib"], "params": p})
            elif f.get("pix") in self.PIX_KINDS:
                fx_list.append({"name": "pix:" + f["pix"], "params": p})
            elif f.get("steps"):
                fx_list.append({"name": "step:" + f["steps"], "params": {k: v for k, v in p.items() if k == "beats"}})
        keep = raw.get("keep") if isinstance(raw.get("keep"), (list, tuple)) else None
        if keep:
            keep = set(keep)
            values = {n: r for n, r in ((n, {k: v for k, v in row.items() if self._family(k) in keep})
                                        for n, row in values.items()) if r}
            fx_list = [i for i in fx_list if self._fx_family(i["name"]) in keep]
        if not values and not fx_list:
            raise ValueError("nothing to capture - set a look or start an effect on the lights first"
                             if not keep else "the programmer has none of that for these lights")
        out = dict(raw, kind="custom", values=values, fx_list=fx_list)
        out.pop("capture", None)
        if not t or t.get("all"):
            out["target"] = {"heads": heads}
        return out

    def _quick_words(self, v) -> str:
        """A title's words: as typed, its lines kept."""
        rows = [" ".join(x.split()) for x in str(v or "").replace("\r", "").split("\n")]
        return "\n".join(rows).strip()[:self.QUICK_WORDS] or "Title"

    @staticmethod
    def _quick_at(at) -> list[float]:
        """A free button's place and size, in grid places: [across, down, wide, high]."""
        try:
            x, y, w, h = (round(float(v), 3) for v in at)
        except (TypeError, ValueError):
            raise ValueError("a free button's place is [across, down, wide, high], in grid places") from None
        if not all(math.isfinite(v) for v in (x, y, w, h)):
            raise ValueError("a free button's place is four numbers")
        w, h = min(12.0, max(0.2, w)), min(12.0, max(0.15, h))
        return [round(min(12.0 - w, max(0.0, x)), 3), round(min(12.0 - h, max(0.0, y)), 3), w, h]

    def _quick_under_free(self, page: int, cols: int) -> set:
        """The grid places that lie under a freely placed button."""
        out = set()
        for b in self.quick:
            if b["page"] == page and b.get("at"):
                x, y, w, h = b["at"]
                for r in range(int(y + 0.08), int(math.ceil(y + h - 0.08))):
                    for c in range(int(x + 0.08), min(cols, int(math.ceil(x + w - 0.08)))):
                        out.add(r * cols + c + 1)
        return {s for s in out if s <= self.QUICK_SLOTS}

    def _quick_clean_style(self, raw: dict, btn: dict) -> None:
        """How a tile looks: its size in grid cells (1-12 across, 1-12 down;
        the old "wide" / "tall" / "big" still work), shape, fill, text
        size, the details line, blinking while on, an icon (or only the
        icon).  Defaults are not stored."""
        size = raw.get("size")
        if size not in (None, "", "normal") and size not in self.SIZE_WH:
            raise ValueError(f"size is one of normal, {', '.join(self.QUICK_SIZES)}")
        w, h = self.SIZE_WH.get(size, (1, 1))
        if raw.get("w") not in (None, "") or raw.get("h") not in (None, ""):
            try:
                w = int(raw.get("w") or 1)
                h = int(raw.get("h") or 1)
            except (TypeError, ValueError):
                raise ValueError("a tile is 1-12 buttons wide and 1-12 tall") from None
            if not (1 <= w <= self.QUICK_MAX_W and 1 <= h <= self.QUICK_MAX_H):
                raise ValueError("a tile is 1-12 buttons wide and 1-12 tall")
        if (w, h) != (1, 1):
            btn["w"], btn["h"] = w, h
            named = next((k for k, v in self.SIZE_WH.items() if v == (w, h)), None)
            if named:
                btn["size"] = named           # what older desks read
        for key, allowed, default in (("shape", self.QUICK_SHAPES, "rounded"), ("fill", self.QUICK_FILLS, "outline"),
                                      ("text", self.QUICK_TEXT, "m")):
            v = raw.get(key)
            if v in (None, "", default):
                continue
            if v not in allowed:
                raise ValueError(f"{key} is one of {', '.join(allowed)}")
            btn[key] = v
        for key in ("plain", "blink", "icon_only"):
            if _truthy(raw.get(key)):
                btn[key] = True
        if raw.get("icon") not in (None, ""):
            if raw["icon"] not in self.QUICK_ICONS:
                raise ValueError(f"icon is one of {', '.join(self.QUICK_ICONS)}")
            btn["icon"] = raw["icon"]
        if btn.get("icon_only") and not btn.get("icon"):
            btn.pop("icon_only")              # nothing to show but the name

    def _a_quick_style(self, ids=None, page=None, style=None, **_):
        """Give buttons the same look (Buttons -> right-click -> Copy look / Paste look):
        `style` is a button's look (shape, fill, colour, size, text...),
        `ids` the buttons, or `page` for every button on that page.  What
        they DO is not touched."""
        style = style if isinstance(style, dict) else {}
        look = {k: style.get(k) for k in self.STYLE_KEYS if k in style}
        if page is not None:
            page = int(_clamp(page, 1, self.QUICK_PAGES))
            want = {b["id"] for b in self.quick if b["page"] == page}
        else:
            want = {str(i) for i in (ids or [])}
        if not want:
            raise ValueError("which buttons? (ids, or a page)")
        done = 0
        out = []
        for b in self.quick:
            if b["id"] in want:
                # only what the look names changes (None takes it off)
                raw = dict(b)
                if "w" in look or "h" in look:
                    raw.pop("size", None)
                elif "size" in look:
                    raw.pop("w", None)
                    raw.pop("h", None)
                raw.update(look)
                b = self._quick_clean(raw, b["page"], b["slot"])
                done += 1
            out.append(b)
        self.quick = out
        return {"buttons": done, "summary": f"look applied to {done} button(s)"}

    def _a_quick_group_controls(self, group=None, page=None, **_):
        """A group's own controls on the buttons page, in one go: a Speed
        fader (its effects and moves), a Strobe button and a Strobe speed
        fader, side by side - each renamed like any button.  (Its level is
        the group's fader beside Blackout.)"""
        if group in (None, "") or isinstance(group, (dict, list, bool)):
            raise ValueError("which group? (its number)")
        g = self._group(group=group)
        target = {"group": g["n"]}
        page = int(_clamp(page or 1, 1, self.QUICK_PAGES))
        lay = {**self.LAYOUT_DEFAULT, **self._quick_layouts().get(str(page), {})}
        used = self._quick_taken(page, lay["cols"])
        tiles = [{"kind": "fader", "label": f"{g['name']} speed", "control": {"what": "lights", "mode": "speed"}, "default": 50},
                 {"kind": "strobe", "label": f"{g['name']} strobe", "mode": "hold", "hz": 10, "follow_fader": True},
                 {"kind": "fader", "label": f"{g['name']} strobe speed", "control": {"what": "lights", "mode": "strobe"}, "default": 31}]
        total = lay["cols"] * lay["rows"]
        start = next((s for s in range(1, total - len(tiles) + 2)
                      if all(s + i not in used for i in range(len(tiles)))), None)
        if start is None:
            raise ValueError(f"page {page} has no {len(tiles)} free buttons side by side - pick another page")
        ids = []
        # (the speed and strobe faders change nothing until they are moved)
        for i, t in enumerate(tiles):
            btn = self._quick_clean({**t, "label": t["label"][:24], "target": dict(target)}, page, start + i)
            self.quick.append(btn)
            ids.append(btn["id"])
        self.quick.sort(key=lambda b: (b["page"], b["slot"]))
        return {"ids": ids, "page": page,
                "summary": f"{g['name']}: speed, strobe and strobe speed on page {page}"}

    def _quick_taken(self, page: int, cols: int) -> set:
        """The places on a page with a button - or under a big one."""
        taken = set()
        for b in self.quick:
            if b["page"] == page:
                taken.add(b["slot"])
                if int(b.get("w") or 1) > 1 or int(b.get("h") or 1) > 1:
                    taken |= set(self._quick_cells(b, int(cols), self.QUICK_SLOTS))
        return taken | self._quick_under_free(page, int(cols))

    def _quick_free_slot(self, page=None) -> tuple[int, int]:
        """The first empty (page, slot), from `page` on (default page 1)."""
        start = int(_clamp(page or 1, 1, self.QUICK_PAGES))
        used = {(b["page"], b["slot"]) for b in self.quick}
        lays = self._quick_layouts()
        for p in range(start, self.QUICK_PAGES + 1):
            lay = {**self.LAYOUT_DEFAULT, **lays.get(str(p), {})}
            cols, rows = int(lay["cols"]), int(lay["rows"])
            # never inside a big button: the places it covers count as taken
            covered = set()
            for b in self.quick:
                if b["page"] == p and (int(b.get("w") or 1) > 1 or int(b.get("h") or 1) > 1):
                    covered |= set(self._quick_cells(b, cols, self.QUICK_SLOTS))
            covered |= self._quick_under_free(p, cols)
            # a place the page shows (one past its last row would be hidden)
            for sl in range(1, cols * rows + 1):
                if (p, sl) not in used and sl not in covered:
                    return p, sl
            # the page is full: a new row on it, when it can take one
            if p == start and (rows + 1) * cols <= self.QUICK_SLOTS:
                for sl in range(cols * rows + 1, cols * (rows + 1) + 1):
                    if (p, sl) not in used and sl not in covered:
                        self._a_quick_layout(page=p, rows=rows + 1)
                        return p, sl
        raise ValueError("no empty button left")

    def _a_quick_from_laser(self, heads=None, label="", page=None, **_):
        """A laser button from the laser look in the programmer (pattern,
        colour, size, movement, beams): on / off, output only while armed."""
        nums = [int(n) for n in (heads or [])]
        lasers = [h for h in self.patch if h["head_no"] in nums and any(r in LASER_ROLES for r in h["map"])]
        if not lasers:
            raise ValueError("select a laser first")
        values = {}
        for h in lasers:
            for role, v in (self.programmer.get(h["head_no"]) or {}).items():
                if role in LASER_ROLES and isinstance(v, (int, float)):
                    values.setdefault(role, int(v))
        spot = self._quick_free_slot(page)
        r = self._a_quick_set(page=spot[0], slot=spot[1], button={
            "kind": "laser", "mode": "latch", "label": str(label or "Laser look")[:24],
            "target": {"heads": [h["head_no"] for h in lasers]}, "values": values})
        r["summary"] = f"laser button {spot[0]}.{spot[1]}: {r['button']['label']}"
        return r

    def _a_quick_fx_defaults(self, page=2, replace=False, **_):
        """Fill a page with this rig's special-effect buttons: ARM, Kill
        FX, and fire / fog / laser buttons per kind of effect."""
        page = int(_clamp(page, 1, self.QUICK_PAGES))
        if any(b["page"] == page for b in self.quick) and not _truthy(replace):
            raise ValueError(f"page {page} already has buttons")
        kinds: dict[str, int] = {}
        for h in self.patch:
            if self._head_class(h) != "light":
                t = fixture_kind.describe(h)["type"]
                kinds[t] = kinds.get(t, 0) + 1
        if not kinds:
            raise ValueError("no lasers or special effects are patched")
        self.quick = [b for b in self.quick if b["page"] != page]
        plan = [{"kind": "arm", "label": "ARM FX"}, {"kind": "fxkill", "label": "KILL FX"}]
        names = {"confetti": "Confetti", "co2": "CO2", "flame": "Flame", "spark": "Sparks",
                 "sfx": "Effect", "laser": "Laser", "atmos": "Fog"}
        for t in sorted(kinds, key=lambda k: -kinds[k]):
            nm = names.get(t, t.title())
            target = {"type": t}
            if t == "confetti":
                plan += [{"kind": "sfx", "label": "Confetti shot", "mode": "tap", "target": target},
                         {"kind": "sfx", "label": "Confetti (hold)", "mode": "hold", "target": target},
                         {"kind": "sfx", "label": "Confetti on/off", "mode": "latch", "target": target}]
            elif t in ("co2", "flame", "spark", "sfx"):
                plan += [{"kind": "sfx", "label": f"{nm} 1 s", "mode": "tap", "seconds": 1, "target": target},
                         {"kind": "sfx", "label": f"{nm} (hold)", "target": target}]
            elif t == "laser":
                plan += [{"kind": "laser", "label": "Laser (hold)", "target": target},
                         {"kind": "laser", "label": "Laser on/off", "mode": "latch", "target": target}]
            elif t == "atmos":
                plan += [{"kind": "fog", "label": "Fog 10 s", "mode": "tap", "seconds": 10, "target": target},
                         {"kind": "fog", "label": "Fog (hold)", "mode": "hold", "seconds": 60, "target": target},
                         {"kind": "fog", "label": "Haze 30%", "mode": "latch", "level": 30,
                          "seconds": 600, "target": target}]
        made = []
        for slot, raw in enumerate(plan[:self.QUICK_SUGGEST], start=1):
            btn = self._quick_clean(raw, page, slot)
            self.quick.append(btn)
            made.append(btn)
        self.quick.sort(key=lambda b: (b["page"], b["slot"]))
        return {"buttons": len(made), "summary": f"page {page}: {len(made)} FX buttons"}

    def _a_quick_defaults(self, page=None, replace=False, count=None, focus=None, free=False, **_):
        """Fill a page with buttons that suit this rig: flash and strobe
        per type of light, colour bumps, a kill, effects and GO.  `count`:
        only the N most useful ("build me 8 buttons"); `focus`: strobe /
        colour / effects / movement.  `free`: on the first empty page
        (else page 1)."""
        if page in (None, "", 0) and not _truthy(free):
            page = 1
        if page in (None, "", 0):
            used = {b["page"] for b in self.quick}
            page = next((p for p in range(1, self.QUICK_PAGES + 1) if p not in used), None)
            if page is None:
                raise ValueError("every page has buttons - say which page to replace")
        page = int(_clamp(page, 1, self.QUICK_PAGES))
        if any(b["page"] == page for b in self.quick) and not _truthy(replace):
            raise ValueError(f"page {page} already has buttons")
        self.quick = [b for b in self.quick if b["page"] != page]
        types: dict[str, int] = {}
        for h in self.patch:
            role = fixture_kind.design_role(h)
            types[role] = types.get(role, 0) + 1
        label = {"spot": "Movers", "beam": "Beams", "wash": "Washes", "par": "PARs",
                 "bar": "Bars", "generic": "Lights"}
        plan = [{"kind": "flash", "label": "Flash all", "colour": "#ffffff"},
                {"kind": "strobe", "label": "Strobe all", "hz": 12},
                {"kind": "kill", "label": "Kill all"},
                {"kind": "strobe", "label": "Slow strobe", "hz": 4}]
        for role in sorted(types, key=lambda r: -types[r])[:4]:
            name = label.get(role, role.title())
            plan.append({"kind": "flash", "label": f"Flash {name}", "target": {"type": role}})
            plan.append({"kind": "strobe", "label": f"Strobe {name}", "target": {"type": role}, "hz": 10})
        for hexc, nm in (("#ff0000", "Red"), ("#0033ff", "Blue"), ("#ffffff", "White"),
                         ("#ff00cc", "Magenta"), ("#00c8ff", "Cyan"), ("#ffb000", "Amber")):
            plan.append({"kind": "colour", "label": f"All {nm}", "colour": hexc, "mode": "hold"})
        movers = any("pan" in h["map"] or "tilt" in h["map"] for h in self.patch)
        if focus and count in (None, "", 0):
            count = self.QUICK_SUGGEST
        for fx_name in ("rainbow", "dimmer_chase", "sparks", "circle"):
            if fx_name in fxlib_mod.FX and (fx_name != "circle" or movers or count is None):
                plan.append({"kind": "fx", "label": fxlib_mod.FX[fx_name]["label"], "fx": fx_name})
        plan.append({"kind": "go", "label": "GO list 1", "playback": 1})
        plan.append({"kind": "blackout", "label": "Blackout (hold)"})
        if count not in (None, "", 0):
            plan = self._quick_ranked(plan, int(_clamp(count, 1, self.QUICK_SUGGEST)), focus, movers)
        made = []
        for slot, raw in enumerate(plan[:self.QUICK_SUGGEST], start=1):
            btn = self._quick_clean(raw, page, slot)
            self.quick.append(btn)
            made.append(btn)
        self.quick.sort(key=lambda b: (b["page"], b["slot"]))
        summary = f"page {page}: {len(made)} buttons for this rig"
        fx_page = 2 if page != 2 else 3
        if any(self._head_class(h) != "light" for h in self.patch) \
                and not any(b["page"] == fx_page for b in self.quick):
            r = self._a_quick_fx_defaults(page=fx_page)
            summary += f"; {r['summary']}"
        return {"buttons": len(made), "summary": summary}

    # what each programmer action changes, for the hold lock
    _HOLD_MOVE = frozenset({"set_position", "aim_at", "aim_spot", "nudge", "fan", "roam",
                            "run_shape", "move_range", "follow_set"})

    _HOLD_COLOUR = frozenset({"set_colour", "chase_colours", "run_gradient", "run_media"})

    _COLOUR_ROLES = frozenset({"red", "green", "blue", "white", "amber", "uv", "lime", "cyan", "magenta",
                               "yellow", "wheel", "wheel2", "cto", "hue", "saturation"})

    def _hold_check(self, name: str, params: dict) -> None:
        """Refuse a programmer change on lights a HOLD button holds now:
        "turn the button off first" - it would otherwise do nothing you
        can see (the button overrides it) and surprise you when it's off."""
        if not self.quick_active:
            return
        touch: set = set()
        if name == "spread":
            what = str(params.get("attribute") or "level").lower()
            role = _attr_role(what)
            touch = {"_colour"} if what in ("colour", "hue") or role in self._COLOUR_ROLES else {role or what}
        elif name in self._HOLD_MOVE:
            touch = set(self.MOVE_ROLES)
        elif name in self._HOLD_COLOUR:
            touch = {"_colour"}
        elif name in ("set_attribute", "set_attr_range"):
            role = _attr_role(params.get("attribute") or params.get("role") or "")
            if role:
                touch = {"_colour"} if role in self._COLOUR_ROLES else {role}
        elif name == "move_play" and self._fx_family(f"move:{params.get('id')}") != "beam":
            touch = {"position": set(self.MOVE_ROLES), "colour": {"_colour"},
                     "intensity": {"dimmer"}}[self._fx_family(f"move:{params.get('id')}")]
        elif name == "run_fx" and str(params.get("name") or "").lower() in motion_mod.ALL_KINDS:
            touch = set(self.MOVE_ROLES)
        elif name == "run_fx" and fxlib_mod.FX.get(str(params.get("name") or "").lower(), {}).get("group") == "colour":
            touch = {"_colour"}
        elif name == "run_fx" and fxlib_mod.FX.get(str(params.get("name") or "").lower(), {}).get("group") == "dimmer":
            touch = {"dimmer"}
        elif name == "set_intensity":
            touch = {"dimmer"}
        elif name in ("include_palette", "include_preset"):
            touch = {"*"}
        if not touch:
            return
        held = self.held_by_buttons()
        if not held:
            return
        heads = params.get("heads") or params.get("heads_in") or ([params["head"]] if params.get("head") else None)
        if params.get("group") is not None:
            g = next((g for g in self.groups if str(g["n"]) == str(params["group"])), None)
            heads = g["heads"] if g else []
        if isinstance(heads, (int, str)):
            heads = [heads]
        try:
            nums = [int(x) for x in heads] if heads else list(self.selected)
        except (TypeError, ValueError):
            return
        hit, label = [], None
        for n in nums:
            if n not in held:
                continue
            lbl, roles = held[n]
            have = {"_colour" if r in self._COLOUR_ROLES else r for r in roles}
            if "*" in touch or touch & have:
                hit.append(n)
                label = label or lbl
        if hit:
            what = "movement" if touch <= set(self.MOVE_ROLES) else "colour" if touch == {"_colour"} \
                else "brightness" if touch == {"dimmer"} else "settings"
            lights = f"light {hit[0]}" if len(hit) == 1 else f"{len(hit)} lights"
            raise ValueError(f"the button “{label}” holds the {what} of {lights} - turn it off to change them")

    def _family(self, role: str) -> str:
        """Which part of a look a channel is: intensity, colour, position
        or beam (gobo, zoom, prism...)."""
        base = str(role).split("@")[0]
        if base in HTP_ROLES or base in ("shutter", "strobe"):
            return "intensity"
        if base in self._COLOUR_ROLES:
            return "colour"
        if base.removesuffix("_fine") in self.MOVE_ROLES:
            return "position"
        return "beam"

    def _fx_family(self, name: str) -> str:
        if str(name).startswith("pix:"):
            return "colour"             # a painting: colour, pixel by pixel
        if str(name).startswith("move:"):
            mv = next((m for m in self.moves if m["id"] == str(name)[5:]), None)
            name = mv["lib"] if mv else "circle"
        if name in motion_mod.ALL_KINDS or name == "roam" or str(name).startswith("shape:"):
            return "position"
        grp = (fxlib_mod.FX.get(name) or {}).get("group")
        return {"colour": "colour", "dimmer": "intensity"}.get(grp, "beam")

    def _colour_only(self, btn: dict) -> bool:
        """A button that only sets colour (a Colour button, or one made from
        the programmer that keeps just the colour)."""
        if btn.get("kind") == "colour":
            return True
        return btn.get("kind") == "custom" and not btn.get("hz") and not btn.get("kill") \
            and self._button_families(btn) == ["colour"]

    def _button_families(self, btn: dict) -> list[str]:
        """What a button sets, as families (a colour-only button: ["colour"])."""
        fams = {self._family(r) for row in (btn.get("values") or {}).values() for r in row}
        fams |= {self._family(r) for r in btn.get("attrs") or {}}
        fams |= {self._fx_family(i.get("name") or "") for i in btn.get("fx_list") or []}
        if btn.get("colour"):
            fams.add("colour")
        if btn.get("level") is not None or btn.get("dim") is not None:
            fams.add("intensity")
        return [k for k in self.KEEPS if k in fams]

    def _button_keeps(self, btn: dict, nums: list[int]) -> str:
        """The tile's line: "Colour · 4 lights", "Colour + Position · 1 light"."""
        fams = " + ".join(self.KEEP_WORDS[k] for k in self._button_families(btn)) or "Look"
        return f"{fams} · {len(nums)} light{'' if len(nums) == 1 else 's'}"[:80]

    def _button_holds_text(self, btn: dict) -> list[str]:
        """What a captured button keeps, in words: "brightness 40%",
        "colour #00ff00", "Rainbow", "roam", "gobo"..."""
        what = []
        rows = list((btn.get("values") or {}).values())
        roles = {str(r).split("@")[0] for row in rows for r in row}
        dims = [v for row in rows for r, v in row.items() if str(r).split("@")[0] == "dimmer"]
        if dims:
            what.append(f"brightness {round(max(dims))}%")
        names = [i.get("name") or "" for i in btn.get("fx_list") or []]
        if roles & self._COLOUR_ROLES:
            what.append("colour")
        for n in names:
            if n in fxlib_mod.FX:
                what.append(fxlib_mod.FX[n]["label"])
            elif n == "roam":
                what.append("roam")
            elif n.startswith("shape:"):
                what.append("shape")
            elif n.startswith("move:"):
                what.append("movement")
            elif n.startswith("step:"):
                what.append("step effect")
            elif n.startswith("pix:"):
                what.append({"pix:gradient": "gradient", "pix:media": "picture"}.get(n, "pixel pattern"))
        if self._button_moves(btn) and not any(n == "roam" or n.startswith(("shape:", "move:")) or n in motion_mod.ALL_KINDS for n in names):
            what.append("movement")
        elif roles & set(self.MOVE_ROLES) and not self._button_moves(btn):
            what.append("position")
        beam = roles - self._COLOUR_ROLES - set(self.MOVE_ROLES) - set(HTP_ROLES) - {"pan_fine", "tilt_fine", "shutter", "strobe"}
        if beam:
            what.append(", ".join(sorted(beam)[:4]))
        return what

    def _name_it(self, nums: list[int], keep=()) -> str:
        """A name for what these lights do now, when none was given: its
        colour, or colours, and its movement ("Amber circle")."""
        from app.effects.colournames import colour_name
        heads, seen, moves = [h for h in self.patch if h["head_no"] in set(nums)], [], []
        if not keep or "colour" in keep:
            for hx in self._look_hexes(heads, lambda h: self.programmer.get(h["head_no"])):
                w = colour_name(hx).lower()
                if w not in seen and w != "off":
                    seen.append(w)
        for f in self._programmer_fx():
            if set(f.get("heads") or []) & set(nums) and f.get("lib") in fxlib_mod.FX and (not keep or self._fx_family(f["lib"]) in keep):
                moves.append(fxlib_mod.FX[f["lib"]]["label"].lower())
        name = " ".join([" and ".join(seen[:1 if moves else 2])] + moves[:1]).strip() or "my look"
        name, k = (name[0].upper() + name[1:])[:22].strip(), 2
        have = {str(b.get("label") or "").lower() for b in self.quick}
        base = name
        while name.lower() in have:
            name, k = f"{base[:21]} {k}", k + 1
        return name

    def _a_quick_from_programmer(self, label="", page=1, heads=None, group=None, on=True, keep=None, slot=None, **_):
        """Make a button of what the selected lights do now - position,
        colour, gobo..., and the movement or effects running on them - and
        turn it on: it holds those lights (the programmer lets go of them)
        until it is turned off."""
        if group not in (None, ""):
            target = {"group": int(group)}
            nums = self._target_heads(target)
        else:
            nums = [int(x) for x in (heads or self.selected)]
            target = {"heads": nums}
        if not nums:
            raise ValueError("select the lights first")
        want = [k for k in self.KEEPS if k in (keep or [])] if isinstance(keep, (list, tuple)) else []
        raw = self._quick_capture({"label": str(label or "").strip()[:24] or self._name_it(nums, want), "kind": "custom", "mode": "latch",
                                   "target": target, "hold": True, **({"keep": want} if want else {})},
                                  live=True)
        res = self._a_quick_set(page=page, slot=slot if slot not in (None, "") else "free", button=raw)
        key = res.get("id") or next((b["id"] for b in reversed(self.quick) if b["label"] == raw["label"]), None)
        # the programmer lets go of what the button has now (of a colour-only
        # button, only the colour: the movement stays in the programmer)
        btn = next((b for b in self.quick if b["id"] == key), {})
        self._programmer_let_go(nums, btn)
        if _truthy(on) and key:
            self._quick_on(key, owner="hand")
        what = self._button_holds_text(btn)
        if btn:
            btn["keeps"] = self._button_keeps(btn, nums)     # the tile says what it holds
        where = f"Buttons page {btn.get('page')}, slot {btn.get('slot')}"
        return {"id": key, "summary": f"button “{btn.get('label', label)}” is on ({where}) - it holds {len(nums)} light(s)"
                + (f" ({', '.join(what)})" if what else "") + "; turn it off to change them"}

    def _programmer_let_go(self, nums: list[int], btn: dict) -> None:
        fams = set(btn.get("keep") or self.KEEPS)
        mine = {f["id"] for f in self._programmer_fx() if not f.get("live") and set(f.get("heads") or []) & set(nums)
                and self._fx_family(f.get("lib") or "") in fams}
        self.fx = [f for f in self.fx if f["id"] not in mine]
        for n in nums:
            row = {k: v for k, v in (self.programmer.get(n) or {}).items() if self._family(k) not in fams}
            if row:
                self.programmer[n] = row
            else:
                self.programmer.pop(n, None)

    # -- a button opened in the programmer, changed, and saved back -----------
    EDITABLE = frozenset({"custom", "colour", "flash", "fx", "move"})

    def _a_quick_edit(self, id=None, **_):
        """Open a button in the programmer: its lights selected, its values
        and effects in the programmer, so it can be changed on stage and
        saved back with Update button (quick_update)."""
        btn = next((b for b in self.quick if b["id"] == str(id)), None)
        if not btn:
            raise ValueError(f"no button {id}")
        if btn["kind"] not in self.EDITABLE:
            raise ValueError("only a look, colour, flash, effect or move button can be edited in Program")
        self._quick_off(btn["id"], force=True, fade=False)
        nums = self._quick_heads(btn)
        if not nums:
            raise ValueError("this button has no lights in the patch")
        for f in [f for f in self._programmer_fx() if not f.get("live") and set(f.get("heads") or []) & set(nums)]:
            self.fx = [x for x in self.fx if x["id"] != f["id"]]
        for n in nums:
            self.programmer.pop(n, None)
            head = self._head(n)
            row = dict((btn.get("values") or {}).get(str(n)) or {})
            row.update({r: v for r, v in (btn.get("attrs") or {}).items() if r in head["map"]})
            if btn.get("colour"):
                row.update(self._colour_values(head, btn["colour"]))
            if btn.get("level") is not None:
                row.update(self._level_values(head, int(btn["level"])))
            if row:
                self.programmer[n] = row
        self.selected = list(nums)
        wanted = (btn.get("fx_list") or []) if btn["kind"] == "custom" else \
            [{"name": btn["fx"], "params": btn.get("params") or {}}] if btn["kind"] == "fx" else []
        if btn["kind"] == "move":
            mv = next((m for m in self.moves if m["id"] == btn.get("move")), None)
            wanted = [{"name": mv["lib"], "params": mv["params"]}] if mv else []
        for item in [i for i in map(self._quick_move_item, wanted) if i]:
            ip = item.get("params") or {}
            try:
                if item["name"] == "roam":
                    self._a_roam(zones=ip.get("zones"), heads=nums, speed=ip.get("speed", 1.0),
                                 size=ip.get("size", 1.0), beats=ip.get("beats"))
                elif item["name"].startswith("shape:"):
                    self._a_run_shape(id=item["name"][6:], heads=nums, **ip)
                elif item["name"].startswith("step:"):
                    self._a_step_fx_run(id=item["name"][5:], heads=nums, beats=ip.get("beats"))
                elif item["name"].startswith("pix:"):
                    self._pix_run(item["name"][4:], ip, nums)
                else:
                    self._a_run_fx_named(item["name"], ip, None, nums, None)
            except ValueError:
                pass
        self.quick_editing = btn["id"]
        return {"id": btn["id"], "heads": nums,
                "summary": f"“{btn['label']}” is open in Program: change it there, then press Update button"}

    def _a_quick_update(self, id=None, cancel=False, **_):
        """Save what the programmer holds for a button's lights back into
        it (the button opened with quick_edit): same place, name and look;
        only the families it had (or what is there now) go in."""
        key = str(id or self.__dict__.get("quick_editing") or "")
        btn = next((b for b in self.quick if b["id"] == key), None)
        if _truthy(cancel):
            self.quick_editing = None
            return {"summary": "button not changed"}
        if not btn:
            raise ValueError("no button is being edited in Program")
        carry = ("label", "note", "mode", "exclusive", "base", "seconds", "quant", "key", "midi", "rate", "free",
                 "fade_in", "fade_out", "hold", "order", "offset", *self.STYLE_KEYS)
        raw = {k: btn[k] for k in carry if k in btn}
        raw.update(kind="custom", target=dict(btn.get("target") or {"all": True}))
        if btn.get("keep") or btn["kind"] == "colour":
            raw["keep"] = list(btn.get("keep") or ["colour"])
        raw = self._quick_capture(raw)
        new = self._quick_clean(raw, btn["page"], btn["slot"])
        nums = self._quick_heads(new)
        new["keeps"] = self._button_keeps(new, nums)
        self.quick = [new if b["id"] == key else b for b in self.quick]
        self.quick_editing = None
        self._programmer_let_go(nums, new)
        return {"id": key, "button": new, "summary": f"button “{new['label']}” updated ({new['keeps']})"}
