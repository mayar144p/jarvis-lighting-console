"""Quick buttons: their pages, page layouts, button profiles (a set of
pages per show), placing and moving buttons, a row of colour buttons -
and My moves.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.  Split from
engine/quick.py (which plays the buttons) to keep each file readable.
"""
from __future__ import annotations

import json
import os

from app.effects import fxlib as fxlib_mod
from app.engine.base import _clamp, _hex_or_none, _truthy


class QuickPagesMixin:

    def _quick_layouts(self) -> dict:
        return dict(self.__dict__.get("quick_layout") or {})

    @staticmethod
    def _quick_phantoms(layout: dict, quick: list, names: dict) -> dict:
        """A page grid with no page under it (no button, no name, past the
        first four) is dropped: "Every page" used to write a grid on all 32,
        and an old show then listed 32 empty pages that couldn't go."""
        used = {str(b.get("page")) for b in quick} | {k for k, v in (names or {}).items() if v}
        empty = {k for k in layout if k not in used and int(k) > 4}
        # one or two grids made ready before their buttons are kept: only
        # the "every page" stamp (grids on a run of empty pages) goes
        if len(empty) < 8:
            return layout
        return {k: v for k, v in layout.items() if k not in empty}

    def _quick_layout_load(self, raw) -> dict:
        """A show file's page grids, checked (a bad entry is dropped)."""
        out: dict = {}
        for k, v in (raw.items() if isinstance(raw, dict) else []):
            try:
                p = int(k)
                face = {"face": v["face"]} if v.get("face") in self.QUICK_FACES else {}
                if p == 0:                      # (what every page has unless it says otherwise)
                    if face:
                        out["0"] = face
                    continue
                c = int(v.get("cols", 8))
                if not 1 <= p <= self.QUICK_PAGES or c not in self.QUICK_COLS:
                    continue
                hgt = v.get("height") if v.get("height") in self.QUICK_HEIGHTS else self.LAYOUT_DEFAULT["height"]
                out[str(p)] = {"cols": c, "rows": int(_clamp(v.get("rows", 3), 1, self.QUICK_SLOTS // c)), "height": hgt, **face}
            except (AttributeError, TypeError, ValueError):
                continue
        return out

    def _a_quick_layout(self, page=1, cols=None, rows=None, height=None, all_pages=False, keep=False, face=None, **_):
        """A page's grid: how many buttons across (2-12; fewer = bigger),
        how many rows, and how tall a row is (s / m / l / xl).  Buttons keep
        their numbers, so they flow into the new grid in order; with `keep`
        they stay where they are, and only those a smaller grid has no place
        for move to an empty one (refused when there is none).  `face`: how
        its buttons look - "lights" (a picture of what the lights do) or
        "solid" (one colour and the name); with `all_pages`, every page's."""
        if face not in (None, ""):
            if face not in self.QUICK_FACES:
                raise ValueError(f"buttons look is one of {', '.join(self.QUICK_FACES)}")
            self._quick_set_face(page, face, _truthy(all_pages))
            if cols in (None, "") and rows in (None, "") and height in (None, ""):
                p = int(_clamp(page, 1, self.QUICK_PAGES))
                where = "Every page" if _truthy(all_pages) else f"Page {p}"
                return {"page": p, "layout": {**self.LAYOUT_DEFAULT, **self._quick_layouts().get(str(p), {})},
                        "summary": f"{where}: {'solid colour buttons' if face == 'solid' else 'pictures of the lights'}"}
        page = int(_clamp(page, 1, self.QUICK_PAGES))
        cur = {**self.LAYOUT_DEFAULT, **self._quick_layouts().get(str(page), {})}
        if cols not in (None, ""):
            c = int(cols)
            if c not in self.QUICK_COLS:
                raise ValueError(f"buttons across is one of {', '.join(map(str, self.QUICK_COLS))}")
            cur["cols"] = c
        if height not in (None, ""):
            if height not in self.QUICK_HEIGHTS:
                raise ValueError(f"row height is one of {', '.join(self.QUICK_HEIGHTS)}")
            cur["height"] = height
        if rows not in (None, ""):
            cur["rows"] = int(rows)
        # never more buttons than a page holds, never fewer rows than one
        cur["rows"] = int(_clamp(cur["rows"], 1, self.QUICK_SLOTS // cur["cols"]))
        lay = self._quick_layouts()
        # "every page": the first four and every page that is there (buttons
        # or a name), and this one - never 32 empty pages
        there = {1, 2, 3, 4} | {b["page"] for b in self.quick} | {int(k) for k, v in (getattr(self, "quick_names", {}) or {}).items() if v}
        pages = sorted(there | {page}) if _truthy(all_pages) else [page]
        if _truthy(keep):
            self._quick_regrid({p: {**self.LAYOUT_DEFAULT, **lay.get(str(p), {})} for p in pages}, cur)
        for p in pages:
            own = (lay.get(str(p)) or {}).get("face")
            grid = {**{k: v for k, v in cur.items() if k != "face"}, **({"face": own} if own else {})}
            if grid == self.LAYOUT_DEFAULT:
                lay.pop(str(p), None)
            else:
                lay[str(p)] = grid
        self.quick_layout = lay
        hidden = [b["slot"] for b in self.quick if b["page"] == page and not b.get("at") and b["slot"] > cur["cols"] * cur["rows"]]
        note = f" ({len(hidden)} button(s) past the last row are kept, not shown)" if hidden else ""
        return {"page": page, "layout": cur, "hidden": hidden,
                "summary": f"page {page}: {cur['cols']} across, {cur['rows']} rows{note}"}

    def _quick_set_face(self, page, face: str, every: bool) -> None:
        """How a page's buttons look; `every`: the whole show's, whatever a
        page had of its own."""
        lay = {k: dict(v) for k, v in self._quick_layouts().items()}
        base = (lay.get("0") or {}).get("face") or "lights"
        if every:
            for v in lay.values():
                v.pop("face", None)
            lay["0"] = {"face": face}
            if face == "lights":
                lay.pop("0")
        else:
            key = str(int(_clamp(page, 1, self.QUICK_PAGES)))
            mine = lay.get(key) or dict(self.LAYOUT_DEFAULT)
            mine.pop("face", None)
            if face != base:
                mine["face"] = face
            lay[key] = mine
        self.quick_layout = {k: v for k, v in lay.items() if v and v != self.LAYOUT_DEFAULT}

    def _quick_regrid(self, old: dict, new: dict) -> None:
        """The buttons of these pages ({page: its grid now}) keep their row
        and column in a new grid; one with no place there goes to the first
        empty one.  Planned for every page before any button moves."""
        cols, rows = int(new["cols"]), int(new["rows"])
        ids, slots = {}, {}
        for p, lay in old.items():
            was = int(lay["cols"])
            mine = sorted((b for b in self.quick if b["page"] == p and not b.get("at")), key=lambda b: b["slot"])
            taken: set = self._quick_under_free(p, cols)
            lost = []
            for b in mine:
                r, c = divmod(b["slot"] - 1, was)
                if b["slot"] > was * int(lay["rows"]) and r >= rows:
                    # hidden past the last row already: it stays hidden
                    slots[b["id"]] = r * cols + min(c, cols - 1) + 1
                elif r < rows and c < cols:
                    slots[b["id"]] = r * cols + c + 1
                    taken |= {slots[b["id"]], *self._quick_cells({**b, "slot": slots[b["id"]]}, cols, cols * rows)}
                else:
                    lost.append(b)
            for b in lost:
                free = next((s for s in range(1, cols * rows + 1) if s not in taken), None)
                if free is None:
                    n = len(mine)
                    raise ValueError(f"page {p} has {n} buttons: they don't fit in {cols} across and {rows} rows")
                slots[b["id"]] = free
                taken.add(free)
        used = set()
        for b in self.quick:                    # (a hidden one never lands on another)
            if b["id"] in slots:
                while (b["page"], slots[b["id"]]) in used and slots[b["id"]] < self.QUICK_SLOTS:
                    slots[b["id"]] += 1
                used.add((b["page"], slots[b["id"]]))
        move = {k: s for k, s in slots.items() if k != k.split("-")[0] + f"-{s}"}
        self._quick_let_go(move)
        out = []
        for b in self.quick:
            if b["id"] in move:
                q = self._quick_clean(dict(b), b["page"], move[b["id"]])
                ids[b["id"]] = q["id"]
                b = q
            out.append(b)
        self.quick = sorted(out, key=lambda b: (b["page"], b["slot"]))
        self._quick_follow(ids)

    def _a_quick_place(self, page=1, buttons=None, name=None, cols=None, rows=None, new=False, **_):
        """Several ready-made buttons put on a page in one step (one Undo):
        `buttons` is a list of {slot, button}; without a slot the next empty
        place, and a button already there moves over.  A button with `at`
        ([across, down, wide, high] in grid places) stands free of the grid;
        a title with `row` gets a row of its own there, and what was there
        moves down.  `new`: on the first empty page, with this `name` and grid."""
        items = [x for x in (buttons or []) if isinstance(x, dict)]
        if not items:
            raise ValueError("no buttons to place")
        if len(items) > self.QUICK_SLOTS:
            raise ValueError(f"a page holds {self.QUICK_SLOTS} buttons at most")
        page = int(_clamp(page, 1, self.QUICK_PAGES))
        if _truthy(new):
            page = self._quick_new_page()
        if cols not in (None, "") or rows not in (None, ""):
            self._a_quick_layout(page=page, cols=cols, rows=rows, keep=True)
        if str(name or "").strip():
            self._a_quick_page(page=page, name=name)
        made, over = [], []
        for x in items:
            btn = x.get("button") if isinstance(x.get("button"), dict) else {k: v for k, v in x.items() if k != "slot"}
            slot = x.get("slot")
            if slot in (None, "", "free"):
                p2, slot = self._quick_free_slot(page)
                if p2 != page:
                    raise ValueError(f"page {page} is full")
            slot = int(_clamp(slot, 1, self.QUICK_SLOTS))
            if btn.get("at"):
                slot = self._quick_free_number(page)
            elif btn.get("kind") == "label" and _truthy(x.get("row")):
                self._quick_open_row(page, slot)
            btn = self._quick_clean(dict(btn), page, slot)
            there = next((b for b in self.quick if b["id"] == btn["id"]), None)
            if there:
                over += self._quick_step_aside(there, btn, None, slot)
            self.quick = sorted([*self.quick, btn], key=lambda b: (b["page"], b["slot"]))
            over += self._quick_make_room(btn)
            made.append(btn["id"])
        return {"page": page, "ids": made, "moved": over, "summary": f"{len(made)} button{'' if len(made) == 1 else 's'} on page {page}"}

    def _quick_new_page(self) -> int:
        """The first page past the ones there are (or an empty one of them)."""
        used = {b["page"] for b in self.quick} | {int(k) for k, v in (getattr(self, "quick_names", {}) or {}).items() if v}
        page = next((p for p in range(1, self.QUICK_PAGES + 1) if p not in used), None)
        if page is None:
            raise ValueError("every page is in use")
        return page

    def _quick_copy_page(self, page: int) -> dict:
        """A page again on the first empty one: its buttons and its grid."""
        mine = [b for b in self.quick if b["page"] == page]
        if not mine:
            raise ValueError("this page has no buttons to copy")
        to = self._quick_new_page()
        lay = self._quick_layouts()
        if str(page) in lay:
            lay[str(to)] = dict(lay[str(page)])
        else:
            lay.pop(str(to), None)
        self.quick_layout = lay
        ids = {b["id"]: f"q{to}-{b['slot']}" for b in mine}
        for b in mine:
            q = self._quick_clean(json.loads(json.dumps(b)), to, b["slot"])
            q.pop("key", None)                  # (a key or a pad plays one button, not two)
            q.pop("midi", None)
            for st in q.get("steps") or []:     # a row that presses its own page's buttons presses the copies
                if st.get("action") == "quick_press" and (st.get("args") or {}).get("id") in ids:
                    st["args"]["id"] = ids[st["args"]["id"]]
            self.quick.append(q)
        self.quick.sort(key=lambda b: (b["page"], b["slot"]))
        names = dict(getattr(self, "quick_names", {}) or {})
        names[str(to)] = f"{(names.get(str(page)) or f'Page {page}')[:11]} copy"
        self.quick_names = names
        return {"page": to, "summary": f"page {page} copied to page {to}"}

    def _a_quick_page(self, page=1, name="", copy=False, delete=False, swap=None, tidy=False, **_):
        """Name a page of buttons ("Main", "Movers", "Drops"); `delete`
        empties it (its buttons, name and grid); `swap` trades places with
        another page - every go-to-page button, timeline clip and sound
        trigger follows its buttons to their new place; `copy` makes the same
        page again on the first empty one.  `tidy`: every page
        with no buttons goes (its name and grid), in one step."""
        if _truthy(tidy):
            have = {str(b["page"]) for b in self.quick}
            names = dict(getattr(self, "quick_names", {}) or {})
            lay = self._quick_layouts()
            have.add("0")
            gone = sorted({int(k) for k in (set(names) | set(lay)) if k not in have and int(k) > 1})
            self.quick_names = {k: v for k, v in names.items() if k in have or k == "1"}
            self.quick_layout = {k: v for k, v in lay.items() if k in have or k == "1"}
            return {"removed": gone, "summary": f"{len(gone)} empty page{'' if len(gone) == 1 else 's'} removed" if gone else "No empty pages"}
        page = int(_clamp(page, 1, self.QUICK_PAGES))
        if _truthy(delete):
            gone = [b for b in self.quick if b["page"] == page]
            for b in gone:
                self._quick_off(b["id"], force=True, fade=False)
            self.quick = [b for b in self.quick if b["page"] != page]
            self.quick_names = {k: v for k, v in (getattr(self, "quick_names", {}) or {}).items() if k != str(page)}
            self.quick_layout = {k: v for k, v in self._quick_layouts().items() if k != str(page)}
            return {"page": page, "summary": f"page {page} emptied ({len(gone)} button(s))"}
        if _truthy(copy):
            return self._quick_copy_page(page)
        if swap not in (None, ""):
            return self._quick_swap_pages(page, int(_clamp(swap, 1, self.QUICK_PAGES)))
        name = str(name or "").strip()[:16]
        names = dict(getattr(self, "quick_names", {}) or {})
        if name:
            names[str(page)] = name
        else:
            names.pop(str(page), None)
        self.quick_names = names
        return {"page": page, "name": name, "summary": f"page {page}: {name or 'unnamed'}"}

    # ---- button profiles: whole sets of pages ("Default", "Halloween") ----
    # The profile in use IS self.quick / quick_names / quick_layout; the
    # others wait in quick_profiles["sets"], each with the same three.
    PROFILE_DEFAULT = "Default"

    def _profiles(self) -> dict:
        p = self.__dict__.get("quick_profiles")
        if not isinstance(p, dict) or not p.get("order"):
            p = {"active": self.PROFILE_DEFAULT, "order": [self.PROFILE_DEFAULT], "sets": {}}
            self.__dict__["quick_profiles"] = p
        return p

    def _profiles_saved(self) -> dict:
        """The profiles for a show file / undo (the one in use is self.quick)."""
        p = self._profiles()
        return {"active": p["active"], "order": list(p["order"]),
                "sets": json.loads(json.dumps(p["sets"], default=str)),
                # the show each AI-made profile plays (app/shows/showkit.py): its design
                "shows": json.loads(json.dumps(p.get("shows") or {}, default=str))}

    def _profiles_load(self, raw) -> dict:
        """Profiles from a show file: tidied, the active one's buttons are
        the show's own `quick` (loaded the usual way)."""
        if not isinstance(raw, dict):
            raw = {}
        order = [str(n).strip()[:24] for n in (raw.get("order") or []) if str(n).strip()]
        order = list(dict.fromkeys(order)) or [self.PROFILE_DEFAULT]
        if self.PROFILE_DEFAULT not in order:
            order.insert(0, self.PROFILE_DEFAULT)
        active = str(raw.get("active") or "").strip()[:24]
        if active not in order:
            active = self.PROFILE_DEFAULT
        sets = {}
        for name, s in (raw.get("sets") or {}).items():
            name = str(name).strip()[:24]
            if name not in order or name == active or not isinstance(s, dict):
                continue
            quick = []
            for b in s.get("quick") or []:
                try:
                    quick.append(self._quick_clean(b, int(b["page"]), int(b["slot"])))
                except (KeyError, TypeError, ValueError):
                    continue
            names = s.get("quick_names")
            sets[name] = {"quick": quick,
                          "quick_names": {str(k): str(v)[:16] for k, v in names.items()} if isinstance(names, dict) else {},
                          "quick_layout": self._quick_phantoms(self._quick_layout_load(s.get("quick_layout")), quick,
                                                               names if isinstance(names, dict) else {})}
        for name in order:                 # a profile with nothing saved yet: empty
            if name != active and name not in sets:
                sets[name] = {"quick": [], "quick_names": {}, "quick_layout": {}}
        shows = {str(k)[:24]: v for k, v in (raw.get("shows") or {}).items()
                 if str(k)[:24] in order and isinstance(v, dict) and isinstance(v.get("design"), dict)}
        return {"active": active, "order": order, "sets": sets, "shows": shows}

    def _profile_take(self, name: str) -> None:
        """Put profile `name`'s buttons on the desk; the one in use is kept."""
        p = self._profiles()
        self._a_quick_release_all()
        self.__dict__["quick_editing"] = None
        p["sets"][p["active"]] = {"quick": self.quick, "quick_names": dict(getattr(self, "quick_names", {}) or {}),
                                  "quick_layout": self._quick_layouts()}
        s = p["sets"].pop(name, None) or {}
        self.quick = list(s.get("quick") or [])
        self.quick_names = dict(s.get("quick_names") or {})
        self.quick_layout = dict(s.get("quick_layout") or {})
        p["active"] = name

    def _profile_name(self, name) -> str:
        p = self._profiles()
        name = str(name or "").strip()
        hit = next((n for n in p["order"] if n.lower() == name.lower()), None)
        if hit is None:
            raise ValueError(f"no button profile called {name!r} (there are: {', '.join(p['order'])})")
        return hit

    def _a_quick_profile_use(self, name="", **_):
        """Switch to another set of buttons ("Halloween"): every button of
        the one in use is let go first; its pages wait for next time."""
        name = self._profile_name(name)
        if name == self._profiles()["active"]:
            return {"profile": name, "summary": f"already on the {name} buttons"}
        self._profile_take(name)
        n = len(self.quick)
        return {"profile": name, "summary": f"{name} buttons ({n} button{'s' if n != 1 else ''})"}

    def _a_quick_profile(self, new=None, copy=False, rename=None, to=None, delete=None, **_):
        """Button profiles: `new` makes one (empty, or a `copy` of the one
        in use) and switches to it; `rename` + `to`; `delete` (never
        Default, which is always there)."""
        p = self._profiles()
        if new not in (None, ""):
            name = str(new).strip()[:24]
            if any(n.lower() == name.lower() for n in p["order"]):
                raise ValueError(f"there is already a button profile called {name!r}")
            p["order"].append(name)
            # (a show of this name deleted before: its record goes, or the new
            # profile would be "learnt from" against the old show's buttons)
            (p.get("shows") or {}).pop(name, None)
            if _truthy(copy):
                p["sets"][name] = {"quick": [dict(b) for b in self.quick],
                                   "quick_names": dict(getattr(self, "quick_names", {}) or {}),
                                   "quick_layout": json.loads(json.dumps(self._quick_layouts()))}
            self._profile_take(name)
            return {"profile": name, "summary": f"new button profile {name!r}" + (" (a copy)" if _truthy(copy) else "")}
        if rename not in (None, ""):
            old = self._profile_name(rename)
            name = str(to or "").strip()[:24]
            if old == self.PROFILE_DEFAULT:
                raise ValueError("the Default profile keeps its name")
            if not name:
                raise ValueError("give the profile a name")
            if any(n.lower() == name.lower() and n != old for n in p["order"]):
                raise ValueError(f"there is already a button profile called {name!r}")
            p["order"] = [name if n == old else n for n in p["order"]]
            if old in p["sets"]:
                p["sets"][name] = p["sets"].pop(old)
            if old in (p.get("shows") or {}):
                # the AI's record of the show goes with it (to copy it from, and
                # to learn from the operator's edits to it)
                p["shows"][name] = p["shows"].pop(old)
            if p["active"] == old:
                p["active"] = name
            return {"profile": name, "summary": f"button profile {old!r} is now {name!r}"}
        if delete not in (None, ""):
            name = self._profile_name(delete)
            if name == self.PROFILE_DEFAULT:
                raise ValueError("the Default profile can't be deleted")
            if p["active"] == name:
                self._profile_take(self.PROFILE_DEFAULT)
            p["sets"].pop(name, None)
            (p.get("shows") or {}).pop(name, None)
            p["order"] = [n for n in p["order"] if n != name]
            return {"profile": p["active"], "summary": f"button profile {name!r} deleted"}
        return {"profile": p["active"], "profiles": list(p["order"]),
                "summary": f"on the {p['active']} buttons; profiles: {', '.join(p['order'])}"}

    def _quick_let_go(self, ids) -> None:
        """Before buttons change places: one held down is let go (its finger
        lets go of the old place), a special effect or laser stops.  One
        that was switched on stays on - _quick_follow takes it along."""
        for b in [b for b in self.quick if b["id"] in set(ids)]:
            run = self.quick_active.get(b["id"])
            if run and (b.get("mode") == "hold" or run.get("fx_layer") or run.get("release_at")):
                self._quick_off(b["id"], force=True, fade=False)

    def _quick_follow(self, ids: dict) -> None:
        """Buttons changed places ({old id: new id}): whatever names one of
        them goes along - the ones that are on, a fader's level, the rows of
        a "several" button, a page tile's start buttons, the timeline, the
        sound triggers, the schedule."""
        ids = {a: b for a, b in ids.items() if a != b}
        if not ids:
            return
        for name in ("quick_active", "fader_vals", "fader_seq"):
            d = self.__dict__.get(name)
            if d:
                moved = {ids[k]: d.pop(k) for k in list(d) if k in ids}
                d.update(moved)
        for run in self.quick_active.values():
            if run.get("under"):
                run["under"] = [{**u, "id": ids.get(u["id"], u["id"])} for u in run["under"]]
        for k in ids:
            (self.__dict__.get("quick_pending") or {}).pop(k, None)
        for q in self.quick:
            if q.get("turn_on"):
                q["turn_on"] = [ids.get(x, x) for x in q["turn_on"]]
            for st in q.get("steps") or []:
                if st.get("action") == "quick_press" and (st.get("args") or {}).get("id") in ids:
                    st["args"]["id"] = ids[st["args"]["id"]]
        clips = [c for tr in (self.timeline or {}).get("tracks") or [] for c in tr.get("clips") or []]
        spans = list(((self.__dict__.get("tl") or {}).get("spans") or {}).values())
        sound = (self.__dict__.get("sound_cfg") or {}).get("triggers") or []
        for c in [*clips, *spans, *sound, *((self.__dict__.get("schedule") or {}).get("entries") or [])]:
            if isinstance(c, dict) and c.get("button") in ids:
                c["button"] = ids[c["button"]]

    def _quick_swap_pages(self, a: int, b: int) -> dict:
        if a == b:
            return {"summary": "same page"}
        self._quick_let_go([q["id"] for q in self.quick if q["page"] in (a, b)])
        other = {a: b, b: a}
        ids = {}
        out = []
        for q in self.quick:
            if q["page"] in other:
                old = q["id"]
                q = self._quick_clean(dict(q), other[q["page"]], q["slot"])
                ids[old] = q["id"]
            out.append(q)
        for q in out:                          # page tiles point at the pages' new numbers
            if q.get("to_page") in other:
                q["to_page"] = other[q["to_page"]]
        self.quick = sorted(out, key=lambda q: (q["page"], q["slot"]))
        self._quick_follow(ids)
        names = dict(getattr(self, "quick_names", {}) or {})
        na, nb = names.pop(str(a), None), names.pop(str(b), None)
        if nb:
            names[str(a)] = nb
        if na:
            names[str(b)] = na
        self.quick_names = names
        lay = self._quick_layouts()
        la, lb = lay.pop(str(a), None), lay.pop(str(b), None)
        if lb:
            lay[str(a)] = lb
        if la:
            lay[str(b)] = la
        self.quick_layout = lay
        return {"pages": [a, b], "summary": f"pages {a} and {b} swapped"}

    def _a_quick_move(self, page=1, slot=None, to_page=None, to_slot=None, copy=False, room=False, at=None, trade=None, row=False, **_):
        """Move (or copy) a button to another slot; a button already there
        swaps places with it (`room`: a big one also pushes the buttons it
        would lie over to the next free places).  to_slot="free": the first empty place on
        to_page (another page: drag onto its tab, or Page in the
        button's editor).  `at` [across, down, wide, high] in grid places:
        it stands there, free of the grid.  `trade`: the slot of a button of
        to_page it changes places with, each taking the other's size too.
        `row` (a title): a row of its own opens at to_slot ("close": it goes
        to an empty place) - and the one it had goes when nothing is left on it."""
        page = int(_clamp(page, 1, self.QUICK_PAGES))
        to_page = int(_clamp(to_page if to_page not in (None, "") else page, 1, self.QUICK_PAGES))
        if trade not in (None, ""):
            return self._quick_trade(page, int(slot or 0), to_page, int(trade))
        if at not in (None, "", []):
            return self._quick_move_free(page, int(slot or 0), to_page, at, _truthy(copy), _truthy(row))
        if to_slot == "free":
            if to_page == page:
                return {"summary": "already on this page"}
            got_page, to_slot = self._quick_free_slot(to_page)
            if got_page != to_page:
                raise ValueError(f"page {to_page} is full")
        slot, to_slot = int(_clamp(slot, 1, self.QUICK_LAST)), int(_clamp(to_slot, 1, self.QUICK_SLOTS))
        src = next((b for b in self.quick if b["page"] == page and b["slot"] == slot), None)
        if not src:
            raise ValueError(f"no button at {page}.{slot}")
        if (page, slot) == (to_page, to_slot):
            return {"summary": "same place"}
        home, leaves = (slot, src["slot"]) if not src.get("at") else (None, None)
        if src.get("at"):                              # back on the grid: as big as it stood, in whole places
            room = True
            w, hgt = max(1, round(src["at"][2])), max(1, round(src["at"][3]))
            src.update({"w": w, "h": hgt})
            src.pop("size", None)
        if src["kind"] == "label" and _truthy(row) and row != "close":
            to_slot = self._quick_open_row(to_page, to_slot, src)
            slot = src["slot"]
            home = leaves = None if home is None else slot
            if (page, slot) == (to_page, to_slot):
                return {"id": src["id"], "moved": [], "summary": "same place"}
        dst = next((b for b in self.quick if b["page"] == to_page and b["slot"] == to_slot), None)
        big = any(int(b.get(k) or 1) > 1 for b in (src, dst) if b for k in ("w", "h"))
        push = _truthy(room) and (big or _truthy(copy) or dst is None or home is None)
        if push:
            dst = None                                 # (whatever is there moves over, below)
        elif dst and _truthy(copy):                    # a copy over a button replaces it
            self._quick_off(dst["id"], force=True, fade=False)
        moved = self._quick_clean(dict(src), to_page, to_slot)
        keep = [b for b in self.quick if b is not src and b is not dst]
        ids = {}
        if _truthy(copy):
            keep.append(src)
        else:
            self._quick_let_go([src["id"], *([dst["id"]] if dst else [])])
            ids[src["id"]] = moved["id"]
            if dst:
                back = self._quick_clean(dict(dst), page, slot)
                ids[dst["id"]] = back["id"]
                keep.append(back)
        over = []
        if push:
            # the one there steps aside before this one is put down (two
            # buttons can't share a place, not even for a moment)
            there = next((b for b in keep if b["id"] == moved["id"]), None)
            self.quick = keep
            if there:
                over = self._quick_step_aside(there, moved, page if home and page == to_page and not _truthy(copy) else None, slot)
                keep = self.quick
        keep = [*keep, moved]
        self.quick = sorted(keep, key=lambda b: (b["page"], b["slot"]))
        self._quick_follow(ids)
        if push:
            over += self._quick_make_room(moved, prefer=home if page == to_page and not _truthy(copy) else None)
        if leaves and src["kind"] == "label" and _truthy(row) and not _truthy(copy):
            moved["id"] = self._quick_close_row(page, leaves).get(moved["id"], moved["id"])
        return {"id": moved["id"], "moved": over, "summary": f"button {'copied' if _truthy(copy) else 'moved'} "
                                                             f"to {to_page}.{to_slot}"}

    def _quick_free_number(self, page: int) -> int:
        """The next number for a button that stands free of the grid."""
        used = {b["slot"] for b in self.quick if b["page"] == page}
        n = next((s for s in range(self.QUICK_SLOTS + 1, self.QUICK_LAST + 1) if s not in used), None)
        if n is None:
            raise ValueError(f"page {page} is full")
        return n

    def _quick_renumber(self, put: dict) -> dict:
        """Buttons to new places in one go: {id: (page, slot, what changes on
        it)}.  Whatever names them goes along."""
        self._quick_let_go(put)
        ids, out = {}, []
        for b in self.quick:
            if b["id"] in put:
                page, slot, new = put[b["id"]]
                raw = {k: v for k, v in b.items() if k not in ("at", "w", "h", "size")} | {k: v for k, v in new.items() if v is not None}
                q = self._quick_clean(raw, page, slot)
                ids[b["id"]] = q["id"]
                b = q
            out.append(b)
        self.quick = sorted(out, key=lambda b: (b["page"], b["slot"]))
        self._quick_follow(ids)
        return ids

    def _quick_trade(self, page: int, slot: int, to_page: int, other: int) -> dict:
        """Two buttons change places, each taking the other's size: nothing
        else on the page moves."""
        a = next((b for b in self.quick if b["page"] == page and b["slot"] == slot), None)
        c = next((b for b in self.quick if b["page"] == to_page and b["slot"] == other), None)
        if not a or not c:
            raise ValueError(f"no button at {page}.{slot}" if not a else f"no button at {to_page}.{other}")
        if a is c:
            return {"id": a["id"], "moved": [], "summary": "same place"}
        size = lambda b: {k: b.get(k) for k in ("at", "w", "h", "size")}   # noqa: E731
        ids = self._quick_renumber({a["id"]: (c["page"], c["slot"], size(c)), c["id"]: (a["page"], a["slot"], size(a))})
        return {"id": ids[a["id"]], "moved": [], "traded": ids[c["id"]], "summary": f"{a['label']} and {c['label']} changed places"}

    def _quick_move_free(self, page: int, slot: int, to_page: int, at, copy: bool, row: bool = False) -> dict:
        """A button put down anywhere, free of the grid."""
        src = next((b for b in self.quick if b["page"] == page and b["slot"] == slot), None)
        if not src:
            raise ValueError(f"no button at {page}.{slot}")
        at = self._quick_at(at)
        if copy:
            b = self._quick_clean({**{k: v for k, v in src.items() if k not in ("w", "h", "size", "key", "midi")}, "at": at}, to_page, self._quick_free_number(to_page))
            self.quick = sorted([*self.quick, b], key=lambda x: (x["page"], x["slot"]))
            return {"id": b["id"], "moved": [], "summary": f"{b['label']} copied"}
        n = slot if src.get("at") and page == to_page else self._quick_free_number(to_page)
        ids = self._quick_renumber({src["id"]: (to_page, n, {"at": at})})
        if row and src["kind"] == "label" and not src.get("at"):
            self._quick_close_row(page, slot)
        return {"id": ids[src["id"]], "moved": [], "summary": f"{src['label']} moved"}

    def _quick_open_row(self, page: int, slot: int, moving: dict | None = None) -> int:
        """A row of its own for a title at this place: when the places it
        needs are taken, everything from that row on goes one row down (and
        the page gets a row more).  Returns the slot to use."""
        lay = {**self.LAYOUT_DEFAULT, **self._quick_layouts().get(str(page), {})}
        cols, rows = int(lay["cols"]), int(lay["rows"])
        r = (slot - 1) // cols
        row = set(range(r * cols + 1, (r + 1) * cols + 1))
        here = [b for b in self.quick if b["page"] == page and b is not moving and not b.get("at")]
        if not any({b["slot"], *self._quick_cells(b, cols, self.QUICK_SLOTS)} & row and b["kind"] != "label" for b in here):
            return slot
        if (rows + 1) * cols > self.QUICK_SLOTS or rows >= 12:
            raise ValueError("this page has no room for another row")
        put = {}
        for b in self.quick:
            if b["page"] != page:
                continue
            if b.get("at"):
                if b["at"][1] >= r - 0.1:
                    put[b["id"]] = (page, b["slot"], {"at": [b["at"][0], b["at"][1] + 1, *b["at"][2:]]})
            elif b["slot"] > r * cols:
                put[b["id"]] = (page, b["slot"] + cols, {k: b.get(k) for k in ("w", "h", "size")})
        self._a_quick_layout(page=page, rows=rows + 1)
        ids = self._quick_renumber(put)
        if moving is not None:
            now = next(b for b in self.quick if b["id"] == ids.get(moving["id"], moving["id"]))
            moving.clear()
            moving.update(now)
            self.quick = [moving if b is now else b for b in self.quick]
        return slot

    def _quick_close_row(self, page: int, slot: int) -> dict:
        """The row a title leaves behind goes with it when nothing else is on
        it: what is under it moves up.  {old id: new id}."""
        lay = {**self.LAYOUT_DEFAULT, **self._quick_layouts().get(str(page), {})}
        cols, rows = int(lay["cols"]), int(lay["rows"])
        r = (slot - 1) // cols
        row = set(range(r * cols + 1, (r + 1) * cols + 1))
        if rows <= 1 or r >= rows or (self._quick_taken(page, cols) & row):
            return {}
        put = {}
        for b in self.quick:
            if b["page"] != page:
                continue
            if b.get("at"):
                if b["at"][1] >= r + 0.9:
                    put[b["id"]] = (page, b["slot"], {"at": [b["at"][0], b["at"][1] - 1, *b["at"][2:]]})
            elif b["slot"] > (r + 1) * cols:
                put[b["id"]] = (page, b["slot"] - cols, {k: b.get(k) for k in ("w", "h", "size")})
        ids = self._quick_renumber(put)
        self._a_quick_layout(page=page, rows=rows - 1)
        return ids

    def _quick_step_aside(self, there: dict, coming: dict, page, slot) -> list[str]:
        """The button at a place another one is being put on, moved to a free
        place that holds it (where the other came from, if it fits)."""
        lay = {**self.LAYOUT_DEFAULT, **self._quick_layouts().get(str(there["page"]), {})}
        cols, total = int(lay["cols"]), int(lay["cols"]) * int(lay["rows"])
        cells = lambda b: {b["slot"], *self._quick_cells(b, cols, total)}   # noqa: E731
        taken = cells(coming) | self._quick_under_free(there["page"], cols)
        for b in self.quick:
            if b["page"] == there["page"] and b["id"] != there["id"]:
                taken |= cells(b)
        w, hgt = int(there.get("w") or 1), int(there.get("h") or 1)
        spots = [s for s in [slot if page else None, *range(1, total + 1)] if s]
        whole = [s for s in spots if (s - 1) % cols + w <= cols and s + (hgt - 1) * cols <= total
                 and not cells({**there, "slot": s}) & taken]
        free = whole[0] if whole else next((s for s in spots if s not in taken), None)
        p2 = there["page"]
        if free is None:
            p2, free = self._quick_free_slot(p2 + 1)
        return [self._a_quick_move(page=there["page"], slot=there["slot"], to_page=p2, to_slot=free)["id"]]

    def _a_quick_set(self, page=1, slot=None, button=None, clear=False, row=False, **_):
        """Create, change or remove the quick button at page/slot.
        slot="free": the first empty slot (from `page` on)."""
        if slot == "free":
            page, slot = self._quick_free_slot(page)
        page = int(_clamp(page, 1, self.QUICK_PAGES))
        if slot is None:
            raise ValueError("slot is required")
        slot = int(_clamp(slot, 1, self.QUICK_LAST))
        key = f"q{page}-{slot}"
        was = next((b for b in self.quick if b["id"] == key), None)
        self.quick = [b for b in self.quick if b["id"] != key]
        self.quick_active.pop(key, None)
        if _truthy(clear) or button is None:
            if was and was["kind"] == "label" and _truthy(row) and not was.get("at"):
                self._quick_close_row(page, slot)
            return {"id": key, "summary": f"cleared button {page}.{slot}"}
        raw = dict(button)
        if _truthy(raw.get("capture")):
            raw = self._quick_capture(raw)
        if slot > self.QUICK_SLOTS and not raw.get("at"):
            raw["at"] = (was or {}).get("at") or [0, 0, 1, 1]
        btn = self._quick_clean(raw, page, slot)
        self.quick.append(btn)
        self.quick.sort(key=lambda b: (b["page"], b["slot"]))
        big = not btn.get("at") and (int(btn.get("w") or 1) > 1 or int(btn.get("h") or 1) > 1)
        moved = self._quick_make_room(btn) if big else []
        return {"id": key, "button": btn, "moved": moved,
                "summary": f"button {page}.{slot}: {btn['label']}"
                           + (f" ({len(moved)} button(s) moved over to make room)" if moved else "")}

    def _quick_cells(self, b: dict, cols: int, total: int) -> list[int]:
        """The slots a big tile covers besides its own (as far as the page goes)."""
        if b.get("at"):
            return []                           # (it stands free: _quick_under_free)
        w, hgt = int(b.get("w") or 1), int(b.get("h") or 1)
        col = (b["slot"] - 1) % cols
        w = max(1, min(w, cols - col))
        out = []
        for r in range(hgt):
            for c in range(w):
                x = b["slot"] + r * cols + c
                if (r or c) and x <= total:
                    out.append(x)
        return out

    def _quick_make_room(self, btn: dict, prefer=None) -> list[str]:
        """A button takes the space it needs: the ones in its way move over
        to the next free places that hold them (`prefer` first), so the
        layout adapts instead of a big one staying small."""
        page = btn["page"]
        lay = {**self.LAYOUT_DEFAULT, **self._quick_layouts().get(str(page), {})}
        cols, total = int(lay["cols"]), int(lay["cols"]) * int(lay["rows"])

        def cells(b, slot=None):
            b = {**b, "slot": slot} if slot else b
            return {b["slot"], *self._quick_cells(b, cols, total)}
        mine = cells(btn)
        others = [b for b in self.quick if b["page"] == page and b["id"] != btn["id"]]
        way = [b for b in others if cells(b) & mine]
        taken = set(mine) | self._quick_under_free(page, cols)
        for b in others:
            if b not in way:
                taken |= cells(b)
        moved = []
        for b in way:
            w, hgt = int(b.get("w") or 1), int(b.get("h") or 1)
            spots = [s for s in [prefer, *range(1, total + 1)] if s]
            whole = [s for s in spots if (s - 1) % cols + w <= cols and s + (hgt - 1) * cols <= total and not cells(b, s) & taken]
            free = whole[0] if whole else next((s for s in spots if s not in taken), None)
            p2 = page
            if free is None:
                p2, free = self._quick_free_slot(page + 1)       # the page is full: the next page
            else:
                taken |= cells(b, free)
            if (p2, free) != (page, b["slot"]):
                moved.append(self._a_quick_move(page=page, slot=b["slot"], to_page=p2, to_slot=free)["id"])
        return moved

    COLOUR_NAMES = {"#ff0000": "Red", "#0033ff": "Blue", "#00ff40": "Green", "#ffffff": "White",
                    "#ff00cc": "Magenta", "#00c8ff": "Cyan", "#ffb000": "Amber", "#7a00ff": "UV",
                    "#ffe600": "Yellow", "#ff5a00": "Orange", "#00ffcc": "Teal", "#ff3c8c": "Pink"}

    def _a_quick_colour_row(self, colours=None, heads=None, group=None, page=None, name="", **_):
        """A row of colour buttons for some lights, in one go: one button per
        colour, all in one radio group (pressing one turns the others off),
        side by side in the first free run of slots on the page."""
        cols = [c for c in (_hex_or_none(x) for x in (colours or [])) if c][:12]
        if not cols:
            raise ValueError("pick at least one colour")
        if group not in (None, ""):
            g = self._group(group=group)
            target, who = {"group": g["n"]}, g["name"]
        else:
            nums = sorted({int(x) for x in (heads if heads is not None else self.selected)})
            if not nums:
                raise ValueError("select the lights first (or pick a group)")
            for n in nums:
                self._head(n)
            target = {"heads": nums}
            who = self._head(nums[0]).get("name") or f"#{nums[0]}" if len(nums) == 1 else f"{len(nums)} lights"
        page = int(_clamp(page or 1, 1, self.QUICK_PAGES))
        lay = {**self.LAYOUT_DEFAULT, **self._quick_layouts().get(str(page), {})}
        used = self._quick_taken(page, lay["cols"])
        total = lay["cols"] * lay["rows"]
        start = next((s for s in range(1, total - len(cols) + 2)
                      if all(s + i not in used for i in range(len(cols)))), None)
        if start is None:
            raise ValueError(f"page {page} has no {len(cols)} free buttons side by side - pick another page")
        tag = (str(name).strip() or f"Colour {who}")[:20]
        ids = []
        for i, c in enumerate(cols):
            btn = self._quick_clean({"kind": "colour", "colour": c, "mode": "latch", "target": dict(target),
                                     "exclusive": tag, "label": f"{self.COLOUR_NAMES.get(c, c)}"[:24]},
                                    page, start + i)
            self.quick.append(btn)
            ids.append(btn["id"])
        self.quick.sort(key=lambda b: (b["page"], b["slot"]))
        return {"ids": ids, "page": page, "group": tag,
                "summary": f"{len(ids)} colour buttons for {who} on page {page} (one at a time: “{tag}”)"}

    # ------------------------------------------------------------------
    # My moves: named movements, not cues - play one on any lights
    # ------------------------------------------------------------------
    MOVE_MAX = 64

    def _move_clean(self, raw: dict) -> dict:
        lib = str(raw.get("lib") or raw.get("fx") or "").lower()
        if lib not in fxlib_mod.FX:
            raise ValueError(f"an effect is one of {', '.join(sorted(fxlib_mod.FX))}")
        name = str(raw.get("name") or "").strip()[:32]
        if not name:
            raise ValueError("an effect needs a name")
        mid = str(raw.get("id") or "") or "m" + os.urandom(4).hex()
        given = raw.get("params") if isinstance(raw.get("params"), dict) else {}
        params = self._quick_fx_params(lib, given)
        if given.get("beats") not in (None, "", 0, "0", False):
            params["beats"] = self._clean_beats(given["beats"])
        if given.get("space"):
            params["space"] = self._clean_space(given["space"])
        return {"id": mid[:16], "name": name, "lib": lib, "params": params}

    def _a_move_save(self, name="", lib=None, params=None, id=None, **_):
        """Save an effect under a name: a movement, a colour, level or beam
        effect with its knobs.  Without `lib`, the one running on the
        selection now (the last started) is what gets saved."""
        if lib in (None, ""):
            sel = set(self.selected)
            row = next((f for f in reversed(self._programmer_fx()) if f.get("lib") in fxlib_mod.FX
                        and (not sel or sel & set(f.get("heads") or []))), None)
            if row is None:
                raise ValueError("start an effect first (or name one) - then save it")
            lib, params = row["lib"], params if isinstance(params, dict) else row.get("params")
        mv = self._move_clean({"name": name, "lib": lib, "params": params, "id": id})
        old = next((i for i, m in enumerate(self.moves) if m["id"] == mv["id"]), None)
        if old is not None:
            self.moves[old] = mv
        else:
            if len(self.moves) >= self.MOVE_MAX:
                raise ValueError(f"{self.MOVE_MAX} saved effects is the most - delete one first")
            if any(m["name"].lower() == mv["name"].lower() for m in self.moves):
                raise ValueError(f"there is already an effect called {mv['name']!r}")
            self.moves.append(mv)
        return {"move": mv, "summary": f"saved effect {mv['name']!r}"}

    def _move_find(self, id=None, name=None) -> dict:
        for m in self.moves:
            if (id and m["id"] == str(id)) or (name and m["name"].lower() == str(name).lower()):
                return m
        raise ValueError(f"no saved effect {id or name!r}")

    def _a_move_play(self, id=None, name=None, heads=None, group=None, **_):
        """Play a saved effect on the selection (or heads / a group); one that
        changes the same thing on those lights makes way for it."""
        mv = self._move_find(id, name)
        rows = self._fx_targets(heads, group)
        nums = {h["head_no"] for h in rows}
        if not nums:
            raise ValueError("select the lights first")
        what = self._fx_changes({"lib": mv["lib"]})
        self.fx = [f for f in self.fx if not (nums & set(f.get("heads") or []) and self._fx_changes(f) == what)]
        r = self._a_run_fx_named(mv["lib"], mv["params"], None, sorted(nums), None)
        for f in self.fx:
            if f["id"] == r["fx"]:
                f["move"] = mv["id"]
        return {**r, "move": mv["id"], "summary": f"{mv['name']} on {r['heads']} light(s)"}

    def _a_move_delete(self, id=None, name=None, **_):
        mv = self._move_find(id, name)
        self.moves = [m for m in self.moves if m is not mv]
        return {"summary": f"deleted effect {mv['name']!r}"}

    def _a_move_rename(self, id=None, name="", **_):
        mv = self._move_find(id)
        new = str(name or "").strip()[:32]
        if not new:
            raise ValueError("an effect needs a name")
        mv["name"] = new
        return {"move": mv, "summary": f"renamed to {new!r}"}
