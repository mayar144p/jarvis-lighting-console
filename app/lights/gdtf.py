"""Reads a GDTF file (https://gdtf-share.com): the modes of a light, each channel's
role, its ranges, wheels, gobos, strobe and what opens its shutter.

GDTF files are ZIP archives containing one XML document.  Relevant nodes:

  <GDTF><Manufacturer/><Name/><DMXModes>
    <DMXMode Name="Mode1"> <DMXChannels>
      <DMXChannel Offset="3">                <- relative DMX address(es)
        <LogicalChannel Attribute="ColorAdd_R"> ...
"""
from __future__ import annotations

import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from app.engine.support import channel_role


# Friendly names for the GDTF attribute vocabulary.
ATTRIBUTE_LABELS = {
    "ColorAdd_R": "Red", "ColorAdd_G": "Green", "ColorAdd_B": "Blue",
    "ColorAdd_W": "White", "ColorAdd_Amber": "Amber", "ColorAdd_UV": "UV",
    "ColorMix_C": "Cyan", "ColorMix_M": "Magenta", "ColorMix_Y": "Yellow",
    "ColorMix_CMY": "CMY", "ColorMix_RGB": "RGB",
    "Dimmer": "Dimmer", "Pan": "Pan", "Tilt": "Tilt", "Shutter": "Shutter",
    "Iris": "Iris", "Focus": "Focus", "Zoom": "Zoom", "Frost": "Frost",
    "Gobo1": "Gobo 1", "Gobo2": "Gobo 2", "Gobo3": "Gobo 3", "Gobo4": "Gobo 4",
    "Rotate1": "Gobo Rotate", "WheelColor": "Colour Wheel",
    "Intensity": "Intensity", "AnimationRotate": "Animation Rotate",
}


def _local(tag: str) -> str:
    """Strip an optional XML namespace."""
    return tag.rsplit("}", 1)[-1]


def _children(node: ET.Element, name: str) -> list[ET.Element]:
    return [c for c in node if _local(c.tag) == name]


def _child(node: ET.Element, name: str) -> ET.Element | None:
    found = _children(node, name)
    return found[0] if found else None


def _label(attribute: str | None) -> str:
    if not attribute:
        return "?"
    return ATTRIBUTE_LABELS.get(attribute, attribute.replace("_", " ").strip())


def _description_entry(zf: zipfile.ZipFile) -> str | None:
    """Find the GDTF document inside the archive.

    The spec puts it at the archive root as `description.xml`, and every
    real file follows that.  Older Haze tooling and several tools in
    the wild name the entry `something.gdtf` or plain `GDTF` instead, so
    those are tried too - but they are tried AFTER the spec location, and
    the deciding test is whether the bytes actually contain a <GDTF
    root, so a mis-named .xml (there are several in real archives) is
    skipped rather than parsed as a fixture.

    This ordering is the whole reason the first live import failed: the
    old check only matched a name ending in "GDTF", which no
    spec-compliant file uses, and the synthetic fixture in the self-test
    was written with the name that check wanted.
    """
    names = zf.namelist()
    preferred: list[str] = []
    fallback: list[str] = []
    for name in names:
        low = name.lower()
        if low == "description.xml":
            preferred.append(name)
        elif low.endswith((".gdtf", ".xml")) or low in ("gdtf", "description"):
            fallback.append(name)
    for name in preferred + fallback:
        try:
            head = zf.read(name)[:16384]
        except (KeyError, OSError, RuntimeError, zipfile.BadZipFile):
            continue
        if b"<GDTF" in head:
            return name
    return None


def _num_pair(low, high):
    """Two GDTF range numbers as floats, or (None, None).

    GDTF writes ranges as "0/2" for a 16-bit pair and as plain decimals
    for a physical range, and often gives only ONE end of a physical range
    (a colour channel is `PhysicalFrom 0, PhysicalTo 1` but a shutter may
    carry just `Default`).  A half-read range would be worse than none, so
    anything unparseable yields None for BOTH ends.
    """
    def one(value):
        if value is None:
            return None
        text = str(value).strip().split("/")[0]
        try:
            return float(text)
        except ValueError:
            return None

    lo = one(low)
    if lo is None:
        return (None, None)
    return (lo, one(high))


def _dmx_byte(text) -> int | None:
    """A GDTF DMX value ("4/1", "1024/2") as the coarse byte, or None."""
    if text is None or str(text).strip().lower() in ("", "none"):
        return None
    head, _, res = str(text).strip().partition("/")
    try:
        value = int(float(head))
        width = int(res) if res else 1
    except ValueError:
        return None
    if width > 1:
        value >>= 8 * (width - 1)
    return max(0, min(255, value))


