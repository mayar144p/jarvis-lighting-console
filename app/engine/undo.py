"""Undo and Redo: what a step puts back.

Part of the Engine class (see app/engine/core.py): a mixin, so `self` is the
Engine and every other part is reachable through it.
"""
from __future__ import annotations

import copy
import json
import re
import threading

from app.engine.base import UNDO_COALESCE, UNDO_COALESCE_S, UNDO_LIMIT, _copy_playbacks
from app.room import venue as venue_mod
from app.shows import timeline as tl_mod


# what an undo step did, in the operator's words ("set_colour" -> "Colour")
_UNDO_WORDS = {
    "set_colour": "Colour", "set_intensity": "Level", "set_position": "Position", "aim_at": "Aim",
    "set_attr_range": "A setting", "set_attr": "A setting", "clear_programmer": "Clear the programmer",
    "select_heads": "Selection", "select_all": "Select all", "select_group": "Select a group",
    "record_cue": "Record a cue", "update_cue": "Update a cue", "delete_cue": "Delete a cue", "cue_go": "GO",
    "record_palette": "Record a palette", "palette_edit": "Change a palette", "add_heads": "Add lights", "patch_list": "Add lights",
    "remove_heads": "Remove lights", "group_make": "Make a group", "group_edit": "Change a group", "group_faders": "Set out the group faders",
    "group_delete": "Delete a group", "quick_set": "Make / change a button", "quick_edit": "Change a button",
    "quick_update": "Update a button", "run_fx": "Start an effect", "stop_fx": "Stop effects",
    "venue_update": "Change the room", "venue_template": "Room template", "set_place": "Move a light",
    "attach_heads": "Hang lights", "set_orient": "Turn a light", "match_here": "Match a light", "match_forget": "Forget a match", "fader": "Fader", "master": "Master",
    "blackout": "Blackout", "quick_press": "Button", "command": "Command", "load_show": "Open a show",
    "spread": "Spread", "nudge": "A setting",
    "group_create": "Make a group", "groups_make": "Make the groups", "cues_from_looks": "Cues from looks", "aim_spot": "Aim", "set_attribute": "A setting", "clear_heads": "Clear these lights", "clear_attrs": "Clear a setting",
    "record_preset": "Save a look", "delete_preset": "Delete a look", "rename_preset": "Rename a look", "include_preset": "Put a look on", "include_palette": "Use a palette",
    "palette_defaults": "Ready-made palettes", "starter_keep": "Keep starter looks",
    "edit_cue": "Change a cue", "cue_set": "Change a cue", "insert_cue": "Insert a cue", "move_cue": "Move a cue", "rename_cue": "Rename a cue",
    "playback_mode": "Change a cue list", "playback_bind": "Change a cue list",
    "set_address": "Change an address", "auto_patch": "Auto-address", "patch_clear": "Clear the patch", "patch_from_csv": "Import a patch",
    "patch_move_free": "Move to free addresses", "change_type": "Change the light's type", "rename_head": "Rename a light", "duplicate_heads": "Copy lights",
    "light_like": "A light as another light", "swap_colour": "One colour for another", "cues_edit": "Change several cues", "copy_cue": "Copy a cue", "include_cue": "Part of a cue",
    "remap_heads": "Read the lights' channels again", "stand_in": "A light standing in", "import_scan": "Add lights", "import_qlc": "Import a QLC+ show", 
    "backup_restore": "Restore from backup", "restore_version": "An earlier version", "save_show": "Save the show", "show_new": "New show", "show_template": "A ready-made show",
    "set_limits": "Limits", "clear_limits": "Clear the limits", "mirror_pan": "Mirror the pan", "park": "Park", "unpark": "Unpark",
    "keep_facing": "Keep facing", "dj_place": "Move the DJ", "keep_out_here": "Keep beams out", "stay_in": "Stay in a zone", "venue_zones": "Change the zones", "place_many": "Move lights", "fan": "Fan", "flip": "Flip",
    "align": "Line up", "distribute": "Space evenly", "mirror": "Mirror", "select_step": "Selection",
    "run_fx_named": "Start an effect", "run_gradient": "Start a colour effect", "run_matrix": "Start an effect", "run_media": "Play a video on the lights",
    "run_shape": "Start a movement", "chase_colours": "Start a colour chase", "roam": "Start a movement", "move_range": "How far it moves",
    "move_play": "Play a movement", "move_save": "Save a movement", "move_rename": "Rename a movement", "move_delete": "Delete a movement",
    "shape_save": "Save a shape", "shape_delete": "Delete a shape", "step_fx_save": "Save an effect", "step_fx_delete": "Delete an effect",
    "media_save": "Save a video", "media_delete": "Delete a video", "sound_link": "Follow the music", "sound_trigger": "Follow the music",
    "quick_colour_row": "A colour row", "quick_defaults": "Ready-made buttons", "quick_fx_defaults": "Ready-made buttons", "quick_group_controls": "Buttons for a group",
    "quick_from_programmer": "Make a button", "quick_from_laser": "Make a button", "quick_layout": "The buttons' grid", "quick_move": "Move a button",
    "quick_page": "Button pages", "quick_place": "Place a button", "quick_profile": "Button sets", "quick_quant": "Buttons on the beat", "quick_style": "How buttons look",
    "schedule": "Run by the clock", "song_save": "Save a song", "song_delete": "Delete a song", "song_rename": "Rename a song", "song_link": "Link a song",
    "song_load": "Load a song", "songs_import": "Import songs",
    "timeline_build": "Build a timeline", "timeline_clip": "Change the timeline", "timeline_from_playback": "A timeline from cues", "timeline_set": "Change the timeline",
    "timeline_track": "Change the timeline",
    **{k: "Change the room" for k in ("set_venue", "set_grid", "fix_floating", "panel_wall", "room_fit", "rig_trim", "venue_align", "venue_array", "venue_build",
                                      "venue_camera", "venue_ceiling", "venue_crowd", "venue_describe", "venue_orient", "venue_rig", "venue_room", "venue_set",
                                      "venue_set_apart", "venue_set_move", "venue_shape", "venue_shell", "venue_stage", "venue_underlay")},
    "rig_add": "Add truss", "pod_insert": "Add truss", "venue_add": "Add to the room", "venue_remove": "Remove from the room", "venue_duplicate": "Copy in the room",
    "venue_open": "Open a room", "venue_save": "Save the room", "venue_delete": "Delete a room", "venue_reset": "Clear the room",
    "design_show": "AI: design a show", "restyle_show": "AI: restyle a show", "timeline_edit": "Change the timeline",
}


