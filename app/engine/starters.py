"""The starter looks on offer, and keeping them (the recipes: app/shows/starters.py).

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

from app.shows import starters
from app.engine.base import _truthy

PAGE = "Looks"                                         # the page of buttons they go on


class StartersMixin:
    def _a_starter_looks(self, **_):
        """The starter looks this rig can have: [{key, name, about, kept}]."""
        kept = {p.get("starter") for p in self.presets}
        return {"looks": [{"key": k, "name": n, "about": a, "kept": k in kept}
                          for k, n, a, _need, _f in starters.offered(starters.Rig(self))]}

    def _starter(self, key: str) -> tuple[dict, dict]:
        """(the look, the button) of one starter, made on a copy of the desk."""
        s = self._stand_in(bare=True)
        heads, name = starters.play(s, key)
        s.presets = []
        s._a_record_preset(name=name)
        btn = s._quick_capture({"label": name[:24], "kind": "custom", "mode": "latch", "hold": True,
                                "target": {"heads": sorted(heads)}})
        return {**s.presets[0], "starter": key}, btn

    def _a_starter_keep(self, keys=None, buttons=True, cues=False, **_):
        """Save the starter looks `keys` as looks (all of them when none are
        named) and, with `buttons`, as buttons on a page of their own; with
        `cues`, as cues in the first empty cue list too.  One kept before is made anew for the rig as it is now."""
        want = [str(k) for k in keys] if isinstance(keys, (list, tuple)) else [x[0] for x in starters.offered(starters.Rig(self))]
        if not want:
            raise ValueError("pick the looks to keep")
        made = [(k, *self._starter(k)) for k in dict.fromkeys(want)]     # (all of them work before one is saved)
        page = self._starter_page() if _truthy(buttons) else None
        for key, entry, btn in made:
            old = next((p for p in self.presets if p.get("starter") == key), None)
            entry["n"] = old["n"] if old else max([p["n"] for p in self.presets] or [0]) + 1
            if old:
                self.presets[self.presets.index(old)] = {**entry, "name": old["name"]}
            else:
                self.presets.append(entry)
            if page:
                same = next((b for b in self.quick if b["page"] == page and b["label"] == btn["label"]), None)
                self._a_quick_set(page=page, slot=same["slot"] if same else "free",
                                  button={**btn, "tint": (entry.get("hexes") or [None])[0]})
        n = len(made)
        lst = self._a_cues_from_looks(looks=[e["n"] for _k, e, _b in made])["playback"] if _truthy(cues) else None
        return {"looks": n, "page": page, "playback": lst,
                "summary": f"{n} starter look{'' if n == 1 else 's'} saved" + (f", with a button each on page {page} ({PAGE})" if page else "")
                           + (f" and a cue each in cue list {lst}" if lst else "")}

    def _starter_page(self) -> int:
        """The page they were put on before, else the first empty one."""
        names = dict(getattr(self, "quick_names", {}) or {})
        for k, v in names.items():
            if v == PAGE and str(k).isdigit():
                return int(k)
        used = {b["page"] for b in self.quick} | {int(k) for k in names if str(k).isdigit()}
        page = next((p for p in range(1, self.QUICK_PAGES + 1) if p not in used), self.QUICK_PAGES)
        self.quick_names = {**names, str(page): PAGE}
        return page
