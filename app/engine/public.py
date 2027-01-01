"""What the screens are told: the state, the ten-times-a-second part, every channel.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import re
import time

from app import config
from app.effects import fxlib as fxlib_mod, pixels as pix_mod
from app.engine.base import READY_ERROR_WINDOW_S, _deg, _logical_to_phys, attr_domain
from app.engine.support import HTP_ROLES
from app.lights import fixture_kind, fixtures
from app.room import venue as venue_mod
from app.system import djrequests


class PublicMixin:
    # ------------------------------------------------------------------
    # action dispatch
    # ------------------------------------------------------------------
    # -- undo ------------------------------------------------------------
    def _ai_public(self) -> dict:
        """The AI's open preview, a number that changes with its chats, and its
        requests that Undo can still take back."""
        from app.ai import aichats, aipreview
        return {"preview": aipreview.public(self), "rev": aichats.rev(), "undo": [u["ai"] for u in self._undo[-40:] if u.get("ai")]}

    def channel_report(self, heads: list[int] | None = None) -> dict:
        """Per-channel DMX truth: label, role, and the byte on the wire.

        WHY THIS EXISTS.  When a light does not respond, the first three
        questions are always the same - am I sending it the right bytes,
        which bytes, and at what address - and until now none of them
        could be answered from the console at all.  Nothing in the engine
        or the client exposed a single channel value, so the only way to
        find out was a DMX tester on the far end of the cable.  Every real
        console has this: MagicQ's DMX Channels view, grandMA's DMX
        layer, Capture's channel display.

        It reads the frames `build_frames` actually produced, NOT a
        re-derivation from the roles.  That distinction is the whole
        point: the role layer and the byte layer disagree in exactly the
        cases that matter - 16-bit channels split over two slots, HTP/LTP
        merging, the master and blackout scaling, and a channel sitting
        at an offset the operator did not expect.  A report computed
        any other way would be confidently wrong in all of them, and
        would be wrong in the same direction every time, so it would
        survive being checked once.

        `raw` and `unused` are surfaced rather than hidden.  A channel
        whose label did not map to a role still carries DMX - the bytes
        are written - but nothing in the console understands it, so there
        is no control for it.  That is invisible everywhere else in the
        UI, and it is the single most common reason "the light won't do
        what I tell it".
        """
        now = time.monotonic()
        with self.lock:
            if heads:
                wanted = {int(h) for h in heads}
                rows = [h for h in self.patch if h["head_no"] in wanted]
            else:
                rows = [h for h in self.patch if h["head_no"] in self.selected]
            if not rows:
                return {"heads": [], "driven": 0, "total": 0,
                        "uncontrolled": 0, "summary": "nothing selected"}
            frames = self.build_frames(now)
            prog = self.programmer
            out: list[dict] = []
            driven_total = 0
            channel_total = 0
            for head in rows:
                roles = head.get("map") or []
                labels = fixtures.mode_channels(
                    self.db_path, head.get("manufacturer"),
                    head.get("model"), head.get("mode"))
                buf = frames.get(head["universe"])
                base = int(head["address"]) - 1
                channels: list[dict] = []
                driven = 0
                for i, role in enumerate(roles):
                    pos = base + i
                    value = int(buf[pos]) if buf is not None and 0 <= pos < len(buf) else None
                    label = labels[i] if i < len(labels) else ""
                    # "raw" and "unused" are precisely the states where
                    # the console has no control, so they are what the
                    # "uncontrolled" count is made of.
                    usable = role not in ("raw", "unused", "")
                    if usable:
                        driven += 1
                    channels.append({
                        "n": i + 1,
                        "abs": pos + 1,
                        "role": role,
                        "label": label or (role or "?"),
                        "value": value,
                        "driven": usable,
                        "programmed": role in (prog.get(head["head_no"]) or {}),
                    })
                driven_total += driven
                channel_total += len(channels)
                out.append({
                    "head_no": head["head_no"],
                    "universe": head["universe"],
                    "address": head["address"],
                    "name": head.get("name") or f"head {head['head_no']}",
                    "model": head.get("model") or "",
                    "mode": head.get("mode") or "",
                    "mapped": bool(head.get("mapped")),
                    "footprint": len(channels),
                    "driven": driven,
                    "channels": channels,
                })
            uncontrolled = channel_total - driven_total
            summary = (f"{len(out)} head(s), {channel_total} channel(s), "
                       f"{driven_total} controllable")
            if uncontrolled:
                summary += f", {uncontrolled} NOT controllable"
            return {"heads": out, "driven": driven_total, "total": channel_total,
                    "uncontrolled": uncontrolled, "summary": summary}

    # The attribute families the encoder grid is paged by.  These are the
    # same nine pools grandMA uses, minus the three that only exist for
    # video fixtures - so a grandMA-trained operator finds the words they
    # expect, and a MagicQ one finds theirs in the aliases.
    ATTR_PAGES = (
        ("intensity", "dimmer"),
        ("colour", "red", "green", "blue", "white", "amber", "uv", "cyan",
         "magenta", "yellow", "wheel", "gobo"),
        ("position", "pan", "tilt", "speed", "macro"),
        ("beam", "shutter", "strobe", "zoom", "focus", "iris", "frost",
         "prism", "gobo_rot"),
    )

    def attribute_state(self, heads: list[int] | None = None) -> dict:
        """Every attribute the selection can do, and what it is set to.

        THE MISSING HALF OF THE PROGRAMMER.  The panel offered an
        intensity fader, a colour swatch and a free-text box in which you
        had to already know the role was spelled `gobo_rot`.  A console
        does the opposite: it shows you what the selected fixtures CAN
        do, with every value visible at once, and lets you change one
        without touching the others.

        Three things make the value column honest rather than decorative:

        * a value is reported as **MIXED** when the heads disagree, and
          never averaged.  Averaging a colour nobody asked for is how you
          get a look that is subtly wrong on every head;
        * a role is **LOCKED** when some selected head has no such
          channel, so setting it is a partial write and the operator is
          told before they commit rather than after;
        * it is derived from the SELECTION's capability, so it can never
          offer a control the rig does not have - which was the whole
          point of `capabilities`.

        Values come from the programmer, and are 0-65535 logical values
        (a 16-bit parameter is one number here, not two).
        """
        with self.lock:
            if heads:
                wanted = {int(h) for h in heads}
                rows = [h for h in self.patch if h["head_no"] in wanted]
            else:
                rows = [h for h in self.patch if h["head_no"] in self.selected]
            total = len(rows)
            if not total:
                return {"heads": 0, "pages": [], "roles": [],
                        "summary": "select some heads to see what they can do"}

            prog = self.programmer
            pages = []
            all_roles: list[str] = []
            for entry in self.ATTR_PAGES:
                page, members = entry[0], entry[1:]
                entries = []
                for role in members:
                    capable = [h["head_no"] for h in rows
                               if role in (h.get("map") or [])]
                    if not capable:
                        continue
                    seen = {prog.get(h, {}).get(role) for h in capable}
                    seen.discard(None)
                    # `capable` may legitimately be a subset: a mixed
                    # selection is the normal case, not an error.
                    mixed = len({prog.get(h, {}).get(role)
                                 for h in capable}) > 1
                    value = None
                    if seen and not mixed:
                        value = next(iter(seen))
                    entries.append(self._attr_entry(
                        role, value, mixed, bool(seen), capable, rows,
                        total))
                if entries:
                    pages.append({"page": page, "attrs": entries})
                    all_roles.extend(e["role"] for e in entries)
            # A role the pages do not name still exists on the patch, and
            # hiding it would recreate the very problem this fixes.
            named = {r for entry in self.ATTR_PAGES for r in entry[1:]}
            extra = sorted({r for h in rows for r in (h.get("map") or [])
                            if r not in ("raw", "unused")} - named)
            if extra:
                entries = []
                for role in extra:
                    capable = [h["head_no"] for h in rows
                               if role in (h.get("map") or [])]
                    values = {prog.get(h, {}).get(role) for h in capable}
                    values.discard(None)
                    mixed = len({prog.get(h, {}).get(role)
                                 for h in capable}) > 1
                    entries.append(self._attr_entry(
                        role, None if mixed or not values
                        else next(iter(values)),
                        mixed, bool(values), capable, rows, total))
                pages.append({"page": "other", "attrs": entries})
                all_roles.extend(extra)
            partial = [e["role"] for p in pages for e in p["attrs"]
                       if e["partial"]]
            return {
                "heads": total,
                "pages": pages,
                "roles": all_roles,
                "partial": partial,
                "summary": (f"{len(all_roles)} attribute(s) across {total} "
                            f"head(s)"
                            + (f"; {len(partial)} not on every head"
                               if partial else "")),
            }

    def _attr_entry(self, role, value, mixed, is_set, capable, rows, total):
        """One row of the attribute grid.

        Carries the fixture's OWN physical range alongside the logical
        value, so the grid can offer "90 degrees" instead of an abstract
        18000.  Without it the operator has to know that 0-65535 means
        -270..+270 on this particular light and not on the next one, which
        is precisely the arithmetic a console does for you.
        """
        entry = {
            "role": role,
            "value": value,
            "mixed": mixed,
            "set": is_set,
            "heads": len(capable),
            "partial": len(capable) < total,
            "missing": total - len(capable),
            "level": role in HTP_ROLES,
            "min": None, "max": None, "unit": "raw", "phys": None,
        }
        heads = [h for h in rows if h["head_no"] in set(capable)]
        if role in ("shutter", "strobe") and heads:
            # the value that means "open, not strobing" on this fixture
            entry["open"] = self._open_value(heads[0], role)
            entry["open_known"] = self._open_known(heads[0], role)
            entry["steps"] = self.strobe_steps(heads[0], role)
            band = self._strobe_band(heads[0])
            if band:
                entry["own_strobe"] = self._own_strobe(heads[0]) is not None
                entry["own_hz"] = band["hz_hi"] if band["known"] else None
        if role.startswith("aux") and heads:
            d = self.head_ranges(heads[0]).get(role) or {}
            entry["name"] = str(d.get("name") or role)
            kinds = {(h.get("manufacturer"), h.get("model"), h.get("mode")) for h in heads}
            if len(kinds) == 1 and d.get("slots"):
                entry["slots"] = d["slots"]
        if role.startswith("laser_beam") and heads:
            d = self.head_ranges(heads[0]).get(role) or {}
            entry["on"] = int(d.get("on_value") or 255)
        if role in ("wheel", "wheel2", "gobo", "gobo2", "prism", "gobo_rot", "gobo2_rot", "prism_rot",
                    "laser_pattern", "laser_colour", "laser_on", "fx_mode", "fx_fire") and heads:
            # the fixture's real slots, when every head is the same model
            kinds = {(h.get("manufacturer"), h.get("model"), h.get("mode")) for h in heads}
            if len(kinds) == 1:
                slots = self._wheel_slots(heads[0], role)
                if slots:
                    entry["slots"] = slots
                elif role.endswith("_rot"):
                    # a spin channel's named ranges ("clockwise fast to
                    # slow") are what its direction + speed control needs
                    caps = (self.head_ranges(heads[0]).get(role) or {}).get("caps") or []
                    named = [c for c in caps if len(c) >= 3 and isinstance(c[2], str)]
                    if len(named) > 1 and any(re.search(r"clockwise|\bc?cw\b|left|right", c[2], re.I) for c in named):
                        entry["slots"] = [{"name": c[2], "from": int(c[0]), "to": int(c[1]),
                                           "value": (int(c[0]) + int(c[1])) // 2} for c in named]
        # The smallest domain on the capable heads, so a mixed selection
        # is not offered a number only some of them can take.
        full = min([attr_domain(h, role) for h in heads] or [255])
        entry["full"] = full
        entry["full"] = full
        rng = self.role_range(heads, role)
        if not rng:
            return entry
        if rng.get("mixed"):
            # Two different movers in one selection: report the spans so
            # the operator knows why there is no single number, rather
            # than silently offering degrees that are wrong for half the
            # heads.
            entry["mixed_range"] = [[lo, hi] for lo, hi in rng["mixed"]]
            return entry
        lo, hi = float(rng["min"]), float(rng["max"])
        entry["min"], entry["max"] = lo, hi
        entry["unit"] = rng.get("unit") or "raw"
        entry["inverted"] = hi < lo
        if value is not None:
            entry["phys"] = _deg(_logical_to_phys(value, lo, hi, full))
        return entry

    def _touched_attrs(self) -> list[str]:
        seen = set()
        for row in self.programmer.values():
            seen.update(row)
        return sorted(seen)

    def _output_timing(self) -> dict | None:
        """How evenly frames went out lately: {worst_ms, late, period_ms,
        state}.  `late` counts gaps over 1.5 periods; state is steady /
        uneven / stuttering."""
        gaps = list(self._gaps)
        if not self.output.get("running") or len(gaps) < 8:
            return None
        period = 1000.0 / float(config.DMX_HZ)
        worst = max(gaps)
        late = sum(g > period * 1.5 for g in gaps)
        state = "steady" if worst < period * 1.6 else "uneven" if worst < period * 3 and late < 8 else "stuttering"
        return {"worst_ms": round(worst, 1), "late": late, "period_ms": round(period, 1),
                "window": len(gaps), "state": state}

    def _output_public(self) -> dict:
        pub = dict(self.output)
        pub["timing"] = self._output_timing()
        node = self.__dict__.get("vnode")
        pub["virtual_node"] = bool(node and node.running)
        err_at = pub.pop("last_error_at", None)
        pub["recent_error"] = err_at is not None and time.monotonic() - err_at < READY_ERROR_WINDOW_S
        pub["target"] = dict(self.dmx_target)
        pub["dry_run"] = self.dry_run
        if self._sender is not None and self._sender_fixed:
            pub["transport"] = getattr(self._sender, "transport", "artnet")
            pub["host"] = self._sender.host + ":" + str(self._sender.port)
        else:
            # Where the output goes (or will, once live), not where it
            # went at startup: the sender is only rebuilt while running.
            transport, host, port = self._dmx_resolved()
            pub["transport"] = transport
            pub["host"] = f"{host}:{port}"
        return pub

    def _fx_public(self) -> list[dict]:
        """Running effects for snapshot/lite (under the lock).

        Mirrors _fx_values: expired rows are dropped so the UI never shows
        an effect the frame builder has already stopped. Only wire-safe
        fields go out - t0 is monotonic (process-local), so we translate it
        into a client-facing `remaining` seconds.
        """
        if not self.fx:
            return []
        now = time.monotonic()
        out: list[dict] = []
        keep: list[dict] = []
        owned = {i for run in self.quick_active.values() for i in (run.get("fx_ids") or [])}

        def origin(row):
            # who started it: Clear and "stop my effects" leave the others be
            return ("cue" if row.get("cue_pb") else "button" if row["id"] in owned
                    else "timeline" if row.get("live") else "programmer")
        for row in self.fx:
            dur = row.get("duration")
            elapsed = now - row["t0"]
            if dur is not None and elapsed >= dur:
                continue                              # expired - drop it
            keep.append(row)
            if row.get("steps"):
                sfx = next((f for f in self._steps() if f["id"] == row["steps"]), {})
                out.append({"id": row["id"], "steps": row["steps"], "label": sfx.get("name", "Steps"),
                            "params": dict(row.get("params") or {}), "heads": list(row["heads"]),
                            "duration": dur, "remaining": None})
                continue
            if row.get("pix"):
                pp = row.get("params") or {}
                label = ("Gradient " + " → ".join(pp.get("colours") or [])) if row["pix"] == "gradient" \
                    else "Picture: " + (self._media().get(pp.get("media"), {}).get("name") or "?")
                out.append({"id": row["id"], "pix": row["pix"], "label": label,
                            "params": {k: v for k, v in pp.items() if not k.startswith("_")},
                            "heads": list(row["heads"]), "duration": dur, "remaining": None})
                continue
            if row.get("lib") == "shape":
                shp = next((x for x in self._shapes() if x["id"] == (row.get("params") or {}).get("shape")), {})
                out.append({"id": row["id"], "lib": "shape", "label": "Shape: " + shp.get("name", "?"),
                            "params": dict(row.get("params") or {}), "heads": list(row["heads"]),
                            "duration": dur, "remaining": None})
                continue
            if row.get("roam"):
                out.append({"id": row["id"], "lib": "roam", "label": "Roam: " + " + ".join(z["name"] for z in row["roam"]),
                            "zones": [{"id": z["id"], "name": z["name"]} for z in row["roam"]],
                            "params": dict(row.get("params") or {}), "heads": list(row["heads"]),
                            "duration": dur, "remaining": None})
                continue
            if row.get("lib"):
                # A NAMED effect has no single role/kind/speed - that is the
                # point of it - so it publishes its name and knobs instead.
                # The first version indexed row["role"] unconditionally,
                # which meant every snapshot raised KeyError while any named
                # effect was running: the console's own 10 Hz feed would have
                # died the moment you pressed one of these buttons.
                pub = {"id": row["id"], "lib": row["lib"],
                       "label": fxlib_mod.FX.get(
                           row["lib"], {}).get("label", row["lib"]),
                       "params": dict(row.get("params") or {}),
                       "heads": list(row["heads"]),
                       "duration": dur,
                       "remaining": (round(dur - elapsed, 1)
                                     if dur is not None else None)}
                if row.get("move"):
                    pub["move"] = row["move"]         # which of My moves it is
                out.append(pub)
                continue
            pub = {"id": row["id"], "role": row["role"], "kind": row["kind"],
                   "speed": row["speed"], "spread": row["spread"],
                   "beats": (row.get("params") or {}).get("beats"),
                   "base": row["base"], "depth": row["depth"],
                   "heads": list(row["heads"]),
                   "duration": dur,
                   "remaining": (round(dur - elapsed, 1)
                                 if dur is not None else None)}
            out.append(pub)
        if len(keep) != len(self.fx):
            self.fx = keep
        where = {row["id"]: origin(row) for row in keep}
        for o in out:
            o["from"] = where.get(o["id"], "programmer")
        return out

    @staticmethod
    def _pb_cue(pb: dict):
        idx = pb["index"]
        if idx < 0 or idx >= len(pb["stack"]):
            return None
        cue = pb["stack"][idx]
        return {"n": cue["n"], "name": cue["name"], "fade_s": cue["fade_s"]}

    def _pb_fading(self, pb: dict) -> list | None:
        """[seconds into the running fade, how long it takes], or None: what
        the screen's time bar shows while a cue comes in."""
        f = pb.get("fade")
        if not f or not pb["active"]:
            return None
        dur = max([float(f.get("dur") or 0)] + [float(v or 0) for v in (f.get("parts") or {}).values()])
        at = self._clock() - f["t0"]
        return [round(at, 1), round(dur, 1)] if 0 <= at < dur else None

    def _pb_public(self, pb: dict) -> dict:
        # `follow_s` has to be in here or the cue's follow cannot be shown,
        # let alone edited.  It was missing, so the whole per-cue follow
        # feature was invisible in the browser while working perfectly on
        # the wire - which is the most expensive kind of missing field: one
        # that looks like a UI problem and is a serialisation one.
        #
        # `follow_s` is published as null rather than omitted when the cue has
        # no opinion, because null and absent mean DIFFERENT things to the
        # cue list: one inherits the stack default, the other waits.
        return {"n": pb["n"], "name": pb["name"], "active": pb["active"],
                "level": pb["level"],
                "xfade_s": (float(pb["xfade"]["dur"])
                            if pb.get("xfade") else None),
                "index": pb["index"],
                "tracking": bool(pb.get("tracking")), "mib": bool(pb.get("mib")),
                "bind": pb.get("bind") or None,
                "stack": [{"n": c["n"], "name": c["name"],
                           "block": bool(c.get("block")), "note": c.get("note") or "",
                           "actions": c.get("actions") or None,
                           "fade_s": c["fade_s"], "hold_s": c["hold_s"],
                           "follow_s": c.get("follow_s"),
                           "times": c.get("times") or None,
                           "delay_s": c.get("delay_s") or 0, "fan_s": c.get("fan_s") or 0,
                           "fan_dir": c.get("fan_dir") or "left",
                           "fx": [(fxlib_mod.FX.get(f["name"]) or {}).get("label", f.get("label") or f["name"])
                                  for f in c.get("fx") or []],
                           "empty": not (c.get("values") or {}) and not c.get("fx")}
                          for c in pb["stack"]],
                "cue": self._pb_cue(pb),
                "follow": self._follow_public(pb)}

    def _ai_operator_lite(self) -> dict:
        """The AI operator (app/ai/ai_operator.py) in a few words, for the top bar."""
        st = self.__dict__.get("ai_operator") or {}
        last = (st.get("log") or [{}])[-1]
        return {"on": bool(st.get("on")), "busy": bool(st.get("busy")), "last": last.get("text"),
                "stopped": st.get("stopped"), "decisions": st.get("decisions", 0)}

    def snapshot(self) -> dict:
        """Full state for GET /api/console."""
        with self.lock:
            return {
                "mode": self.mode,
                "dry_run": self.dry_run,
                "live": self.live,
                "output": self._output_public(),
                "master": self.master,
                "speed_master": self.speed_master,
                "tempo": self.tempo_public(),
                "sound": self.sound_public(),
                "autopilot": self.autopilot_public(),
                "autopilot_looks": self.autopilot_looks(),
                "ai_operator": self._ai_operator_lite(),
                "by_itself": self.by_itself_public(),
                "requests": djrequests.pending(self),
                "held": self.held_public(),
                "blind": self.blind_public(),
                "highlight": dict(self.__dict__.get("highlight") or {"on": False, "solo": False}),
                "desk_strobe": {str(k): v for k, v in (self.__dict__.get("desk_strobe") or {}).items()},
                "parked": sorted(int(k) for k in (self.__dict__.get("parked") or {})),
                "move_spots": self._move_spots(),
                "floor_safe": self.floor_safe, "floor_lock": self.floor_lock, "strobe_cap": self.strobe_cap, "safe_start": self.safe_start_s,
                "rider": bool(self.__dict__.get("rider")),
                "floor_movers": len(self._floor_limits()),
                "blackout": self.blackout,
                "notice": self.__dict__.get("boot_notice"),
                "selected": list(self.selected),
                "programmer": {
                    "values": {str(k): dict(v)
                               for k, v in self.programmer.items()},
                    "attrs": self._touched_attrs(),
                },
                "patch": [dict(h, yaw=self._head_yaw(h), body=fixture_kind.describe(h), gate=self._gate_info(h), tested=self._tested(h), laser_unlocked=self._laser_unlocked(h), gobos=self._gobo_images(h), gobos2=self._gobo2_images(h), better_mode=self._better_mode(h), photo=self._photo_of(h), pixgrid=pix_mod.grid_of(h) if pix_mod.cells(h) > 1 else None,
                                span=list(self._move_span(h)) if ("pan" in h["map"] or "tilt" in h["map"]) else None)
                          for h in self.patch],
                "patch_rev": self.patch_rev,
                "groups": [{"n": g["n"], "name": g["name"], "heads": list(g["heads"]),
                            **({"colour": g["colour"]} if g.get("colour") else {})} for g in self.groups],
                "palettes": {k: [dict(p) for p in v]
                             for k, v in self.palettes.items()},
                "palettes_on": self._palettes_on(),
                "presets": [dict(p) for p in self.presets],
                "playbacks": [self._pb_public(pb) for pb in self.playbacks],
                "history": list(reversed(self.history[-15:])),
                "undo": self._undo_public(),
                "universes": self._universe_count(),
                "shows": self._show_names(),
                "show_file": self.show_file,
                "ai": self._ai_public(),
                "venue": self.venue,
                "venue_orient": venue_mod.orientation(self.venue),
                "vis_source": dict(self._vis()),
                "sfx": self._sfx_public(),
                "quick": self._quick_public(),
                "step_fx": [dict(f) for f in self._steps()],
                "media": self.media_public(),
                "shapes": [dict(s) for s in self._shapes()],
                "osc": self.osc_public(),
                "osc_out": self.osc_out_public(),
                "hue": self.hue_public(),
                "songs": self.songs_public(),
                "schedule": self.schedule_public(),
                "fix_later": self.fix_later_public(),
                "standby": self.standby_public(),
                "moves": [dict(m) for m in self.moves],
                "auto_groups": self._auto_groups(),
                "venues": self._venue_list(),
                "clashes": self._patch_clashes(),
                "timeline": self._timeline_public(),
                # Heads a saved cue still points at that the patch no
                # longer has - the "playback does nothing" diagnosis.
                # Both feeds carry it so the warning survives a reload
                # as well as a poll (see lite).
                "stale_heads": self._stale_heads(self.patch,
                                                self.playbacks),
                "fx": self._fx_public(),
            }

    def _wake_streams(self) -> None:
        """An edit happened: the live streams send it now, not on their tick."""
        wake = self.__dict__.get("wake")
        if wake is not None:
            with wake:
                wake.notify_all()

    def lite(self, rev: int | None = None) -> dict:
        """Hot feed for the console window (10 Hz).

        When `rev` matches patch_rev the heads array is omitted - the
        patch did not change, so the client keeps its cached copy.  Light
        itself is NOT in this feed: see look_feed, which the client polls
        far more often so a cue fade animates.

        `programmer` IS here, and that is not an optimisation but a
        correctness requirement.  The console renders its intensity fader
        and colour swatch from the programmer, and the operator is the one
        dragging them: if the value they just set does not come back on the
        next tick, the control snaps to whatever the last FULL load said
        about 100 ms earlier, so their own input visibly fights the UI.
        The thing that changes most often has to be on the hot feed.
        """
        with self.lock:
            data = {
                "mode": self.mode,
                "dry_run": self.dry_run,
                "live": self.live,
                "master": self.master,
                # the group faders, here too: moving one sends no new snapshot
                "group_masters": {str(g["n"]): g.get("master", 100) for g in self.groups},
                "speed_master": self.speed_master,
                "tempo": self.tempo_public(),
                "sound": self.sound_public(),
                "autopilot": self.autopilot_public(),
                "ai_operator": self._ai_operator_lite(),
                "by_itself": self.by_itself_public(),
                "requests": djrequests.pending(self),
                "held": self.held_public(),
                "blind": self.blind_public(),
                "highlight": dict(self.__dict__.get("highlight") or {"on": False, "solo": False}),
                "matching": self.matching_public(),
                "desk_strobe": {str(k): v for k, v in (self.__dict__.get("desk_strobe") or {}).items()},
                "parked": sorted(int(k) for k in (self.__dict__.get("parked") or {})),
                "blackout": self.blackout,
                # The lock rides in the hot feed so the client can grey out
                # what it refuses, rather than letting the operator find out
                # by pressing something during a show.
                "lock": self.lock_state,
                "lock_has_password": bool(getattr(self, "_lock_hash", "")),
                "selected": list(self.selected),
                "step": self._step_public(),
                "quick_active": sorted([*self.quick_active, *self._several_on()]),
                "quick_pending": sorted(self.__dict__.get("quick_pending") or {}),
                "aim_glide": self.aim_glide_public(),
                "sfx": self._sfx_public(),
                "timeline": self._tl_transport(),
                "patch_rev": self.patch_rev,
                "output": self._output_public(),
                "programmer": self._programmer_public(),
                "undo": self._undo_public(),
                # Palettes and presets ride the hot feed, not just the full
                # snapshot.  They were missing here, so the console only saw
                # them after a structural reload - which meant "I recorded a
                # look and it did not appear" for any action not on a
                # hand-maintained list, and a second browser tab never saw
                # them at all.  Both are lists of a handful of small
                # entries; the feed already ships the whole playback list.
                "palettes": {k: [dict(p) for p in v]
                             for k, v in self.palettes.items()},
                "palettes_on": self._palettes_on(),
                "presets": [dict(p) for p in self.presets],
                "groups": [{"n": g["n"], "name": g["name"], "heads": list(g["heads"]),
                            **({"colour": g["colour"]} if g.get("colour") else {})} for g in self.groups],
                "playbacks": [{"n": pb["n"], "active": pb["active"],
                               "level": pb["level"], "index": pb["index"],
                               "cue": self._pb_cue(pb),
                               "fading": self._pb_fading(pb),
                               "follow": self._follow_public(pb)}
                              for pb in self.playbacks],
                "attrs": self._touched_attrs(),
                "fx": self._fx_public(),
            }
            if rev is None or int(rev) != self.patch_rev:
                data["heads"] = self._look()
            data["stale_heads"] = self._stale_heads(
                self.patch, self.playbacks)
            return data

    def _programmer_public(self) -> dict:
        """The programmer, in exactly the full snapshot's shape.

        The console has one code path for the programmer, so this must be
        `{values, attrs}` and not the bare `{head: {...}}` map: emitting a
        different shape here would have the hot feed quietly overwrite the
        real state with something the client cannot read, and the fader
        would go blank.  Matching the snapshot is the whole point.

        Heads with no values are dropped, which keeps the payload small: a
        200-head rig with three heads being programmed carries three
        entries, not two hundred.
        """
        return {
            "values": {str(no): dict(vals)
                       for no, vals in self.programmer.items() if vals},
            "attrs": self._touched_attrs(),
        }
