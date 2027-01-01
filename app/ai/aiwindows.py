"""The windows and pages the AI may open for the operator (open_window).

The keys are the same in the search box (web/app/shell/cmdbar.js: `w: "..."`), which
is what opens them; a test holds the two lists together.  Opening a window
changes nothing by itself.  What sends to the lights, saves or clears is not
here: that is prepared for the operator's tap instead (app/ai/aitools.py).
"""
from __future__ import annotations

import re

WINDOWS: dict[str, str] = {
    # pages
    "page_checklist": "Checklist", "page_lights": "Lights", "page_room": "Room", "page_connect": "Connect",
    "page_program": "Program", "page_cues": "Cues", "page_buttons": "Buttons", "page_timeline": "Timeline", "page_play": "Play",
    # lights
    "add_lights": "Add lights", "build_light": "Build a fixture yourself", "library": "Fixture library", "dmx_map": "DMX map",
    "find_nodes": "Find nodes", "rdm": "Ask the lights", "test_light": "Test a light", "match_colours": "Match colours across brands",
    "import_plot": "Import a plot (MVR)", "import_patch": "Import a patch (CSV)", "import_qlc": "Open a QLC+ show",
    # the room
    "arrange": "Arrange the room", "room_templates": "Make the room", "draw_room": "Make the room: draw it", "where_dj": "Where the DJ is",
    "zones": "Zones",
    "keep_out": "Keep beams off a place", "truss": "Add truss", "rig_report": "Rigging report", "match_room": "Match the real room",
    # the show
    "record_cue": "Record cue", "starter_looks": "Starter looks", "photo_colours": "Colours from a photo", "songs": "Songs",
    "check_show": "Check the show", "rider": "Tonight's rider", "group_faders": "Group faders", "recap": "The night's recap",
    "sound": "Sound: listen to the room", "practise": "Practise with a recorded set", "autopilot": "Autopilot", "clock": "Run by the clock", "hand_over": "Hand over to a guest",
    # connecting and settings
    "output": "Output", "decks": "Tempo and DJ decks", "requests": "Requests from the DJ", "midi": "MIDI controllers", "midi_monitor": "MIDI monitor", "osc": "Stream Deck and OSC",
    "phone": "Phones and other computers", "video": "Video (NDI)", "hue": "Philips Hue", "timecode": "Timecode", "standby": "Spare desk",
    "look": "Look", "screen": "Screen & 3D", "safety": "Safety", "backup": "Show backups", "ai": "AI settings", "help": "Help",
}


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", str(text or "").lower())) - {"the", "a", "window", "page", "open", "settings", "to", "of"}


def find(name) -> str | None:
    """The key for a window however the AI names it."""
    n = str(name or "").strip().lower()
    key = n.replace(" ", "_").replace("-", "_").strip("_")
    if key in WINDOWS:
        return key
    if "page_" + key in WINDOWS:
        return "page_" + key
    want = _words(n)
    if not want:
        return None
    best = max(WINDOWS, key=lambda k: len(want & _words(WINDOWS[k] + " " + k.replace("_", " "))) / len(want | _words(WINDOWS[k])))
    return best if want <= _words(WINDOWS[best] + " " + best.replace("_", " ")) else None
