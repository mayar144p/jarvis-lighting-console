"""Lights that go with the room.

A light hangs on something.  When the room is changed for another one its
truss is gone, and until now the light stayed where it had been, in mid air.
Here every light finds its place in the new room by itself: what hung goes on
the new truss that stands where its old one stood (front to back), what stood
on the stage goes on the new stage, what stood on the floor keeps its place in
the room - and the lights on a truss share it out evenly, end to end.
"""
from __future__ import annotations

from app.room import venue as venue_mod

# how close together two lights can hang, metres
MIN_GAP = 0.45


def _t(i: int, n: int) -> float:
    """Place i of n along a truss: evenly, half a step free at each end."""
    return round((i + 0.5) / n, 4)


def spread(rig: dict, heads: list[dict]) -> None:
    """These lights along one rig, in the order given, evenly."""
    n = len(heads)
    for i, h in enumerate(heads):
        old = h.get("mount") or {}
        h["mount"] = {"rig": rig["id"], "t": _t(i, n), "auto": True,
                      **({"yaw0": old["yaw0"]} if old.get("rig") == rig["id"] and old.get("yaw0") is not None else {})}


def _depth(r: dict) -> float:
    return (r["a"][2] + r["b"][2]) / 2


def _flat(v: dict) -> list[dict]:
    """What lights hang from, front to back; pieces that run away from the
    stage only where there is nothing across it."""
    rigs = [r for r in v.get("rigging") or [] if r["kind"] in ("truss", "pipe") and not venue_mod.is_vertical(r)]
    across = [r for r in rigs if abs(r["b"][0] - r["a"][0]) >= abs(r["b"][2] - r["a"][2])]
    return sorted(across or rigs, key=lambda r: -_depth(r))


def _room(r: dict) -> int:
    return max(1, int(venue_mod.length(r) / MIN_GAP))


