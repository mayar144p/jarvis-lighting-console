"""Read a DJ's or an artist's rider for what it asks of the lights.

A rider is pages of hospitality, backline and travel with a few lines that
matter to the lighting operator: no strobes, no haze, keep the booth dark,
warm colours, it's being filmed.  Those lines get missed at 23:00.  This
finds them (plain rules, no AI, so it works offline and says exactly why it
matched) and says what each means at this desk - with the setting that does
it where there is one (the strobe limit, disarming the effects) and a plain
note where it's down to the operator.

Tonight's rider is also told to the AI operator, so it follows it too.
"""
from __future__ import annotations

import re

# (topic, pattern, what it means here, the fix: (action, params, button) or None)
# Order matters: a "no X" rule comes before the "X is fine" one for the same X.
_RULES = [
    ("strobe", r"\b(no|without|avoid|don'?t use|do not use|never)\b[^.\n]{0,30}\bstrob\w*|\bstrob\w*[^.\n]{0,20}\b(not allowed|forbidden|prohibited)\b|photosensitiv|epilep",
     "No strobes (or keep them slow): the strobe safety limit holds every strobe to 3 flashes a second.",
     ("strobe_limit", {"safe": True}, "Turn on strobe safety")),
    ("strobe", r"\bstrob\w*[^.\n]{0,25}\b(ok|fine|welcome|allowed|on the drops?|please)\b|\b(love|want|lots of)\b[^.\n]{0,15}\bstrob",
     "Strobes are welcome.", None),
    ("haze", r"\b(no|without|avoid|don'?t use|do not use|never)\b[^.\n]{0,30}\b(haze|hazer|fog|smoke|cryo)\w*|\b(haze|fog|smoke)\w*[^.\n]{0,20}\b(not allowed|forbidden|prohibited)\b",
     "No haze or fog: leave the haze and fog machines off tonight (and tell the venue if they run their own).", None),
    ("haze", r"\b(haze|hazer)\b[^.\n]{0,30}\b(required|needed|must|please|light|thin)\b|\b(need|want|requires?)\b[^.\n]{0,15}\bhaze",
     "Haze is wanted: check the hazer has fluid and run it from doors.", None),
    ("laser", r"\b(no|without|avoid|don'?t use|do not use|never)\b[^.\n]{0,30}\blaser\w*|\blaser\w*[^.\n]{0,20}\b(not allowed|forbidden|prohibited)\b",
     "No lasers: disarm the special effects so no laser can fire.",
     ("fx_arm", {"state": False}, "Disarm the effects")),
    ("sfx", r"\b(no|without|avoid|don'?t use|do not use|never)\b[^.\n]{0,30}\b(co2|confetti|pyro\w*|sparks?|sparkulars?|flames?|streamers?)\b",
     "No CO2, confetti, sparks or flames: disarm the special effects.",
     ("fx_arm", {"state": False}, "Disarm the effects")),
    ("booth", r"\b(no|don'?t|do not|never|avoid|without)\b[^.\n]{0,40}\b(light|lights|lighting|beams?|spots?|shine|point)\w*[^.\n]{0,30}\b(dj|booth|decks?|artist|face|eyes)\b|\b(booth|dj|decks?)\b[^.\n]{0,25}\b(dark|dim|unlit)\b|\bnot? (in|into) (the|my|his|her|their) (eyes|face)\b",
     "Keep light off the DJ and the booth: aim nothing there (in the 3D, a light pointed at the booth -> Not here keeps every beam off it).", None),
    ("booth", r"\b(light|lights|lit|spot)\w*\b[^.\n]{0,25}\b(on|onto) (the )?(dj|artist|booth)\b|\b(dj|artist)\b[^.\n]{0,20}\b(visible|lit|in light)\b",
     "The DJ wants to be seen: keep a soft key light on the booth (not a strobe, not in the eyes).", None),
    ("colour", r"\b(no|avoid|never|without)\b[^.\n]{0,15}\b(red|green|blue|purple|pink|magenta|cyan|yellow|orange|uv|white)\b[^.\n]{0,15}\b(light|lights|lighting|colou?rs?|wash)?",
     "A colour to avoid: leave it out of the looks tonight.", None),
    ("colour", r"\b(only|mostly|prefer\w*|keep it)\b[^.\n]{0,20}\b(warm|cold|cool|white|monochrome|red|blue|amber)\b|\b(warm|cold|cool) (colou?rs?|tones|white)\b",
     "A colour palette is asked for: keep the looks to it.", None),
    ("dark", r"\b(dark|moody|minimal\w*|low light|not too bright|subtle)\b[^.\n]{0,20}\b(room|lighting|lights|show|vibe|atmosphere|set)\b",
     "Dark and moody: keep the master down and the movement slow.", None),
    ("blackout", r"\bblack ?out\b[^.\n]{0,40}\b(start|intro|beginning|first|walk ?on|end|last)\b|\b(start|begin|intro)\w*[^.\n]{0,30}\bin (the )?dark\b",
     "A blackout is wanted at a set moment (the start or the end): have the BLACKOUT ready.", None),
    ("camera", r"\b(film\w*|camera\w*|video\w*|stream\w*|recording|recorded|broadcast|photograph\w*)\b",
     "It's being filmed: keep strobes and fast flicker down (cameras show it as banding), and give faces some even light.", None),
    ("visuals", r"\b(led ?wall|screen|projector|projection|visuals?|vj|resolume)\b",
     "There are visuals: keep light off the screen (Not here on it) so they stay readable.", None),
    ("sync", r"\b(sync\w*|in time|on the beat|bpm|timecode|link)\b",
     "The lights should follow the music: set the tempo to follow the CDJs, Ableton Link or the room's sound.", None),
]
_COMPILED = [(t, re.compile(p, re.I), say, fix) for t, p, say, fix in _RULES]
# a line has to talk about the show to count (not the hotel's lights)
_ABOUT = re.compile(r"light|strob|haze|fog|smoke|laser|co2|confetti|pyro|spark|flame|booth|dj|colou?r|dark|black ?out|"
                    r"film|camera|video|stream|record|led|screen|visual|vj|sync|bpm|beat|photosens|epilep|show|stage", re.I)
