"""What would bite during the show: the rig, the output and the show itself.

Each finding says what is wrong and what it does to the show, in the words of
someone running lights, and how to put it right: `act`, an engine action that
does it in one press, or `do`, the place the screen opens for it (FIXES in
web/app/shell/showcheck.js).  Pure reads of the engine; nothing here changes the
show.

Levels: `bad` (it will not work), `warn` (it will surprise you), `info`
(worth knowing).
"""
from __future__ import annotations

import time

from app import config
from app.lights import fixture_kind


def item(level: str, title: str, detail: str = "", heads=None, act: dict | None = None, do: str = "", step: str = "") -> dict:
    """`text` is the whole of it in one go (the AI reads that); `step`: the
    row of the Checklist that says the same, so that page says it once."""
    out: dict = {"level": level, "title": title, "detail": detail, "text": f"{title} {detail}".strip()}
    for k, v in (("heads", sorted(heads) if heads else None), ("act", act), ("do", do), ("step", step)):
        if v:
            out[k] = v
    return out


def _n(count: int, one: str, many: str = "") -> str:
    return f"{count} {one if count == 1 else many or one + 's'}"


def examine(eng) -> list[dict]:
    """Findings for the current rig, show and output, in the order to do them."""
    with eng.lock:
        return _lights(eng) + _show(eng) + _room(eng) + _output(eng) if eng.patch else [
            item("bad", "No lights yet.", "Add the lights first: the desk has nothing to play.", do="add", step="add"), *_output(eng)]


def _nums(rows) -> list[int]:
    return [h["head_no"] for h in rows]


# ------------------------------------------------------------------ the lights
def _lights(eng) -> list[dict]:
    patch = eng.patch
    out: list[dict] = []
    clashes = eng._patch_clashes()
    if clashes:
        both = {n for c in clashes for n in (c["a"], c["b"])}
        # (moving the second of each pair to a free address settles it; one pair: in one press)
        first = clashes[0]
        out.append(item("bad", f"{_n(len(both), 'light')} share DMX addresses: a clash.",
                        "They listen to the same channels, so they fight each other. "
                        + (f"Move light {first['b']} to a free address, then set the real light to it too."
                           if len(clashes) == 1 else "Give each its own address."), both,
                        act={"action": "patch_move_free", "params": {"head": first["b"]}, "label": f"Move light {first['b']}"}
                        if len(clashes) == 1 else None, do="dmx_map", step="addresses"))
    guessed = [h for h in patch if h.get("unverified")]
    if guessed:
        out.append(item("warn", f"The channels of {_n(len(guessed), 'light')} are a guess.",
                        "Their real channel list wasn't found, so they may do the wrong thing. "
                        "Pick the real light from the library, or test one.", _nums(guessed), do="change_type"))
    guess = {h["head_no"] for h in guessed}
    raw = [h for h in patch if (not h.get("mapped", True) or "raw" in (h.get("map") or [])) and h["head_no"] not in guess]
    if raw:
        out.append(item("info", f"{_n(len(raw), 'light')} {'has' if len(raw) == 1 else 'have'} channels the desk doesn't know.",
                        "Often only a reset or a spare one. Nothing moves them until they have a name.", _nums(raw), do="profile"))
    always = [h for h in patch if eng._lamp_only(h)]
    if always:
        out.append(item("warn", f"Blackout can't darken {_n(len(always), 'light')}.",
                        "In the mode they are in they have no dimmer and no shutter. Pick another mode, "
                        "and set the real light to the same one.", _nums(always), do="change_type"))
    unsure = [h for h in patch if (q := eng.zero_question(h)) is not None and q["dark"] is None]
    if unsure:
        out.append(item("warn", f"{_n(len(unsure), 'light')} might stay lit when {'it' if len(unsure) == 1 else 'they'} should be dark.",
                        "They switch on and off with their colour channel, and their file "
                        "doesn't say if 0 is dark. Testing one answers it for all of that model.", _nums(unsure), do="light_test"))
    shut = [h for h in patch if (g := eng._gate_info(h)) and not g["known"] and not g["tested"]]
    if shut:
        out.append(item("warn", f"{_n(len(shut), 'light')} might stay dark at full.",
                        "The desk doesn't know which value opens their shutter. Testing one finds it for all of that model.", _nums(shut), do="light_test"))
    movers = [h for h in patch if "pan" in h["map"] or "tilt" in h["map"]]
    if movers and not eng.floor_safe:
        out.append(item("warn", "Moving effects can leave the dance floor.",
                        f"The setting that keeps {_n(len(movers), 'moving light')} on it is off, so beams can swing into the bar or the walls.",
                        act={"action": "floor_safe", "params": {"movement": True}, "label": "Turn it on"}, do="floor_safe"))
    used = sorted({h["universe"] for h in patch})
    gaps = [u for u in range(1, used[-1]) if u not in used]
    if gaps:
        out.append(item("info", f"Universe{'s' if len(gaps) > 1 else ''} {', '.join(map(str, gaps[:6]))} {'are' if len(gaps) > 1 else 'is'} unused.",
                        "That is fine when your nodes are set up that way. If not, the desk can give every light "
                        "a new address from 1.001 on; the real lights then need the same ones.",
                        act={"action": "auto_patch", "params": {}, "label": "Address them all…",
                             "ask": "Give every light a new address, from 1.001 with no gaps? Each real light then has to be set to its new one. Undo takes it back."}))
    if len(patch) >= 6 and not eng.groups:
        out.append(item("info", "There are no groups yet.",
                        "A group is one press to pick the lights you use together, and each gets its own fader.", do="groups"))
    return out


