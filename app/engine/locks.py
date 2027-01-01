"""How far a light may go, which way up it hangs, and the desk's lock.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import hashlib

from app.engine.base import UNDO_EXCLUDED, _attr_role, _clamp, _secrets_equal, _truthy, attr_domain


class LockMixin:
    def _a_set_limits(self, heads=None, head=None, role=None, attribute=None,
                      low=None, high=None, **_):
        """Clamp one attribute, on some heads, everywhere the value is used.

        `low`/`high` are in the role's own domain (0-100 for a level,
        0-255 or 0-65535 for a channel), and either end may be None to
        leave that side alone.  This is per HEAD, because a dimmer floor
        belongs to the lamp you hung, not to the model in general.
        """
        rows = ([self._head(int(head))] if head is not None
                else (self._cmd_rows(heads) if heads
                      else self._require_selection()))
        want = _attr_role(role or attribute or "")
        if want is None:
            raise ValueError("set_limits needs an attribute name")
        if low is None and high is None:
            raise ValueError(
                "set_limits needs a low or a high — that is the whole "
                "point of it")
        changed = []
        for h in rows:
            if want not in (h.get("map") or []):
                continue
            cur = dict(h.get("limits") or {})
            lo, hi = cur.get(want, (None, None))
            if low is not None:
                lo = _clamp(low, 0, attr_domain(h, want))
            if high is not None:
                hi = _clamp(high, 0, attr_domain(h, want))
            if lo is not None and hi is not None and lo > hi:
                lo, hi = hi, lo          # a reversed range is a typo, not
                                       # an intention
            cur[want] = (lo, hi)
            h["limits"] = cur
            changed.append({"head": h["head_no"], "role": want,
                            "low": lo, "high": hi})
        if not changed:
            raise ValueError(
                f"none of the {len(rows)} head(s) has a {want} channel")
        self.patch_rev += 1
        return {"limits": changed, "heads": len(changed),
                "summary": "; ".join(
                    "head %d %s %s..%s" % (
                        c["head"], c["role"],
                        "-" if c["low"] is None else c["low"],
                        "-" if c["high"] is None else c["high"])
                    for c in changed)}

    def _a_clear_limits(self, heads=None, head=None, role=None,
                        attribute=None, **_):
        rows = ([self._head(int(head))] if head is not None
                else (self._cmd_rows(heads) if heads
                      else self._require_selection()))
        want = _attr_role(role or attribute or "") if (
            role or attribute) else None
        n = 0
        for h in rows:
            cur = h.get("limits")
            if not cur:
                continue
            if want:
                if cur.pop(want, None) is not None:
                    n += 1
            else:
                h["limits"] = {}
                n += 1
            if not h.get("limits"):
                h.pop("limits", None)
        self.patch_rev += 1
        return {"heads": n,
                "summary": f"cleared limits on {n} head(s)"}

    def _a_set_orient(self, heads=None, head=None, invert_pan=None,
                      invert_tilt=None, swap=None, clear=False, **_):
        """Hang the fixture the way it is actually rigged.

        `invert_pan` / `invert_tilt` reverse one axis; `swap` exchanges
        them.  All three are per head, because one end of a truss is
        commonly rigged inverted and the other is not.
        """
        rows = ([self._head(int(head))] if head is not None
                else (self._cmd_rows(heads) if heads
                      else self._require_selection()))
        changed = []
        for h in rows:
            if clear:
                h.pop("orient", None)
                changed.append({"head": h["head_no"], "orient": {}})
                continue
            cur = dict(h.get("orient") or {})
            for key, val in (("invert_pan", invert_pan),
                             ("invert_tilt", invert_tilt),
                             ("swap", swap)):
                if val is not None:
                    cur[key] = _truthy(val)
            h["orient"] = cur
            changed.append({"head": h["head_no"], "orient": dict(cur)})
        self.patch_rev += 1
        return {"heads": len(changed), "orient": changed,
                "summary": "; ".join(
                    "head %d %s" % (
                        c["head"],
                        ", ".join(k.replace("invert_", "invert ")
                                  for k, v in sorted(c["orient"].items())
                                  if v) or "normal")
                    for c in changed)}

    def _a_get_limits(self, heads=None, **_):
        """What limits and orientation are set, for the editor to draw."""
        rows = ([self._head(int(heads))] if isinstance(heads, int)
                else ([self._head(int(h)) for h in heads] if heads
                      else (self._require_selection() if self.selected
                            else list(self.patch))))
        return {"heads": [{
            "head": h["head_no"],
            "limits": {k: list(v) for k, v in (h.get("limits") or {}).items()},
            "orient": dict(h.get("orient") or {}),
        } for h in rows],
            "roles": sorted({r for h in rows
                             for r in (h.get("limits") or {})}),
            "summary": "limits on %d head(s)" % sum(
                1 for h in rows if h.get("limits"))}

    LOCK_PATCH = frozenset({
        "add_heads", "remove_heads", "patch_clear", "auto_patch", "change_type",
        "set_address", "patch_from_csv", "import_scan",
        "remap_heads", "patch_list", "rename_head",
        "set_limits", "clear_limits", "set_orient", "match_room", "match_here", "match_forget", "keep_out_here", "stay_in", "room_fit", "venue_zones",
        "set_place", "place_many", "attach_heads", "duplicate_heads", "venue_duplicate", "pod_insert", "set_venue", "venue_template", "venue_reset",
        "venue_shape", "venue_build", "venue_describe", "venue_array",
        "venue_room", "venue_stage", "venue_add", "venue_set", "venue_set_move", "dj_place", "venue_set_apart", "venue_update", "keep_facing", "venue_rig", "venue_orient",
        "venue_remove", "venue_underlay", "venue_shell",
        "stand_in", "set_grid", "panel_wall",
    })

    LOCK_LIBRARY = frozenset({
        "group_create", "groups_make", "group_edit", "group_faders", "group_delete", "cues_from_looks", "record_cue", "insert_cue",
        "delete_cue", "move_cue", "rename_cue", "edit_cue", "cues_edit", "copy_cue", "include_cue", "light_like", "swap_colour", "record_palette",
        "include_palette", "record_preset", "include_preset", "delete_preset", "rename_preset",
        "set_output", "set_dmx_target", "save_show", "load_show", "restore_version",
        "show_rename", "show_copy", "show_delete", "backup", "backup_restore", "hue", "hue_pair", "hue_link",
        "song_save", "songs_import", "song_rename", "song_delete", "song_link", "schedule", "import_qlc",
        "venue_save", "venue_open", "venue_delete",
        "quick_set", "quick_colour_row", "quick_group_controls", "quick_update", "quick_defaults", "quick_fx_defaults", "quick_from_laser", "quick_profile", "timeline_set", "timeline_track",
        "motion_set", "remember_open", "own_strobe",
        "timeline_clip", "timeline_from_playback",
    })

    LOCK_STATES = ("design", "operate", "locked")

    # LOCKED is playing only: what runs the show (GO, faders, buttons,
    # blackout, the masters, the tempo, picking lights) and nothing that
    # changes it - not the programmer either (OPERATE leaves that to busk with)
    LOCKED_PLAY = frozenset({"quick_page", "tempo_tap", "tempo_set", "tempo_phrase", "tempo_nudge", "tempo_sync",
                             "speed_master", "select_heads", "select_all", "select_group", "select_step", "select_split"})

    def _lock_check(self, name: str, params: dict | None = None) -> None:
        """Refuse an action the current lock state forbids, saying why."""
        state = getattr(self, "lock_state", "design")
        if state == "design" or name in self.LOCK_ACTIONS:
            return
        # going live is playing the show: a locked desk that came back after a
        # stop can be put on the lights again (stopping the output can't)
        if name == "set_output" and not self.live and (params or {}).get("state") in (True, 1, "1", "true", "on", "start"):
            return
        # how the backups stand is looked at, not changed (another folder is)
        if name == "backup" and (params or {}).get("folder") is None:
            return
        if name in self.LOCK_PATCH and state == "locked":
            raise ValueError(
                "Locked: the patch can't be changed. "
                "To change it: the lock at the top right -> Design.")
        if state == "locked" and name not in UNDO_EXCLUDED and name not in self.LOCKED_PLAY:
            raise ValueError(
                "Locked: only playing works (GO, faders, buttons, Blackout). "
                "To change something: the lock at the top right -> Design.")
        if name in self.LOCK_PATCH or name in self.LOCK_LIBRARY:
            raise ValueError(
                "Operate: the show can't be edited, only played. "
                "To edit it: the lock at the top right -> Design.")

    LOCK_LOOSE = {"design": 0, "operate": 1, "locked": 2}

    LOCK_ACTIONS = frozenset({"set_lock", "unlock", "status"})

    def _a_set_lock(self, state=None, password=None, **_):
        """`design` (edit anything), `operate` (run the show), or `locked`.

        The password is stored only as a SHA-256 hash, never in the clear
        and never in the show file - so the file that gets emailed to a
        colleague does not carry the thing that stops them editing it.
        """
        want = str(state or "").strip().lower()
        if want in ("off", "none", "unlocked", "0", "false"):
            want = "design"
        if want not in self.LOCK_STATES:
            raise ValueError(
                f"lock state must be one of {', '.join(self.LOCK_STATES)}"
                f" - not {state!r}")
        # A lock with a password opens only with it: neither a looser state
        # nor a new password gets past it (each would let anybody in).
        now = getattr(self, "lock_state", "design")
        if now != "design" and getattr(self, "_lock_hash", "") and (
                self.LOCK_LOOSE[want] < self.LOCK_LOOSE[now] or (password is not None and str(password).strip())):
            got = hashlib.sha256(str(password or "").encode("utf-8")).hexdigest()
            if not _secrets_equal(got, self._lock_hash):
                raise ValueError("this lock has a password: unlock with it first")
        if password is not None and str(password).strip():
            self._lock_hash = hashlib.sha256(
                str(password).encode("utf-8")).hexdigest()
        if not getattr(self, "lock_state", "design") == want:
            self._log("lock", True, None, f"lock -> {want}")
        self.lock_state = want
        self._autosave()
        said = {
            "design": "Design: everything can be edited",
            "operate": ("Operate: the show can't be edited; playing it and "
                        "the programmer work"),
            "locked": "Locked: only playing works",
        }[want]
        return {"state": want, "has_password": bool(self._lock_hash),
                "summary": said}

    def _a_unlock(self, password=None, to="operate", **_):
        """Leave `locked` - or with to="design" either lock - with the
        password if one is set."""
        now = getattr(self, "lock_state", "design")
        want = "design" if str(to).strip().lower() == "design" else "operate"
        if now == "design" or now == want:
            return {"state": now, "summary": "was not locked"}
        if getattr(self, "_lock_hash", ""):
            if password is None or not str(password):
                raise ValueError("this lock has a password")
            got = hashlib.sha256(
                str(password).encode("utf-8")).hexdigest()
            if not _secrets_equal(got, self._lock_hash):
                raise ValueError("wrong password")
        return self._a_set_lock(state=want, password=password if getattr(self, "_lock_hash", "") else None)