_OPEN_WORDS = ("open", "on", "light")


def _gdtf_caps(logical) -> list[list] | None:
    """[[from, to, name]] for every ChannelSet (or function without
    sets) - what each range of the channel does, by the maker's words."""
    if logical is None:
        return None
    starts: list[tuple[int, str]] = []
    for func in _children(logical, "ChannelFunction"):
        f_from = _dmx_byte(func.get("DMXFrom"))
        sets = _children(func, "ChannelSet")
        if not sets and f_from is not None:
            starts.append((f_from, (func.get("Name") or func.get("Attribute") or "")[:48]))
        for cset in sets:
            s_from = _dmx_byte(cset.get("DMXFrom"))
            if s_from is None:
                s_from = f_from
            if s_from is not None:
                starts.append((s_from, (cset.get("Name") or func.get("Name") or "")[:48]))
    if not starts:
        return None
    starts.sort(key=lambda t: t[0])
    out = []
    for i, (lo, name) in enumerate(starts):
        hi = (starts[i + 1][0] - 1) if i + 1 < len(starts) else 255
        if hi >= lo:
            out.append([lo, hi, name])
    return out


def _gdtf_strobe_ranges(logical) -> list[list[int]] | None:
    """The DMX ranges where a shutter channel strobes (not open/closed),
    so the visualiser flickers only when the light really does."""
    if logical is None:
        return None
    marks, hits = [], []
    for func in _children(logical, "ChannelFunction"):
        start = _dmx_byte(func.get("DMXFrom"))
        if start is None:
            continue
        marks.append(start)
        words = f"{func.get('Attribute') or ''} {func.get('Name') or ''}".lower()
        if ("strobe" in words or "pulse" in words or "random" in words) \
                and "open" not in words and "closed" not in words:
            hits.append(start)
    if not hits:
        return None
    marks = sorted(set(marks))
    out = []
    for start in hits:
        later = [m for m in marks if m > start]
        out.append([start, (later[0] - 1) if later else 255])
    return out


def _gdtf_strobe_hz(logical) -> list | None:
    """Beside _gdtf_strobe_ranges, range for range: [Hz from, Hz to, plain
    strobe?, fast first?] - GDTF gives a strobe's Hz as its physical range."""
    if logical is None:
        return None
    from app.lights.fixlib import _NOT_PLAIN_STROBE, _strobe_info
    out = []
    for func in _children(logical, "ChannelFunction"):
        if _dmx_byte(func.get("DMXFrom")) is None:
            continue
        words = f"{func.get('Attribute') or ''} {func.get('Name') or ''}".lower()
        if ("strobe" in words or "pulse" in words or "random" in words) \
                and "open" not in words and "closed" not in words:
            try:
                a, b = float(func.get("PhysicalFrom")), float(func.get("PhysicalTo"))
            except (TypeError, ValueError):
                a = b = None
            if (a, b) == (0.0, 1.0):                # GDTF's default: not said
                a = b = None
            out.append(_strobe_info(a, b, "pulse" not in words and not _NOT_PLAIN_STROBE.search(words)))
    return out or None


def _gdtf_open_value(dmx_ch, logical) -> int | None:
    """Where a shutter lets light through, from the file itself.

    Fixtures disagree: most read 0 as open, but a Chauvet Intimidator
    reads 0-3 as CLOSED.  GDTF says so in two ways: the channel's
    `Highlight` value (full output), or a ChannelFunction / ChannelSet
    named "Open".
    """
    found = _dmx_byte(dmx_ch.get("Highlight"))
    if found is not None:
        return found
    if logical is None:
        return None
    def is_open(name: str) -> bool:
        # "Open", "Shutter open", "Open (no strobe)", "Shutter Open 1"...
        return (name in _OPEN_WORDS or re.search(r"\bopen\b", name) is not None) \
            and not re.search(r"\bclos", name)
    for func in _children(logical, "ChannelFunction"):
        name = (func.get("Name") or "").strip().lower()
        if is_open(name):
            got = _dmx_byte(func.get("DMXFrom"))
            if got is not None:
                return got
        for cset in _children(func, "ChannelSet"):
            name = (cset.get("Name") or "").strip().lower()
            if is_open(name):
                got = _dmx_byte(cset.get("DMXFrom"))
                if got is None:
                    got = _dmx_byte(func.get("DMXFrom"))
                if got is not None:
                    return got
    return None