# -------------------------------------------------------------------- the show
def _show(eng) -> list[dict]:
    out: list[dict] = []
    gone = eng._stale_heads(eng.patch, eng.playbacks)
    if gone:
        lists = [pb for pb in eng.playbacks if eng._stale_heads(eng.patch, [pb])]
        out.append(item("bad", f"Cues use {_n(len(gone), 'light')} no longer in the show.",
                        f"Light{'s' if len(gone) > 1 else ''} {', '.join(map(str, gone[:12]))}, in "
                        + ", ".join(pb.get("name") or f"cue list {pb['n']}" for pb in lists[:4])
                        + ". That part of those cues does nothing: add the light again under its old number, or record the cues again.",
                        do="cue_list"))
        out[-1]["playback"] = lists[0]["n"] if lists else 1
    plays = any(b.get("kind") not in ("label", "page", "folder") for b in eng.quick) \
        or any(t.get("clips") for t in (eng.timeline or {}).get("tracks") or [])
    if not any(pb["stack"] for pb in eng.playbacks) and not plays:
        # (a show played from buttons or the timeline needs no cues)
        out.append(item("warn", "There is nothing to play yet.", "Make a look and record it as a cue, or put it on a button.",
                        do="record", step="play"))
    if not eng.show_file:
        out.append(item("warn", "The show has never been saved.", "Give it a name; from then on it saves itself.", do="save", step="save"))
    return out


# -------------------------------------------------------------------- the room
def _room(eng) -> list[dict]:
    out: list[dict] = []
    hung, standing = eng._floating()
    if hung or standing:
        rows = hung + standing
        out.append(item("warn", f"{_n(len(rows), 'light')} {'hangs' if len(rows) == 1 else 'hang'} in mid air." if hung
                        else f"{_n(len(rows), 'thing')} for the floor {'is' if len(rows) == 1 else 'are'} up in the air, with nothing under {'it' if len(rows) == 1 else 'them'}.",
                        "No truss, pipe or ceiling holds them, so the 3D and the plot show them floating. "
                        + "The desk can put " + " and ".join(
                            (["a truss along each row"] if hung else []) + (["a stand under each floor light"] if standing else []))
                        + ", at the height they are.", _nums(rows),
                        act={"action": "fix_floating", "params": {}, "label": "Put it there"}))
    spots: dict[tuple, list[dict]] = {}
    for h in eng.patch:
        spots.setdefault(tuple(round(float(h.get(k) or 0), 1) for k in "xyz"), []).append(h)
    piled = [p for p in spots.values() if len(p) > 1]
    if piled:
        rigs = {(h.get("mount") or {}).get("rig") for h in piled[0]}
        rig = rigs.pop() if len(piled) == 1 and len(rigs) == 1 else None
        out.append(item("warn", f"{_n(sum(map(len, piled)), 'light')} are in the same spot.",
                        "In the 3D they sit inside each other. " + ("The desk can spread them along the truss they are on."
                                                                    if rig else "Drag them to where they hang."), [n for p in piled for n in _nums(p)],
                        act={"action": "attach_heads", "params": {"heads": _nums(piled[0]), "rig": rig}, "label": "Spread them out"}
                        if rig else None, do="room"))
    width = float((eng.venue or {}).get("width_m") or 0)
    outside = [h for h in eng.patch if width and abs(float(h.get("x") or 0)) > width / 2 + 2]
    if outside:
        out.append(item("warn", f"{_n(len(outside), 'light')} {'hangs' if len(outside) == 1 else 'hang'} outside the room.",
                        "More than 2 m past its walls: move them in, or make the room wider.", _nums(outside), do="room"))
    return out


# ------------------------------------------------------------------ the output
def _output(eng) -> list[dict]:
    from app.engine.base import READY_ERROR_WINDOW_S
    from app.engine.support import LASER_ROLES
    out: list[dict] = []
    transport, host, _port = eng._dmx_resolved()
    node = eng.__dict__.get("vnode")
    if transport == "artnet" and host in ("127.0.0.1", "localhost", config.LOCAL_IP) and not (node and node.running):
        out.append(item("bad", "Nothing the desk sends can reach the lights.",
                        "The output is set to this same computer. Choose the network your lights are on, or your node.", do="output"))
    elif transport == "artnet" and host == "255.255.255.255":
        out.append(item("warn", "The lights may not hear the desk.",
                        "It calls out to every network at once, and many switches and Wi-Fi boxes drop that. "
                        "Choose the network your lights are on, or your node.", do="output"))
    # the error count is for the whole run: one hiccup an hour ago is
    # history, only a recent failure means the output is broken now
    err_at = eng.output.get("last_error_at")
    if eng.output.get("errors") and err_at is not None and time.monotonic() - err_at < READY_ERROR_WINDOW_S:
        out.append(item("bad", "Sending to the lights fails right now (DMX send error).",
                        f"{eng.output.get('last_error') or ''}".strip(), do="output"))
    if eng.dry_run or not eng.live:
        out.append(item("info", "The desk is blind: nothing reaches the lights yet.",
                        "Go live when the rig is connected.", do="go_live", step="output"))
    if eng.patch and {fixture_kind.describe(h)["type"] for h in eng.patch} <= {"atmos"}:
        out.append(item("warn", "There are only haze machines.", "Add the lights too.", do="add"))
    lasers = [h for h in eng.patch if any(r in LASER_ROLES for r in h["map"])]
    if lasers:
        out.append(item("info", f"{_n(len(lasers), 'laser')} only {'comes' if len(lasers) == 1 else 'come'} on while armed.",
                        f"Kill FX stops {'it' if len(lasers) == 1 else 'them'}, and every other effect, at once.", _nums(lasers)))
    return out
