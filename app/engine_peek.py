"""Seeing a cue, a saved look or a button without playing it.

Two questions the screens ask, both answered on a copy of the desk's state
(`_stand_in`) so nothing that reaches the lights is ever touched:

- `peek`: what the whole rig would look like if this were played now - the
  live picture and the 3D show it while the pointer rests on it.
- `look_pics`: what each cue, look, button or palette is by itself, for the
  small pictures on them.

The desk's lock is held only while the copy is taken: the DMX never waits
for a picture.

Part of the Engine class (see app/engine.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import copy
import hashlib
import threading
import time

from app import starters
from app.engine_support import HTP_ROLES

PEEK_SECONDS = 4.0              # how much of a running effect is shown, over and over
PEEK_STEP = 0.1
PIC_BUDGET_S = 0.25             # at most this long on pictures per question; the screen asks on
PIC_MAX = 200                   # pictures asked for at once
PIC_COLOURS = 8                  # moments looked at to show an effect that turns all lights one colour after another
PIC_CELLS = 12                  # heads of one light on a picture

# the steps of a Copilot plan that are a look on the lights: played on the copy for its picture
# (the others - cues, the master, buttons, the timeline - are left out of it)
PLAN_LOOKS = {"set_colour", "set_intensity", "set_position", "set_attribute", "run_fx", "roam", "chase_colours", "locate",
              "stop_fx", "clear_programmer", "clear_selection", "select_all", "select_group", "select_heads", "select_query"}

# what the operator has on now, that a picture of a cue by itself leaves out
_BARE = ("highlight", "parked", "desk_strobe", "fader_vals", "sound_cfg", "_blind_live", "own_strobe",
         "_test_raw", "_motion_saved")


class PeekMixin:
    def _stand_in(self, bare: bool = False) -> "PeekMixin":
        """A copy of the desk to try something on: the same show and rig, its
        own programmer, effects, cue lists and buttons.  `bare`: with nothing
        running and everything at full."""
        with self.lock:
            s = copy.copy(self)
            d = s.__dict__
            # its own lists and tables (what is in them is only read)
            for k, v in list(d.items()):
                if type(v) in (dict, list, set):
                    d[k] = copy.copy(v)
            d["matching"] = None                     # (matching the lights is the desk's, not a picture's)
            d["prog_refs"] = copy.deepcopy(d.get("prog_refs") or {})
            s.programmer = {} if bare else {n: dict(r) for n, r in self.programmer.items()}
            s.fx = [] if bare else [self._fx_copy(f) for f in self.fx]
            s.selected = [] if bare else list(self.selected)
            s.quick_active = {} if bare else {k: {**r, "owners": set(r.get("owners") or ()),
                                                  "fx_ids": list(r.get("fx_ids") or [])}
                                              for k, r in self.quick_active.items() if not r.get("fx_layer")}
            s.playbacks = [dict(pb, follow=dict(pb.get("follow") or {}),
                                **({"active": False, "index": -1, "fade": None, "target": None} if bare else {}))
                           for pb in self.playbacks]
            if bare:
                s.master, s.speed_master, s.blackout = 100, 1.0, False
                s.groups = [{k: v for k, v in g.items() if k not in ("master", "master_seq")} for g in self.groups]
                s._prog_fade = None
                for k in _BARE:
                    d.pop(k, None)
        s.lock = threading.RLock()
        s.wake = threading.Condition()
        s._look_cache_lock = threading.Lock()
        s._look_cache = s._tick_vals = None
        s._handlers = {}
        s.history, s._undo, s._redo = [], [], []
        # nothing of the FX layer, no glide, no press still waiting for its beat
        s.fx_runs, s.fx_armed_until = {}, 0.0
        s.vis_source = {"source": "output", "playback": None}
        d["_glide"], d["_pt_glides"] = None, {}
        d["quick_pending"], d["quick_leases"], d["quick_rel"] = {}, {}, {}
        s._video_tick = lambda *_a, **_k: None         # the video player stays the desk's
        s._wake_streams = lambda *_a, **_k: None
        return s

    @staticmethod
    def _fx_copy(row: dict) -> dict:
        out = {}
        for k, v in row.items():
            out[k] = copy.deepcopy(v) if isinstance(v, (dict, list, set)) else v
        return out

    def _peek_apply(self, s, what: dict) -> tuple[set[int], str]:
        """Play `what` on the stand-in `s`: (the lights it is about, its name)."""
        fx_before = {f["id"] for f in s.fx}
        touched: set[int] = set()
        if what.get("cue") is not None:
            pb = s._playback(what.get("playback") or 1)
            i = next((i for i, c in enumerate(pb["stack"]) if str(c["n"]) == str(what["cue"])), None)
            if i is None:
                raise ValueError(f"no cue {what['cue']} in cue list {pb['n']}")
            cue = pb["stack"][i]
            s.programmer = {}
            s.fx = [f for f in s.fx if f.get("cue_pb") or f["id"] in
                    {x for r in s.quick_active.values() for x in r.get("fx_ids") or []}]
            target = s._scaled_cue({"values": s._tracked(pb, i)}, None)
            s._order += 1
            pb.update({"active": True, "index": i, "fade": None, "target": target, "target_mib": None,
                       "at": None, "xfade": None, "order": s._order, "level": int(pb.get("level") or 0) or 100})
            s._cue_fx_start(pb, cue)
            touched |= {int(n) for n, r in target.items() if r}
            name = cue.get("name") or f"Cue {cue['n']}"
        elif what.get("look") is not None:
            before = {n: dict(r) for n, r in s.programmer.items()}
            r = s._a_include_preset(n=what["look"], on=what.get("on"))
            touched |= {n for n, row in s.programmer.items() if before.get(n) != row}
            entry = s._by_number_or_name(s.presets, what["look"]) or {}
            touched |= set(entry.get("head_list") or []) if not s.selected else set(s.selected)
            name = r["name"]
        elif what.get("button"):
            btn = next((b for b in s.quick if b["id"] == what["button"]), None)
            if btn is not None and btn["kind"] == "preset":
                return self._peek_apply(s, {"look": btn["preset"]})
            if btn is not None and btn["kind"] == "go":
                pb = s._playback(btn["playback"])
                if pb["stack"]:
                    i = (btn["cue"] - 1 if btn.get("cue") else s._next_go_index(pb)[0]) % len(pb["stack"])
                    return self._peek_apply(s, {"cue": pb["stack"][i]["n"], "playback": pb["n"]})
            if btn is None or btn["kind"] not in s.LIGHT_KINDS:
                raise ValueError("that button has no picture")
            btn = {**btn, "fade_in": 0, "seconds": None}
            s.quick = [btn if b["id"] == btn["id"] else b for b in s.quick]
            s.quick_active.pop(btn["id"], None)
            s._quick_on(btn["id"])
            touched |= set(s._quick_heads(btn))
            name = btn["label"]
        elif what.get("palette") is not None:
            before = {n: dict(r) for n, r in s.programmer.items()}
            if not s.selected:
                # nobody picked: the lights it was saved on, else all that can take it
                p = s._by_number_or_name(s.palettes.get(str(what.get("kind"))) or [], what["palette"]) or {}
                roles = {r.split("@", 1)[0] for r in p.get("values") or {}}
                per = {int(n) for n in p.get("per") or {}}
                s.selected = [h["head_no"] for h in s.patch
                              if (h["head_no"] in per if per else roles & set(h["map"]))]
            r = s._a_include_palette(kind=what.get("kind"), palette=what["palette"])
            touched |= {n for n, row in s.programmer.items() if before.get(n) != row}
            name = str((s._by_number_or_name(s.palettes[r["kind"]], r["n"]) or {}).get("name") or "")
        elif what.get("starter"):
            s.programmer, s.fx = {}, []
            played, name = starters.play(s, str(what["starter"]))
            touched |= played
        elif what.get("steps") or what.get("ask"):
            from app import console_ai
            before = {n: dict(r) for n, r in s.programmer.items()}
            s.selected = list(self.selected)
            did = 0
            for call in console_ai.resolve(self._ask_steps(what), s):
                if call["action"] not in PLAN_LOOKS or call["params"].get("section"):
                    continue
                before_sel = list(s.selected)
                getattr(s, "_a_" + call["action"])(**call["params"])
                did += not call["action"].startswith(("select", "clear"))
                if call["action"] in ("set_colour", "set_intensity", "set_position", "set_attribute", "locate"):
                    touched |= set(before_sel)
            if not did:
                raise ValueError("nothing in that plan shows on the lights")
            touched |= {n for n, row in s.programmer.items() if before.get(n) != row}
            name = str(what.get("ask") or "The plan")
        elif what.get("fx"):
            r = s._a_run_fx(name=what["fx"], params=what.get("params") or {})
            name = str(r.get("label") or r.get("name") or what["fx"])
        else:
            raise ValueError("say what to show: a cue, a look, a button, a palette, a starter look, a plan or an effect")
        for f in s.fx:
            if f["id"] not in fx_before:
                touched |= set(f.get("heads") or [])
        return touched, name

    @staticmethod
    def _ask_steps(what: dict) -> list[dict]:
        """The Copilot's plan to look at: its steps, or the words the desk
        makes them of by itself (no AI is asked for a picture)."""
        from app import console_ai
        raw = {"reply": "", "steps": what["steps"]} if isinstance(what.get("steps"), list) \
            else console_ai._fallback(str(what.get("ask") or "")[:300])
        return console_ai._validate(raw)["steps"]

    def _peek_light_up(self, s, touched: set[int], what: dict) -> list[int]:
        """Something that only sets a colour, a place or a pattern shows
        nothing on lights that are off: they are shown lit.  Returns them."""
        dark = {r["n"] for r in s._looks(time.monotonic()) if r["a"] <= 0}
        lit = []
        cue = what.get("cue") is not None
        btn = next((b for b in s.quick if b["id"] == what.get("button")), None)
        if btn is not None and (btn["kind"] == "kill" or btn.get("kill")):
            return lit
        for h in s.patch:
            n = h["head_no"]
            if n not in touched or n not in dark or s._head_class(h) != "light":
                continue
            row = s.programmer.get(n) or {}
            if cue:                                    # a cue says what its lights do: only one with effects alone is lit
                pb = s._playback(what.get("playback") or 1)
                if (pb.get("target") or {}).get(n):
                    continue
            elif any(r in HTP_ROLES and not v for r, v in row.items()) and what.get("look") is not None \
                    and any(r in HTP_ROLES for r in (s._by_number_or_name(s.presets, what["look"]) or {}).get("values") or {}):
                continue                               # the look itself says off
            vals = {r: v for r, v in s._level_values(h, 100).items()}
            gate = s._shutter_role(h)
            if gate:
                vals[gate] = s._open_value(h, gate)
            s.programmer.setdefault(n, {}).update(vals)
            lit.append(n)
        return lit

    @staticmethod
    def _peek_row(r: dict) -> list:
        """A light on a picture: [number, level, colour, pan, tilt, zoom, its
        heads' colours] - without the empty end."""
        out = [r["n"], round(r["a"], 2), r["hex"], r.get("pan"), r.get("tilt"), (r.get("beam") or {}).get("zoom")]
        if r.get("cells"):
            out.append([c["hex"] for c in r["cells"]][:PIC_CELLS])
        while out[-1] is None:
            out.pop()
        return out

    def peek(self, what: dict) -> dict:
        """What the rig would look like with `what` played now: `rows` (every
        light, as the 3D's feed gives it) and, while something in it moves,
        `steps`: what changes every `dt` seconds, to play over and over.
        `alone`: only it, without what is on now (a small picture)."""
        s = self._stand_in(bare=bool((what or {}).get("alone")))
        touched, name = self._peek_apply(s, dict(what or {}))
        lit = self._peek_light_up(s, touched, what)
        s.blackout = False
        s.master = s.master or 100
        now = time.monotonic()
        rows = s._looks(now)
        steps: list[list] = []
        if s.fx:
            n = max(6, min(int(PEEK_SECONDS / PEEK_STEP), 1600 // max(1, len(rows))))
            dt = PEEK_SECONDS / n
            last = {r["n"]: self._peek_row(r) for r in rows}
            for k in range(1, n):
                step = []
                for r in s._looks(now + k * dt):
                    c = self._peek_row(r)
                    if last.get(r["n"]) != c:
                        last[r["n"]] = c
                        step.append(c)
                steps.append(step)
        return {"name": name, "rows": rows, "steps": steps, "dt": round(PEEK_SECONDS / (len(steps) + 1), 4) if steps else 0,
                "lights": sorted(touched), "lit": lit}

    # ------------------------------------------------------------------
    # the small pictures
    # ------------------------------------------------------------------
    def _pic_source(self, what: dict):
        """What a picture is drawn from (a change to it is a new picture)."""
        if what.get("cue") is not None:
            pb = self._playback(what.get("playback") or 1)
            i = next((i for i, c in enumerate(pb["stack"]) if str(c["n"]) == str(what["cue"])), None)
            return None if i is None else (self._tracked(pb, i), pb["stack"][i].get("fx"))
        if what.get("look") is not None:
            p = self._by_number_or_name(self.presets, what["look"])
            return p and (p.get("values"), p.get("fx"), p.get("head_list"), p.get("types"), p.get("each"))
        if what.get("starter"):
            return (str(what["starter"]), self.venue)
        if what.get("steps") or what.get("ask"):
            return (what.get("steps") or what["ask"], self.selected, self.venue)
        if what.get("button"):
            b = next((b for b in self.quick if b["id"] == what["button"]), None)
            return b if b and b["kind"] in self.LIGHT_KINDS else None
        if what.get("palette") is not None:
            return self._by_number_or_name(self.palettes.get(str(what.get("kind"))) or [], what["palette"])
        return None

    def look_pics(self, want: dict, have: dict | None = None) -> dict:
        """{key: {v, heads: [[number, level, colour, pan, tilt, zoom, cells]]}}
        for each `want` {key: what} whose picture isn't the one the screen
        has (`have` {key: v}).  None: nothing to show.  `more`: ask again."""
        out, more = {}, False
        have = have or {}
        t0 = time.monotonic()
        cache = self.__dict__.setdefault("_peek_pics", {})
        with self.lock:
            rig = hash((self.patch_rev, repr(self.groups), repr(self.moves), repr(self._steps()), repr(self._shapes())))
        for key, what in list((want or {}).items())[:PIC_MAX]:
            if not isinstance(what, dict):
                continue
            try:
                with self.lock:
                    src = self._pic_source(what)
                    v = src and hashlib.sha1(f"{rig}{src!r}".encode()).hexdigest()[:10]
                if not v:
                    if have.get(key):
                        out[key] = None
                    continue
                if have.get(key) == v:
                    continue
                hit = cache.get(key)
                if not hit or hit["v"] != v:
                    if time.monotonic() - t0 > PIC_BUDGET_S:
                        more = True
                        continue
                    if len(cache) > 4000:
                        cache.clear()
                    hit = cache[key] = {"v": v, "heads": self._look_pic(what)}
                out[key] = hit
            except (ValueError, KeyError, TypeError, RuntimeError):
                # a light gone while it was drawn, or a look with nothing for
                # this rig: no picture
                out[key] = None
        return {"pics": out, "more": more, "spans": self._pic_spans() if out else {}}

    def _pic_spans(self) -> dict:
        """{head: [pan from, pan to, tilt from, tilt to]} in degrees: how far
        the moving lights turn, to draw their beams the way they point."""
        out = {}
        for h in list(self.patch):
            if "pan" in h["map"] and "tilt" in h["map"]:
                off = h.get("align") or {}
                p, t = float(off.get("pan") or 0), float(off.get("tilt") or 0)
                a = self._aim_span(h)
                out[str(h["head_no"])] = [a[0] + p, a[1] + p, a[2] + t, a[3] + t]
        return out

    def _look_pic(self, what: dict) -> list[list]:
        s = self._stand_in(bare=True)
        touched, _name = self._peek_apply(s, what)
        self._peek_light_up(s, touched, what)
        mine = [h for h in s._frame_patch() if h["head_no"] in touched]
        s._frame_patch = lambda: mine
        # (an effect: a moment into it, where it has spread through the lights)
        now = time.monotonic()
        # (a strobe or a chase just then in its dark part: a little later)
        for at in (0.85, 0.9, 1.0, 1.15, 1.4) if s.fx else (0.0,):
            rows = s._looks(now + at)
            if any(r["a"] > 0.02 for r in rows):
                break
        lit = [r for r in rows if r["a"] > 0.02]
        if s.fx and len(lit) > 1 and len({r["hex"] for r in lit}) == 1:
            # all the lights go through the colours together (a rainbow): the
            # picture shows the colours it goes through, from left to right
            at = {n: i for i, n in enumerate(h["head_no"] for h in sorted(mine, key=lambda h: (h.get("x") or 0, h["head_no"])))}
            frames = [{r["n"]: r["hex"] for r in s._looks(now + i * 0.7)} for i in range(PIC_COLOURS)]
            if len({next(iter(f.values()), "") for f in frames}) > 2:
                for r in lit:
                    r["hex"] = frames[at[r["n"]] * PIC_COLOURS // len(at)].get(r["n"], r["hex"])
        return [self._peek_row(r) for r in rows]