def _xyY_hex(text) -> str | None:
    """A GDTF slot colour ("x,y,Y" in CIE 1931) as #rrggbb at full
    brightness, or None."""
    try:
        x, y, _Y = (float(v) for v in str(text).split(","))
    except (TypeError, ValueError):
        return None
    if y <= 0:
        return None
    X, Y, Z = x / y, 1.0, (1 - x - y) / y
    rgb = [3.2406 * X - 1.5372 * Y - 0.4986 * Z,
           -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
           0.0557 * X - 0.2040 * Y + 1.0570 * Z]
    rgb = [max(0.0, c) for c in rgb]
    top = max(rgb) or 1.0
    out = []
    for c in rgb:
        c /= top
        c = 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055
        out.append(max(0, min(255, round(c * 255))))
    return "#%02x%02x%02x" % tuple(out)


GOBO_EXTS = (".png", ".svg", ".jpg", ".jpeg")


def _gdtf_media(zf, name: str) -> str:
    """A wheel slot's picture (the maker's own gobo image, in the GDTF's
    wheels/ folder), kept in DATA/gobos under its content hash:
    "gdtf:<hash>.<ext>", or "" when the file has none."""
    if zf is None or not name:
        return ""
    import hashlib

    from app import config
    names = {n.lower(): n for n in zf.namelist()}
    for ext in ("",) + GOBO_EXTS:
        hit = names.get(f"wheels/{name}{ext}".lower())
        if not hit or not hit.lower().endswith(GOBO_EXTS):
            continue
        try:
            data = zf.read(hit)
        except (KeyError, OSError, RuntimeError, zipfile.BadZipFile):
            return ""
        if not data or len(data) > 4_000_000:
            return ""
        out = f"{hashlib.sha1(data).hexdigest()[:20]}{Path(hit).suffix.lower().replace('.jpeg', '.jpg')}"
        folder = config.DATA / "gobos"
        try:
            folder.mkdir(parents=True, exist_ok=True)
            if not (folder / out).is_file():
                (folder / out).write_bytes(data)
        except OSError:
            return ""
        return "gdtf:" + out
    return ""


def _gdtf_wheels(fixture_type, zf=None) -> dict[str, list[dict]]:
    """{wheel name: [{name, hex, img}] by slot index (1-based)}; img: the
    slot's own picture from the GDTF (a gobo), "" when it has none."""
    wheels: dict[str, list[dict]] = {}
    node = _child(fixture_type, "Wheels")
    if node is None:
        return wheels
    for wheel in _children(node, "Wheel"):
        slots = []
        for slot in _children(wheel, "Slot"):
            slots.append({"name": (slot.get("Name") or "").strip(),
                          "hex": _xyY_hex(slot.get("Color")),
                          "img": _gdtf_media(zf, (slot.get("MediaFileName") or "").strip())})
        wheels[wheel.get("Name") or ""] = slots
    return wheels


_MAKER_GOBOS: dict[tuple, list[str]] = {}


def gdtf_gobo_pictures(path) -> list[str]:
    """The pictures of a GDTF's gobo wheel, in wheel order (slots with no
    picture - its open hole - left out): the maker's own gobo images, kept
    in DATA/gobos.  [] when it has none.  Used for a light whose library
    file has none, from the maker's GDTF fetched for its 3D body."""
    p = Path(path) if path else None
    if p is None or not p.is_file():
        return []
    key = (str(p), p.stat().st_mtime_ns)
    if key in _MAKER_GOBOS:
        return _MAKER_GOBOS[key]
    out: list[str] = []
    try:
        with zipfile.ZipFile(p) as zf:
            name = _description_entry(zf)
            if name:
                root = ET.fromstring(zf.read(name))
                ft = _child(root, "FixtureType") or root
                wheels = _gdtf_wheels(ft, zf)
                gobo = next((w for n, w in wheels.items() if re.search(r"gobo", n, re.I)
                             and not re.search(r"anim|effect", n, re.I)), None)
                out = [sl["img"] for sl in gobo or [] if sl.get("img")]
    except (OSError, KeyError, ValueError, ET.ParseError, zipfile.BadZipFile):
        out = []
    _MAKER_GOBOS[key] = out
    return out


