"""Quick buttons (MagicQ-style executors): pressing and playing them.
(Their pages, layouts, profiles and My moves: engine/quickpages.py.)

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import math
import time

from app.engine.base import _clamp, _truthy


class QuickMixin:

    FX_BUTTONS = frozenset({"sfx", "fog", "laser", "fxkill", "arm"})

    PAGE_TILES = frozenset({"label", "page", "folder"})
    # buttons that act on lights (a "one at a time" tag works per lights for these)
    LIGHT_KINDS = frozenset({"flash", "strobe", "colour", "kill", "fx", "move", "custom"})


    # on the beat: a press waits for the next half beat / beat / 2 beats / bar
    QUANTS = (0.0, 0.5, 1.0, 2.0, 4.0, 8.0, 16.0, 32.0)      # ... 2 bars, 4 bars, a phrase (8 bars)
    # these act the moment they are touched, whatever the setting
    NO_QUANT = frozenset({"fxkill", "arm", "estop", "tempo", "fader", "xy"})
    # pressed this late after the beat still counts as on it (seconds)
    QUANT_LATE_S = 0.08


    QUICK_FACES = ("lights", "solid")     # how a page's buttons look (quick_layout face)
    QUICK_MAX_W, QUICK_MAX_H = 12, 12

    # a button put down freely has a number past the grid's own, and `at`:
    # its place and size in grid places ([2.5, 0, 1, 1]: halfway between the
    # third and the fourth across)
    QUICK_LAST = 288
    QUICK_COLS = tuple(range(2, 13))
    QUICK_HEIGHTS = ("s", "m", "l", "xl", "fit")      # fit: the rows share the space


    def _a_group_flash(self, heads=None, group=None, auto=None, down=True, level=100, **_):
        """Flash some lights while held (a group chip held down): full up
        over everything else, the same as a flash button, never stored."""
        key = "flash:chip"
        if not _truthy(down):
            self.quick_active.pop(key, None)
            return {"active": False, "summary": "flash released"}
        target = {"group": group} if group is not None else {"auto": auto} if auto else {"heads": heads or []}
        nums = self._heads_for_target(target)
        if not nums:
            raise ValueError("no lights to flash")
        btn = {"id": key, "kind": "flash", "mode": "hold", "level": int(_clamp(level, 0, 100)),
               "label": "Flash", "target": target}
        self.quick_active[key] = {"since": time.monotonic(), "heads": nums, "owners": {"hand"},
                                  "fx_ids": [], "btn": btn}
        return {"active": True, "heads": len(nums), "summary": f"flashing {len(nums)} light(s)"}


    def _quant_of(self, btn: dict) -> float:
        """Beats a press of this button waits for: its own setting, else
        the desk's (Buttons page -> On the beat)."""
        if btn["kind"] in self.NO_QUANT:
            return 0.0
        q = btn.get("quant")
        return float(self.__dict__.get("quick_quant", 0.0) if q is None else q)

    def _a_quick_quant(self, beats=0, **_):
        """Every button (that doesn't say otherwise) fires on the next
        beat (1), bar (4), half beat or 2 beats; 0 = as pressed."""
        try:
            q = float(beats or 0)
        except (TypeError, ValueError):
            q = -1.0
        if q not in self.QUANTS:
            raise ValueError("beats is 0 (as pressed), 0.5, 1, 2, 4 (a bar), 8, 16 or 32 (a phrase)")
        self.quick_quant = q
        word = {0.0: "as pressed", 0.5: "on the next half beat", 1.0: "on the next beat",
                2.0: "on the next 2 beats", 4.0: "on the next bar", 8.0: "on the next 2 bars",
                16.0: "on the next 4 bars", 32.0: "on the next phrase"}[q]
        return {"quant": q, "summary": f"buttons fire {word}"}

    # A phone holding a hold button checks in every second while it holds
    # (quick_alive).  Heard nothing for this long - locked, out of Wi-Fi,
    # the browser closed with a finger still down - the desk lets go itself:
    # a light never stays stuck on because a phone went quiet.
    LEASE_S = 3.0

    def _a_quick_alive(self, client=None, **_):
        """A phone holding buttons is still there (see LEASE_S)."""
        now = time.monotonic()
        n = 0
        for lease in (self.__dict__.get("quick_leases") or {}).values():
            if lease["client"] == str(client or ""):
                lease["at"] = now
                n += 1
        return {"holding": n}

    def _quick_lease_tick(self, now: float | None = None) -> None:
        leases = self.__dict__.get("quick_leases")
        if not leases:
            return
        now = time.monotonic() if now is None else now
        for key, lease in list(leases.items()):
            if now - lease["at"] > self.LEASE_S:
                leases.pop(key, None)
                try:
                    self._a_quick_press(id=key, down=False, immediate=True)
                    self._log("quick_press", True, None, f"{key}: let go - the phone holding it went quiet")
                except ValueError:
                    pass

    def _quick_pending_tick(self, now: float | None = None) -> None:
        """Fire the presses waiting for their beat, and let go of the ones
        released before it came (after a quarter beat on)."""
        self._quick_lease_tick(now)
        self._several_tick(now)
        pend = self.__dict__.get("quick_pending")
        rel = self.__dict__.get("quick_rel")
        if not pend and not rel:
            return
        now = time.monotonic() if now is None else now
        b = self._tempo().beats(now)
        rel = self.__dict__.setdefault("quick_rel", {})
        for key, p in list((pend or {}).items()):
            if b + 1e-9 >= p["at"]:
                pend.pop(key, None)
                try:
                    self._a_quick_press(id=key, down=True, immediate=True)
                except ValueError:
                    continue
                if p.get("up"):
                    rel[key] = p["at"] + 0.25
        for key, at in list(rel.items()):
            if b + 1e-9 >= at:
                rel.pop(key, None)
                try:
                    self._a_quick_press(id=key, down=False, immediate=True)
                except ValueError:
                    pass

    def _a_quick_press(self, id=None, page=None, slot=None, down=True, immediate=False,
                       seq=None, client=None, lease=False, to=None, **_):
        """Press (down=True) or release (down=False) a quick button.  With
        a beat setting (quant) the press waits for the next beat / bar.
        `seq` (with the screen's `client`): presses are numbered, and one
        that arrives after a later one from the same screen is dropped.
        `lease` (a phone): a hold button it holds is let go by itself if the
        phone stops checking in (quick_alive, LEASE_S).
        `to`: "on" or "off" - a step in a row says which, whatever the
        button is doing now."""
        key = str(id) if id else f"q{int(page)}-{int(slot)}"
        btn = next((b for b in self.quick if b["id"] == key), None)
        if not btn:
            raise ValueError(f"no button {key}")
        down = _truthy(down)
        leases = self.__dict__.setdefault("quick_leases", {})
        if not down:
            leases.pop(key, None)
        elif _truthy(lease) and btn.get("mode") == "hold" and client:
            leases[key] = {"client": str(client), "at": time.monotonic()}
        if seq is not None:
            seen = self.__dict__.setdefault("quick_seq", {})
            k = (str(client or ""), key)
            if seen.get(k, -1) >= int(seq):
                return {"id": key, "active": key in self.quick_active, "stale": True}
            if len(seen) > 4000:
                seen.clear()
            seen[k] = int(seq)
        q = 0.0 if immediate else self._quant_of(btn)
        pend = self.__dict__.setdefault("quick_pending", {})
        if q > 0:
            if down:
                clock = self._tempo()
                b = clock.beats(time.monotonic())
                late = self.QUANT_LATE_S * clock.bpm / 60.0
                since = b - math.floor(b / q) * q              # beats since the last grid line
                if since > late:
                    pend[key] = {"at": math.floor(b / q) * q + q, "up": False}
                    word = ("phrase" if q >= 32 else f"{int(q // 4)} bars" if q > 4 else "bar" if q >= 4
                            else "beat" if q >= 1 else "half beat")
                    return {"id": key, "active": key in self.quick_active, "pending": True,
                            "summary": f"{btn['label']} on the next {word}"}
                # just after the beat: that was meant to be on it - now
            elif key in pend:
                pend[key]["up"] = True                          # a tap: on the beat, then off
                return {"id": key, "active": key in self.quick_active, "pending": True}
        kind, mode = btn["kind"], btn["mode"]
        if kind == "fxkill":
            if down:
                self._a_fx_kill()
            return {"id": key, "active": False, "summary": "all effects stopped, disarmed"}
        if kind == "arm":
            if not down:
                return {"id": key, "active": self._sfx_armed()}
            r = self._a_fx_arm(state=not self._sfx_armed())
            return {"id": key, "active": self._sfx_armed(), "summary": r["summary"]}
        if kind in ("sfx", "laser") and down and not self._sfx_armed():
            raise ValueError("Press Arm FX first (on the right, above the master)")
        if kind in ("sfx", "fog", "laser") and mode == "tap":
            # a timed shot: runs its seconds (or the machine's limit, or
            # until a confetti tank is empty), whatever the finger does
            if down:
                self._quick_on(key, owner=f"tap:{time.monotonic():.3f}")
                if key not in self.quick_active:
                    raise ValueError(self._sfx_why(btn))
            return {"id": key, "active": key in self.quick_active,
                    "summary": f"{btn['label']} fired"}
        if kind in ("fader", "xy"):
            raise ValueError("a fader / XY tile is moved, not pressed")
        if kind in ("tempo", "cuelist", "estop"):
            if not down:
                return {"id": key, "active": False}
            if kind == "tempo":
                r = self._a_tempo_tap()
            elif kind == "cuelist":
                r = self._a_cue_go(playback=btn["playback"])
            else:
                r = self._a_fx_kill()
            return {"id": key, "active": False, "summary": r.get("summary") or btn["label"]}
        if kind == "several":
            return self._several_press(btn) if down else {"id": key, "active": key in self._several_on()}
        if kind in self.PAGE_TILES:
            # the screen turns the page; the desk does what the tile says on
            # the way (turn this page's buttons off, turn some on)
            off, on = [], []
            if down and kind != "label":
                if btn.get("release_here"):
                    for b in self.quick:
                        if b["page"] == btn["page"] and b["id"] in self.quick_active:
                            self._quick_off(b["id"], force=True)
                            off.append(b["id"])
                for bid in btn.get("turn_on") or []:
                    if any(b["id"] == bid for b in self.quick) and bid not in self.quick_active:
                        self._quick_on(bid, owner="hand")
                        on.append(bid)
            bits = ([f"{len(off)} off"] if off else []) + ([f"{len(on)} on"] if on else [])
            return {"id": key, "active": False, "page": btn.get("to_page"), "off": off, "on": on,
                    "summary": btn["label"] + (f" ({', '.join(bits)})" if bits else "")}
        if kind in ("go", "release", "preset"):
            if not down:
                return {"id": key, "active": False}
            if kind == "go":
                params = {"playback": btn["playback"]}
                if btn.get("cue"):
                    params["cue"] = btn["cue"]
                r = self._a_cue_go(**params)
            elif kind == "release":
                r = self._a_playback_release(playback=btn["playback"])
            else:
                r = self._a_include_preset(preset=btn["preset"])
            return {"id": key, "active": False, "summary": r.get("summary") or btn["label"]}
        active = key in self.quick_active
        if mode == "tap" and btn.get("seconds"):
            # a timed shot: on for its seconds, whatever the finger does
            if down:
                self._quick_on(key, owner="timer")
            return {"id": key, "active": key in self.quick_active,
                    "summary": f"{btn['label']} for {btn['seconds']:g} s"}
        if mode == "latch":
            if not down:
                return {"id": key, "active": active}
            turn_on = not active if to not in ("on", "off") else to == "on"
        else:                                   # hold (tap behaves as hold)
            turn_on = down if to not in ("on", "off") else to == "on"
        if turn_on:
            self._quick_on(key, owner="hand")
            if kind in ("sfx", "fog", "laser") and key not in self.quick_active:
                raise ValueError(self._sfx_why(btn))     # never a silent "nothing happened"
        else:
            under = (self.quick_active.get(key) or {}).get("under")
            self._quick_off(key, owner="hand", force=mode == "latch")
            if mode == "latch":
                self._quick_uncover(under)
        on = key in self.quick_active
        return {"id": key, "active": on,
                "summary": f"{btn['label']} {'on' if on else 'off'}"}

    def _sfx_why(self, btn: dict) -> str:
        """Why an effect button did not fire, in words the operator can act on."""
        kind = {"sfx": "fire", "fog": "fog", "laser": "laser"}[btn["kind"]]
        if kind in ("fire", "laser") and not self._sfx_armed():
            return "Press Arm FX first (on the right, above the master)"
        heads = self._quick_heads(btn)
        targets = self._sfx_heads(heads, kind)
        if not targets:
            names = ", ".join(sorted({self._head(n).get("name") or self._head(n)["model"] for n in heads})[:3]) or "none"
            what = {"fire": "a fire / shot channel", "fog": "a fog output", "laser": "a laser output"}[kind]
            return (f"{btn['label']}: none of its lights has {what} ({names}) - "
                    "check the light's channels (right-click it -> Address, type and channels -> Show DMX channels) or the button's lights (the Buttons page)")
        if min(self._sfx_limit(h, kind) for h in targets) <= 0:
            return f"{btn['label']}: the confetti is used up - refill it, then Refilled: reload (Special FX tab)"
        return f"{btn['label']} did not fire"

    def _quick_on(self, key: str, owner: str = "hand") -> None:
        """Hold a button on for `owner` (a hand, or a timeline clip)."""
        btn = next((b for b in self.quick if b["id"] == key), None)
        if not btn:
            return
        run = self.quick_active.get(key)
        if run is not None and run.get("release_at"):
            # pressed again while fading out: back up from where it is
            now = time.monotonic()
            f = self._quick_factor(btn, run, now)
            run.pop("release_at", None)
            run.pop("release_from", None)
            fi = float(btn.get("fade_in") or 0)
            run["since"] = now - f * fi
            run["under"] = self._quick_cover(btn)
        if btn["kind"] in ("sfx", "fog", "laser"):
            heads = self._quick_heads(btn)
            started = self._sfx_start(key, {"sfx": "fire", "fog": "fog", "laser": "laser"}[btn["kind"]],
                                     heads, owner, seconds=btn.get("seconds"),
                                     level=btn.get("level", 100), values=btn.get("values"),
                                     height=btn.get("height"))
            if started:
                self.quick_active.setdefault(key, {"since": time.monotonic(), "heads": heads,
                                                   "owners": set(), "fx_layer": True})
                self.quick_active[key]["owners"].add(owner)
            return
        if run is None:
            self._quick_forget(key)
            under = self._quick_cover(btn)
            run = {"since": time.monotonic(), "heads": self._quick_heads(btn),
                   "owners": set(), "fx_ids": [], "under": under}
            if btn["kind"] == "move":
                mv = next((m for m in self.moves if m["id"] == btn.get("move")), None)
                wanted = [{"name": mv["lib"], "params": mv["params"]}] if mv else []
            elif btn["kind"] == "fx":
                wanted = [{"name": btn["fx"], "params": btn.get("params") or {}}]
            else:
                wanted = btn.get("fx_list") or []
            for item in [self._quick_move_item(i) for i in wanted]:
                try:
                    if item is None:                    # a move deleted since
                        continue
                    ip = item.get("params") or {}
                    if item["name"] == "roam":
                        r = self._a_roam(zones=ip.get("zones"), heads=run["heads"], speed=ip.get("speed", 1.0),
                                         size=ip.get("size", 1.0), beats=ip.get("beats"))
                        r["fx"] = r["id"]
                    elif item["name"].startswith("shape:"):
                        r = self._a_run_shape(id=item["name"][6:], heads=run["heads"], **ip)
                    elif item["name"].startswith("step:"):
                        r = self._a_step_fx_run(id=item["name"][5:], heads=run["heads"],
                                                beats=ip.get("beats"))
                    elif item["name"].startswith("pix:"):
                        r = self._pix_run(item["name"][4:], ip, run["heads"])
                    else:
                        r = self._a_run_fx_named(item["name"], item.get("params") or {}, None,
                                                 run["heads"], None)
                    run["fx_ids"].append(r.get("fx"))
                    self._fx_live(r.get("fx"))
                    centre = self._quick_centre(btn, run["heads"])
                    offset = self._quick_offset(btn, run["heads"])
                    for row in self.fx:
                        if row.get("id") == r.get("fx"):
                            if centre:
                                # it moves around where the button's lights were
                                # aimed when it was made, not where the programmer is
                                row["centre"] = centre
                            if offset:
                                row["offset"] = offset
                except ValueError:
                    pass
            self._quick_pace(btn, run)
            self.quick_active[key] = run
        if btn.get("seconds"):
            run["until"] = time.monotonic() + float(btn["seconds"])
        run.setdefault("owners", set()).add(owner)

    def _quick_recentre(self) -> None:
        """The movement of every button that is on goes round where the button
        aims now (its aim followed the DJ, or an Undo took that back)."""
        by_id = {b["id"]: b for b in self.quick}
        for key, run in self.quick_active.items():
            btn, ids = by_id.get(key), run.get("fx_ids") or []
            centre = self._quick_centre(btn, run["heads"]) if btn and ids else {}
            if centre:
                for row in self.fx:
                    if row.get("id") in ids:
                        row["centre"] = centre

    def _quick_rivals(self, btn: dict) -> list[dict]:
        """The buttons that are on and can't be on together with this one."""
        on = [b for b in self.quick if b["id"] != btn["id"] and b["id"] in self.quick_active
              and not self.quick_active[b["id"]].get("release_at")]
        if not on or btn["kind"] in ("sfx", "fog", "laser"):
            return []
        mine, out = None, []
        for other in on:
            if btn.get("exclusive") and other.get("exclusive") == btn["exclusive"]:
                # a radio group: turning this one on turns the others off.  A
                # button for lights (a colour, strobe, flash, effect...) only
                # turns off the ones on its own lights: rows for several groups
                # (copied from one row, so one tag) are one at a time per
                # group, not one on the whole stage
                if btn["kind"] not in self.LIGHT_KINDS or other["kind"] not in self.LIGHT_KINDS:
                    out.append(other)
                    continue
                mine = set(self._quick_heads(btn)) if mine is None else mine
                if mine & set(self._quick_heads(other)):
                    out.append(other)
                    continue
            if self._colour_only(btn) and self._colour_only(other):
                # two colour buttons for the SAME lights (pink and blue for one
                # group): one at a time - this one turns the other off.  A colour
                # button for other lights stays on underneath (the show's base
                # look): the newer colour wins where they share lights, and when
                # it goes off those lights go back to the one underneath
                mine = set(self._quick_heads(btn)) if mine is None else mine
                if set(self._quick_heads(other)) == mine:
                    out.append(other)
        return out


    def _quick_off(self, key: str, owner: str = "hand", force: bool = False, fade: bool = True) -> None:
        """Let go for `owner`; the button stays on while anyone holds it.
        A button with a fade-out dims away over its time, then lets go."""
        self._quick_forget(key, None if force else owner)
        run = self.quick_active.get(key)
        if run is None:
            return
        owners = run.setdefault("owners", set())
        owners.discard(owner)
        if run.get("fx_layer"):
            self._sfx_stop(key, owner, force=force)
        if owners and not force:
            return
        btn = next((b for b in self.quick if b["id"] == key), None)
        if fade and btn and btn.get("fade_out") and not run.get("release_at"):
            now = time.monotonic()
            run["release_from"] = self._quick_factor(btn, run, now)
            run["release_at"] = now
            if not force:
                self._quick_uncover(run.pop("under", None))
            return
        self.quick_active.pop(key, None)
        self._quick_stop_fx(run)
        if not force:
            self._quick_uncover(run.get("under"))
        if btn and btn.get("base"):
            # a base look (the show's default): going off, it takes the colour
            # buttons on its lights with it
            mine = set(run.get("heads") or self._quick_heads(btn))
            for other in [b for b in self.quick if b["id"] in self.quick_active and self._colour_only(b)]:
                theirs = set(self._quick_heads(other))
                if theirs and theirs <= mine:
                    self._quick_off(other["id"], force=True)

    @staticmethod
    def _quick_rate_value(value) -> float:
        try:
            v = float(value)
        except (TypeError, ValueError):
            raise ValueError(f"not a speed: {value!r}") from None
        return round(min(4.0, max(0.25, v)), 2)

    def _quick_pace(self, btn: dict, run: dict) -> None:
        """Give a button's running effects its own speed."""
        ids = set(run.get("fx_ids") or [])
        for row in self.fx:
            if row.get("id") in ids:
                row["rate"] = float(btn.get("rate") or 1.0)
                row["free"] = bool(btn.get("free"))

    def _a_quick_rate(self, id=None, rate=None, free=None, **_):
        """Change a button's effect speed, live if it is running."""
        btn = next((b for b in self.quick if b["id"] == id), None)
        if btn is None:
            raise ValueError(f"no button {id!r}")
        if btn["kind"] not in ("fx", "move", "custom"):
            raise ValueError("only buttons that run effects have a speed")
        if rate is not None:
            v = self._quick_rate_value(rate)
            if v == 1.0:
                btn.pop("rate", None)
            else:
                btn["rate"] = v
        if free is not None:
            if free:
                btn["free"] = True
            else:
                btn.pop("free", None)
        run = self.quick_active.get(btn["id"])
        if run:
            self._quick_pace(btn, run)
        r = float(btn.get("rate") or 1.0)
        return {"id": btn["id"], "rate": r, "free": bool(btn.get("free")),
                "summary": f"{btn['label']} at {round(r * 100)}% speed" + (" (own speed)" if btn.get("free") else "")}


    def _quick_stop_fx(self, run: dict) -> None:
        ids = set(run.get("fx_ids") or []) | ({run["fx"]} if run.get("fx") else set())
        if ids:
            self.fx = [f for f in self.fx if f["id"] not in ids]

    def _quick_expire(self) -> None:
        """Buttons on a timer let go by themselves; faded-out ones finish."""
        now = time.monotonic()
        by_id = {b["id"]: b for b in self.quick}
        for key, run in list(self.quick_active.items()):
            if run.get("until") and now >= run["until"] and not run.get("fx_layer") and not run.get("release_at"):
                self._quick_off(key, owner="timer", force=True)
                self._quick_uncover(run.get("under"))
            elif run.get("release_at") and by_id.get(key) and \
                    now - run["release_at"] >= float(by_id[key].get("fade_out") or 0):
                self.quick_active.pop(key, None)
                self._quick_stop_fx(run)

    def _a_quick_release_all(self, **_):
        self.__dict__["quick_pending"] = {}
        self.__dict__["quick_leases"] = {}
        self.__dict__["quick_rel"] = {}
        self.__dict__["several_runs"] = {}
        for key in list(self.quick_active):
            run = self.quick_active.pop(key)
            if run.get("fx_layer"):
                self._sfx_stop(key, "hand", force=True)
            self._quick_stop_fx(run)
        return {"summary": "all quick buttons released"}


    MOVE_ROLES = ("pan", "tilt")


    def _a_quick_fader(self, id=None, level=None, **_):
        """Move a fader tile: the master, the Speed master, a playback or a
        group master, 0-100."""
        btn = self._quick_tile(id, "fader")
        v = _clamp(level if level is not None else 0, 0, 100)
        c = btn["control"]
        if c["what"] == "master":
            return self._a_master(level=v)
        if c["what"] == "speed":
            return self._a_speed_master(pct=max(10, v * 2))           # 50 = 1x
        if c["what"] == "playback":
            return self._a_playback_level(playback=c["n"], level=v)
        if c["what"] == "lights":
            vals = self.__dict__.setdefault("fader_vals", {})
            vals[btn["id"]] = int(v)
            seq = self.__dict__.setdefault("fader_seq", {})
            seq[btn["id"]] = max(seq.values(), default=0) + 1
            n = len(self._quick_heads(btn))
            mode = c.get("mode")
            what = (f"effect speed {self._fader_speed(v):.2f}x" if mode == "speed"
                    else f"strobe {self._fader_hz(v):g} Hz" if mode == "strobe"
                    else f"{'master' if mode == 'master' else 'brightness'} {int(v)}%")
            return {"id": btn["id"], "level": int(v), "summary": f"{btn['label']}: {what} on {n} light(s)"}
        return self._a_group_master(group=c["n"], level=v)

    def _a_quick_xy(self, id=None, pan=None, tilt=None, **_):
        """Move an XY tile: its lights' pan / tilt, 0-255 each."""
        btn = self._quick_tile(id, "xy")
        heads = [n for n in self._target_heads(btn.get("target") or {"all": True})
                 if any(r in ("pan", "tilt") for r in self._head(n)["map"])]
        if not heads:
            raise ValueError("no moving lights on this tile")
        return self._a_set_position(pan=pan, tilt=tilt, unit="255", heads_in=heads)

    def _quick_public(self) -> dict:
        return {"buttons": [{**b, "pic": pic} if (pic := self._quick_pic(b)) else dict(b) for b in self.quick],
                "active": sorted([*self.quick_active, *self._several_on()]),
                "names": dict(getattr(self, "quick_names", {}) or {}),
                "profile": self._profiles()["active"], "profiles": list(self._profiles()["order"]),
                "pages": self.QUICK_PAGES, "slots": self.QUICK_SLOTS,
                "layout": self._quick_layouts(), "layout_default": dict(self.LAYOUT_DEFAULT),
                "quant": float(self.__dict__.get("quick_quant", 0.0)),
                "pending": sorted(self.__dict__.get("quick_pending") or {}),
                "editing": self.__dict__.get("quick_editing"),
                "faders": dict(self.__dict__.get("fader_vals") or {})}

    # height of the tilt axis above the base, per 3D model (web/js/stage/models.js)
