"""Open a QLC+ show (.qxw): its lights, its scenes and its chasers.

Someone moving over from QLC+ has a show already: the lights patched, a
pile of scenes and a few chasers.  Rebuilding that by hand is an evening.
This reads the .qxw file (plain XML) and brings in:

  * the lights (QLC+ "fixtures"): name, maker, model, mode, universe and
    address.  A light our fixture library knows gets its channels named;
    one it does not comes in with plain channels (it still works - the
    values go out as they were in QLC+).
  * the scenes: one cue each, in one cue list ("QLC+ scenes").
  * the chasers and sequences: each one its own cue list, stepping by
    itself with the QLC+ step times, looping if it looped in QLC+.

What it leaves: the virtual console, EFX, RGB matrices, scripts, shows
(the timeline) and audio.  The result says so, so nobody hunts for them.

"Add to this show" keeps the lights already here: a QLC+ light at the
same universe and address as one of ours is taken to be that light.
"Start over" replaces the lights and empties the cue lists first.  One
Undo takes either back.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET

from app.engine_base import _new_playback
from app.engine_support import HTP_ROLES, SLOTS

# QLC+ writes 4294967294 for "infinite" (a step that waits for Go)
_INFINITE = 0xFFFFFFF0
_MAX_SCENES = 999
_LEFT_OUT = {"EFX": "EFX (movement effects)", "RGBMatrix": "RGB matrices",
             "Script": "scripts", "Show": "shows (the timeline)",
             "Audio": "audio", "Video": "video", "Collection": "collections"}


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _kids(el, name):
    return [c for c in el if _local(c.tag) == name]


def _kid(el, name):
    for c in el:
        if _local(c.tag) == name:
            return c
    return None


def _text(el, name, default=""):
    c = _kid(el, name)
    return (c.text or "").strip() if c is not None and c.text else default


def _ms(value) -> float | None:
    """QLC+ milliseconds -> seconds; None for "infinite"."""
    try:
        v = int(float(value))
    except (TypeError, ValueError):
        return 0.0
    if v >= _INFINITE:
        return None
    return max(0.0, v / 1000.0)


def _pairs(text: str) -> dict[int, int]:
    """"0,255,1,0" -> {0: 255, 1: 0}."""
    nums = [x for x in re.split(r"[,\s]+", text or "") if x]
    out = {}
    for i in range(0, len(nums) - 1, 2):
        try:
            out[int(nums[i])] = max(0, min(255, int(nums[i + 1])))
        except ValueError:
            continue
    return out


def parse(text: str) -> dict:
    """The .qxw text -> {fixtures, scenes, chasers, left_out}."""
    raw = str(text or "")
    if not raw.strip():
        raise ValueError("the file is empty")
    if "<!ENTITY" in raw[:20000] or re.search(r"<!DOCTYPE[^>]*\[", raw[:2000]):
        raise ValueError("this file has XML entities in it - not a QLC+ show")
    # QLC+ starts every file with a plain <!DOCTYPE Workspace>: harmless,
    # but take it out so nothing in the parser has to think about it
    raw = re.sub(r"<!DOCTYPE[^>\[]*>", "", raw, count=1)
    try:
        root = ET.fromstring(raw)
    except ET.ParseError as exc:
        raise ValueError(f"this is not a QLC+ show file ({exc})") from None
    if _local(root.tag) != "Workspace":
        raise ValueError("this is not a QLC+ show file (no Workspace in it)")
    engine = _kid(root, "Engine")
    if engine is None:
        raise ValueError("this QLC+ file has no lights or scenes in it")

    fixtures = []
    for f in _kids(engine, "Fixture"):
        try:
            fid = int(_text(f, "ID", "-1"))
            universe = int(_text(f, "Universe", "0")) + 1   # QLC+ counts from 0
            address = int(_text(f, "Address", "0")) + 1
            chans = int(_text(f, "Channels", "0"))
        except ValueError:
            continue
        if fid < 0 or chans < 1:
            continue
        fixtures.append({
            "id": fid, "name": _text(f, "Name") or f"Light {fid + 1}",
            "manufacturer": _text(f, "Manufacturer"), "model": _text(f, "Model"),
            "mode": _text(f, "Mode"), "universe": universe, "address": address,
            "channels": chans,
        })

    scenes, chasers, left_out = {}, [], {}
    for fn in _kids(engine, "Function"):
        kind = fn.get("Type") or ""
        try:
            fn_id = int(fn.get("ID", "-1"))
        except ValueError:
            continue
        name = (fn.get("Name") or "").strip() or f"{kind} {fn_id}"
        speed = _kid(fn, "Speed")
        sp = {k: (_ms(speed.get(k)) if speed is not None else 0.0)
              for k in ("FadeIn", "FadeOut", "Duration")}
        if kind == "Scene":
            values: dict[int, dict[int, int]] = {}
            for fv in _kids(fn, "FixtureVal"):
                try:
                    fx = int(fv.get("ID", "-1"))
                except ValueError:
                    continue
                values.setdefault(fx, {}).update(_pairs(fv.text or ""))
            for v in _kids(fn, "Value"):           # older files: one per channel
                try:
                    values.setdefault(int(v.get("Fixture", "-1")), {})[int(v.get("Channel", "0"))] = \
                        max(0, min(255, int((v.text or "0").strip())))
                except ValueError:
                    continue
            scenes[fn_id] = {"id": fn_id, "name": name, "fade": sp["FadeIn"] or 0.0,
                             "values": values}
        elif kind in ("Chaser", "Sequence"):
            modes = _kid(fn, "SpeedModes")
            mode = {k: (modes.get(k) if modes is not None else "Default") or "Default"
                    for k in ("FadeIn", "Duration")}
            order = _text(fn, "RunOrder", "Loop")
            steps = []
            for st in sorted(_kids(fn, "Step"), key=lambda s: int(s.get("Number", "0") or 0)):
                step = {"fade_in": _ms(st.get("FadeIn")), "hold": _ms(st.get("Hold")),
                        "fn": None, "values": None}
                body = (st.text or "").strip()
                if kind == "Sequence":
                    # "fixture:ch,val,ch,val:fixture:ch,val..."
                    vals: dict[int, dict[int, int]] = {}
                    parts = body.split(":")
                    for i in range(0, len(parts) - 1, 2):
                        try:
                            vals.setdefault(int(parts[i]), {}).update(_pairs(parts[i + 1]))
                        except ValueError:
                            continue
                    step["values"] = vals
                else:
                    try:
                        step["fn"] = int(body)
                    except ValueError:
                        continue
                steps.append(step)
            seq = _kid(fn, "Sequence")
            chasers.append({"id": fn_id, "name": name, "kind": kind, "speed": sp,
                            "mode": mode, "loop": order in ("Loop", "PingPong", "Random"),
                            "steps": steps,
                            "bound": int(seq.get("BoundScene", "-1")) if seq is not None
                            and (seq.get("BoundScene") or "").lstrip("-").isdigit() else -1})
        elif kind:
            label = _LEFT_OUT.get(kind, kind)
            left_out[label] = left_out.get(label, 0) + 1
    return {"fixtures": fixtures, "scenes": scenes, "chasers": chasers,
            "left_out": left_out}


class QlcMixin:
    """import_qlc: a QLC+ show into this one."""

    def _qlc_values(self, head: dict, chans: dict[int, int], skipped: list) -> dict:
        """One light's QLC+ channel values -> a cue row for it."""
        roles = head.get("map") or []
        seen: dict[str, int] = {}
        copies: dict[str, int] = {}
        for r in roles:
            if r not in ("raw", "unused") and not r.endswith("_fine"):
                copies[r] = copies.get(r, 0) + 1
        nth = []
        for r in roles:
            seen[r] = seen.get(r, 0) + 1
            nth.append(seen[r])
        row: dict[str, int] = {}
        for ch, v in sorted(chans.items()):
            if not 0 <= ch < len(roles):
                continue
            role = roles[ch]
            if role in ("raw", "unused"):
                skipped.append(head["head_no"])
                continue
            if role.endswith("_fine"):
                if copies.get(role[:-5], 0) > 1:
                    continue               # a fine byte on a multi-head light: the coarse is enough
                row[role] = int(v)
                continue
            key = f"{role}@{nth[ch]}" if copies.get(role, 0) > 1 else role
            row[key] = round(v * 100 / 255) if role in HTP_ROLES else int(v)
        return row

    def _a_import_qlc(self, xml="", replace=False, **_):
        show = parse(xml)
        fixtures = show["fixtures"]
        if not fixtures:
            raise ValueError("there are no lights in this QLC+ show")
        replace = str(replace).lower() in ("1", "true", "yes", "on") or not self.patch

        # ---- the lights (read-only work first, as in patch_from_csv)
        by_pos = {} if replace else {(h["universe"], h["address"]): h for h in self.patch}
        next_no = 1 if replace else max((h["head_no"] for h in self.patch), default=0) + 1
        new_heads, head_of, matched, unknown = [], {}, 0, []
        for i, f in enumerate(fixtures):
            if f["address"] + f["channels"] - 1 > SLOTS:
                raise ValueError(f"{f['name']}: address {f['address']} with "
                                 f"{f['channels']} channels does not fit a universe")
            here = by_pos.get((f["universe"], f["address"]))
            if here is not None:
                head_of[f["id"]] = [(here, 0)]
                matched += 1
                continue
            if _is_dimmer_pack(f["manufacturer"], f["model"]) and f["channels"] > 1:
                # a dimmer pack is one "fixture" in QLC+ but every channel
                # is its own lamp: one light per channel here, so each has
                # its own fader
                head_of[f["id"]] = []
                for c in range(f["channels"]):
                    head = _head(next_no, f"{f['name']} {c + 1}", f, 1, f["address"] + c,
                                 ["dimmer"], True, "", i, len(fixtures))
                    next_no += 1
                    new_heads.append(head)
                    head_of[f["id"]].append((head, c))
                continue
            mapping, mode_name, mapped = self._resolve_map(
                f["manufacturer"], f["model"], f["mode"], f["channels"])
            if f["manufacturer"].lower() == "generic" or not mapped:
                # QLC+'s own generic dimmers and RGB pars: the mode name says
                # what the channels are ("RGB", "RGBW", "Dimmer")
                guess = _generic_map(f["model"], f["mode"], f["channels"])
                if guess:
                    mapping, mapped = guess, True
            if not mapped:
                unknown.append(f"{f['manufacturer']} {f['model']}".strip())
            head = _head(next_no, f["name"], f, f["channels"], f["address"],
                         mapping, mapped, mode_name or f["mode"], i, len(fixtures))
            next_no += 1
            new_heads.append(head)
            head_of[f["id"]] = [(head, 0)]

        skipped: list[int] = []

        def cue_values(per_fixture: dict[int, dict[int, int]]) -> dict:
            out = {}
            for fid, chans in per_fixture.items():
                for head, off in head_of.get(fid) or []:
                    mine = {c - off: v for c, v in chans.items()
                            if off <= c < off + head["channels"]}
                    row = self._qlc_values(head, mine, skipped) if mine else {}
                    if row:
                        out.setdefault(head["head_no"], {}).update(row)
            return out

        scenes = show["scenes"]
        scene_cues = [{"name": s["name"], "fade_s": s["fade"], "hold_s": 0.0,
                       "values": cue_values(s["values"])}
                      for s in list(scenes.values())[:_MAX_SCENES]]
        scene_cues = [c for c in scene_cues if c["values"]]
        lists = []
        if scene_cues:
            lists.append({"name": "QLC+ scenes", "cues": scene_cues, "loop": False, "run": False})
        for ch in show["chasers"]:
            cues = []
            for n, st in enumerate(ch["steps"], start=1):
                if st["values"] is not None:
                    vals = cue_values(st["values"])
                    title, own = f"Step {n}", None
                else:
                    own = scenes.get(st["fn"])
                    if own is None:
                        continue           # a step that runs an EFX or another chaser
                    vals = cue_values(own["values"])
                    title = own["name"]
                if ch["kind"] == "Sequence" and ch["bound"] in scenes:
                    # a sequence's steps only hold what changed from its scene
                    base = cue_values(scenes[ch["bound"]]["values"])
                    for h, row in vals.items():
                        base.setdefault(h, {}).update(row)
                    vals = base
                fade = (ch["speed"]["FadeIn"] if ch["mode"]["FadeIn"] == "Common"
                        else (own or {}).get("fade", 0.0) if ch["mode"]["FadeIn"] == "Default" and own
                        else st["fade_in"]) or 0.0
                if ch["mode"]["Duration"] == "Common":
                    dur = ch["speed"]["Duration"]
                    hold = None if dur is None else max(0.0, dur - fade)
                else:
                    hold = st["hold"]
                cue = {"name": title, "fade_s": float(fade), "hold_s": float(hold or 0.0),
                       "values": vals}
                if hold is None:
                    cue["follow_s"] = 0.0          # "infinite" in QLC+: waits for Go
                elif hold <= 0 and fade <= 0:
                    cue["hold_s"] = 1.0            # nothing to wait for: a second, not a blur
                cues.append(cue)
            if cues:
                lists.append({"name": ch["name"], "cues": cues, "loop": ch["loop"], "run": True})

        # ---- commit
        with self.lock:
            if replace:
                for pb in self.playbacks:
                    if pb["stack"] or pb["active"]:
                        self._cue_fx_stop(pb)
                        fresh = _new_playback(pb["n"])
                        pb.clear()
                        pb.update(fresh)
                self._replace_patch(new_heads)
            elif new_heads:
                old = self.patch
                self.patch = old + new_heads
                try:
                    self._validate_patch()
                except ValueError:
                    self.patch = old
                    raise
                self.patch_rev += 1
            free = [pb for pb in self.playbacks if not pb["stack"] and not pb["active"]]
            made, no_room = [], []
            for cl in lists:
                if not free:
                    no_room.append(cl["name"])
                    continue
                pb = free.pop(0)
                pb["name"] = cl["name"][:40]
                pb["stack"] = [dict(c, n=i) for i, c in enumerate(cl["cues"], start=1)]
                pb["index"] = -1
                if cl["run"]:
                    pb["follow"].update({"on": True, "delay": 0.0, "loop": bool(cl["loop"])})
                made.append({"playback": pb["n"], "name": pb["name"], "cues": len(pb["stack"])})

        notes = []
        if matched:
            notes.append(f"{matched} light(s) were already here at the same address - used those")
        if unknown:
            kinds = sorted(set(unknown))
            notes.append(f"not in the fixture library, so plain channels: {', '.join(kinds[:6])}"
                         + (f" and {len(kinds) - 6} more" if len(kinds) > 6 else ""))
        if skipped:
            notes.append(f"{len(set(skipped))} light(s) have unnamed channels: their values "
                         "in those channels were left out")
        if no_room:
            notes.append(f"no free playback for: {', '.join(no_room)}")
        if show["left_out"]:
            notes.append("not brought in (Haze makes these its own way): "
                         + ", ".join(f"{n} {k}" for k, n in show["left_out"].items()))
        cue_total = sum(m["cues"] for m in made)
        summary = (f"from QLC+: {len(new_heads)} light(s) added"
                   + (f", {matched} matched" if matched else "")
                   + f", {len(made)} cue list(s) with {cue_total} cue(s)")
        return {"lights": len(new_heads), "matched": matched, "lists": made,
                "notes": notes, "summary": summary}