def _gdtf_slots(logical, wheels: dict) -> list[dict] | None:
    """The slots a wheel channel can land on: [{name, value, from, to,
    hex}], each value in the middle of its own range, so a button lands
    on the colour and not on the split or the spin next to it."""
    if logical is None:
        return None
    marks: list[int] = []
    found: list[tuple[int, dict]] = []
    for func in _children(logical, "ChannelFunction"):
        f_from = _dmx_byte(func.get("DMXFrom"))
        if f_from is not None:
            marks.append(f_from)
        wheel = wheels.get(func.get("Wheel") or "")
        for cset in _children(func, "ChannelSet"):
            start = _dmx_byte(cset.get("DMXFrom"))
            if start is None:
                start = f_from
            if start is None:
                continue
            marks.append(start)
            index = cset.get("WheelSlotIndex")
            if wheel is None or not index or not str(index).strip().isdigit():
                continue
            i = int(index)
            if not 1 <= i <= len(wheel):
                continue
            name = (cset.get("Name") or "").strip() or wheel[i - 1]["name"]
            found.append((start, {"name": name or f"Slot {i}",
                                  "hex": wheel[i - 1]["hex"], "slot": i,
                                  **({"img": wheel[i - 1]["img"]} if wheel[i - 1].get("img") else {})}))
    if not found:
        return None
    marks = sorted(set(marks))
    out, seen = [], set()
    for start, row in sorted(found, key=lambda t: t[0]):
        later = [m for m in marks if m > start]
        end = (later[0] - 1) if later else 255
        key = (row["slot"], row["name"].lower())
        if key in seen:
            continue                        # the same slot again (spin ranges)
        seen.add(key)
        out.append({**row, "from": start, "to": end, "value": (start + end) // 2})
    return out


def parse_gdtf(path: Path) -> list[dict]:
    """Return [{'manufacturer','model','modes':[{name,channel_count,channels}]}]."""
    with zipfile.ZipFile(path) as zf:
        xml_name = _description_entry(zf)
        if xml_name is None:
            names = ", ".join(zf.namelist()[:6]) or "(empty archive)"
            raise ValueError(
                "no GDTF document inside the archive (looked for "
                f"description.xml; entries: {names})")
        root = ET.fromstring(zf.read(xml_name))

    # GDTF 1.0 nests everything under <FixtureType>, and carries the maker
    # and the model as ATTRIBUTES of it - not as child elements, and not
    # on <GDTF>.  Earlier drafts used child elements, and the very first
    # live import landed in the library as model "rev9044" with a single
    # 0-channel mode called "Default", because all three lookups missed.
    # Both layouts are read; the spec one first.
    # NOTE: a leaf Element is falsy in ElementTree, so never use `or` on nodes.
    fixture_type = _child(root, "FixtureType") or root

    def _identity(attr: str, legacy: str) -> str:
        value = (fixture_type.get(attr) or "").strip()
        if value:
            return value
        node = _child(fixture_type, legacy)
        if node is not None and (node.text or "").strip():
            return node.text.strip()
        return ""

    manufacturer = _identity("Manufacturer", "Manufacturer")
    model = (_identity("Name", "Name") or _identity("LongName", "LongName")
             or _identity("ShortName", "ShortName"))
    if not model:
        model = path.stem

    with zipfile.ZipFile(path) as zf:
        wheels = _gdtf_wheels(fixture_type, zf)        # with the gobo pictures
    modes: list[dict] = []
    modes_node = _child(fixture_type, "DMXModes") or _child(root, "DMXModes")
    if modes_node is not None:
        for mode in _children(modes_node, "DMXMode"):
            mode_name = mode.get("Name") or "Default"
            channels_node = _child(mode, "DMXChannels")
            entries: list[tuple[int, int, str]] = []   # (start offset, width, label)
            details: list[dict] = []
            if channels_node is not None:
                for index, dmx_ch in enumerate(_children(channels_node, "DMXChannel"), start=1):
                    offset_attr = (dmx_ch.get("Offset") or "").strip()
                    if offset_attr and offset_attr.lower() != "none":
                        offsets = [int(o) for o in offset_attr.split(",")
                                   if o.strip().lstrip("-").isdigit()]
                        start = min(offsets) if offsets else index
                        width = len(offsets) or 1
                    else:
                        start, width = index, 1  # spec default "None": fall back to order

                    logical = _child(dmx_ch, "LogicalChannel")
                    attribute = (logical.get("Attribute")
                                 if logical is not None else None)
                    label = _label(attribute)
                    func = _child(logical, "ChannelFunction") \
                        if logical is not None else None
                    if func is not None and func.get("OriginalAttribute"):
                        label = func.get("OriginalAttribute")
                    entries.append((start, width, label))

                    # THE RANGE, which is the part that used to be thrown
                    # away.  GDTF allows it in two places and real files
                    # use both: `LogicalChannel/@Min|Max` in the older
                    # drafts, and - in everything the Share actually serves
                    # - `ChannelFunction/@PhysicalFrom|PhysicalTo` paired
                    # with `@DMXFrom`.  Reading only the first found
                    # nothing at all, which is why a profile could say
                    # "Tilt" and offer nothing but an abstract 0-255, and
                    # why the visualiser's 270-degree assumption was never
                    # checked against a real file.  A Chauvet Intimidator
                    # 14ch says tilt is -117..+117, which is 234 of
                    # travel.
                    dmx_from = dmx_to = None
                    phys_from = phys_to = None
                    wheel = None
                    if logical is not None:
                        # `LogicalChannel/@Min|Max` is the PHYSICAL range -
                        # the angle the head actually travels.  Reading it
                        # into the DMX fields instead put a -90..90 TILT
                        # into `dmx_from`, where it is a plausible-looking
                        # number that means nothing.
                        phys_from, phys_to = _num_pair(
                            logical.get("Min"), logical.get("Max"))
                    if func is not None:
                        # `ChannelFunction/@DMXFrom|DMXTo` is the DMX end,
                        # and the `0/2` in `DMXFrom="0/2"` is a 16-bit
                        # PAIR, not a fraction.
                        pair = _num_pair(func.get("DMXFrom"), func.get("DMXTo"))
                        if pair[0] is not None:
                            dmx_from, dmx_to = pair
                        pair = _num_pair(func.get("PhysicalFrom"),
                                         func.get("PhysicalTo"))
                        if pair[0] is not None:
                            phys_from, phys_to = pair
                        wheel = func.get("Wheel") or wheel
                    if phys_from is None and phys_to is None \
                            and logical is not None:
                        phys_from, phys_to = _num_pair(
                            logical.get("PhysicalFrom"),
                            logical.get("PhysicalTo"))
                    details.append({
                        # The ROLE, not the pretty attribute name.  Storing
                        # the name in a field called "role" is a trap: every
                        # consumer then compares "Pan" against "pan", misses,
                        # and silently reports no range on a channel that
                        # has one.
                        "role": channel_role(label),
                        "attribute": attribute or "",
                        "label": label,
                        "bits": 8 * width,
                        "dmx_from": dmx_from, "dmx_to": dmx_to,
                        "phys_from": phys_from, "phys_to": phys_to,
                        "wheel": wheel,
                        "open_from": _gdtf_open_value(dmx_ch, logical),
                        "strobe_ranges": _gdtf_strobe_ranges(logical),
                        "strobe_hz": _gdtf_strobe_hz(logical),
                        "slots": _gdtf_slots(logical, wheels),
                        "name": label,
                        "caps": _gdtf_caps(logical),
                    })

            channel_count = max((s + w - 1 for s, w, _ in entries), default=0)
            slots = [""] * channel_count
            for start, width, label in entries:
                if start - 1 < channel_count:
                    slots[start - 1] = label + (" (16-bit)" if width > 1 else "")
                for k in range(1, width):
                    if start - 1 + k < channel_count:
                        slots[start - 1 + k] = f"{label} fine"
            channels = [s if s else f"ch{i + 1}" for i, s in enumerate(slots)]

            # The detail list is per DMX SLOT, not per DMXChannel: a 16-bit
            # pair is one channel function and two slots, so the fine half
            # inherits the same range and is marked low-res.  Index drift
            # here would attach a fixture's tilt range to its zoom.
            by_slot: list[dict] = [{} for _ in range(channel_count)]
            for (start, width, _lbl), detail in zip(entries, details):
                for k in range(width):
                    slot = start - 1 + k
                    if not 0 <= slot < channel_count:
                        continue
                    row = dict(detail)
                    row["coarse"] = (k == 0)
                    by_slot[slot] = row
            for slot, row in enumerate(by_slot):
                row.setdefault("label", channels[slot])
                row.setdefault("role", channel_role(row.get("label", "")))
                row["n"] = slot + 1

            modes.append({
                "name": mode_name,
                "channel_count": channel_count,
                "channels": channels,
                "detail": by_slot,
            })

    if not modes:  # some files only describe a single implicit mode
        modes = [{"name": "Default", "channel_count": 0, "channels": []}]
    return [{"manufacturer": manufacturer.strip(), "model": model.strip(), "modes": modes}]
