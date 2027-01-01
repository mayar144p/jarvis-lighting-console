"""The DMX merge: resolve per-role values, then write 512-byte frames.

This is the one piece of the console that runs on a hard deadline.  The
output thread calls build_frames() every 25 ms at 40 Hz while HTTP
threads mutate the patch, so:

  * no I/O in here - no file, no database, no socket.  Everything the
    merge needs is passed in.
  * no state of its own - no instance, no module globals that change.
    The patch, the programmer and the playback levels are arguments.
  * the wire and the visualiser read the SAME resolved values (see
    Engine._looks, which calls resolve_head too), so what you see is
    what goes out.

Keeping it here rather than inside Engine also means the hot path can be
benchmarked and unit-tested on its own, without constructing a console.
"""
from __future__ import annotations

from app.engine.support import (COLOUR_ROLES, HTP_ROLES, SLOTS,  # noqa: I001
                             SFX_ROLES as _SFX, LASER_ROLES as _LASER,
                             LASER_BEAM_ROLES as _BEAMS, curve_pct as _curve_pct,
                             is_fine_role, logical16 as _logical16,
                             cmy_are_leds, split_16bit)  # noqa: I001

VDIM = "_vdim"       # a dimmer-less light's virtual intensity (0-100), never on the wire

__all__ = ["resolve_head", "htp_value", "build_frames", "pair_map"]


def htp_value(values: dict, role: str):
    """The HTP value a row carries for `role`, or None if it has none.

    A zone-dimmer row answers for a plain dimmer and vice versa, which is
    what lets a 3-zone RGBW bar follow the same intensity control.
    """
    if role in values:
        return values[role]
    if "dimmer" in values:
        return values["dimmer"]
    if "zone_dimmer" in values:
        return values["zone_dimmer"]
    return None


# The channels that make an effect DO something: output, arm, fire, laser
# power.  Every other FX channel (pattern, size, tilt of a CO2 jet...) is
# programmable like any attribute, because it is harmless on its own.
FX_OUTPUT_ROLES = frozenset({"fx_fire", "fx_arm", "fog", "laser_on"})
assert FX_OUTPUT_ROLES <= (_SFX | _LASER)