MAX_TEXT = 60_000


def read(text: str) -> list[dict]:
    """The rider's text -> what it asks of the lights, one finding per topic
    (the first line that settles it), in the rules' order."""
    raw = str(text or "")[:MAX_TEXT]
    lines = [ln.strip(" \t-*•·>") for ln in re.split(r"[\r\n]+|(?<=[.!?;])\s+", raw)]
    lines = [ln for ln in lines if 3 <= len(ln) <= 400 and _ABOUT.search(ln)]
    found, seen = [], set()
    for topic, rx, say, fix in _COMPILED:
        if topic in seen:
            continue
        for ln in lines:
            if topic == "dark" and re.search(r"\b(booth|dj|decks?)\b", ln, re.I):
                continue                       # "keep the booth dark" is about the booth, not the room
            if rx.search(ln):
                seen.add(topic)
                item = {"topic": topic, "line": ln[:200], "say": say}
                if fix:
                    item["fix"] = {"action": fix[0], "params": dict(fix[1]), "label": fix[2]}
                found.append(item)
                break
    return found


def brief(found: list[dict]) -> str:
    """Tonight's rider, for the AI operator's brief."""
    return " ".join(f'{f["say"].split(":")[0].rstrip(".")} ("{f["line"][:80]}").' for f in found)[:600]


class RiderMixin:
    """rider: read tonight's rider; kept for tonight (not in the show)."""

    def _a_rider(self, text=None, clear=False, **_):
        if clear:
            self.__dict__["rider"] = None
            return {"rider": None, "summary": "tonight's rider cleared"}
        if text is None:
            return {"rider": self.__dict__.get("rider")}
        if not str(text).strip():
            raise ValueError("paste the rider's text first")
        found = read(text)
        self.__dict__["rider"] = {"found": found, "brief": brief(found)} if found else None
        return {"rider": self.__dict__["rider"], "found": found,
                "summary": (f"{len(found)} thing(s) in the rider for the lights" if found
                            else "nothing in this rider is about the lights")}
