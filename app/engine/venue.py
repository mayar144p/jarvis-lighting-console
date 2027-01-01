"""The room: its shape, templates, stage, furniture, sets, sky, camera and plan.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import copy
import math
import re

from app.engine.base import _clamp, _truthy
from app.room import djplace, roomsets, roomshape, roomtemplates, venue as venue_mod


class VenueMixin:
    # ------------------------------------------------------------------
    # the venue (app/room/venue.py): room, stage, zones, rigging, objects
    # ------------------------------------------------------------------
    def _set_venue_doc(self, v: dict) -> None:
        """Store a new venue and carry mounted heads with their rigs - their
        place, and which way they face: a truss turned 90 degrees turns its
        lights 90 degrees, as it does on the real rig."""
        before = {h["head_no"]: self._head_yaw(h) for h in self.patch}   # facing pinned to the rig as it WAS
        self.venue = v
        self._reflow_mounts()
        self.patch_rev += 1
        # lights a turned rig turned with it: the screen asks whether the
        # REAL truss turned too - if not, they keep facing as they were, so
        # the real lights don't swing round (keep_facing)
        self.__dict__["_turned"] = {n: y for n, y in before.items()
                                    if abs(((self._head_yaw(self._head(n)) - y + 180) % 360) - 180) > 0.5}

    def _reflow_mounts(self) -> list[int]:
        """Put every mounted head back on its rig (after a rig moved), and
        let go of mounts whose rig was removed."""
        moved = []
        for h in self.patch:
            m = h.get("mount")
            if not isinstance(m, dict):
                continue
            r = venue_mod.rig(self.venue, m.get("rig"))
            if not r:
                h.pop("mount", None)
                continue
            pos = venue_mod.mount_position(r, m.get("t", 0.5), h.get("stance"))
            if (h["x"], h["y"], h["z"]) != (pos["x"], pos["y"], pos["z"]):
                moved.append(h["head_no"])
            h["x"], h["y"], h["z"] = pos["x"], pos["y"], pos["z"]
            h["stance"] = pos["orient"]
            h["kind"] = "truss" if pos["orient"] == "hang" else "floor"
            self._head_yaw(h)
        return moved

    def ensure_venue(self, default: str = "club") -> bool:
        """Give an empty desk a room to look at.  Not an undo step: it is
        the starting point, not an edit."""
        with self.lock:
            if not self.venue.get("auto") or self.patch:
                return False
            self.venue = roomtemplates.template(default)
            self.patch_rev += 1
            return True

    def _venue_result(self, summary: str, **extra) -> dict:
        return {"venue": self.venue, "summary": summary, **extra}

    def _a_set_venue(self, venue=None, width_m=None, depth_m=None,
                     height_m=None, name=None, surfaces=None, **_):
        """Replace the whole venue: a v2 document, or the old
        {width_m, depth_m, height_m, surfaces} room."""
        if isinstance(venue, dict) and int(venue.get("version") or 1) >= 2:
            v = venue_mod.normalise(venue)
        else:
            raw = dict(venue) if isinstance(venue, dict) else {}
            for key, val in (("width_m", width_m), ("depth_m", depth_m),
                             ("height_m", height_m), ("name", name),
                             ("surfaces", surfaces)):
                if val is not None:
                    raw[key] = val
            v = venue_mod.normalise(raw)
        self._set_venue_doc(v)
        w, d, h = venue_mod.dims(v)
        return self._venue_result(
            f"venue {v.get('name') or 'room'} {w:g} x {d:g} m"
            + (f" x {h:g} m high" if h else ""))

    def _a_venue_template(self, name="club", width=None, depth=None,
                          height=None, wall=None, keep_mounts=False, **_):
        """Start from a ready-made room: club, small_club, warehouse,
        concert, theatre, ballroom or outdoor."""
        v = roomtemplates.template(name, width, depth, height)
        if wall and wall != v["room"]["wall"]:
            if str(wall) not in venue_mod.WALLS:
                raise ValueError(f"the walls are one of {', '.join(venue_mod.WALLS)}")
            v["room"].update({"wall": str(wall), "wall_colour": venue_mod.WALLS[str(wall)]})
        old = venue_mod.normalise(self.venue)
        got = self._rehang(old, v) if not _truthy(keep_mounts) else {"moved": 0, "left": 0}
        self._set_venue_doc(v)
        w, d, hh = venue_mod.dims(v)
        return self._venue_result(f"{v['name']}: {w:g} x {d:g} x {hh:g} m" + self._rehung_words(got),
                                  templates=roomtemplates.template_list())

    def _a_venue_reset(self, keep_room=True, **_):
        """Clear the venue to design it again: the stage, trusses, poles,
        objects and zones all go; the walls stay (keep_room) or the room
        goes back to sizing itself round the lights.  The lights stay where
        they are, unhooked from the rigging that went.  One Ctrl+Z."""
        cur = venue_mod.normalise(self.venue)
        v = venue_mod.empty()
        if _truthy(keep_room) and venue_mod.dims(cur)[0]:
            v["room"] = copy.deepcopy(cur["room"])
            v["auto"] = False
            v["name"] = cur.get("name") or ""
        v["crowd"] = copy.deepcopy(cur.get("crowd") or v["crowd"])
        for h in self.patch:
            h.pop("mount", None)
        gone = len(cur.get("rigging") or []) + len(cur.get("objects") or []) + len(cur.get("zones") or []) + (1 if cur.get("stage") else 0)
        self._set_venue_doc(venue_mod.normalise(v))
        return self._venue_result(
            f"Venue cleared ({gone} thing{'' if gone == 1 else 's'} removed"
            + (", the walls kept" if _truthy(keep_room) else ", the room sizes itself again") + ") - Undo brings it back")

    # -- other ways to make a room than drawing it ------------------------
    def _a_venue_shape(self, shape="rectangle", width=None, depth=None, height=None,
                       cut_w=None, cut_d=None, corner=None, layout=False,
                       kind=None, keep_mounts=False, **_):
        """A room from a shape and its sizes: rectangle, l, t, u, octagon,
        round or wedge.  layout: also a starter layout that fits the shape
        (DJ / stage, dance floor, bar, trusses wall to wall); without it
        only the walls change and the rigging you have moves inside."""
        if _truthy(layout):
            spec = {"shape": shape, "width": width, "depth": depth, "height": height,
                    "cut_w": cut_w, "cut_d": cut_d, "corner": corner or "", "kind": kind or "club",
                    "bar": {"side": "front"}}
            return self._a_venue_build(spec=spec, keep_mounts=keep_mounts)
        cur = venue_mod.normalise(self.venue)
        w0, d0, h0 = venue_mod.dims(cur)
        W = float(width or w0 or 16)
        D = float(depth or d0 or 20)
        pts = roomshape.outline(shape, W, D, float(cur["room"].get("back") or roomshape.BACK)
                                if w0 else roomshape.BACK, cut_w, cut_d, corner or "front-right")
        res = self._a_venue_room(outline=pts, height=height or h0 or 5.0)
        res["summary"] = f"{roomshape.SHAPES[roomshape.normalise_shape(shape)].split(' (')[0]} room: " + res["summary"]
        return res

    def _a_venue_build(self, spec=None, keep_mounts=False, plan=None, **_):
        """A whole venue from a spec (see app/room/roomshape.py): what the room
        is, its size and shape, and what is in it.  `plan`: the floor plan
        its walls were traced from, left lying on the floor."""
        if not isinstance(spec, dict):
            raise ValueError("spec is a dict: shape, width, depth, height, dj, bar, stage, ...")
        v = roomshape.build(spec)
        if plan:
            v["underlay"] = venue_mod.clean_underlay(plan)
        old = venue_mod.normalise(self.venue)
        got = self._rehang(old, v)
        self._set_venue_doc(v)
        w, d, hh = venue_mod.dims(v)
        said = self._rehung_words(got)
        return self._venue_result(f"{v['name']}: {w:g} x {d:g} x {hh:g} m, {len(v['rigging'])} rigging, "
                                  f"{len(v['objects'])} objects, {len(v['zones'])} zones" + said,
                                  spec=roomshape.clean_spec(spec))

    @staticmethod
    def _rehung_words(got: dict) -> str:
        moved, left = got["moved"], got["left"]
        return (f"; {moved} light(s) moved onto the new rigging" if moved else "") \
            + (f"; {left} light(s) had nothing to hang from and stay where they were" if left else "")

    def _a_venue_preview(self, spec=None, text=None, **_):
        """What venue_build / venue_describe would make, without making it
        (the room dialog draws it as you type)."""
        info = {}
        if text:
            got = roomshape.parse(str(text))
            spec = got["spec"]
            info = {"understood": got["understood"], "unsure": got["unsure"]}
        if not isinstance(spec, dict):
            raise ValueError("give a spec or a description")
        v = roomshape.build(spec)
        return {"preview": {"room": v["room"], "stage": v["stage"], "rigging": v["rigging"],
                            "objects": v["objects"], "zones": v["zones"], "name": v["name"]},
                "spec": roomshape.clean_spec(spec), **info}

    def _a_venue_describe(self, text="", apply=True, keep_mounts=False, **_):
        """A room from words: "a 12 x 8 m club, bar on the left, DJ booth on
        a 40 cm riser".  Says what it understood and what it guessed;
        apply=false only answers."""
        text = str(text or "").strip()
        if not text:
            raise ValueError("describe the room: its size, shape, and what's in it")
        got = roomshape.parse(text)
        out = {"spec": got["spec"], "understood": got["understood"], "unsure": got["unsure"]}
        if not _truthy(apply):
            out["summary"] = "understood: " + (", ".join(got["understood"]) or "nothing yet")
            return out
        res = self._a_venue_build(spec=got["spec"], keep_mounts=keep_mounts)
        res.update(out)
        return res

    def _a_venue_duplicate(self, id=None, dx=0.0, dz=2.0, lights=True, whole=False, **_):
        """Copy one truss / pipe / object `dx`/`dz` m along - with the
        lights hung on it (new lights, next free addresses, hung the same
        way) unless `lights` is false.  A pod: a truss and its lights.  `whole`: the
        set of furniture it belongs to, as a set of its own."""
        if _truthy(whole):
            v, pieces = self._set_of(id)
            return self._put_set(v, [{**o, "x": o["x"] + float(dx or 0), "z": o["z"] + float(dz or 0)} for o in pieces], "Copied the set")
        v = venue_mod.normalise(self.venue)
        where = venue_mod.find(v, str(id or ""))
        if not where or where[0] == "zones":
            raise ValueError("pick a truss, pipe or object to copy")
        key, i = where
        src = v[key][i]
        raw = {k: (list(x) if isinstance(x, list) else x) for k, x in src.items() if k not in ("id", "group")}
        dx, dz = float(dx or 0), float(dz or 0)
        if key == "rigging":
            for end in ("a", "b"):
                raw[end] = [raw[end][0] + dx, raw[end][1], raw[end][2] + dz]
        else:
            raw["x"] = raw.get("x", 0) + dx
            raw["z"] = raw.get("z", 0) + dz
        base = re.sub(r"\s*\d+$", "", src.get("name") or src["kind"].replace("_", " ").title())
        nums = [int(m.group(1)) for item in v[key]
                for m in [re.match(re.escape(base) + r"\s*(\d+)$", item.get("name") or "")] if m]
        raw["name"] = f"{base} {max(nums or [1]) + 1}"
        v, item = venue_mod.add_item(v, raw)
        self._set_venue_doc(v)
        made = []
        if lights and key == "rigging":
            riders = [h for h in self.patch if (h.get("mount") or {}).get("rig") == src["id"]]
            if riders:
                mounts = {h["head_no"]: {**h["mount"], "rig": item["id"]} for h in riders}
                made = self._copy_heads(riders, dx, 0.0, dz, mounts)
        return self._venue_result(f"copied {src.get('name') or src['kind']}" + (f" with {len(made)} light(s)" if made else ""),
                                  id=item["id"], heads=made)

    def _a_venue_array(self, id=None, count=2, step=2.0, axis="z", **_):
        """Copies of one truss, object or piece of rigging, `count` in all,
        `step` m apart along x or z (e.g. 4 trusses 2 m apart)."""
        v = venue_mod.normalise(self.venue)
        where = venue_mod.find(v, str(id or ""))
        if not where or where[0] == "zones":
            raise ValueError("pick a truss, pipe or object to copy")
        key, i = where
        n = int(_clamp(count, 2, 24))
        step = float(step)
        axis = "x" if str(axis).lower() == "x" else "z"
        src = v[key][i]
        made = []
        # copies carry on the numbering: Truss 3 -> Truss 4, 5, ... after the
        # highest one already there, never a second "Truss 2"
        base = re.sub(r"\s*\d+$", "", src.get("name") or src["kind"].replace("_", " ").title())
        nums = [int(m.group(1)) for item in v[key]
                for m in [re.match(re.escape(base) + r"\s*(\d+)$", item.get("name") or "")] if m]
        top = max(nums or [1])
        for k in range(1, n):
            raw = {kk: (list(vv) if isinstance(vv, list) else vv) for kk, vv in src.items()
                   if kk != "id" and not (kk == "group" and key == "objects")}
            d = step * k
            if key == "rigging":
                for end in ("a", "b"):
                    raw[end] = [raw[end][0] + (d if axis == "x" else 0), raw[end][1], raw[end][2] + (d if axis == "z" else 0)]
            else:
                raw[axis] = raw[axis] + d
            raw["name"] = f"{base} {top + k}"
            v, item = venue_mod.add_item(v, raw)
            made.append(item["id"])
        if not re.search(r"\d+$", src.get("name") or ""):
            v, _ = venue_mod.update_item(v, src["id"], {"name": f"{base} 1"})
        self._set_venue_doc(v)
        return self._venue_result(f"{n - 1} {'copy' if n == 2 else 'copies'}, {abs(step):g} m apart, " + {
            ("x", True): "to the right", ("x", False): "to the left", ("z", True): "towards the audience", ("z", False): "towards the stage"}[(axis, step >= 0)], ids=made)

    ALIGN_HOW = ("left", "right", "centre-x", "back", "front", "centre-z", "height",
                 "spread-x", "spread-z", "spread-height")

    def _a_venue_align(self, ids=None, how="centre-x", **_):
        """Line up rigging and objects: their middles to the leftmost /
        rightmost / middle one across (x), the back / front / middle one in
        depth (z), or the same height; or spread them evenly between the
        two outermost ones.  A piece of a shape (frame, circle...) moves
        the whole shape; lights on a rig go with it."""
        how = str(how or "")
        if how not in self.ALIGN_HOW:
            raise ValueError(f"how is one of {', '.join(self.ALIGN_HOW)}")
        v = venue_mod.normalise(self.venue)
        rigs = {r["id"]: r for r in v.get("rigging") or []}
        objs = {o["id"]: o for o in v.get("objects") or []}
        # the units that move: a shape counts once, with all its pieces
        units, seen = [], set()
        for ident in [str(i) for i in (ids or [])]:
            if ident in rigs:
                r = rigs[ident]
                g = r.get("group")
                key = ("g", g) if g else ("r", ident)
                if key in seen:
                    continue
                seen.add(key)
                members = [x for x in rigs.values() if x.get("group") == g] if g else [r]
                pts = [p for m in members for p in (m["a"], m["b"])]
                units.append({"rigs": members, "c": [sum(p[k] for p in pts) / len(pts) for k in range(3)]})
            elif ident in objs:
                if ("o", ident) in seen:
                    continue
                seen.add(("o", ident))
                o = objs[ident]
                units.append({"obj": o, "c": [float(o["x"]), float(o.get("y") or 0), float(o["z"])]})
            else:
                raise ValueError(f"no rigging or object {ident!r} (zones can't be lined up)")
        if len(units) < (3 if how.startswith("spread") else 2):
            raise ValueError("pick at least " + ("three things to spread" if how.startswith("spread") else "two things to line up"))
        axis = 1 if how.endswith("height") else 0 if how.endswith("-x") or how in ("left", "right") else 2
        vals = [u["c"][axis] for u in units]
        if how.startswith("spread"):
            order = sorted(range(len(units)), key=lambda i: vals[i])
            lo, hi = vals[order[0]], vals[order[-1]]
            targets = {i: lo + (hi - lo) * k / (len(units) - 1) for k, i in enumerate(order)}
        else:
            to = {"left": min, "back": min, "right": max, "front": max}.get(how)
            t = to(vals) if to else sum(vals) / len(vals)
            targets = {i: t for i in range(len(units))}
        moved = 0
        for i, u in enumerate(units):
            d = round(targets[i] - u["c"][axis], 3)
            if abs(d) < 1e-4:
                continue
            moved += 1
            if "obj" in u:
                key = ("x", "y", "z")[axis]
                v, _o = venue_mod.update_item(v, u["obj"]["id"], {key: round(float(u["obj"].get(key) or 0) + d, 3)})
                continue
            for m in u["rigs"]:
                ch = {}
                for end in ("a", "b"):
                    p = list(m[end])
                    p[axis] = round(p[axis] + d, 3)
                    ch[end] = p
                v, _r = venue_mod.update_item(v, m["id"], ch)
        if how.endswith("height"):
            top = float((v.get("room") or {}).get("height") or 60)
            if any(c > top for c in targets.values()):
                raise ValueError("that would put something above the ceiling")
        self._set_venue_doc(v)
        words = {"left": "lined up on the left", "right": "lined up on the right", "centre-x": "centred across",
                 "back": "lined up at the back", "front": "lined up at the front", "centre-z": "centred in depth",
                 "height": "at the same height", "spread-x": "spread evenly across",
                 "spread-z": "spread evenly in depth", "spread-height": "spread evenly in height"}[how]
        return self._venue_result(f"{len(units)} {words}" + ("" if moved else " (already were)"), ids=[str(i) for i in ids])

    def _a_venue_ceiling(self, id=None, points=None, height=None, name=None, remove=False, **_):
        """A part of the room with a ceiling of its own: lower under a
        mezzanine or a bulkhead, higher over the dance floor.  Draw it
        (points [[x, z], ...]) with its height, change its height or name
        (id), or take it away (remove).  Rigging under a lowered ceiling
        comes down below it, its lights with it."""
        v = venue_mod.normalise(self.venue)
        room = dict(v["room"])
        areas = [dict(a) for a in room.get("areas") or []]
        if id:
            cur = next((a for a in areas if a["id"] == str(id)), None)
            if cur is None:
                raise ValueError(f"no ceiling area {id!r}")
            if _truthy(remove):
                areas.remove(cur)
                room["areas"] = areas
                v["room"] = room
                v = venue_mod.normalise(v)
                self._set_venue_doc(v)
                return self._venue_result(f"{cur['name']} taken away: the room's ceiling there again")
            if points is not None:
                cur["points"] = points
            if height is not None:
                cur["height"] = height
            if name is not None:
                cur["name"] = name
        else:
            if not points or height is None:
                raise ValueError("draw the area (points) and give its ceiling height")
            if len(areas) >= venue_mod.MAX_AREAS:
                raise ValueError(f"at most {venue_mod.MAX_AREAS} ceiling areas")
            n = 1 + max([int(a["id"][1:]) for a in areas if a["id"][1:].isdigit()] or [0])
            cur = {"id": f"c{n}", "name": name or f"Ceiling {n}", "points": points, "height": height}
            areas.append(cur)
        try:
            h = float(cur["height"])
        except (TypeError, ValueError):
            raise ValueError("the height is in metres, e.g. 3.2") from None
        if not 1.8 <= h <= 60:
            raise ValueError("a ceiling is 1.8 to 60 m high")
        room["areas"] = areas
        v["room"] = room
        v = venue_mod.normalise(v)
        got = next((a for a in v["room"]["areas"] if a["id"] == cur["id"]), None)
        if got is None:
            raise ValueError("an area needs at least 3 corners")
        pulled = venue_mod.fit_inside(v)
        self._set_venue_doc(v)
        return self._venue_result(f"{got['name']}: ceiling {got['height']:g} m"
                                  + (f"; {pulled} piece(s) of rigging brought down under it" if pulled else ""),
                                  id=got["id"])

    def _a_venue_room(self, width=None, depth=None, height=None, back=None,
                      ceiling=None, floor=None, wall=None, wall_colour=None,
                      outline=None, name=None, sky=None, sky_turn=None, plan=None, **_):
        """The room's size, shape and surfaces (`wall`: plaster, brick,
        concrete, wood, drape, metal or tiles, in `wall_colour`); `sky` over a room with no
        roof (ceiling "none"): night, city, dusk, overcast, day, or
        "picture:upload:<id>"; `sky_turn` turns it (degrees); `plan`: the floor
        plan its walls were traced from (as venue_underlay)."""
        v = venue_mod.normalise(self.venue)
        room = dict(v["room"])
        if sky is not None and str(sky) not in venue_mod.SKIES and not str(sky).startswith("picture:"):
            raise ValueError(f"the sky is one of {', '.join(venue_mod.SKIES)} (or a 360-degree picture)")
        if wall is not None:
            if str(wall) not in venue_mod.WALLS:
                raise ValueError(f"the walls are one of {', '.join(venue_mod.WALLS)}")
            # another finish comes in its own colour, unless one is asked for
            if wall_colour is None and wall != room.get("wall"):
                wall_colour = venue_mod.WALLS[str(wall)]
        for key, val in (("width", width), ("depth", depth), ("height", height),
                         ("back", back), ("ceiling", ceiling), ("floor", floor),
                         ("wall", wall), ("wall_colour", wall_colour), ("outline", outline),
                         ("sky", sky), ("sky_turn", sky_turn)):
            if val is not None:
                room[key] = val
        v["room"] = room
        if plan:
            v["underlay"] = venue_mod.clean_underlay(plan)
        if name is not None:
            v["name"] = str(name)
        v["auto"] = False
        v = venue_mod.normalise(v)
        if not (v["room"]["width"] and v["room"]["depth"]):
            raise ValueError("the room needs a width and a depth")
        # zones scale with the room; rigging and objects left outside the
        # new walls come back in (the lights on a rig with it)
        venue_mod.scale_zones(venue_mod.normalise(self.venue), v)
        pulled = venue_mod.fit_inside(v)
        self._set_venue_doc(v)
        w, d, h = venue_mod.dims(v)
        if sky is not None and all(x is None for x in (width, depth, height, back, ceiling, floor, wall, wall_colour, outline)):
            sk = v["room"]["sky"]
            where = "" if v["room"]["ceiling"] == "none" else " (it shows over a room with no roof)"
            return self._venue_result(f"the sky: {'your 360-degree picture' if sk.startswith('picture:') else sk}{where}")
        return self._venue_result(f"room {w:g} x {d:g} x {h:g} m"
                                  + (f"; moved {pulled} piece(s) of rigging back inside" if pulled else ""))

    def _a_venue_stage(self, x=None, z=None, width=None, depth=None,
                       height=None, remove=False, **_):
        v = venue_mod.normalise(self.venue)
        if _truthy(remove):
            v["stage"] = None
            self._set_venue_doc(v)
            return self._venue_result("stage removed")
        cur = dict(v.get("stage") or {"x": 0, "z": 0, "width": 8, "depth": 4,
                                       "height": 0.6})
        for key, val in (("x", x), ("z", z), ("width", width),
                         ("depth", depth), ("height", height)):
            if val is not None:
                cur[key] = val
        v["stage"] = cur
        v = venue_mod.normalise(v)
        if not v["stage"]:
            raise ValueError("a stage needs a width and a depth")
        self._set_venue_doc(v)
        s = v["stage"]
        return self._venue_result(
            f"stage {s['width']:g} x {s['depth']:g} m, {s['height']:g} m high")

    def _a_venue_add(self, item=None, **params):
        """Add rigging, an object or a zone: {kind, ...}.  Kinds are in
        app/room/venue.py (truss, pipe, tower, stand, base; dj_booth, bar,
        speaker, pillar, riser, mark...; dancefloor, standing, bar...)."""
        raw = dict(item) if isinstance(item, dict) else {
            k: v for k, v in params.items() if not k.startswith("_")}
        v, made = venue_mod.add_item(self.venue, raw)
        if made["kind"] == "dj_booth" and v.get("orient"):     # the booth says where the DJ is, not an older press on a map
            v["orient"] = {k: x for k, x in v["orient"].items() if k == "centre"}
        self._set_venue_doc(v)
        return self._venue_result(f"added {made['kind']} {made['id']}",
                                  item=made, id=made["id"])

    def _a_venue_update(self, id=None, changes=None, **params):
        """Change one venue item; a moved rig carries its lights."""
        if not id:
            raise ValueError("id is required")
        raw = dict(changes) if isinstance(changes, dict) else {
            k: v for k, v in params.items() if not k.startswith("_")}
        # the other pieces of the same shape, turned with it (Arrange turns
        # a circle / frame as a whole): [{id, a, b}], one undo step
        pieces = raw.pop("pieces", None)
        cur = venue_mod.rig(self.venue, str(id))
        if cur and cur.get("bend") and not pieces and ("a" in raw or "b" in raw):
            # a piece of a curve: moved whole (both ends the same), never
            # stretched or bent on its own
            a, b = raw.get("a", cur["a"]), raw.get("b", cur["b"])
            try:
                da = [float(a[k]) - cur["a"][k] for k in range(3)]
                db = [float(b[k]) - cur["b"][k] for k in range(3)]
            except (TypeError, ValueError, IndexError):
                raise ValueError("a and b are [x, y, z]") from None
            if any(abs(da[k] - db[k]) > 0.015 for k in range(3)):
                raise ValueError("this piece is part of a curve: move it, or turn, resize or trim the whole "
                                 "shape (Length, Turn, Trim) - its ends can't be moved one at a time")
        v, item = venue_mod.update_item(self.venue, str(id), raw)
        if pieces and cur and cur.get("group"):
            if not isinstance(pieces, list) or len(pieces) > 200:
                raise ValueError("pieces is a list of {id, a, b}")
            for pc in pieces:
                other = venue_mod.rig(v, str((pc or {}).get("id") or ""))
                if not other or other.get("group") != cur["group"] or other["id"] == item["id"]:
                    raise ValueError("pieces must be the other pieces of the same shape")
                v, _o = venue_mod.update_item(v, other["id"], {"a": pc.get("a"), "b": pc.get("b")})
            self._set_venue_doc(v)
            return self._venue_result(f"turned the shape {cur['group']} ({len(pieces) + 1} pieces)", item=item,
                                      turned=self.__dict__.pop("_turned", {}))
        # a piece of a shape (circle, frame...) moved as a whole: the rest of
        # the shape comes with it
        if cur and cur.get("group") and "a" in raw and "b" in raw:
            da = [item["a"][k] - cur["a"][k] for k in range(3)]
            db = [item["b"][k] - cur["b"][k] for k in range(3)]
            # (a screen rounds the ends to the cm: a few mm apart is still
            # the same move - at 1 mm a circle's piece moved alone)
            if all(abs(da[k] - db[k]) < 0.015 for k in range(3)) and any(abs(x) > 1e-4 for x in da):
                step = [round((da[k] + db[k]) / 2, 3) for k in range(3)]
                for other in list(v["rigging"]):
                    if other.get("group") == cur["group"] and other["id"] != item["id"]:
                        v, _o = venue_mod.update_item(v, other["id"], {
                            "a": [round(other["a"][k] + step[k], 3) for k in range(3)],
                            "b": [round(other["b"][k] + step[k], 3) for k in range(3)]})
        said = self._store_followed(v)
        return self._venue_result(f"updated {item['kind']} {item['id']}{said}",
                                  item=item, followed=said[2:], turned=self.__dict__.pop("_turned", {}))

    def _set_of(self, id) -> tuple[dict, list[dict]]:
        """(the venue, the pieces of the set that object belongs to)."""
        v = venue_mod.normalise(self.venue)
        one = next((o for o in v["objects"] if o["id"] == str(id or "")), None)
        if not one:
            raise ValueError(f"no object {id!r}")
        return v, [o for o in v["objects"] if o.get("group") and o.get("group") == one.get("group")] or [one]

    def _a_venue_set(self, kind="vip", x=None, z=None, rot=None, **_):
        """A set of furniture in one go: vip (couches, table, rope), couch (one
        couch and a table), bar
        (with stools) or dj (booth, speakers and subs), at x, z turned by
        rot degrees; without them, where such a thing goes in this room."""
        v = venue_mod.normalise(self.venue)
        pieces = roomsets.build(v, str(kind), x, z, rot)
        return self._put_set(v, pieces, roomsets.SETS[str(kind)][0])

    def _put_set(self, v, pieces, words):
        """The pieces added to the venue as one set, with a tag of its own."""
        n = 1 + max([0, *(int(o["group"][3:]) for o in v["objects"] if re.fullmatch(r"set\d+", o.get("group") or ""))])
        for p in pieces:
            v, made = venue_mod.add_item(v, {**{k: x for k, x in p.items() if k != "id"}, "group": f"set{n}"})
        self._set_venue_doc(v)
        return self._venue_result(f"{words}: {len(pieces)} pieces, moved as one", id=made["id"], group=f"set{n}")

    def _a_venue_set_move(self, id=None, dx=0.0, dz=0.0, turn=0.0, **_):
        """The whole set an object belongs to moved (metres) and turned
        about its middle (degrees)."""
        v, pieces = self._set_of(id)
        x0, z0, x1, z1 = roomsets.extent(pieces)
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        b = venue_mod.bounds(v)                      # its middle stays in the room
        nx = max(b["x0"], min(b["x1"], cx + float(dx or 0)))
        nz = max(b["z0"], min(b["z1"], cz + float(dz or 0)))
        for o, new in zip(pieces, roomsets.put([{**o, "x": o["x"] - cx, "z": o["z"] - cz} for o in pieces], nx, nz, float(turn or 0))):
            v, _o = venue_mod.update_item(v, o["id"], {k: new[k] for k in ("x", "z", "rot")})
        # (off the stage it stands on the floor, up on it on the stage)
        rise = djplace.ground(v, nx, nz) - djplace.ground(v, cx, cz)
        for o in v["objects"] if rise else ():
            if any(p["id"] == o["id"] for p in pieces):
                o["y"] = round(max(0.0, float(o.get("y") or 0) + rise), 3)
        said = self._store_followed(v)
        return self._venue_result(f"moved the set ({len(pieces)} pieces){said}", followed=said[2:])

    def _a_venue_set_apart(self, id=None, **_):
        """A set taken apart: each piece is on its own again."""
        v, pieces = self._set_of(id)
        for o in pieces:
            v, _o = venue_mod.update_item(v, o["id"], {"group": ""})
        self._set_venue_doc(v)
        return self._venue_result(f"{len(pieces)} pieces, each on its own")

    def _a_venue_remove(self, id=None, whole=False, **_):
        """Take one thing out of the room; `whole`: the set it belongs to."""
        if not id:
            raise ValueError("id is required")
        if _truthy(whole):
            v, pieces = self._set_of(id)
            for o in pieces:
                v = venue_mod.remove_item(v, o["id"])
            self._set_venue_doc(v)
            return self._venue_result(f"removed the set ({len(pieces)} pieces)", freed=[])
        v = venue_mod.remove_item(self.venue, str(id))
        freed = [h["head_no"] for h in self.patch
                 if (h.get("mount") or {}).get("rig") == str(id)]
        self._set_venue_doc(v)
        return self._venue_result(
            f"removed {id}" + (f"; {len(freed)} light(s) now free-standing"
                               if freed else ""), freed=freed)

    def _a_venue_underlay(self, id=None, x=None, z=None, width=None,
                          aspect=None, rot=None, opacity=None, show=None,
                          remove=False, **_):
        """A floor plan (image or PDF page) laid on the floor to trace."""
        v = venue_mod.normalise(self.venue)
        if _truthy(remove):
            v["underlay"] = None
        else:
            cur = dict(v.get("underlay") or {})
            for key, val in (("id", id), ("x", x), ("z", z), ("width", width),
                             ("aspect", aspect), ("rot", rot),
                             ("opacity", opacity), ("show", show)):
                if val is not None:
                    cur[key] = val
            v["underlay"] = venue_mod.clean_underlay(cur)
            if not v["underlay"]:
                raise ValueError("upload a floor plan first")
        self.venue = v
        self.patch_rev += 1
        return self._venue_result("floor plan " + ("removed" if remove else "placed"))

    def _a_venue_shell(self, id=None, type=None, name=None, x=None, y=None, z=None, rot=None,
                       scale=None, upright=None, opacity=None, show=None, remove=False, **_):
        """A 3D model of the room (GLB / glTF, OBJ, STL, or COLLADA .dae -
        what SketchUp exports) shown around the rig, placed and scaled."""
        v = venue_mod.normalise(self.venue)
        if _truthy(remove):
            v["shell"] = None
        else:
            cur = dict(v.get("shell") or {})
            for key, val in (("id", id), ("type", type), ("name", name), ("x", x), ("y", y), ("z", z), ("rot", rot),
                             ("scale", scale), ("upright", upright), ("opacity", opacity), ("show", show)):
                if val is not None:
                    cur[key] = _truthy(val) if key in ("upright", "show") else val
            v["shell"] = venue_mod.clean_shell(cur)
            if not v["shell"]:
                raise ValueError("upload a 3D model of the room first (GLB, glTF, OBJ, STL or DAE)")
        self._set_venue_doc(v)
        return self._venue_result("room model " + ("removed" if _truthy(remove) else "placed"))

    def _a_venue_crowd(self, style=None, density=None, show=None, **_):
        v = venue_mod.normalise(self.venue)
        crowd = dict(v["crowd"])
        for key, val in (("style", style), ("density", density), ("show", show)):
            if val is not None:
                crowd[key] = _truthy(val) if key == "show" else val
        v["crowd"] = crowd
        self.venue = venue_mod.normalise(v)
        self.patch_rev += 1
        c = self.venue["crowd"]
        return self._venue_result(
            f"crowd {c['style']} at {round(c['density'] * 100)}%"
            + ("" if c["show"] else " (hidden)"))

    def _a_venue_camera(self, name=None, pos=None, target=None, remove=False,
                        **_):
        if not name:
            raise ValueError("name the view")
        v = venue_mod.normalise(self.venue)
        cams = [c for c in v["cameras"] if c["name"] != str(name)]
        if not _truthy(remove):
            if pos is None or target is None:
                raise ValueError("pos and target are required")
            cams.append({"name": str(name), "pos": pos, "target": target})
        v["cameras"] = cams
        self.venue = venue_mod.normalise(v)
        self.patch_rev += 1
        return self._venue_result(("removed" if remove else "saved")
                                  + f" view {name}")

    def _a_venue_orient(self, booth=None, centre=None, front=None, clear=None, **_):
        """Where the DJ booth and the middle of the room are ([x, z]) and
        which way the DJ faces (degrees, or "centre": from the booth towards
        the middle).  Dragging, the camera and the Position tab's map and spot
        pad then work from the DJ's side.  `clear`: "booth" / "centre" /
        "front" / "all" back to worked out."""
        v = venue_mod.normalise(self.venue)
        o = dict(v.get("orient") or {})
        if clear:
            for k in (("booth", "centre", "front") if str(clear) == "all" else (str(clear),)):
                o.pop(k, None)
        if booth is not None:
            o["booth"] = [float(booth[0]), float(booth[-1])]
        if centre is not None:
            o["centre"] = [float(centre[0]), float(centre[-1])]
        if front is not None:
            if str(front) in ("centre", "middle", "auto"):
                cur = venue_mod.orientation({**v, "orient": o})
                dx, dz = cur["centre"][0] - cur["booth"][0], cur["centre"][1] - cur["booth"][2]
                o["front"] = math.degrees(math.atan2(dx, dz)) % 360
            else:
                o["front"] = float(front)
        one = djplace.booth(v)
        if one and (booth is not None or front is not None):
            # the room has a booth: that one is put there and turned, so the
            # 3D, the maps and the lights all go by the same DJ
            x, z = o.pop("booth", None) or (one["x"], one["z"])
            face = math.radians(float(o.pop("front", djplace.booth_front(one))))
            m = {"from": (one["x"], one["z"], float(one.get("rot") or 0)), "to": (x, z, djplace.rot_to(math.sin(face), math.cos(face)))}
            ids = {p["id"] for p in djplace.unit(v, one)}
            rise = djplace.ground(v, x, z) - djplace.ground(v, one["x"], one["z"])
            for p in v["objects"]:
                if p["id"] in ids:
                    nx, nz = djplace.carry(m, p["x"], p["z"])
                    p.update(x=round(nx, 3), z=round(nz, 3), y=round(max(0.0, float(p.get("y") or 0) + rise), 3),
                             rot=round((float(p.get("rot") or 0) + m["to"][2] - m["from"][2] + 540) % 360 - 180, 2))
        v["orient"] = o
        said = self._store_followed(v)
        what = "worked out again" if clear else "the DJ is moved" if booth is not None else "the DJ is turned" if front is not None else "the middle of the floor is set"
        return self._venue_result(f"{what}{said}", orient=venue_mod.orientation(self.venue))

    def _a_venue_info(self, **_):
        return {"venue": venue_mod.describe(self.venue),
                "templates": roomtemplates.template_list(),
                "summary": "venue " + (self.venue.get("name") or "(auto)")}