def undo_words(label: str) -> str:
    """A step's name for the Undo list: its own words when it has them
    ("AI: warm wash on the VIP", a typed command), else the action's."""
    s = str(label or "").strip()
    if not s:
        return "A change"
    if s in _UNDO_WORDS:
        return _UNDO_WORDS[s]
    if re.fullmatch(r"[a-z0-9_]+", s):
        return s.replace("_", " ").capitalize()
    return s[:60]


class UndoMixin:
    def _undo_state(self) -> dict:
        """The mutable state an undo has to be able to put back.

        Deliberately NOT the whole `__dict__`: the sender, the clock, the
        lock and the caches are not edits, and copying them would both
        waste time and risk restoring a dead thread.  This is exactly the
        set the console's own state consists of.
        """
        return {
            "patch": [dict(h) for h in self.patch],
            "programmer": {k: dict(v) for k, v in self.programmer.items()},
            "selected": list(self.selected),
            "groups": [dict(g) for g in self.groups],
            "palettes": {k: [dict(p) for p in v]
                         for k, v in self.palettes.items()},
            "presets": [dict(p) for p in self.presets],
            "playbacks": _copy_playbacks(self.playbacks),
            "venue": dict(self.venue) if isinstance(self.venue, dict) else self.venue,
            "quick": [dict(b) for b in self.quick],
            "quick_names": dict(getattr(self, "quick_names", {}) or {}),
            "quick_layout": copy.deepcopy(self.__dict__.get("quick_layout") or {}),
            "quick_quant": float(self.__dict__.get("quick_quant", 0.0)),
            "quick_profiles": self._profiles_saved(),
            "media": copy.deepcopy(self._media()),
            "shapes": copy.deepcopy(self._shapes()),
            "sound_cfg": copy.deepcopy(self._sound_cfg()),
            "step_fx": copy.deepcopy(self._steps()),
            "parked": copy.deepcopy(self.__dict__.get("parked") or {}),
            "songs": copy.deepcopy(self.__dict__.get("songs") or []),
            "schedule": copy.deepcopy(self._schedule_saved()),
            "moves": [dict(m, params=dict(m.get("params") or {})) for m in self.moves],
            "timeline": json.loads(json.dumps(self.timeline)),
            "mode": self.mode,
            # Per-head limits and orientation, so undo puts a fixture back
            # the way it was rigged.  A patch change is an EDIT like any
            # other, and this is the only record of it.
            "patch_extra": {h["head_no"]: {
                k: v for k, v in h.items()
                if k in ("limits", "orient", "mount", "rot", "stance", "hang", "align", "align_marks", "match", "stay", "fire_max")} for h in self.patch},
            # the programmer's own effects (not a button's, not a cue's):
            # recording a cue takes them off, so undo must put them back
            "prog_fx": [dict(f, params=dict(f.get("params") or {}), heads=list(f.get("heads") or []))
                        for f in self._programmer_fx()],
        }

    def _programmer_fx(self) -> list[dict]:
        owned = {i for run in self.quick_active.values() for i in (run.get("fx_ids") or [])}
        # a timeline clip's effect is the timeline's (it starts and stops it as
        # the playhead moves): undo put it back or left it running beside the
        # show it had just taken back
        owned |= {s.get("fx") for s in ((self.__dict__.get("tl") or {}).get("spans") or {}).values() if s.get("fx")}
        return [f for f in self.fx if not f.get("cue_pb") and f["id"] not in owned]

    def _restore_state(self, state: dict) -> None:
        self._prog_fade = None
        if "prog_fx" in state:
            mine = {f["id"] for f in self._programmer_fx()}
            self.fx = [f for f in self.fx if f["id"] not in mine] + [
                dict(f, params=dict(f.get("params") or {}), heads=list(f.get("heads") or []))
                for f in state["prog_fx"]]
        self.patch = [dict(h) for h in state.get("patch", [])]
        self.programmer = {int(k): dict(v) for k, v
                           in (state.get("programmer") or {}).items()}
        self.selected = list(dict.fromkeys(
            int(h) for h in (state.get("selected") or [])))
        self.groups = [dict(g) for g in (state.get("groups") or [])]
        self.palettes = {k: [dict(p) for p in v]
                         for k, v in (state.get("palettes") or {}).items()}
        self.presets = [dict(p) for p in (state.get("presets") or [])]
        self.playbacks = self._play_on(_copy_playbacks(state.get("playbacks") or []))
        self._resync_cue_fx()
        self.venue = state.get("venue") or venue_mod.empty()
        self.quick = [dict(b) for b in (state.get("quick") or [])]
        self.quick_names = dict(state.get("quick_names") or {})
        self.quick_layout = copy.deepcopy(state.get("quick_layout") or {})
        self.quick_quant = float(state.get("quick_quant") or 0.0)
        self.quick_profiles = self._profiles_load(state.get("quick_profiles"))
        if "media" in state:
            self.media = copy.deepcopy(state["media"])
        if "shapes" in state:
            self.shapes = copy.deepcopy(state["shapes"])
        if "sound_cfg" in state:
            self.sound_cfg = copy.deepcopy(state["sound_cfg"])
        if "schedule" in state:
            self.schedule = copy.deepcopy(state["schedule"])
        if "songs" in state:
            self.songs = copy.deepcopy(state["songs"])
        if "parked" in state:
            self.parked = copy.deepcopy(state["parked"])
        if "step_fx" in state:
            self.step_fx = copy.deepcopy(state["step_fx"])
            self.fx = [r for r in self.fx if not r.get("steps") or any(f["id"] == r["steps"] for f in self.step_fx)]
        self.moves = [dict(m) for m in (state.get("moves") or [])]
        self.timeline = tl_mod.normalise(state.get("timeline") or {})
        self.quick_active = {k: v for k, v in self.quick_active.items()
                             if v.get("btn") or any(b["id"] == k for b in self.quick)}
        self._quick_recentre()
        self.mode = state.get("mode", self.mode)
        # Limits and orientation come back with the patch, so an undo
        # restores a fixture's rigging as well as its position.
        extra = state.get("patch_extra") or {}
        for head in self.patch:
            got = extra.get(head["head_no"]) or {}
            for key in ("limits", "orient", "mount", "rot", "stance", "hang", "align", "align_marks", "match", "stay", "fire_max"):
                if key in got:
                    head[key] = got[key]
                else:
                    head.pop(key, None)

    def _play_on(self, lists: list[dict]) -> list[dict]:
        """Undo takes back edits, never what is playing: the cue lists as they
        were, each on the cue it is on NOW (a GO between the edit and its undo
        used to be taken back too - the lights jumped to the cue before)."""
        now = {pb["n"]: pb for pb in self.playbacks}
        for pb in lists:
            cur = now.get(pb["n"])
            if cur is None or not cur.get("stack") or not pb.get("stack"):
                continue                           # (the edit made or emptied this list: as it was)
            pb["level"], pb["xfade"] = cur.get("level", 100), cur.get("xfade")
            if isinstance(pb.get("follow"), dict):
                pb["follow"]["at"] = (cur.get("follow") or {}).get("at")
            same = cur.get("index", -1) == pb.get("index", -1) and bool(cur.get("active")) == bool(pb.get("active"))
            if same:
                continue
            if cur.get("active"):
                i = cur.get("index", -1)
                num = cur["stack"][i]["n"] if 0 <= i < len(cur["stack"]) else None
                at = next((k for k, c in enumerate(pb["stack"]) if c.get("n") == num), None)
                if at is None:
                    continue                       # (the edit made the cue it is on)
                pb["index"] = at
                for k in ("active", "fade", "target", "target_mib", "order", "at"):
                    if k in cur:
                        pb[k] = cur[k]
            else:
                pb["active"], pb["index"], pb["fade"] = False, cur.get("index", -1), None
        return lists

    def _push_undo(self, label: str) -> bool:
        """Record the state as it was BEFORE an edit, for undo.

        When a run of the same continuous action is still going (a fader
        drag at 22 Hz), the top entry's TIMESTAMP is refreshed and
        nothing else - its STATE stays as it was before the run started.

        Replacing the state as well is the obvious thing to write and it
        is wrong: it makes the run undo to the second-to-last value
        instead of to where the operator started dragging.  A drag from 0
        to 100 then undoing would leave the fader at 90.  Keeping the
        oldest state is what makes one undo feel like one undo.
        """
        # one drag of a finger or the mouse is one undo however long it rests
        # on the way: the screens say which drag an action belongs to
        stroke = getattr(self.__dict__.get("_stroke"), "id", "")
        now = self._clock()
        top = self._undo[-1] if self._undo else None
        if (label in UNDO_COALESCE and top
                and top["action"] == label
                and ((now - top["at"]) <= UNDO_COALESCE_S or (stroke and top.get("stroke") == stroke))):
            top["at"] = now
            self._undo_label = label
            return False
        turn = (self.__dict__.get("_careful") or {}).get(threading.get_ident())
        self._undo.append({"action": label, "state": self._undo_state(),
                           "at": now, **({"stroke": stroke} if stroke else {}), **({"ai": turn.id} if turn is not None else {})})
        if len(self._undo) > UNDO_LIMIT:
            del self._undo[0]
        self._redo.clear()
        self._undo_label = label
        self._redo_label = ""
        return True

    def _undo_public(self) -> dict:
        """What undo and redo would do, for the UI.

        The labels are the point.  A button that might be a no-op is worse
        than no button, because the operator learns to press it and then
        stops trusting the console - which is why grandMA's Oops overlay
        lists the last actions rather than offering a bare back arrow.
        """
        now = self._clock()
        return {
            "can_undo": bool(self._undo),
            "can_redo": bool(self._redo),
            "undo": self._undo_label,
            "redo": self._redo_label,
            "depth": len(self._undo),
            # the last steps in words, newest first (the Undo button's list)
            "steps": [{"label": undo_words(e.get("label") or e["action"])
                       + (f" · {e['lights']} light{'' if e['lights'] == 1 else 's'}" if e.get("lights") else ""),
                       "ago": max(0, round(now - float(e.get("at") or now)))}
                      for e in reversed(self._undo[-12:])],
        }

    def _a_undo(self, **_):
        if not self._undo:
            return {"undone": False, "label": "",
                    "summary": "nothing to undo"}
        entry = self._undo.pop()
        if entry.get("example"):
            # an AI request undone: the AI learns "not like that"
            try:
                from app.ai import aiexamples
                aiexamples.undone(entry["example"])
            except Exception:  # noqa: BLE001 - learning never stops an undo
                pass
        if entry.get("ai"):
            from app.ai import aichats
            aichats.settle(entry["ai"], "undone")
        self._redo.append({"action": entry["action"],
                           "label": entry.get("label") or entry["action"],
                           "state": self._undo_state(), "at": self._clock(), **({"ai": entry["ai"]} if entry.get("ai") else {})})
        self._restore_state(entry["state"])
        if entry.get("play"):              # (what an AI request played: the master, a blackout...)
            from app.ai import aipreview
            aipreview.play_back(self, *entry["play"])
        self._undo_label = (self._undo[-1].get("label")
                            or self._undo[-1]["action"]
                            if self._undo else "")
        self._redo_label = entry.get("label") or entry["action"]
        return {"undone": True, "label": entry.get("label") or entry["action"],
                "can_redo": True, "can_undo": bool(self._undo),
                "summary": "Undone: " + undo_words(entry.get("label") or entry["action"])}

    def _a_redo(self, **_):
        if not self._redo:
            return {"redone": False, "label": "",
                    "summary": "nothing to redo"}
        entry = self._redo.pop()
        self._undo.append({"action": entry["action"],
                           "label": entry.get("label") or entry["action"],
                           "state": self._undo_state(), "at": self._clock(), **({"ai": entry["ai"]} if entry.get("ai") else {})})
        if entry.get("ai"):
            from app.ai import aichats
            aichats.settle(entry["ai"], "kept")
        self._restore_state(entry["state"])
        self._redo_label = (self._redo[-1].get("label")
                            or self._redo[-1]["action"] if self._redo else "")
        self._undo_label = entry.get("label") or entry["action"]
        return {"redone": True, "label": entry.get("label") or entry["action"],
                "can_undo": True, "can_redo": bool(self._redo),
                "summary": "Done again: " + undo_words(entry.get("label") or entry["action"])}