class RehangMixin:
    """The lights re-hung when the room under them is another one."""

    def _rehang(self, old: dict, new: dict) -> dict:
        """Every light of the patch to its place in the room `new`, which
        replaces `old`.  {moved, left}: how many hang or stand on something
        there, and how many had nothing to go to."""
        if not self.patch:
            return {"moved": 0, "left": 0}
        for h in self.patch:                         # another rig: what was learned of the old one says nothing here
            h.pop("match", None)
        self.matching = None
        hung: dict[object, list[dict]] = {}
        towers, floor = [], []
        for h in self.patch:
            m = h.get("mount") if isinstance(h.get("mount"), dict) else None
            r = venue_mod.rig(old, m.get("rig")) if m else None
            if r and venue_mod.is_vertical(r):
                towers.append((h, r))
            elif r:
                hung.setdefault((round(_depth(r), 2), r["id"]), []).append(h)
            elif h.get("stance") == "hang" or (h.get("kind") == "truss" and h.get("stance") != "stand"):
                hung.setdefault((float(round(float(h.get("z") or 0))), ""), []).append(h)
            else:
                floor.append(h)
        flat = _flat(new)
        posts = sorted((r for r in new.get("rigging") or [] if venue_mod.is_vertical(r)), key=lambda r: (r["a"][0], r["a"][2]))
        left = 0
        # the rows, front to back, over the new trusses, front to back
        rows = [sorted(hung[k], key=lambda h: (float(h.get("x") or 0), h["head_no"])) for k in sorted(hung, key=lambda k: -k[0])]
        load: dict[str, list[tuple[float, dict]]] = {r["id"]: [] for r in flat}
        if not flat:
            rest = [h for row in rows for h in row]
            left += self._to_ceiling(rest, old, new)
            rows = []
        for i, row in enumerate(rows):
            j = round(i * (len(flat) - 1) / (len(rows) - 1)) if len(rows) > 1 else self._same_depth(row, old, new, flat)
            todo = list(row)
            # as many as fit; the others on the trusses nearest to it
            for r in sorted(flat, key=lambda r: abs(flat.index(r) - j)):
                free = _room(r) - len(load[r["id"]])
                take, todo = todo[:max(0, free)], todo[max(0, free):]
                load[r["id"]] += [((k + 0.5) / max(1, len(take)), h) for k, h in enumerate(take)]
                if not todo:
                    break
            for k, h in enumerate(todo):                     # more lights than truss: closer together
                load[flat[j]["id"]].append(((k + 0.5) / len(todo), h))
        for r in flat:
            spread(r, [h for _at, h in sorted(load[r["id"]], key=lambda x: (x[0], x[1]["head_no"]))])
        self._to_posts(towers, posts, flat, old)
        left += self._to_floor(floor, old, new)
        for h in (h for row in rows for h in row):
            if h.get("stance") != "stand":
                h["stance"] = "hang"
        return {"moved": len(self.patch) - left, "left": left}

    def _same_depth(self, row, old, new, flat) -> int:
        """One row of lights alone: the truss as far into the room as it was."""
        a, b = self._extent(old), venue_mod.bounds(new)
        z = sum(float(h.get("z") or 0) for h in row) / len(row)
        at = b["z0"] + (z - a["z0"]) / max(0.1, a["z1"] - a["z0"]) * (b["z1"] - b["z0"])
        return min(range(len(flat)), key=lambda i: abs(_depth(flat[i]) - at))

    def _extent(self, v: dict) -> dict:
        """The room's box; a room never drawn: round the lights it held."""
        if venue_mod.dims(v)[0]:
            return venue_mod.bounds(v)
        xs, zs = [float(h.get("x") or 0) for h in self.patch], [float(h.get("z") or 0) for h in self.patch]
        return {"x0": min(xs) - 2.0, "x1": max(xs) + 2.0, "z0": min(zs) - 1.5, "z1": max(zs) + 4.0}

    def _to_posts(self, towers, posts, flat, old) -> None:
        """Lights clamped to a tower or a stand: the new ones, left to right;
        a room without any: the floor beside where it was."""
        was = sorted({r["id"]: r for _h, r in towers}.values(), key=lambda r: (r["a"][0], r["a"][2]))
        for h, r in towers:
            if posts:
                i = [x["id"] for x in was].index(r["id"])
                j = round(i * (len(posts) - 1) / (len(was) - 1)) if len(was) > 1 else 0
                h["mount"] = {"rig": posts[j]["id"], "t": float((h.get("mount") or {}).get("t", 0.9)), "auto": True}
            else:
                h.pop("mount", None)
                h["y"], h["stance"], h["kind"] = 0.0, "stand", "floor"

    def _to_floor(self, heads, old, new) -> int:
        """What stands: on the new stage if it stood on the old one, else at
        the same place in the room; never through a wall."""
        a, b = self._extent(old), venue_mod.bounds(new)
        s0, s1 = old.get("stage"), new.get("stage")

        def share(v, lo, hi):
            return (v - lo) / max(0.1, hi - lo)
        for h in heads:
            h.pop("mount", None)
            x, y, z = (float(h.get(k) or 0) for k in ("x", "y", "z"))
            on = s0 and s1 and abs(x - s0["x"]) <= s0["width"] / 2 + 0.3 and s0["z"] - 0.3 <= z <= s0["z"] + s0["depth"] + 0.3
            if on:
                x = s1["x"] + (x - s0["x"]) / max(0.1, s0["width"]) * s1["width"]
                z = s1["z"] + (z - s0["z"]) / max(0.1, s0["depth"]) * s1["depth"]
                x = max(s1["x"] - s1["width"] / 2 + 0.2, min(s1["x"] + s1["width"] / 2 - 0.2, x))
                z = max(s1["z"] + 0.2, min(s1["z"] + s1["depth"] - 0.2, z))
                y = float(s1["height"])
            else:
                x = b["x0"] + 0.4 + share(x, a["x0"], a["x1"]) * (b["x1"] - b["x0"] - 0.8)
                z = b["z0"] + 0.4 + share(z, a["z0"], a["z1"]) * (b["z1"] - b["z0"] - 0.8)
                under = s1 and abs(x - s1["x"]) <= s1["width"] / 2 and s1["z"] <= z <= s1["z"] + s1["depth"]
                y = float(s1["height"]) if under else 0.0
            h["x"], h["y"], h["z"] = round(x, 3), round(y, 3), round(z, 3)
        return 0

    def _to_ceiling(self, heads, old, new) -> int:
        """A room with nothing to hang from: under its ceiling, at the same
        place; no ceiling either: they stay where they are."""
        a, b = self._extent(old), venue_mod.bounds(new)
        if not (new.get("room") or {}).get("height"):
            return len(heads)
        for h in heads:
            h.pop("mount", None)
            x = b["x0"] + (float(h.get("x") or 0) - a["x0"]) / max(0.1, a["x1"] - a["x0"]) * (b["x1"] - b["x0"])
            z = b["z0"] + (float(h.get("z") or 0) - a["z0"]) / max(0.1, a["z1"] - a["z0"]) * (b["z1"] - b["z0"])
            h["x"], h["z"], h["stance"] = round(x, 3), round(z, 3), "hang"
            h["y"] = round(venue_mod.ceiling_at(new, x, z) - 0.1, 3)
        return 0

    def _share_out(self, added: list[int]) -> None:
        """Lights just added: a truss that holds only lights the desk hung
        there itself shares them out evenly, end to end.  One that a person
        placed by hand - or any truss once the show has cues or looks that
        aim them - is left as it is."""
        rigs = {(h.get("mount") or {}).get("rig") for h in self.patch if h["head_no"] in added}
        used = any(pb.get("stack") for pb in self.playbacks) or bool(self.presets)
        for rid in rigs - {None}:
            r = venue_mod.rig(self.venue, rid)
            on = [h for h in self.patch if (h.get("mount") or {}).get("rig") == rid]
            if not r or venue_mod.is_vertical(r) or not all((h["mount"] or {}).get("auto") for h in on):
                continue
            if used and any(h["head_no"] not in added for h in on):
                continue
            # each kind evenly on its own, then the kinds between each other
            kinds: dict[str, list[dict]] = {}
            for h in sorted(on, key=lambda h: h["head_no"]):          # (numbered left to right)
                kinds.setdefault(h.get("model") or "", []).append(h)
            order = [((i + 0.5) / len(k), h["head_no"], h) for k in kinds.values() for i, h in enumerate(k)]
            spread(r, [h for _a, _n, h in sorted(order, key=lambda x: x[:2])])
        self._reflow_mounts()
