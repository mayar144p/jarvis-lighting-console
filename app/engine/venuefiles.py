"""My venues and pods: a room, or a piece of a rig with its lights, kept and used again.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from app.engine.base import _truthy
from app.room import venue as venue_mod


class VenueFilesMixin:
    # ------------------------------------------------------------------
    # My venues: a venue saved on its own (room, rigging, zones, objects -
    # and, if wanted, the lights hung in it), to open for the next gig there
    # ------------------------------------------------------------------
    def _venue_dir(self) -> Path:
        return self.show_dir / "venues"

    @staticmethod
    def _venue_key(name) -> str:
        """A file name for a venue name ("Tom's Bar" -> "Toms Bar")."""
        key = re.sub(r"[^A-Za-z0-9 _-]+", "", str(name or "")).strip()[:40]
        if not key:
            raise ValueError("a venue name needs some letters or digits")
        return key

    def _venue_list(self) -> list[dict]:
        d = self._venue_dir()
        try:
            stamp = d.stat().st_mtime_ns if d.exists() else 0
        except OSError:
            stamp = 0
        cache = getattr(self, "_venue_list_cache", None)
        if cache and cache[0] == stamp:
            return cache[1]
        out = []
        for path in sorted(d.glob("*.json")) if d.exists() else []:
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            v = data.get("venue") or {}
            room = v.get("room") or {}
            out.append({"key": path.stem, "name": data.get("name") or path.stem,
                        "lights": len(data.get("patch") or []), "saved": data.get("saved"),
                        "shape": "custom" if room.get("outline") else "rectangle",
                        "size": [room.get("width"), room.get("depth")], "plan": self._venue_plan(v, data.get("patch") or []),
                        "rigging": len(v.get("rigging") or [])})
        self._venue_list_cache = (stamp, out)
        return out

    @staticmethod
    def _venue_plan(v: dict, patch: list) -> dict:
        """A saved venue from above, small: walls, stage, trusses and lights
        in metres, for its picture where venues are chosen."""
        def r(*xs):
            return [round(float(x or 0), 2) for x in xs]

        def box(cx, z0, w, d):
            return [r(cx - w / 2, z0), r(cx + w / 2, z0), r(cx + w / 2, z0 + d), r(cx - w / 2, z0 + d)]
        try:
            room, st = v.get("room") or {}, v.get("stage") or {}
            back = room.get("back")
            wall = [r(*p[:2]) for p in room.get("outline") or []] or (
                box(room.get("cx") or 0, -1 if back is None else back, room["width"], room["depth"]) if room.get("width") and room.get("depth") else [])
            return {"outline": wall[:80], "stage": box(st.get("x") or 0, st.get("z") or 0, st["width"], st.get("depth") or 2) if st.get("width") else None,
                    "rigs": [r(g["a"][0], g["a"][2], g["b"][0], g["b"][2]) for g in (v.get("rigging") or [])[:80] if g.get("a") and g.get("b")],
                    "lights": [r(p["x"], p["z"]) for p in (h.get("pos") or h for h in patch[:200]) if isinstance(p, dict) and "x" in p and "z" in p]}
        except (TypeError, ValueError, KeyError, IndexError):
            return {"outline": [], "stage": None, "rigs": [], "lights": []}

    def _pod_dir(self) -> Path:
        return self._venue_dir().parent / "pods"

    def _a_pod_save(self, id=None, name="", **_):
        """Save a truss (or pipe) with the lights hung on it as a pod, to put
        into any venue again: Pods -> its name.  The lights' types, modes,
        names and places along it go with it; addresses are given afresh."""
        v = venue_mod.normalise(self.venue)
        where = venue_mod.find(v, str(id or ""))
        if not where or where[0] != "rigging":
            raise ValueError("pick a truss or pipe to save with its lights")
        src = v["rigging"][where[1]]
        label = str(name or src.get("name") or "Pod").strip()[:40]
        riders = [json.loads(json.dumps(h, default=str)) for h in self.patch
                  if (h.get("mount") or {}).get("rig") == src["id"]]
        payload = {"version": 1, "name": label, "item": json.loads(json.dumps(src, default=str)), "lights": riders,
                   "saved": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        d = self._pod_dir()
        d.mkdir(parents=True, exist_ok=True)
        key = self._venue_key(label)
        (d / f"{key}.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return {"key": key, "summary": f"{label} saved with {len(riders)} light{'' if len(riders) == 1 else 's'}"}

    def _a_pod_list(self, **_):
        d = self._pod_dir()
        out = []
        for f in sorted(d.glob("*.json")) if d.is_dir() else []:
            try:
                j = json.loads(f.read_text(encoding="utf-8"))
                out.append({"key": f.stem, "name": j.get("name") or f.stem, "kind": (j.get("item") or {}).get("kind"),
                            "lights": len(j.get("lights") or [])})
            except (OSError, ValueError):
                continue
        return {"pods": out}

    def _a_pod_insert(self, key="", x=None, z=None, **_):
        """Put a saved pod into this venue, its middle at x / z (or where it
        was saved): the truss, and new lights hung on it as they were."""
        f = self._pod_dir() / f"{self._venue_key(key)}.json"
        if not f.is_file():
            raise ValueError(f"no saved truss {key!r}")
        j = json.loads(f.read_text(encoding="utf-8"))
        raw = {k: (list(x_) if isinstance(x_, list) else x_) for k, x_ in (j.get("item") or {}).items() if k not in ("id", "group")}
        mx, mz = (raw["a"][0] + raw["b"][0]) / 2, (raw["a"][2] + raw["b"][2]) / 2
        dx = float(x) - mx if x is not None else 0.0
        dz = float(z) - mz if z is not None else 0.0
        for end in ("a", "b"):
            raw[end] = [raw[end][0] + dx, raw[end][1], raw[end][2] + dz]
        raw["name"] = j.get("name") or raw.get("name")
        v, item = venue_mod.add_item(venue_mod.normalise(self.venue), raw)
        self._set_venue_doc(v)
        rows = j.get("lights") or []
        for i, h in enumerate(rows):
            h["head_no"] = -1 - i                      # (the copies are numbered afresh)
        mounts = {h["head_no"]: {**(h.get("mount") or {}), "rig": item["id"]} for h in rows}
        made = self._copy_heads(rows, dx, 0.0, dz, mounts) if rows else []
        return self._venue_result(f"{raw['name']} is in, with {len(made)} light{'' if len(made) == 1 else 's'}", id=item["id"], heads=made)

    def _a_venue_save(self, name="", lights=True, **_):
        """Save this venue under a name - its room, rigging, zones and
        objects, and (lights=True) the lights hung in it with their
        addresses and positions - to open again at the next gig there."""
        label = str(name or self.venue.get("name") or "").strip()[:40]
        if not label:
            raise ValueError("a venue needs a name")
        key = self._venue_key(label)
        with self.lock:
            payload = {"version": 1, "name": label,
                       "saved": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                       "venue": json.loads(json.dumps(dict(self.venue, name=label), default=str))}
            if _truthy(lights):
                payload["patch"] = json.loads(json.dumps(self.patch, default=str))
                payload["groups"] = json.loads(json.dumps(self.groups, default=str))
            self.venue["name"] = label
        d = self._venue_dir()
        d.mkdir(parents=True, exist_ok=True)
        path = d / f"{key}.json"
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        os.replace(tmp, path)
        self._venue_list_cache = None
        return {"key": key, "summary": f"venue {label!r} saved"
                + (f" with {len(payload.get('patch') or [])} light(s)" if _truthy(lights) else "")}

    def _a_venue_open(self, name="", lights=True, **_):
        """Open a saved venue: its room, rigging and zones replace this one;
        with lights=True (and lights saved in it) the patch too."""
        key = self._venue_key(name)
        path = self._venue_dir() / f"{key}.json"
        if not path.exists():
            hit = next((v for v in self._venue_list() if v["name"].lower() == str(name).strip().lower()), None)
            if hit is None:
                raise ValueError(f"no saved venue {name!r}")
            path = self._venue_dir() / f"{hit['key']}.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        venue = venue_mod.normalise(data.get("venue") or {})
        heads = None
        if _truthy(lights) and data.get("patch"):
            heads = [self._head_from_layout(h) for h in data["patch"]]
        with self.lock:
            if heads is not None:
                self._replace_patch(heads)
                self.groups = [dict(g) for g in data.get("groups") or [] if isinstance(g, dict)]
                self.programmer = {}
                self.selected = []
                self.fx = []
            else:
                self._rehang(venue_mod.normalise(self.venue), venue)
            self._set_venue_doc(venue)
        return {"name": data.get("name"), "lights": len(heads) if heads is not None else None,
                "summary": f"opened venue {data.get('name')!r}"
                + (f" with {len(heads)} light(s)" if heads is not None else "")}

    def _a_venue_delete(self, name="", **_):
        key = self._venue_key(name)
        path = self._venue_dir() / f"{key}.json"
        if not path.exists():
            raise ValueError(f"no saved venue {name!r}")
        path.unlink()
        self._venue_list_cache = None
        return {"summary": f"deleted venue {name!r}"}