def _head(no, name, f, chans, address, mapping, mapped, mode, i, count) -> dict:
    return {"head_no": no, "name": name,
            "manufacturer": f["manufacturer"], "model": f["model"],
            "mode": mode, "channels": chans,
            "universe": f["universe"], "address": address,
            # QLC+ keeps no positions: a row along the truss, to be
            # dragged where they hang in Set up
            "x": round(-6.0 + 12.0 * (i + 0.5) / max(1, count), 2),
            "y": 4.0, "z": 0.0, "kind": "truss", "role": "generic",
            "curve": "linear", "map": list(mapping), "mapped": bool(mapped)}


def _is_dimmer_pack(maker: str, model: str) -> bool:
    return (maker or "").strip().lower() == "generic" and "dimmer" in (model or "").lower()


_GENERIC = {"r": "red", "g": "green", "b": "blue", "w": "white", "a": "amber",
            "u": "uv", "d": "dimmer", "c": "cyan", "m": "magenta", "y": "yellow"}


def _generic_map(model: str, mode: str, chans: int) -> list[str] | None:
    """QLC+'s generic lights: "Generic RGB" in mode "RGBW" -> red, green,
    blue, white.  A dimmer pack -> a dimmer on every channel."""
    m = (mode or model or "").strip()
    letters = re.sub(r"[^A-Za-z]", "", m).lower()
    if letters and len(letters) == chans and all(c in _GENERIC for c in letters) \
            and len(set(letters)) == len(letters):
        return [_GENERIC[c] for c in letters]
    if chans == 1 and "dimmer" in m.lower():
        return ["dimmer"]
    return None
