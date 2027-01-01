"""Arranging lights, per-light limits and orientation, the design lock, the venue.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import copy
import math
import re

from app.room import riglib
from app.lights import fixlib
from app.room import venue as venue_mod
from app.engine.base import _truthy
from app.engine.whole import PARTS


class RigMixin:
    # ------------------------------------------------------------------
    # -- arrange: align, distribute, mirror ----------------------------
    # ------------------------------------------------------------------
    #
    # THE THING YOU DO TWENTY TIMES IN AN HOUR AND CANNOT DO BY DRAGGING.
    # Six movers on a bar are not evenly spaced after you have moved them
    # individually, and making them even again is a drag on each one - or,
    # on a real console, ALIGN/DISTRIBUTE, which is two keys and works.
    #
    # The vocabulary is the industry one, and the distinctions matter:
    #
    #   align      put every selected head on ONE line, axis by axis
    #   distribute space them EVENLY along a line between two of them
    #   mirror     reflect about a centre, keeping the shape
    #
    # ALIGN uses the mean, DISTRIBUTE uses the two ends.  A row of six with
    # the middle two bunched is not misaligned (every head is off-axis) so
    # aligning is not what you want - distributing is.  Treating the two as
    # synonyms is the single most common way these features go wrong.

    def _a_align(self, heads=None, axis="x", **_):
        """Line the selection up on one axis, at the MEAN of where it is.

        `axis` is x, y, z, or "xy"/"all".  Head numbers are left alone;
        only the named axis moves.
        """
        rows = self._cmd_rows(heads)
        axes = self._axes(axis)
        if not rows:
            raise ValueError("align needs at least one head")
        moved = []
        centres = {a: sum(float(h.get(a) or 0.0) for h in rows) / len(rows)
                   for a in axes}
        for h in rows:
            before = tuple(h.get(a) for a in axes)
            for a in axes:
                h[a] = round(centres[a], 4)
            h["kind"] = h.get("kind") or ("truss"
                                          if float(h.get("y") or 0) >= 2.0
                                          else "floor")
            if tuple(h.get(a) for a in axes) != before:
                moved.append(h["head_no"])
        self.patch_rev += 1
        said = ", ".join(f"{a}={centres[a]:.2f}" for a in axes)
        return {"heads": len(moved), "moved": moved, "axis": axes,
                "centres": centres,
                "summary": (f"aligned {len(moved)} of {len(rows)} head(s) on "
                            + said)
                            + (" (already aligned)" if not moved else "")}

    def _a_distribute(self, heads=None, axis="x", **_):
        """Space the selection EVENLY between its two outermost heads.

        The ends are kept and the middle is computed, so the group stays
        where it was on stage - which is the point: distribute is for a bar
        that is the right length but the wrong spacing, not for moving it.
        """
        rows = self._cmd_rows(heads)
        axes = self._axes(axis)
        if len(rows) < 3:
            raise ValueError(
                f"distribute needs at least 3 head(s), got {len(rows)} - "
                f"with two there is nothing between them to space out")
        # The working list is sorted by POSITION and the head dicts are
        # written through, so the spacing follows where the heads are on
        # stage and not their numbers.  A rig numbered by fixture type
        # (movers 1-8, then the wash 9-20) is exactly where that
        # difference shows.
        moved = []
        for a in axes:
            ordered = sorted(rows, key=lambda h: float(h.get(a) or 0.0))
            lo = float(ordered[0].get(a) or 0.0)
            hi = float(ordered[-1].get(a) or 0.0)
            span = hi - lo
            for i, h in enumerate(ordered):
                want = (lo + span * i / (len(ordered) - 1)) if span else lo
                if abs(float(h.get(a) or 0.0) - want) > 1e-6:
                    h[a] = round(want, 4)
                    if h["head_no"] not in moved:
                        moved.append(h["head_no"])
        self.patch_rev += 1
        a = axes[0]
        return {"heads": len(moved), "moved": moved, "axis": axes,
                "summary": (f"distributed {len(moved)} of {len(rows)} head(s) "
                            f"evenly along {a}")}

    def _a_mirror(self, heads=None, axis="x", about=None, **_):
        """Reflect the selection about a centre, keeping its shape.

        `about` is the value to mirror around; without it the MEAN is used,
        so a selection is mirrored about its own centre - the usual case.

        Mirror is PER HEAD, not set-based, and the distinction matters.
        A bar of four at -3, -1, 1, 3 mirrored about 0 produces the same
        four positions, but the heads SWAP ends, so it is a real move and
        says so.  The only genuine no-op is a head already sitting on the
        line, which cannot move.  Reporting a symmetric bar as "nothing
        happened" would be a lie about which head is where.
        """
        rows = self._cmd_rows(heads)
        axes = self._axes(axis)
        if not rows:
            raise ValueError("mirror needs at least one head")
        moved = []
        centres = {}
        for a in axes:
            centres[a] = (float(about) if about is not None else
                          sum(float(h.get(a) or 0.0) for h in rows)
                          / len(rows))
        for h in rows:
            before = tuple(h.get(a) for a in axes)
            for a in axes:
                h[a] = round(2.0 * centres[a] - float(h.get(a) or 0.0), 4)
            h["kind"] = h.get("kind") or ("truss"
                                          if float(h.get("y") or 0) >= 2.0
                                          else "floor")
            if tuple(h.get(a) for a in axes) != before:
                moved.append(h["head_no"])
        self.patch_rev += 1
        said = ", ".join(f"{a}={centres[a]:.2f}" for a in axes)
        return {"heads": len(moved), "moved": moved, "axis": axes,
                "about": centres,
                "summary": (f"mirrored {len(moved)} of {len(rows)} head(s) "
                            f"about {said}")
                + (" (already on the line)" if not moved else "")}

    @staticmethod
    def _axes(axis) -> tuple[str, ...]:
        """`x`, `y`, `z`, `xy`, `all` -> the coordinate names."""
        text = re.sub(r"[^a-z]", "", str(axis or "x").lower())
        if text in ("all", "xyz"):
            return ("x", "y", "z")
        got = tuple(c for c in "xyz" if c in text)
        if not got:
            raise ValueError(
                f"axis must be x, y, z, xy or all - not {axis!r}")
        return got

    def _cmd_rows(self, heads) -> list[dict]:
        """The rows to arrange: an explicit list, or the selection."""
        if heads:
            return [self._head(int(h)) for h in heads]
        return self._require_selection()

    # ------------------------------------------------------------------
    # -- per-fixture limits and pan/tilt orientation -------------------
    # ------------------------------------------------------------------
    #
    # TWO REAL RIGGING PROBLEMS, BOTH INVISIBLE UNTIL YOU HIT THEM.
    #
    # LIMITS.  A fixture's dimmer does not really reach 0 or 255.  Many
    # LED pars have a floor: below about 5% the lamp is still lit, so a
    # scene that should be black has a faint glow on it.  And some movers
    # are hung with their pan and tilt physically opposite, so "pan left"
    # turns the beam right.  Both are properties of ONE fixture, not of
    # the show, and both were impossible to express: the rig either
    # looked wrong in a way nothing could explain, or you fudged values in
    # every cue and preset that used that fixture.
    #
    # The limits are applied in the FRAME, not in the programmer, so they
    # hold for every source - a cue, a palette, an effect, a fader - and
    # the stored value stays what the operator asked for.  Clamping on
    # write would mean the channel sheet and the encoder disagreed with
    # the desk's own history after a reload.


    # ------------------------------------------------------------------
    # -- the design / operate lock ------------------------------------
    # ------------------------------------------------------------------
    #
    # THE FEATURE THAT MAKES A SHOW SURVABLE.  Two hours into a set, a
    # mouse is on the desk near a slider, and a drag that was meant to be
    # a fader is a fixture going to full in front of an audience.  Every
    # touring desk has this, and the reason it exists is not
    # tidiness - it is that the alternative is a stopped show.
    #
    # THREE STATES, because two is not enough:
    #   operate  everything is refused except what a show needs
    #   design   everything is allowed (rehearsal, programming)
    #   locked   as operate, AND the patch cannot be changed at all
    #
    # The distinction from operate matters and is not fussiness.  In
    # OPERATE you must still be able to move a fader, go a cue, set an
    # attribute in the programmer and run an effect - that is the show.
    # Re-patching a universe mid-set is not.  LOCKED refuses that too,
    # which is what you want while the rig is up and a cable is being
    # moved.
    #
    # A refused action says WHY and WHAT to press, because a lock that
    # just fails looks like a broken console and gets worked around by
    # turning the lock off.


    def _a_keep_facing(self, heads=None, **_):
        """Only the drawing turned: these lights face as they did before
        ({head: yaw degrees}, as venue_update's `turned` gave them), so an
        aimed look points the real lights where it did."""
        if not isinstance(heads, dict) or not heads:
            raise ValueError("heads is {head: yaw}")
        done = []
        for k, yaw in heads.items():
            h = self._head(int(k))
            yaw = float(yaw)
            m = h.get("mount")
            r = venue_mod.rig(self.venue, m.get("rig")) if isinstance(m, dict) else None
            ang = venue_mod.rig_angle(r, m.get("t")) if r else None   # (curved: where it hangs)
            if ang is not None:
                m["yaw0"] = round(ang - yaw, 3)
            h["yaw"] = round(yaw, 3)
            done.append(h["head_no"])
        self.patch_rev += 1
        return {"heads": done, "summary": f"{len(done)} light(s) keep facing as before - only the drawing turned"}

    def _head_yaw(self, h: dict) -> float:
        """Which way this light's base faces, degrees round the vertical (0:
        as a light hung on a truss running left-right).  A light on a rig
        turns with it: the rig's angle less where it was when the light was
        hung (mount["yaw0"]); an older show's light, or one never turned,
        faces along its truss.  A light on no rig keeps its last facing.
        The aim solver and the 3D both use it, so the DMX points where the
        3D shows."""
        m = h.get("mount")
        if isinstance(m, dict):
            r = venue_mod.rig(self.venue, m.get("rig"))
            ang = venue_mod.rig_angle(r, m.get("t")) if r else None   # (curved: where it hangs)
            if ang is not None:
                if m.get("yaw0") is None:
                    m["yaw0"] = round(ang - venue_mod.fold90(ang), 3)
                yaw = ((ang - float(m["yaw0"]) + 180.0) % 360.0) - 180.0
                h["yaw"] = round(yaw, 3)
                return h["yaw"]
        return float(h.get("yaw") or 0.0)

    # -- lights left in mid air ---------------------------------------------
    def _floating(self) -> tuple[list[dict], list[dict]]:
        """(hung lights nothing holds - no truss, pipe or ceiling within reach;
        floor-standing things up in the air with nothing under them).  A
        show built before its venue (or moved about by hand) ends up like
        this: in the 3D they float, and a lighting plot of it is wrong."""
        nv = venue_mod.normalise(self.venue)
        room = nv.get("room") or {}
        hung, standing = [], []
        for h in self.patch:
            if isinstance(h.get("mount"), dict):
                continue
            x, y, z = float(h.get("x") or 0), float(h.get("y") or 0), float(h.get("z") or 0)
            if venue_mod.nearest_rig(nv, x, y, z, reach=0.8):
                continue
            if h.get("stance") == "hang" or (h.get("kind") == "truss" and h.get("stance") != "stand"):
                if room.get("height") and venue_mod.ceiling_at(nv, x, z) - y < 0.8:
                    continue                                    # (on the ceiling)
                hung.append(h)
            elif y > 0.3 and not self._something_under(nv, x, y, z):
                standing.append(h)
        return hung, standing

    @staticmethod
    def _something_under(nv: dict, x: float, y: float, z: float) -> bool:
        """Is there a table, booth, stage or riser top within 0.3 m under a point?"""
        st = nv.get("stage") or {}
        if st and st.get("height") and abs(float(st["height"]) - y) < 0.3:
            return True
        for o in nv.get("objects") or []:
            w, d = float(o.get("w") or 0), float(o.get("d") or 0)
            if int(round(float(o.get("rot") or 0) / 90)) % 2:
                w, d = d, w
            top = float(o.get("y") or 0) + float(o.get("h") or 0)
            if abs(x - float(o.get("x") or 0)) <= w / 2 + 0.1 and abs(z - float(o.get("z") or 0)) <= d / 2 + 0.1 \
                    and abs(top - y) < 0.3:
                return True
        return False

    def _a_fix_floating(self, **_):
        """Check the show's own fix: hung lights in mid air get a truss along them (one
        per row, at the height they hang, so they don't move up or down);
        floor-standing things up in the air get a stand under them."""
        hung, standing = self._floating()
        if not hung and not standing:
            return {"summary": "nothing is floating"}
        # rows: the same height, and in a line along the room or across it
        rows: list[list[dict]] = []
        for h in sorted(hung, key=lambda h: (round(h["y"], 1), h["x"], h["z"])):
            for row in rows:
                y0 = row[0]["y"]
                if abs(h["y"] - y0) > 0.25:
                    continue
                if all(abs(h["x"] - r["x"]) < 0.4 for r in row) or all(abs(h["z"] - r["z"]) < 0.4 for r in row):
                    row.append(h)
                    break
            else:
                rows.append([h])
        made = []
        for row in rows:
            xs, zs = [h["x"] for h in row], [h["z"] for h in row]
            along_z = (max(zs) - min(zs)) >= (max(xs) - min(xs))
            span = (max(zs) - min(zs)) if along_z else (max(xs) - min(xs))
            y = sum(h["y"] for h in row) / len(row)
            nums = sorted(h["head_no"] for h in row)
            name = f"Truss for #{nums[0]}" + (f"-#{nums[-1]}" if len(nums) > 1 else "")
            r = self._a_rig_add(preset="straight", piece="box30", x=sum(xs) / len(xs), z=sum(zs) / len(zs),
                                length=max(1.0, span + 0.8), rot=90 if along_z else 0, trim=round(y + 0.05, 3), name=name)
            rig = venue_mod.rig(self.venue, r["id"])
            for h in row:
                t, _q = venue_mod.curve_nearest(rig, (h["x"], h["y"], h["z"]))
                h["mount"] = {"rig": rig["id"], "t": round(t, 4)}
                h["stance"] = "hang"
            made.append(name)
        for h in standing:
            # a stand under it, as tall as it is high: it stays where it is
            r = self._a_rig_add(preset="stand", piece="stand", x=h["x"], z=h["z"], height=max(0.5, h["y"]),
                                name=f"Stand for #{h['head_no']}")
            h["mount"] = {"rig": r["id"], "t": 1.0}
            h["stance"] = "stand"
        self._reflow_mounts()
        self.patch_rev += 1
        bits = []
        if made:
            bits.append(f"{len(hung)} hung light(s) on {len(made)} new truss(es)")
        if standing:
            bits.append(f"{len(standing)} on a stand at the height it was")
        return {"trusses": made, "floor": [h["head_no"] for h in standing], "summary": "; ".join(bits)}


    def _copy_heads(self, rows, dx=0.0, dy=0.0, dz=0.0, mounts=None, join=True) -> list[int]:
        """New lights just like `rows` (type, mode, look of the profile,
        aim, limits, name), each at the next free address, moved by
        dx/dy/dz - or hung on `mounts[head_no]` = {rig, t}.  `join`: each does
        in the whole show (cues, looks, buttons, groups) what the light it is
        a copy of does."""
        next_no = max((h["head_no"] for h in self.patch), default=0) + 1
        made, old = [], list(self.patch)
        try:
            for i, src in enumerate(sorted(rows, key=lambda h: h["head_no"])):
                new = copy.deepcopy(src)
                no = next_no + i
                new["head_no"] = no
                new["universe"], new["address"] = self._free_block(int(src["channels"]))
                base = re.sub(r"\s*\d+$", "", str(src.get("name") or src.get("model") or "Head"))
                new["name"] = f"{base} {no}"
                new.pop("mount", None)
                new.pop("match", None)               # (another light: not matched to the real one yet)
                if mounts and src["head_no"] in mounts:
                    new["mount"] = dict(mounts[src["head_no"]])
                for k, d in (("x", dx), ("y", dy), ("z", dz)):
                    new[k] = round(float(src.get(k) or 0.0) + float(d), 3)
                new["y"] = max(0.0, new["y"])
                self.patch.append(new)
                made.append(no)
            self.patch.sort(key=lambda h: h["head_no"])
            self._validate_patch()
        except (ValueError, TypeError):
            self.patch = old
            raise
        if mounts:
            self._reflow_mounts()
        self.patch_rev += 1
        if join:
            srcs = sorted(rows, key=lambda h: h["head_no"])
            self._copied_into = self._like_show([(s, self._head(n)) for s, n in zip(srcs, made, strict=True)], set(PARTS), "same", True)
        return made

    def _a_duplicate_heads(self, heads=None, dx=0.5, dy=0.0, dz=0.0, rig=None, select=True, join=True, **_):
        """Copy lights: the same type and mode, each at the next free DMX
        address, `dx`/`dz` m along (a copy beside the original).  With
        `rig` the copies hang on that rig, at the points nearest them.
        A copy is in the same cues, looks, buttons and groups as its original
        (not with `join` false).  The copies become the selection."""
        rows = self._cmd_rows(heads) if heads else self._require_selection()
        if not rows:
            raise ValueError("pick the lights to copy")
        mounts = None
        if rig:
            target = venue_mod.rig(self.venue, str(rig))
            if not target:
                raise ValueError(f"no rig {rig!r}")
            mounts = {}
            for h in rows:
                near = venue_mod.nearest_rig({"rigging": [target]}, float(h.get("x") or 0) + float(dx),
                                             float(h.get("y") or 0) + float(dy), float(h.get("z") or 0) + float(dz), reach=1e9)
                mounts[h["head_no"]] = {"rig": target["id"], "t": near[1] if near else 0.5}
        made = self._copy_heads(rows, dx, dy, dz, mounts, _truthy(join))
        if select:
            self._a_select_heads(heads=made)
        return {"heads": made, "summary": f"{len(made)} light(s) copied: #{made[0]}" + (f"-{made[-1]}" if len(made) > 1 else "") + (self._copied_text() if _truthy(join) else "")}

    def _copied_text(self) -> str:
        """...and where in the show the copies are, in a few words."""
        done = self.__dict__.get("_copied_into") or {}
        return ", in the same " + self._places_text(done) if any(done.values()) else ""


    # -- the rigging library -----------------------------------------------
    def _a_rig_pieces(self, **_):
        """The rigging library: pieces and the shapes they make."""
        return {"pieces": riglib.pieces_public(), "presets": list(riglib.PRESETS),
                "lengths": list(riglib.LENGTHS)}

    def _a_rig_add(self, preset="straight", piece="box30", x=0.0, y=None, z=None, length=4.0,
                   width=4.0, depth=3.0, diameter=4.0, segments=None, height=3.0, rot=0.0,
                   name="", trim=None, radius=None, start=0.0, end=180.0, radius_end=None,
                   turns=2.0, rise=1.0, **_):
        """Add a rigging shape from the library: a straight run, a corner, a
        frame, a circle, an arc, a spiral, an S curve, a goal post, a pole or
        a stand, made of that piece.  `trim`: the height it hangs at (default:
        under the ceiling; a spiral's lowest point).  Arc: `radius`, from
        `start` to `end` degrees (0 along x, 90 towards the audience).
        Spiral: `radius` -> `radius_end`, `turns`, `rise` metres a turn.
        S curve: two opposite arcs of `radius`, each `end` - `start`
        degrees."""
        nv = venue_mod.normalise(self.venue)
        room = (nv.get("room") or {})
        top = float(room.get("height") or 6.0)
        if room.get("height") and z is not None:
            top = venue_mod.ceiling_at(nv, float(x or 0), float(z))      # a ceiling area of its own
        # trim = the height of its UNDERSIDE (as riggers give it, and as Trim…
        # and the report use it); the piece's line runs through its middle
        half = float((riglib.PIECES.get(str(piece)) or {}).get("size") or 0.3) / 2
        under = float(trim) if trim is not None else (float(y) - half if y is not None else top - 0.6 - half)
        under = max(0.3, min(top - 0.2 - 2 * half, under))
        hang = under + half
        zz = float(z) if z is not None else float(room.get("back", -1) or -1) + float(room.get("depth") or 10) * 0.35
        curve = {"radius": float(radius) if radius not in (None, "") else None,
                 "start": float(start or 0), "end": float(end if end not in (None, "") else 180),
                 "radius_end": float(radius_end) if radius_end not in (None, "") else None,
                 "turns": float(turns or 2), "rise": float(rise if rise not in (None, "") else 1)}
        items = riglib.build(str(preset), str(piece), float(x or 0), hang, zz, float(length), float(width),
                             float(depth), float(diameter), int(segments) if segments else None,
                             min(float(height), top), float(rot or 0), str(name or ""), **curve)
        # a spiral rises: it all fits under the ceiling (lowered if it must be)
        high = max(max(it["a"][1], it["b"][1]) for it in items)
        if high > top - 0.2 - half and str(preset) == "spiral":
            drop = min(high - (top - 0.2 - half), max(0.0, min(it["a"][1] for it in items) - half - 0.3))
            for it in items:
                it["a"][1], it["b"][1] = round(it["a"][1] - drop, 3), round(it["b"][1] - drop, 3)
        v = self.venue
        group = None
        if len(items) > 1:
            n = 1 + sum(1 for r in (venue_mod.normalise(v).get("rigging") or []) if r.get("group"))
            group = f"g{n}"
            while any(r.get("group") == group for r in venue_mod.normalise(v).get("rigging") or []):
                n += 1
                group = f"g{n}"
        made = []
        for it in items:
            if group:
                it["group"] = group
            v, m = venue_mod.add_item(v, it)
            made.append(m["id"])
        self._set_venue_doc(v)
        spec = riglib.PIECES[str(piece)]
        return self._venue_result(f"added {preset} ({spec['name']}, {len(made)} piece(s))",
                                  ids=made, group=group, id=made[0])

    def _a_rig_trim(self, id=None, trim=None, **_):
        """Hang a piece (or its whole shape) at `trim` metres (the height of
        its underside, as riggers give it); its lights come with it."""
        r = venue_mod.rig(self.venue, str(id or ""))
        if not r:
            raise ValueError(f"no rig {id!r}")
        nv = venue_mod.normalise(self.venue)
        room = nv.get("room") or {}
        top = float(room.get("height") or 60)
        if room.get("height"):
            top = min(venue_mod.ceiling_over(nv, [m["a"], m["b"]]) for m in nv["rigging"]
                      if (r.get("group") and m.get("group") == r["group"]) or m["id"] == r["id"])
        t = float(trim)
        if not 0.3 <= t <= top - 0.1:
            raise ValueError(f"a trim is 0.3 to {top - 0.1:g} m in this room")
        members = [x for x in venue_mod.normalise(self.venue)["rigging"]
                   if (r.get("group") and x.get("group") == r["group"]) or x["id"] == r["id"]]
        v = self.venue
        n = 0
        hung = [m for m in members if not (abs(m["a"][1] - m["b"][1]) > 0.5
                                           and math.hypot(m["a"][0] - m["b"][0], m["a"][2] - m["b"][2]) < 0.3)]
        rises = any(abs(m["a"][1] - m["b"][1]) > 1e-3 for m in hung)
        low = min((min(m["a"][1], m["b"][1]) - float(m.get("size") or 0.3) / 2 for m in hung), default=0.0)
        for m in hung:                                     # (a pole / stand stays on the floor)
            if rises:
                # a spiral: the whole shape moves, its lowest point to the trim
                d = t - low
                ya, yb = round(m["a"][1] + d, 3), round(m["b"][1] + d, 3)
            else:
                ya = yb = round(t + float(m.get("size") or 0.3) / 2, 3)
            v, _i = venue_mod.update_item(v, m["id"], {"a": [m["a"][0], ya, m["a"][2]], "b": [m["b"][0], yb, m["b"][2]]})
            n += 1
        self._set_venue_doc(v)
        return self._venue_result(f"{r.get('name') or r['kind']} trimmed to {t:g} m ({n} piece(s))", id=r["id"])

    def _head_physical(self, h: dict) -> dict:
        fx = self._fixture_db(h.get("manufacturer"), h.get("model")) or {}
        return fixlib.physical(fx.get("source") or "")

    _HOW = {"hold": "hold it", "latch": "press on, press off", "tap": "one press"}

    def _handover(self) -> dict:
        """The sheet for a guest operator (the house show): what each cue
        list and button does, the times the desk runs by itself, the lock,
        and what to do when something goes wrong."""
        lists = []
        for pb in self.playbacks:
            if not pb["stack"]:
                continue
            f = pb.get("follow") or {}
            lists.append({"n": pb["n"], "name": pb.get("name") or "",
                          "steps": bool(f.get("on")), "loop": bool(f.get("loop")),
                          "cues": [{"n": c["n"], "name": c.get("name") or f"Cue {c['n']}",
                                    "fade": c.get("fade_s") or 0} for c in pb["stack"][:40]],
                          "more": max(0, len(pb["stack"]) - 40)})
        names = dict(getattr(self, "quick_names", {}) or {})
        pages: dict[int, list] = {}
        for b in sorted(self.quick, key=lambda x: (x["page"], x["slot"])):
            if not b.get("label"):
                continue
            pages.setdefault(int(b["page"]), []).append(
                {"slot": b["slot"], "label": b["label"], "how": self._HOW.get(b.get("mode"), ""),
                 "colour": b.get("colour") or ""})
        sched = []
        try:
            pub = self.schedule_public()
            if pub.get("on"):
                sched = [x["text"] for x in pub.get("entries") or [] if x.get("on", True)]
        except (AttributeError, KeyError, TypeError, ValueError):
            sched = []
        return {"lists": lists,
                "pages": [{"page": p, "name": names.get(str(p)) or f"Page {p}", "buttons": bs}
                          for p, bs in sorted(pages.items())],
                "schedule": sched, "lock": getattr(self, "lock_state", "design"),
                "has_password": bool(getattr(self, "_lock_hash", "")),
                "strobe_cap": float(getattr(self, "strobe_cap", 0) or 0),
                "safe_start": float(self.__dict__.get("safe_start_s") or 0)}

    def _a_paperwork(self, **_):
        """Everything the light plot and the patch sheet print: each light
        (number, name, type, maker / model / mode, universe.address, how many
        channels, where it is and what it hangs on, weight, power), the
        venue and the rigging report."""
        from app.lights import fixture_kind
        v = venue_mod.normalise(self.venue)
        rigs = {r["id"]: r for r in v.get("rigging") or []}
        rows = []
        for h in sorted(self.patch, key=lambda x: x["head_no"]):
            ph = self._head_physical(h)
            d = fixture_kind.describe(h)
            rid = (h.get("mount") or {}).get("rig")
            rows.append({
                "n": h["head_no"], "name": h.get("name", ""), "type": d.get("type") or "generic",
                "label": d.get("label") or "", "manufacturer": h.get("manufacturer", ""),
                "model": h.get("model", ""), "mode": h.get("mode", ""),
                "universe": h.get("universe", 1), "address": h.get("address", 1),
                "channels": len(h.get("map") or []),
                "x": round(float(h.get("x") or 0), 2), "y": round(float(h.get("y") or 0), 2),
                "z": round(float(h.get("z") or 0), 2), "stance": h.get("stance") or "",
                "hang": venue_mod.hang_of(h), "hang_label": venue_mod.HANG_LABEL[venue_mod.hang_of(h)],
                "rig": (rigs.get(rid) or {}).get("name") or ("floor" if float(h.get("y") or 0) < 1.5 else ""),
                "kg": ph.get("kg") if ph.get("kg") is not None else riglib.KIND_KG[riglib.light_kind(h)],
                "kg_known": ph.get("kg") is not None, "watts": ph.get("watts")})
        rep = riglib.report(v, self.patch, self._head_physical)
        name = self.show_file if getattr(self, "show_file", None) else ""
        return {"lights": rows, "venue": v, "rigging": rep, "show": name or "",
                "handover": self._handover(),
                "universes": sorted({r["universe"] for r in rows}),
                "summary": f"{len(rows)} light(s) on {len({r['universe'] for r in rows})} universe(s)"}

    def _a_rig_report(self, csv=False, **_):
        """The rigging report: each piece or shape, the lights on it, its
        own weight, pick-up points and the load on each (and a parts list)."""
        rep = riglib.report(venue_mod.normalise(self.venue), self.patch, self._head_physical)
        out = {"report": rep,
               "summary": f"{len(rep['rigs'])} rig(s), {rep['total_kg']:g} kg in all, {rep['points']} pick-up point(s)"}
        if _truthy(csv):
            out["csv"] = riglib.report_csv(rep)
        return out

    def _a_venue_rig(self, id=None, turn=None, length=None, orient=None, ceiling=False, **_):
        """Reshape one rig: turn it about its middle (degrees), set its
        length, stand it up (orient="vertical") or lay it flat, or hang it
        just under the ceiling.  It stays inside the room; lights on it go
        with it."""
        if not id:
            raise ValueError("id is required")
        r = venue_mod.rig(self.venue, str(id))
        if not r:
            raise ValueError(f"no rig {id!r}")
        if orient not in (None, "", "vertical", "horizontal"):
            raise ValueError("orient is vertical or horizontal")
        if length is not None and not 0.2 <= float(length) <= 60:
            raise ValueError("a rig is 0.2 to 60 m long")
        if r.get("bend"):
            # a piece of a curve: the whole shape turns / grows / goes up
            # with it (on its own the curve would break)
            if orient:
                raise ValueError("a curved piece can't be stood up or laid flat - it is part of a curve; "
                                 "turn, resize or trim the whole shape instead")
            v = self.venue
            moves = venue_mod.shape_transform(venue_mod.normalise(v), r, turn=float(turn) if turn else None,
                                              new_length=float(length) if length else None, ceiling=_truthy(ceiling))
            for rid, ch in moves:
                v, _i = venue_mod.update_item(v, rid, ch)
            self._set_venue_doc(v)
            item = venue_mod.rig(self.venue, str(id))
            what = ", ".join(x for x in (f"turned {float(turn):g}°" if turn else "",
                                         f"resized ({float(length):g} m a piece)" if length else "",
                                         "hung from the ceiling" if _truthy(ceiling) else "") if x)
            return self._venue_result(f"{r.get('name') or 'the curve'}: {what or 'unchanged'} - the whole shape "
                                      f"({len(moves)} pieces)", item=item)
        changes = venue_mod.rig_transform(self.venue, r, turn=float(turn) if turn else None,
                                          length=float(length) if length else None,
                                          orient=orient or None, ceiling=_truthy(ceiling))
        v, item = venue_mod.update_item(self.venue, str(id), changes)
        self._set_venue_doc(v)
        what = ", ".join(x for x in (f"turned {float(turn):g}°" if turn else "", f"{float(length):g} m" if length else "",
                                     {"vertical": "stood up", "horizontal": "laid flat"}.get(orient or "", ""),
                                     "hung from the ceiling" if _truthy(ceiling) else "") if x)
        return self._venue_result(f"{item['kind']} {item['id']}: {what or 'unchanged'}", item=item)