def resolve_head(head: dict, prog: dict, pb_vals: list[tuple[int, dict]],
                 fx_row: dict[str, int] | None = None,
                 master: int = 100, blackout: bool = False,
                 over: dict | None = None, now: float | None = None,
                 gate_closed: int | None = 0,
                 rest: dict | None = None, dark: dict | None = None) -> dict:
    """Final per-role values for one head.

    Intensity roles (dimmer / zone dimmer) are 0-100 after blackout and
    the grand master, and combine by HTP (highest takes the win) across
    the programmer, every active playback (scaled by that playback's
    fader) and a running effect.  Everything else is LTP: the programmer
    wins, otherwise the most recently started playback that mentions the
    role, otherwise the value is simply absent (the fixture sits at its
    own default, which the frame writer uses as 0).

    A running effect owns the roles it drives: it replaces the
    programmer/playback value, then still passes through blackout and the
    grand master like any other intensity.

    `over` is a live override from a quick button, applied on top of all
    of that and still under blackout and the master: {"level": HTP floor,
    "cap": HTP ceiling (a dim button),
    "kill": force intensity to 0, "set": {role: value} forced LTP values,
    "strobe": Hz, "scale": percent of it that is let through (sound
    links, group masters)}.  Strobe gates the light in time when `now` is given
    (the wire); without `now` (the visualiser feed) it is left to the
    caller to show.  `gate_closed` is the value that shuts this head's
    shutter/strobe channel, or None when the profile says 0 is open and
    the gate cannot be used to black it out.
    """
    if (rest or {}).get("_laser_free") and (blackout or (over or {}).get("kill")
                                            or not ((over or {}).get("set") or {}).get("_laser_free")):
        return _laser_dark(head)
    strobe_off = False
    if over and over.get("strobe") and now is not None:
        strobe_off = (now * float(over["strobe"])) % 1.0 > 0.35
    n = head["head_no"]
    pvals = prog.get(n) or {}
    fx_row = fx_row or {}
    resolved: dict[str, int] = {}
    for role in {r for r in head["map"] if r in HTP_ROLES}:
        if role in fx_row:
            total = int(fx_row[role])
        else:
            candidates = []
            value = htp_value(pvals, role)
            if value is not None:
                candidates.append(int(value))
            for level, vals in pb_vals:
                value = htp_value(vals.get(n) or {}, role)
                if value is not None:
                    candidates.append(int(value) * level // 100)
            total = max(candidates) if candidates else 0
        if over:
            if over.get("kill"):
                total = 0
            elif over.get("level") is not None:
                total = max(total, int(over["level"]))
            if over.get("cap") is not None:      # a "dim to 30%" button
                total = min(total, int(over["cap"]))
            if over.get("scale") is not None:    # sound / group master: a share of it
                total = int(total * float(over["scale"]) / 100)
            if strobe_off:
                total = 0
        if blackout:
            total = 0
        resolved[role] = total * master // 100
    for role in head["map"]:
        if role in HTP_ROLES or role == "unused":
            continue
        if role in fx_row:
            resolved[role] = int(fx_row[role])
            continue
        if role in pvals:
            resolved[role] = int(pvals[role])
            continue
        for _level, vals in pb_vals:
            row = vals.get(n)
            if row and role in row:
                resolved[role] = int(row[role])
                break
    # ONE HEAD OF A MULTI-HEAD LIGHT.  A Wave 360 has four tilts and four
    # RGBW cells that all share a role name; a value for one of them is kept
    # as "red@2" (the 2nd red channel).  LTP like any value: a running
    # effect's cells win, then the programmer's, then the newest cue's - but
    # an effect driving the WHOLE role (a rainbow on "red") beats a
    # programmed cell, or the chase would skip that head.
    reps = _repeated(head["map"])
    if reps:
        cells: dict[str, int] = {}
        for key, v in fx_row.items():
            if "@" in key and key.split("@", 1)[0] in reps:
                cells[key] = int(v)
        for src in [pvals] + [vals.get(n) or {} for _level, vals in pb_vals]:
            for key, v in src.items():
                if "@" not in key or key in cells:
                    continue
                base = key.split("@", 1)[0]
                if base in reps and base not in HTP_ROLES and base not in fx_row:
                    cells[key] = int(v)
        resolved.update(cells)
    # AN EFFECT'S OUTPUT OBEYS ONLY ITS OWN ARMED BUTTONS.  Whatever a cue,
    # the programmer, an effect or a playback says about a fog machine's
    # output, a CO2 valve, a confetti fan, an arm channel or a laser's
    # power is thrown away here; the FX layer's override is the only way
    # in, and anything not driven sits at its "off" value (the rest).
    fx_out = FX_OUTPUT_ROLES.intersection(head["map"])
    # (a laser's output channel may carry a programmed MODE: kept aside and
    # used only while the FX layer says the laser is on)
    laser_mode = resolved.get("laser_on")
    for role in fx_out:
        resolved.pop(role, None)
    if over and over.get("set"):
        for role, value in over["set"].items():
            if role in head["map"]:
                # a button setting the whole role (a colour flash) covers
                # every head of the light, cells included
                for key in [k for k in resolved if k.startswith(role + "@")]:
                    del resolved[key]
                resolved[role] = int(value)
        floor = over["set"].get("_laser_min")
        if floor is not None and "laser_on" in resolved and laser_mode is not None \
                and int(laser_mode) >= int(floor):
            resolved["laser_on"] = int(laser_mode)
    if blackout:
        for role in fx_out:                   # blackout stops every effect
            if role == "fx_arm" and over and over.get("set", {}).get("_heater"):
                continue                      # (a spark machine's heater is no effect: it stays warm)
            resolved[role] = int((rest or {}).get(role, 0))
    # a BLACKOUT button on a laser (a group's, or Blackout all): dark while
    # held, like its lights - the output channel back to off
    dark_laser = bool(over and over.get("kill"))
    if dark_laser and "laser_on" in head["map"]:
        resolved["laser_on"] = int((rest or {}).get("laser_on", 0))
    # A head WITH a dimmer rests with its shutter open: the dimmer is the
    # brightness, and a shutter left at 0 is CLOSED on many movers (a
    # Chauvet Intimidator), which is "it moves but gives no light".
    if rest:
        mix = rest.get("_mix")
        if mix and not any(r in resolved for r in COLOUR_ROLES):
            for r in mix:                      # an untouched LED head: white
                resolved[r] = 255
        for role, value in rest.items():
            if not role.startswith("_"):
                resolved.setdefault(role, int(value))
    # A LASER WITH NO OUTPUT CHANNEL switches its beam with a mode / colour
    # channel ("No beam" at the bottom): that channel is held at its off
    # unless the FX layer says the laser is on (armed + its own button).
    # A programmed mode / colour is kept aside and used while it is on.
    switch = (rest or {}).get("_laser_switch")
    if switch:
        live = ((over or {}).get("set") or {}).get("_laser_live") and not blackout and not dark_laser
        for role, (off, lo, hi, on) in switch.items():
            for key in [k for k in resolved if k.startswith(role + "@")]:
                del resolved[key]
            v = resolved.get(role)
            if not live:
                resolved[role] = int(off)
            elif v is None or lo <= int(v) <= hi:
                resolved[role] = int(on)
    # A BEAM BAR'S DIODES follow the laser's output: which beams is
    # programmable (the look, in cues), but every beam is dark unless the
    # FX layer says the laser is on (armed + its own button).  On, with no
    # beam programmed at all, every beam lights.
    beams = [r for r in head["map"] if r in _BEAMS]
    if beams:
        live_set = (over or {}).get("set") or {}
        if live_set.get("_laser_live") and not blackout and not dark_laser:
            if not any(resolved.get(r) for r in beams):
                on = int(live_set.get("_beam_on", 255))
                for r in beams:
                    resolved[r] = on
        else:
            for r in beams:
                resolved[r] = int((rest or {}).get(r, 0))
        # a group fader dims the beams like a light's level (a diode's
        # brightness); at 0 they are dark
        share_b = float(over["scale"]) if over and over.get("scale") is not None else 100.0
        if share_b < 100:
            for r in beams:
                if resolved.get(r):
                    resolved[r] = int(resolved[r] * max(0.0, share_b) / 100)
    dimmerless = not any(r in HTP_ROLES for r in head["map"])
    # (cyan / magenta / yellow are filters, not emitters: a CMY light with
    # no dimmer can't be dimmed by its colour, and driving one to "full"
    # tinted Locate's white)
    emitters = [r for r in COLOUR_ROLES if r in head["map"]
                and (r not in ("cyan", "magenta", "yellow") or cmy_are_leds(head["map"]))]
    if dimmerless and emitters:
        # the VIRTUAL dimmer of a light with colour emitters and no dimmer
        # (a 3-channel RGB PAR): intensity, cues and flash buttons scale
        # its colour, HTP like a real dimmer; with no colour set it is
        # white.  None anywhere = never driven: the colour is used as is.
        cands = []
        if VDIM in fx_row:
            cands.append(int(fx_row[VDIM]))
        else:
            if pvals.get(VDIM) is not None:
                cands.append(int(pvals[VDIM]))
            for level, vals in pb_vals:
                v = (vals.get(n) or {}).get(VDIM)
                if v is not None:
                    cands.append(int(v) * level // 100)
        vd = max(cands) if cands else None
        if over:
            if over.get("level") is not None:
                vd = max(vd or 0, int(over["level"]))
            if over.get("cap") is not None and vd is not None:
                vd = min(vd, int(over["cap"]))
        if vd is not None:
            if not any(resolved.get(r, 0) for r in emitters):
                white = ["white"] if "white" in emitters else [r for r in ("red", "green", "blue") if r in emitters]
                for r in white or emitters[:1]:
                    resolved[r] = 255
            for r in emitters:
                if r in resolved:
                    resolved[r] = resolved[r] * max(0, min(100, vd)) // 100
    # A fixture with no dimmer still has to obey BLACKOUT and the master:
    # its shutter/strobe gate closes (0 is closed on every profile we
    # know), and its colour channels act as a virtual dimmer.
    killed = bool(over and (over.get("kill") or strobe_off))
    share = float(over["scale"]) if over and over.get("scale") is not None else 100.0
    if dimmerless and (blackout or master < 100 or killed or share < 100):
        scale = 0 if (blackout or killed) else int(master * share / 100)
        if scale == 0 and gate_closed is not None:
            for role in ("shutter", "strobe"):
                if role in head["map"]:
                    resolved[role] = int(gate_closed)
        for role in COLOUR_ROLES:
            if role in resolved:
                resolved[role] = resolved[role] * scale // 100
        if scale == 0 and dark:
            # no shutter that closes and no colour LEDs: its colour channel's
            # "Blackout" slot is the only way to dark (a Swarm) - without it
            # BLACKOUT left the real light shining
            for role, v in dark.items():
                if role in resolved or role in head["map"]:
                    resolved[role] = int(v)
    # PER-FIXTURE LIMITS AND ORIENTATION, applied HERE and not on write.
    #
    # This is the frame boundary, which is the only place where "what the
    # operator asked for" and "what the wire needs" can both be true.  A
    # dimmer with a floor must send the floor when the value is 0, and a
    # head hung with pan and tilt the wrong way round must send the
    # opposite end - but the PROGRAMMER still holds what was typed, so the
    # encoder, the channel sheet and the console's own history all keep
    # agreeing with each other.
    #
    # Order matters: limits first, then orientation.  A limit is a fact
    # about the value; orientation is a fact about the channel, and
    # clamping an inverted pan back to the limit would quietly undo it.
    # The room's keep-out zones (and a light's stay-in zones): a beam that
    # would land where it mustn't is re-aimed to just outside the edge
    # (app/engine/zones.py builds this per head) - before the limits and
    # the orientation, on the logical pan / tilt
    confine = head.get("confine")
    if confine is not None:
        confine(resolved)
    limits = head.get("limits")
    if limits and reps:
        for key in [k for k in resolved if "@" in k]:
            lh = limits.get(key.split("@", 1)[0])
            if lh:
                lo, hi = lh
                v = resolved[key]
                resolved[key] = max(lo, v) if lo is not None else v
                resolved[key] = min(hi, resolved[key]) if hi is not None else resolved[key]
    if limits:
        for role, (lo, hi) in limits.items():
            if role not in resolved:
                # a laser's safe zone holds even when nothing sets the
                # channel: an unset beam height goes out at 0, which may
                # well be straight into the crowd
                if role in _LASER_SAFE and role in head["map"]:
                    resolved[role] = 0
                else:
                    continue
            v = resolved[role]
            if lo is not None and v < lo:
                v = lo
            if hi is not None and v > hi:
                v = hi
            resolved[role] = v
    # matched to the real light (app/engine/match.py): everything above speaks
    # of the light as drawn; from here on it is the one that hangs there
    real = head.get("to_real")
    if real is not None:
        real.send(resolved)
    flags = head.get("orient")
    if real is not None and hasattr(real, "wire"):
        flags = None                                # (held at a mark: sent as it is)
    if flags and (flags.get("swap") or flags.get("invert_pan")
                  or flags.get("invert_tilt")):
        # Swap first, then invert, so `swap` + `invert` means the same
        # thing whichever order the operator pressed the buttons.
        if flags.get("swap"):
            p, t = resolved.get("pan"), resolved.get("tilt")
            if p is not None:
                resolved["tilt"] = p
            if t is not None:
                resolved["pan"] = t
        for role, key in (("pan", "invert_pan"), ("tilt", "invert_tilt")):
            if flags.get(key) and role in resolved:
                top = 65535 if (role + "_fine") in head["map"] else 255
                resolved[role] = top - max(0, min(top, resolved[role]))
            if flags.get(key):
                for k in [k for k in resolved if k.startswith(role + "@")]:
                    resolved[k] = 255 - max(0, min(255, resolved[k]))
    return resolved


_LASER_SAFE = frozenset({"laser_y", "laser_size"})


def _laser_dark(head: dict) -> dict:
    """A LASER WHOSE FILE DOESN'T SAY WHAT SWITCHES ITS BEAM ON: any of its
    channels may, so while the desk isn't armed (and in a blackout) all of
    them are 0, whatever a cue, the programmer or a parked look says.  Only
    a safe zone still counts, in case the light shines at 0."""
    out = {role: 0 for role in head["map"] if role != "unused"}
    for role, (lo, _hi) in (head.get("limits") or {}).items():
        if role in _LASER_SAFE and role in out and lo is not None:
            out[role] = max(0, int(lo))
    return out


_REP_CACHE: dict[tuple, dict] = {}


def _repeated(roles) -> dict[str, int]:
    """{role: copies} for roles a light has more than once (a multi-head
    light's tilts and colour cells); fine / unused / raw never count."""
    key = tuple(roles)
    got = _REP_CACHE.get(key)
    if got is None:
        count: dict[str, int] = {}
        for r in roles:
            if r not in ("unused", "raw") and not r.endswith("_fine"):
                count[r] = count.get(r, 0) + 1
        got = {r: c for r, c in count.items() if c > 1}
        if len(_REP_CACHE) < 512:
            _REP_CACHE[key] = got
    return got


_PAIR_CACHE: dict[tuple, tuple[dict[int, int], dict[int, int]]] = {}


def pair_map(roles: list[str]) -> tuple[dict[int, int], dict[int, int]]:
    """(base index -> fine index, fine index -> base index) for 16-bit pairs.

    A fine channel shares ONE logical value with its base channel
    (pan + pan_fine, dimmer + dimmer_fine, ...).  The pairing works in
    either physical order, so fixture definitions control channel
    ordering simply by listing the channels where the hardware wants
    them.  Fixtures without a fine channel get empty maps and keep the
    unchanged 8-bit path.
    """
    key = tuple(roles)
    got = _PAIR_CACHE.get(key)          # 40 times a second per light: remembered per layout
    if got is not None:
        return got
    fine_of: dict[int, int] = {}
    base_of: dict[int, int] = {}
    for i, role in enumerate(roles):
        if is_fine_role(role):
            # the NEAREST unpaired base: a multi-head light (Event Bar Pro:
            # pan, pan fine, tilt, tilt fine x 4) pairs each head's fine
            # with its own head - taking the first base paired them all
            # with head 1, and heads 2-4 got a 16-bit value cut to 255
            near = [j for j, other in enumerate(roles) if other == role[:-5] and j not in fine_of]
            if near:
                j = min(near, key=lambda x: (abs(x - i), x))
                fine_of[j] = i
                base_of[i] = j
    if len(_PAIR_CACHE) < 512:
        _PAIR_CACHE[key] = (fine_of, base_of)   # read only by callers
    return fine_of, base_of


def build_frames(patch: list[dict], prog: dict,
                 pb_vals: list[tuple[int, dict]],
                 fx_vals: dict[int, dict] | None = None,
                 master: int = 100, blackout: bool = False,
                 defaults=None, overrides: dict | None = None,
                 now: float | None = None,
                 gates: dict | None = None,
                 rests: dict | None = None, darks: dict | None = None,
                 keep: dict | None = None) -> dict[int, bytearray]:
    """Merge programmer + playbacks + effects into 512-byte frames.

    `defaults` is an optional {role: value} map of what an UN-driven
    channel should sit at (from app/lights/profiles.py).  It is per head, so the
    engine passes head["defaults"]; a head without one writes 0, which is
    the safe "nothing programmed = dark" default.

    `keep`, when given, is filled with {head_no: values} as resolved for
    the visualiser (a strobe NOT gated in time), so the look can be built
    from this tick's merge instead of doing it all again.
    """
    fx_vals = fx_vals or {}
    overrides = overrides or {}
    gates = gates or {}
    rests = rests or {}
    darks = darks or {}
    frames: dict[int, bytearray] = {}
    for head in patch:
        universe = head["universe"]
        buf = frames.get(universe)
        if buf is None:
            buf = frames[universe] = bytearray(SLOTS)
        offset = head["address"] - 1        # index inside this universe
        values = resolve_head(head, prog, pb_vals,
                              fx_vals.get(head["head_no"]),
                              master, blackout,
                              overrides.get(head["head_no"]), now,
                              gates.get(head["head_no"], 0),
                              rests.get(head["head_no"]), darks.get(head["head_no"]))
        if keep is not None:
            over = overrides.get(head["head_no"])
            keep[head["head_no"]] = values if not (over and over.get("strobe") and now is not None) \
                else resolve_head(head, prog, pb_vals, fx_vals.get(head["head_no"]),
                                  master, blackout, over, None,
                                  gates.get(head["head_no"], 0),
                                  rests.get(head["head_no"]), darks.get(head["head_no"]))
        curve = head.get("curve", "linear")
        roles = head["map"]
        fine_of, base_of = pair_map(roles)

        def _half(idx_role: str, htp: bool) -> int:
            """16-bit logical value for one paired channel."""
            if htp:
                return _curve_pct(values.get(idx_role, 0),
                                  curve) * 65535 // 100
            return _logical16(values.get(idx_role, 0))

        reps = _repeated(roles)
        seen: dict[str, int] = {}
        for i, role in enumerate(roles):
            pos = offset + i
            if pos < 0 or pos >= SLOTS:
                continue
            if role in reps:
                # the k-th copy of a repeated channel: its own head's value
                seen[role] = seen.get(role, 0) + 1
                cell = f"{role}@{seen[role]}"
                if cell in values and role not in HTP_ROLES:
                    v = values[cell]
                    if (role + "_fine") in roles:
                        # a 16-bit role: this head's coarse byte (and its
                        # own fine byte, when it has one)
                        coarse, fine = split_16bit(_logical16(v))
                        buf[pos] = coarse
                        if i in fine_of and 0 <= offset + fine_of[i] < SLOTS:
                            buf[offset + fine_of[i]] = fine
                    else:
                        buf[pos] = 0 if v < 0 else (255 if v > 255 else int(v))
                    continue
            partner = fine_of.get(i)
            if partner is not None:
                # one logical value -> two DMX bytes; an explicit operator
                # value on the fine channel overrides the derived half.
                fpos = offset + partner
                coarse, fine = split_16bit(_half(role, role in HTP_ROLES))
                buf[pos] = coarse
                if 0 <= fpos < SLOTS:
                    fine_role = roles[partner]
                    if fine_role in values:
                        v = values[fine_role]
                        fine = 0 if v < 0 else (255 if v > 255 else int(v))
                    buf[fpos] = fine
                continue
            if i in base_of:
                # fine channel whose base has not been written yet (base
                # sits at a higher offset): derive our byte now - the base
                # writes the same value again later.
                if role in values:
                    v = values[role]
                    buf[pos] = 0 if v < 0 else (255 if v > 255 else int(v))
                else:
                    buf[pos] = split_16bit(
                        _half(roles[base_of[i]], role[:-5] in HTP_ROLES))[1]
                continue
            if role in HTP_ROLES:
                buf[pos] = _curve_pct(values.get(role, 0), curve) * 255 // 100
            elif role != "unused":
                v = values.get(role, 0)
                if (role + "_fine") in roles and not is_fine_role(role):
                    # 16-bit elsewhere on this light (a head with no fine
                    # channel of its own): the coarse byte, not a clip at 255
                    buf[pos] = split_16bit(_logical16(v))[0]
                else:
                    buf[pos] = 0 if v < 0 else (255 if v > 255 else int(v))
    return frames
