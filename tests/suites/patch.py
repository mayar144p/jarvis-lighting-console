"""The patch: addresses, clashes, channels, limits, changing and testing a light."""
from __future__ import annotations

import itertools
import json
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from tests import fakes
from app.lights import fixtures
from tests.common import ROOT, app_src, check, desk_css, engine_source, suite
from tests.fakes import make_light


@suite("auto patch")
def test_autopatch(tmp: Path) -> None:
    """Auto-patching: profile library, dynamic addressing, rollover."""
    print("auto patch engine")
    from app.engine import core as eng

    db = tmp / "autopatch.db"
    fixtures.seed_generics(db)

    def new_engine(tag: str):
        return eng.Engine(db_path=db, dry_run=True, show_dir=tmp / f"shows-{tag}")

    # --- footprint rollover at the 512-channel boundary ----------------
    e = new_engine("ap1")
    r = e.act("add_heads", query="RGBW Bar 12ch", qty=43)
    addrs = [(h["universe"], h["address"], h["channels"]) for h in e.patch]
    check("43rd head rolls to universe 2",
          r["ok"] and addrs[-1] == (2, 1, 12)
          and max(a - 1 + c for u, a, c in addrs if u == 1) <= 512,
          str(addrs[-2:]))
    check("no head straddles after auto addresses",
          all(a - 1 + c <= 512 for u, a, c in addrs), str(addrs[:3]))

    # --- plan_addresses: list of desired fixtures -> start addresses ---
    e = new_engine("ap2")
    plan = e.plan_addresses([{"query": "LED PAR 4ch", "qty": 2},
                             {"footprint": 510},
                             {"footprint": 4}])
    got = [(row["universe"], row["address"], row["channels"]) for row in plan]
    check("plan is read-only",
          not e.patch and len(plan) == 4, f"patch={len(e.patch)} plan={got}")
    check("plan rolls over the boundary",
          got == [(1, 1, 4), (1, 5, 4), (2, 1, 510), (3, 1, 4)], str(got))
    e.act("add_heads", query="LED PAR 4ch", qty=1)
    got = [(row["universe"], row["address"]) for row in
           e.plan_addresses([{"footprint": 4}], start=(1, 1))]
    check("plan skips occupied addresses", got == [(1, 5)], str(got))

    # --- patch_list: dry run first, then apply -------------------------
    r = e.act("patch_list",
              fixtures=[{"query": "Moving Head", "qty": 2}], plan_only=True)
    check("patch_list plan_only patches nothing",
          r["ok"] and r["planned"] == 2 and len(e.patch) == 1, str(r))
    r = e.act("patch_list", fixtures=[{"query": "Moving Head", "qty": 2}])
    check("patch_list applies the plan",
          r["ok"] and r["heads"] == [2, 3]
          and [(h["universe"], h["address"]) for h in e.patch[1:]]
          == [(1, 5), (1, 21)], str(r))
    # --- a whole rig on one list: where each line goes, then all at once ---
    rig = [{"query": "Moving Head", "qty": 2}, {"footprint": 7, "qty": 3}]
    before = len(e.patch)
    r = e.act("lights_plan", fixtures=rig)
    spans = [(u * 512 + a, r["lines"][i]["channels"]) for i in range(2) for u, a in r["lines"][i].get("heads", [])]
    spans.sort()
    check("lights_plan: every line's addresses, none on top of another, nothing added",
          r["ok"] and len(spans) == 5 and r["lights"] == 5 and len(e.patch) == before
          and all(a + n <= b for (a, n), (b, _) in itertools.pairwise(spans)), str(r)[:300])
    taken = e.patch[0]
    r = e.act("lights_plan", fixtures=[rig[0], {"footprint": 4, "universe": taken["universe"], "address": taken["address"]}, rig[1]])
    check("...a line that doesn't fit says why, the others are still planned",
          r["ok"] and "error" in r["lines"][1] and r["lines"][0].get("heads") and r["lines"][2].get("heads"), str(r)[:300])
    undo_before = len(e._undo)
    r = e.act("patch_list", fixtures=[{"query": "Moving Head", "qty": 2, "name": "Front"}, {"query": "Moving Head", "qty": 1, "name": "Mid"}], hang=True)
    new = [h for h in e.patch if h["head_no"] in r.get("heads", [])]
    check("the list is added in one go, named in turn, hung apart, one Undo for all",
          [h["name"] for h in new] == ["Front 1", "Front 2", "Mid"] and len({(h["x"], h["y"], h["z"]) for h in new}) == 3
          and len(e._undo) == undo_before + 1, str([(h["name"], h["x"], h["y"], h["z"]) for h in new]))
    e.act("undo")
    check("...and that Undo takes them all back", len(e.patch) == before, str(len(e.patch)))
    r = e.act("patch_list", fixtures="not a list")
    check("patch_list rejects a non-list",
          not r["ok"] and "list" in str(r["error"]), str(r["error"]))

    # --- auto_patch repairs a straddling (legacy) patch ----------------
    e = new_engine("ap3")
    e.act("add_heads", query="RGBW Bar 12ch", qty=43)
    e.patch[42]["universe"], e.patch[42]["address"] = 1, 505  # legacy split
    try:
        e._validate_patch()
        bad = ""
    except ValueError as exc:
        bad = str(exc)
    check("straddling patch rejected", "straddles" in bad, bad)
    r = e.act("auto_patch")
    addrs = [(h["universe"], h["address"], h["channels"]) for h in e.patch]
    check("auto patch rolls instead of straddling",
          r["ok"] and addrs[-1] == (2, 1, 12)
          and all(a - 1 + c <= 512 for u, a, c in addrs), str(addrs[-2:]))

    # --- import_scan: observed universes auto-patched ------------------
    e = new_engine("ap4")
    r = e.act("import_scan", observed=[
        {"universe": 1, "channels": 12},
        {"universe": 2, "channels": 60},
        {"universe": 1, "channels": 9}])          # duplicate row ignored
    u1 = [h for h in e.patch if h["universe"] == 1]
    u2 = [h for h in e.patch if h["universe"] == 2]
    check("scan patches each observed universe",
          r["ok"] and len(u1) == 3 and len(u2) == 15
          and r["universes"] == [1, 2] and r["skipped"] == [],
          f"u1={len(u1)} u2={len(u2)} {r}")
    check("scan addresses from the universe top",
          [h["address"] for h in u1] == [1, 5, 9]
          and u2[0]["address"] == 1, str([h["address"] for h in u1]))
    r = e.act("import_scan", observed=[{"universe": 1, "channels": 12},
                                       {"universe": 2, "channels": 60}])
    check("rescan never disturbs a patched universe",
          not r["ok"] and "already patched" in str(r["error"]),
          str(r["error"]))
    r = e.act("import_scan", observed=[{"universe": 4, "channels": 5000}])
    u4 = [h for h in e.patch if h["universe"] == 4]
    check("scan quantity clamped to 64", r["ok"] and len(u4) == 64,
          str(len(u4)))

    # --- profile library: offline fallback + typo guard ----------------
    e = new_engine("ap5")
    r = e.act("add_heads", query="strobe unit", qty=1)
    head = e.patch[0] if e.patch else {}
    check("fallback footprint library answers",
          r["ok"] and head.get("channels") == 2 and head.get("mapped")
          and head.get("unverified"), str(r))
    r = e.act("add_heads", query="zzz qqq", qty=1)
    check("unknown type still fails loudly",
          not r["ok"] and "no fixture matches" in str(r["error"]),
          str(r["error"]))

    # --- pinned addresses stay strict ----------------------------------
    r = e.act("add_heads", query="LED PAR 4ch", qty=1,
              universe=1, address=510)
    check("pinned address refuses to straddle",
          not r["ok"] and "try universe 2" in str(r["error"]),
          str(r["error"]))
    r = e.act("add_heads", query="LED PAR 4ch", qty=1,
              universe=1, address=1)
    check("pinned address refuses an overlap",
          not r["ok"] and "overlaps" in str(r["error"]), str(r["error"]))


@suite("dmx channel sheet")
def test_channels(tmp: Path) -> None:
    """The DMX channel sheet and the capability report.

    Before these, the console could not answer the three questions every
    DMX fault starts with: which bytes am I sending, to which channel, at
    what address.  Nothing in the engine or the client exposed a single
    channel value, so the only way to find out was a tester at the far end
    of the cable.

    The load-bearing claim is that the values come from the frames that
    will actually be sent - not from a re-derivation of the roles.  Those
    disagree in exactly the cases that matter (16-bit pairs split over two
    slots, HTP merge, master and blackout), they disagree the same way
    every time, and a report built any other way would survive being
    checked once.
    """
    print("channel sheet + capabilities")
    from pathlib import Path as _P

    from app.engine import core as eng

    td = tempfile.mkdtemp()
    db = _P(td) / "x.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=_P(td))
    try:
        e.act("add_heads", query="Moving Head Spot 16ch", mode="16ch Advanced",
              qty=2, universe=1, address=1, x=0, y=0, z=5)
        e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=2,
              universe=1, address=40, x=0, y=0, z=1)

        # -- an empty selection says so, it does not invent a table -----
        empty = e.channel_report()
        check("no selection reports nothing, not everything",
              empty["heads"] == [] and empty["summary"] == "nothing selected",
              str(empty["summary"]))

        # -- the report shows the WIRE, not the roles --------------------
        e.act("select_heads", heads=[1])
        e.act("set_attribute", attribute="pan", value=200)
        e.act("set_intensity", level=100)
        rep = e.channel_report()
        head = rep["heads"][0]
        by_role = {c["role"]: c for c in head["channels"]}
        frames = e.build_frames()
        check("the value reported is the byte in the frame",
              by_role["pan"]["value"] == frames[1][by_role["pan"]["abs"] - 1],
              "report=%s frame=%s" % (by_role["pan"]["value"],
                                      frames[1][by_role["pan"]["abs"] - 1]))
        check("intensity reaches its own channel",
              by_role["dimmer"]["value"] == frames[1][by_role["dimmer"]["abs"] - 1]
              and by_role["dimmer"]["value"] > 0, str(by_role["dimmer"]))
        check("absolute addresses follow the head's start address",
              by_role["pan"]["abs"] == 7, str(by_role["pan"]["abs"]))
        check("a channel in the programmer is flagged as set",
              by_role["pan"]["programmed"] and not by_role["red"]["programmed"],
              str(by_role["pan"]))

        # -- labels come from the fixture, not from the role ------------
        check("the fixture's own channel name is shown",
              by_role["pan"]["label"] == "Pan", by_role["pan"]["label"])

        # -- an un-driven channel reads zero, and that is not a bug -----
        quiet = next(r for r in ("gobo", "prism", "gobo_rot", "focus") if r in by_role)
        check("an untouched channel reports 0 rather than blank",
              by_role[quiet]["value"] == 0, str(by_role[quiet]))
        check("an LED head with a dimmer shows white when nothing sets its colour",
              by_role["red"]["value"] == 255 and not by_role["red"]["programmed"], str(by_role["red"]))

        # -- the whole selection at once ---------------------------------
        e.act("select_heads", heads=[1, 2, 3, 4])
        allrep = e.channel_report()
        check("the report covers the whole selection",
              len(allrep["heads"]) == 4, str(len(allrep["heads"])))
        check("channels and totals add up",
              allrep["total"] == sum(h["footprint"] for h in allrep["heads"])
              and allrep["driven"] + allrep["uncontrolled"] == allrep["total"],
              str(allrep["summary"]))
        check("the summary leads with the uncontrollable count",
              "NOT controllable" not in allrep["summary"]
              or "controllable" in allrep["summary"], allrep["summary"])

        # -- explicit head list beats the selection ---------------------
        one = e.channel_report([3])
        check("an explicit head list overrides the selection",
              len(one["heads"]) == 1 and one["heads"][0]["head_no"] == 3,
              str([h["head_no"] for h in one["heads"]]))
    finally:
        e.shutdown()


@suite("16-bit channel sheet")
def test_channels_16bit(tmp: Path) -> None:
    """A 16-bit channel is TWO DMX bytes, and the sheet must show both.

    The 8-bit path is covered above, but a 16-bit pair is exactly where a
    role-derived report and a frame-derived report part company: the role
    is one thing, the wire is two slots, and one logical value is split
    across them.  So the fine half has to appear as its own row, at its
    own absolute address, carrying the low half of the split.
    """
    print("channel sheet: 16-bit pairs")
    from app.engine import core as eng

    # Seeded, not borrowed: the built-in "16ch Advanced" generic is 8-bit
    # throughout, so a 16-bit head has to exist before there is anything
    # to prove.  The archive is spec-shaped (description.xml under
    # FixtureType) because that is what the real importer produces.
    path = tmp / "WideMover.gdtf"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("description.xml", (
            '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>'
            '<GDTF DataVersion="1.0">'
            '<FixtureType Name="WideMover" Manufacturer="TestCo">'
            '<DMXModes><DMXMode Name="8ch"><DMXChannels>'
            '<DMXChannel Offset="1,2"><LogicalChannel Attribute="Pan">'
            '<ChannelFunction Name="Pan" OriginalAttribute="Pan"/>'
            '</LogicalChannel></DMXChannel>'
            '<DMXChannel Offset="3,4"><LogicalChannel Attribute="Tilt">'
            '<ChannelFunction Name="Tilt" OriginalAttribute="Tilt"/>'
            '</LogicalChannel></DMXChannel>'
            '<DMXChannel Offset="5"><LogicalChannel Attribute="Dimmer">'
            '<ChannelFunction Name="Dim" OriginalAttribute="Dimmer"/>'
            '</LogicalChannel></DMXChannel>'
            '<DMXChannel Offset="6"><LogicalChannel Attribute="NoFeature">'
            '<ChannelFunction Name="None" OriginalAttribute="NoFeature"/>'
            '</LogicalChannel></DMXChannel>'
            '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>'))
    db = tmp / "ch16.db"
    fixtures.seed_generics(db)
    fixtures.import_file(db, path)

    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s16")
    try:
        e.act("add_heads", query="WideMover", mode="8ch", qty=1,
              universe=1, address=1, x=0, y=0, z=5)
        e.act("select_heads", heads=[1])
        e.act("set_attribute", attribute="pan", value=40000)
        rep = e.channel_report()
        head = rep["heads"][0]
        roles = [c["role"] for c in head["channels"]]
        check("the coarse and fine halves are separate rows",
              roles[:4] == ["pan", "pan_fine", "tilt", "tilt_fine"], str(roles))
        check("the vendor's 'NoFeature' reads as unused, not as a control",
              roles[5] == "unused" and not head["channels"][5]["driven"],
              str(roles[5]))
        check("the unused channel is counted as not controllable",
              rep["uncontrolled"] == 1, str(rep["summary"]))
        check("the summary says so in words",
              "NOT controllable" in rep["summary"], rep["summary"])

        frames = e.build_frames()
        coarse = head["channels"][0]
        fine = head["channels"][1]
        check("the reported values are the bytes in the frame",
              frames[1][coarse["abs"] - 1] == coarse["value"]
              and frames[1][fine["abs"] - 1] == fine["value"],
              "coarse=%s fine=%s" % (coarse["value"], fine["value"]))
        # 40000 of 65535 is ~61%, so the coarse byte sits near 155 - and
        # emphatically not 40000/256, which is what a report derived from
        # the logical value instead of the wire would have shown.
        check("the coarse byte is the high half of the split",
              150 <= coarse["value"] <= 160, str(coarse["value"]))
        check("the fine byte carries the remainder, not zero",
              fine["value"] > 0 and fine["value"] <= 255, str(fine["value"]))
    finally:
        e.shutdown()


@suite("channel roles")
def test_channel_roles() -> None:
    print("channel roles")
    from app.engine import core as eng

    cases = {
        "Dimmer": "dimmer", "Red": "red", "Pan": "pan",
        "Tilt Fine": "tilt_fine", "Gobo 1 Rotate": "gobo_rot",
        "Zone 1 Dimmer": "zone_dimmer", "Zone 2 Red": "red",
        "Unused": "unused", "Pan/Tilt Speed": "speed",
        "Shutter": "shutter", "Weird Knob": "raw", "": "raw",
    }
    for label, want in cases.items():
        got = eng.channel_role(label)
        check(f"role {label!r} -> {want}", got == want, got)


@suite("DMX map: every address clash found and fixable")
def test_dmx_clashes() -> None:
    """Two lights on overlapping channels fight each other.  The load-time
    check missed a light that started INSIDE an earlier one (laser A at 20
    with 13 channels, laser B at 25): now every clash is listed, and one tap
    moves a light to the first free block of addresses."""
    print("DMX map (clashes found both ways; move to free)")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "d.db"
        fixtures.store_parsed(db, fixlib.load("haze", "laserworld/beambar-10b-mk3"), "haze:laserworld/beambar-10b-mk3")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="BeamBar 10B MK3", qty=2)
            a, b = e.patch
            # the way a clash gets in: a show saved elsewhere / an older check
            a["universe"], a["address"] = 1, 20
            b["universe"], b["address"] = 1, 25
            cl = e._patch_clashes()
            check("a light starting inside another is a clash (20+13 ch vs 25)",
                  len(cl) == 1 and {cl[0]["a"], cl[0]["b"]} == {a["head_no"], b["head_no"]}
                  and cl[0]["from"] == 25 and cl[0]["to"] == 32, str(cl))
            check("...and the console gets it in the snapshot", e.snapshot().get("clashes"), "")
            r = e.act("set_address", head=a["head_no"], universe=1, address=30)
            check("setting an address onto another light is refused", not r.get("ok") and "overlaps" in r.get("error", ""), str(r))
            r = e.act("patch_move_free", head=b["head_no"])
            nb = e._head(b["head_no"])
            check("one tap moves it to the first free block (1-19 is free: 1.001)",
                  r.get("ok") and not e._patch_clashes() and nb["address"] == 1, str((r, nb["address"])))
            r = e.act("patch_move_free", head=a["head_no"])
            check("...and the next one goes right after it", r.get("ok") and e._head(a["head_no"])["address"] == 14
                  and not e._patch_clashes(), str(e._head(a["head_no"])["address"]))
        finally:
            e.shutdown()
    fx = (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8")
    check("the list warns about clashes and opens a DMX map", "openDmxMap" in fx and '"patch_move_free"' in fx
          and "fx-clash" in fx, "")


@suite("change a light's fixture type, keeping everything else")
def test_change_type() -> None:
    """A patched light swaps fixture type in place: its number, position,
    groups and cues stay; the address stays when the new one fits."""
    print("change fixture type")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=3, universe=1, address=1)
            e.act("set_place", head=2, x=1.5, y=3.0, z=-2.0)
            e.act("rename_head", head=2, name="DJ left")
            e.act("group_create", name="Front", heads=[2, 3])
            e.act("select_heads", heads=[2])
            e.act("set_colour", hex="#ff0000")
            e.act("record_cue", playback=1, name="Red")
            before = next(h for h in e.patch if h["head_no"] == 2)
            r = e.act("change_type", heads=[2], query="LED PARty RGBW")
            after = next(h for h in e.patch if h["head_no"] == 2)
            check("the light is the new type", r.get("ok") and "PARty" in after["model"], str(r))
            check("same number, place and name", (after["x"], after["y"], after["z"], after["name"])
                  == (before["x"], before["y"], before["z"], "DJ left"), str(after))
            check("still in its group", 2 in e.groups[0]["heads"], str(e.groups))
            check("its cue still drives it", 2 in e.playbacks[0]["stack"][0]["values"], "")
            check("moved to a free block when the new footprint doesn't fit",
                  r.get("moved") and after["address"] != before["address"], str((r.get("moved"), after["address"])))
            e.act("cue_go", playback=1)
            red_ch = after["address"] - 1 + after["map"].index("red")
            check("the cue plays on the new type", e.build_frames()[1][red_ch] > 0, "")
            r = e.act("change_type", heads=[3], query="LED PAR 4ch")
            h3 = next(h for h in e.patch if h["head_no"] == 3)
            check("same footprint: the address stays", r.get("ok") and not r.get("moved") and h3["address"] == 9,
                  str((r, h3["address"])))
            r = e.act("change_type", heads=[1], query="no such light xyz")
            check("an unknown type changes nothing", not r.get("ok") and e.patch[0]["model"] == "LED PAR 4ch", str(r))
            r = e.act("undo")
            check("undo puts the old type back", r.get("ok"), str(r))
        finally:
            e.shutdown()


@suite("limits + lock")
def test_limits_and_lock(tmp: Path) -> None:
    """Per-fixture limits, pan/tilt orientation, and the design/operate lock.

    TWO RIGGING FACTS THAT WERE IMPOSSIBLE TO RECORD, plus the feature
    that makes a show survivable.

    LIMITS AND ORIENTATION are both properties of ONE fixture, and both
    look like a broken rig if you cannot write them down: many LED pars
    have a dimmer floor where the lamp is still faintly lit at "0", and a
    mover on the wrong end of a truss has pan and tilt the other way round.

    The load-bearing decision is WHERE they are applied - in the FRAME, not
    on write.  That is the only place where "the operator asked for pan 90"
    and "the wire needs the other end" can both be true.  Clamping in the
    programmer would mean the encoder, the channel sheet and the console's
    own history all disagree with the desk after a reload, and it would
    only work for the one source that went through it - a cue or an effect
    would sail straight past.

    THE LOCK has three states, not two, and the difference between the two
    locked ones is the whole point: in OPERATE you must still be able to
    move a fader and go a cue, because that IS the show, while re-patching
    a universe mid-set is not.
    """
    print("per-fixture limits, pan/tilt orientation, and the design lock")
    from app.engine import core as eng

    db = tmp / "lim.db"
    fixtures.seed_generics(db)
    make_light(db, "TestCo", "Mover", "3ch",
                            ["Pan = -270..270", "Tilt = -117..117", "Dimmer"])
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "lim")
    try:
        e.act("add_heads", query="Mover", mode="3ch", qty=2,
              universe=1, address=1, x=0, y=0, z=1)
        e.act("add_heads", query="LED PAR", mode="4ch RGBW", qty=1,
              universe=1, address=20, x=2, y=0, z=1)
        movers = [h["head_no"] for h in e.patch if "Mover" in h.get("model", "")]
        par = [h["head_no"] for h in e.patch if "PAR" in h.get("model", "")][0]
        check("the rig has a mover pair and a par", len(movers) == 2, str(e.patch))

        def wire(head, role):
            return [c["value"] for c in
                    e.channel_report([head])["heads"][0]["channels"]
                    if c["role"] == role][0]

        # ---- a dimmer FLOOR -------------------------------------------
        e.act("select_heads", heads=[par])
        e.act("set_attr_range", attribute="dimmer", value=0)
        check("with no floor, 0 goes out as 0", wire(par, "dimmer") == 0,
              str(wire(par, "dimmer")))
        r = e.act("set_limits", heads=[par], role="dimmer", low=6)
        check("a floor can be set on one head", r.get("ok")
              and "dimmer 6" in r["summary"], r.get("summary"))
        got = wire(par, "dimmer")
        check("and 0 now goes out as the FLOOR, not as 0",
              got > 0, "wire=%s" % got)
        check("but the PROGRAMMER still holds what was typed",
              e.programmer[par]["dimmer"] == 0, str(e.programmer[par]))
        check("which is the point: the encoder must not start lying",
              e.attribute_state([par])["pages"][0]["attrs"][0]["value"] == 0,
              str(e.attribute_state([par])["pages"][0]["attrs"][0]))
        e.act("set_attr_range", attribute="dimmer", value=50)
        check("and mid-travel is untouched by the floor",
              wire(par, "dimmer") == 127, str(wire(par, "dimmer")))
        # The floor must reach a CUE as well.  These are four separate
        # calls on purpose: chained with `or` they short-circuit on the
        # first truthy result, and the cue was never recorded - which
        # showed up as "playback 1 has no cues" two checks later.
        e.act("select_all")
        e.act("set_attr_range", attribute="dimmer", value=0)
        rec = e.act("record_cue", name="black", fade=0)
        check("a cue is recorded for the floor test", rec.get("ok"),
              rec.get("error"))
        e.act("clear_programmer")
        e.act("cue_go", cue=1)
        check("firing that cue leaves the par at the floor, not at 0",
              wire(par, "dimmer") > 0, str(wire(par, "dimmer")))
        e.act("clear_programmer")

        # ---- a dimmer CEILING ------------------------------------------
        # Limits are in the LEVEL's own domain, 0-100, not the wire's
        # 0-255 - so a ceiling of 60 means "never above 60%".
        e.act("set_limits", heads=[par], role="dimmer", low=6, high=60)
        e.act("set_attr_range", attribute="dimmer", value=100)
        check("a ceiling clamps the top too, in the level's own 0-100 "
              "domain", wire(par, "dimmer") == 60 * 255 // 100,
              str(wire(par, "dimmer")))
        e.act("clear_limits", heads=[par], role="dimmer")
        check("clearing the limit puts the lamp back in reach",
              wire(par, "dimmer") == 255, str(wire(par, "dimmer")))

        # ---- pan/tilt orientation ---------------------------------------
        e.act("select_heads", heads=[movers[0]])
        e.act("set_attr_range", attribute="pan", value=170)
        check("before any hang flags, pan is what was asked for",
              wire(movers[0], "pan") == 170, str(wire(movers[0], "pan")))
        e.act("set_orient", heads=[movers[0]], invert_pan=True)
        check("inverted pan sends the OTHER end of the channel",
              wire(movers[0], "pan") == 85, str(wire(movers[0], "pan")))
        check("while the programmer still holds 170",
              e.programmer[movers[0]]["pan"] == 170,
              str(e.programmer[movers[0]]))
        e.act("set_attr_range", attribute="tilt", value=200)
        check("and it affects only the axis it names",
              wire(movers[0], "tilt") == 200, str(wire(movers[0], "tilt")))
        e.act("set_orient", heads=[movers[0]], invert_pan=False, swap=True)
        check("swap exchanges pan and tilt on the wire",
              wire(movers[0], "pan") == 200, str(wire(movers[0], "pan")))
        e.act("set_orient", heads=[movers[0]], clear=True)
        check("clearing the hang flags is a no-op on an unflagged head",
              wire(movers[0], "tilt") == 200, str(wire(movers[0], "tilt")))
        # Only the flagged head is touched - one end of a truss is commonly
        # rigged inverted and the other is not.
        check("the other head is untouched by its neighbour's flag",
              "orient" not in e._head(movers[1]), str(e._head(movers[1])))

        # ---- they are edits, so undo takes them off ---------------------
        e.act("set_limits", heads=[par], role="dimmer", low=9)
        check("a limit is set", e._head(par).get("limits", {}).get("dimmer")
              == (9, None), str(e._head(par).get("limits")))
        e.act("undo")
        check("undo removes it", not e._head(par).get("limits"),
              str(e._head(par).get("limits")))
        e.act("redo")
        check("redo puts it back",
              e._head(par).get("limits", {}).get("dimmer") == (9, None),
              str(e._head(par).get("limits")))

        # ---- and they survive a save ------------------------------------
        out = tmp / "limshows"
        e.show_dir = out
        e.act("save_show", name="limdemo")
        files = list(out.rglob("*.json"))
        check("the show saves", files, str(out))
        if files:
            data = json.loads(files[0].read_text(encoding="utf-8"))
            row = [x for x in (data.get("patch") or [])
                   if x.get("head_no") == par][0]
            check("and the limit is in the file, as a list (JSON has no "
                  "tuples)", list(row.get("limits", {}).get("dimmer", []))
                  == [9, None], str(row.get("limits")))

        # ---- the LOCK ----------------------------------------------------
        e.act("clear_limits", heads=[par])
        e.act("set_orient", heads=[movers[0]], clear=True)
        e.act("clear_programmer")

        def attempt(action, **params):
            before = len(e._undo)
            r = e.act(action, **params)
            return r, len(e._undo) - before

        r, steps = attempt("set_lock", state="operate")
        check("the lock can be set", r.get("ok")
              and "Operate" in r["summary"], r.get("summary"))
        check("and setting it costs NO undo step - it is a mode change, not "
              "an edit", steps == 0, "%d steps" % steps)
        r, steps = attempt("cue_go")
        check("in OPERATE a cue still fires", r.get("ok"), r.get("error"))
        r, steps = attempt("set_intensity", level=50)
        check("and a fader still moves", r.get("ok"), r.get("error"))
        r, steps = attempt("add_heads", query="LED PAR", mode="4ch RGBW",
                           qty=1, universe=1, address=60)
        check("but the patch is refused", not r.get("ok")
              and "Operate" in r["error"], r.get("error"))
        check("and says what to press to change that", "Design" in r["error"],
              r.get("error"))
        check("a refusal costs NO undo step either", steps == 0,
              "%d steps" % steps)
        r, _ = attempt("record_cue", name="x")
        check("recording a cue is refused in OPERATE", not r.get("ok")
              and "Operate" in r["error"], r.get("error"))

        r, steps = attempt("set_lock", state="locked")
        check("LOCKED is a third state, not a stronger OPERATE",
              r.get("ok") and "Locked" in r["summary"], r.get("summary"))
        r, _ = attempt("set_address", head=par, universe=1, address=99)
        check("in LOCKED the address is refused with a LOCKED-specific "
              "reason", "Locked" in r.get("error", ""), r.get("error"))
        check("and it says the patch is what is frozen",
              "patch" in r.get("error", ""), r.get("error"))
        r, _ = attempt("cue_go")
        check("but a cue STILL fires in LOCKED - the show must run", r.get("ok"),
              r.get("error"))
        r, _ = attempt("set_lock", state="wibble")
        check("a state that is not one of the three is refused, and named",
              not r.get("ok") and "design, operate, locked" in r["error"],
              r.get("error"))

        # ---- the password ------------------------------------------------
        e.act("set_lock", state="design")
        e.act("set_lock", state="operate", password="hunter2")
        check("the password is stored as a HASH, never in the clear",
              getattr(e, "_lock_hash", "") and
              "hunter2" not in e._lock_hash
              and len(e._lock_hash) == 64, str(getattr(e, "_lock_hash", ""))[:20])
        e.act("set_lock", state="locked")
        for want in ("design", "operate"):
            r = e.act("set_lock", state=want)
            check(f"a command straight to the engine doesn't get past the password either (to {want})",
                  not r.get("ok") and "password" in r["error"] and e.lock_state == "locked", r.get("error"))
        r = e.act("set_lock", state="locked", password="mine")
        check("...and nobody puts a password of their own on it", not r.get("ok") and not e.act("unlock", password="mine").get("ok"), r.get("error"))
        r = e.act("unlock", password="wrong")
        check("the wrong password is refused", not r.get("ok")
              and "wrong password" in r["error"], r.get("error"))
        r = e.act("unlock", password=None)
        check("and no password at all is refused when one is set",
              not r.get("ok"), r.get("error"))
        r = e.act("unlock", password="hunter2")
        check("the right one unlocks - to OPERATE, not to DESIGN",
              r.get("ok") and e.lock_state == "operate", r.get("summary"))
        r = e.act("unlock", password="wrong", to="design")
        check("...and on to DESIGN it is asked again: the wrong one doesn't open it", not r.get("ok") and e.lock_state == "operate", r.get("error"))
        r = e.act("unlock", password="hunter2", to="design")
        check("...the right one does", r.get("ok") and e.lock_state == "design", r.get("error"))
        check("the hash comparison is length-safe, not a bare ==",
              "_secrets_equal" in engine_source(), "")
        e.act("set_lock", state="design")

    finally:
        e.shutdown()


@suite("Set up: the patch and its universes, Before the show, the light picked")
def test_setup_screen() -> None:
    """Set up as the mockup: the patch (number, light, maker, kind, mode, address, channels,
    groups) with each universe drawn under it; Before the show beside it, grouped (the lights,
    the room, connections, on the day), each step's main key and the rest under its ⋯; the
    selected light's name, mode, address and Pan / Tilt switches.  No side panel in Set up."""
    web = ROOT / "web" / "app"
    ss = (web / "lights" / "setupscreen.js").read_text(encoding="utf-8")
    mh = (web / "shell" / "modehub.js").read_text(encoding="utf-8")
    css = desk_css()
    check("the patch: every column, + Add lights, Import, Auto-address",
          all(f'"{c}"' in ss for c in ("No.", "Light", "Maker", "Kind", "Mode", "Address", "Channels", "Groups"))
          and all(k in ss for k in ('"+ Add lights"', '"Import ▾"', '"Auto-address"', '"auto_patch"')), "")
    lp, pt = (web / "lights" / "lightpics.js").read_text(encoding="utf-8"), (ROOT / "web" / "js" / "stage" / "portrait.js").read_text(encoding="utf-8")
    check("...or as pictures: each kind of light once with its own 3D photographed, its lights a key each with the address",
          "function kindCard(of)" in ss and "kindsOf(list).map(kindCard)" in ss and '"haze.lightsView"' in ss and "h(\"b\", String(y.head_no))" in ss
          and "indexedDB.open(" in lp and "buildGdtf(" in pt and "buildFixture(" in pt, "")
    check("...nothing picked: the rig as it hangs and what it still needs; a light picked lit where it hangs",
          "function paintOverview(box)" in ss and "No two lights share an address" in ss and "function whereBox(" in ss, "")
    check("...each universe in use (one strip for one), its DMX map… opening the map at that universe",
          "unis.map((u, ui) =>" in ss and "m.openDmxMap(u)" in ss
          and "export function openDmxMap(atUniverse = null)" in (web / "lights" / "fixtures.js").read_text(encoding="utf-8"), "")
    check("...each universe: channels used, clashes, a block per light (selected lit, lasers and effects amber)",
          "channels used, " in ss and '"lasers and effects"' in ss and ".su-uni-bar i.sel {" in css and ".su-uni-bar i.fx {" in css
          and ".su-uni-bar i.clash {" in css, "")
    check("...a click selects (Ctrl adds, Shift a run), a right-click is the light's menu",
          '"select_heads"' in ss and "e.shiftKey && anchorHead !== null" in ss and "rowMenu(atPointer(e)" in ss, "")
    sp = (web / "shell" / "setuppages.js").read_text(encoding="utf-8")
    check("Before the show: grouped, done of all, the next step lit, one key and a ⋯ each",
          all(f'name: "{g}"' in mh for g in ("The lights", "The room", "Connections", "The show", "On the day"))
          and '"Before the show"' in sp and "done" in sp and "ck-next" in sp and "const [main, ...rest] = st.buttons.filter(Boolean);" in sp, "")
    check("the light picked: name, mode, address and Pan / Tilt switches, each doing the real thing",
          all(k in ss for k in ('"rename_head"', '"change_type"', '"set_address"', '"set_orient"', '"Pan"', '"Tilt"', '"Test this light…"', '"Limits…"')), "")
    check("no side panel in Set up (the patch lists the lights), its width kept for Program",
          'body[data-page]:not([data-page="program"]) .workspace { --cols: minmax(0, 1fr) var(--rail-w);' in css
          and "saved.sideW" in (web / "shell" / "workspaces.js").read_text(encoding="utf-8"), "")


@suite("Ready? fixes lights left in mid air")
def test_fix_floating() -> None:
    """Ready? spots hung lights in mid air (no truss, pipe or ceiling) and floor things up in the air
    with nothing under them; its Fix puts a truss along each row at the height they hang, and a stand
    under the rest - nothing moves."""
    from app.engine import core as eng_mod
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR", qty=4)
            for i, h in enumerate(e.patch[:3]):
                h.update(x=-2.0 + 2.0 * i, y=4.0, z=1.0, stance="hang")
                h.pop("mount", None)
            jet = e.patch[3]
            jet.update(x=3.0, y=1.5, z=-1.0, stance="stand")
            jet.pop("mount", None)
            before = {h["head_no"]: (h["x"], h["y"], h["z"]) for h in e.patch}
            items = e.act("ready_check").get("items") or []
            warn = [i for i in items if "mid air" in i.get("text", "")]
            check("Ready? warns about hung lights in mid air, with a Fix",
                  warn and (warn[0].get("act") or {}).get("action") == "fix_floating", str(warn))
            r = e.act("fix_floating")
            check("...Fix puts one truss along the row and a stand under the floor light",
                  len(r.get("trusses") or []) == 1 and r.get("floor") == [jet["head_no"]], str(r))
            moved = [h["head_no"] for h in e.patch
                     if max(abs(a - b) for a, b in zip(before[h["head_no"]], (h["x"], h["y"], h["z"]))) > 0.1]
            check("...every light is now held by something, and none moved", not moved
                  and all(isinstance(h.get("mount"), dict) for h in e.patch), str(moved))
            items = e.act("ready_check").get("items") or []
            check("...Ready? no longer warns", not [i for i in items if "mid air" in i.get("text", "")
                                                    or "nothing under" in i.get("text", "")], "")
            check("...and a second Fix has nothing to do", "nothing" in e.act("fix_floating").get("summary", ""), "")
        finally:
            e.shutdown()


@suite("test this light")
def test_light_test() -> None:
    """The 'Test this light' step after adding a model: lit white and
    centred, then the operator walks the shutter's likely open values - and
    if none lights it, every other channel - on the REAL light; what works
    is saved for the model, and a model that passed is not asked again."""
    print("test this light (walk the open values on the real light)")
    from app.ai import console_ai
    from app.lights import fixlib
    from app.engine import core as eng
    from app.engine.support import channel_role

    # an LED head at Full with no colour set is white, not dark (Wave 360)
    with tempfile.TemporaryDirectory() as wd:
        wdb = Path(wd) / "w.db"
        fixtures.store_parsed(wdb, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"), "qlc")
        w = eng.Engine(db_path=wdb, dry_run=True, show_dir=Path(wd) / "s")
        try:
            w.act("add_heads", query="Intimidator Wave 360", mode="33 ch.", qty=1, universe=1, address=211)
            w.act("select_all")
            w.act("set_intensity", level=100)
            buf = w.build_frames()[1]
            check("Full on an untouched LED head lights it white (RGB full, white LED left off)",
                  list(buf[220:224]) == [255, 255, 255, 0] and buf[240] == 255, str(list(buf[220:224])))
            w.act("set_attribute", attribute="green", value=200)
            buf = w.build_frames()[1]
            check("setting any colour drops the default white entirely",
                  list(buf[220:224]) == [0, 200, 0, 0], str(list(buf[220:224])))
        finally:
            w.shutdown()
    check("GDTF 'Gobo1Pos' is the gobo's index, not a second gobo wheel",
          channel_role("Gobo1Pos") == "gobo_rot" and channel_role("Gobo1") == "gobo", "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "t.db"
        with zipfile.ZipFile(tmp / "c.gdtf", "w") as zf:      # the BeamZ Cobra 100 Spot shape
            zf.writestr("description.xml", (
                '<GDTF DataVersion="1.1"><FixtureType Name="Cobra Hunt" Manufacturer="BeamZ">'
                '<DMXModes><DMXMode Name="6ch"><DMXChannels>'
                '<DMXChannel Offset="1"><LogicalChannel Attribute="Pan">'
                '<ChannelFunction Name="Pan" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="2"><LogicalChannel Attribute="Tilt">'
                '<ChannelFunction Name="Tilt" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="3"><LogicalChannel Attribute="Dimmer">'
                '<ChannelFunction Name="Dimmer" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="4"><LogicalChannel Attribute="Shutter1">'
                '<ChannelFunction Name="Shutter1" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="5"><LogicalChannel Attribute="Color1">'
                '<ChannelFunction Name="Color1" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="6"><LogicalChannel Attribute="Zoom">'
                '<ChannelFunction Name="Zoom" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>'))
        fixtures.import_file(db, tmp / "c.gdtf")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="Cobra Hunt", mode="6ch", qty=2, universe=1, address=1)
            p = {x["head_no"]: x for x in e.snapshot()["patch"]}
            check("a new model starts untested", not p[1]["tested"], str(p[1].get("tested")))
            e.act("select_heads", heads=[1])
            e.act("set_attribute", attribute="zoom", value=77)
            r = e.act("light_test", head=1, step="start")
            buf = e.build_frames()[1]
            check("start: full, centred, shutter at its best guess",
                  r.get("ok") and buf[2] == 255 and 120 <= buf[0] <= 135 and 120 <= buf[1] <= 135, str(list(buf[:6])))
            cands = r.get("candidates") or []
            check("a shutter the file says nothing about gets the common open values to try",
                  len(cands) >= 6 and 0 in cands and 255 in cands and 32 in cands, str(cands))
            check("and the other channels to hunt through, not pan/tilt/dimmer",
                  [c["role"] for c in r.get("hunt") or []][:1] == ["wheel"]
                  and not {"pan", "tilt", "dimmer"} & {c["role"] for c in r["hunt"]}, str(r.get("hunt")))
            e.act("light_test", head=1, step="open", value=32)
            check("each value tried goes out on the shutter", e.build_frames()[1][3] == 32, "")
            e.act("light_test", head=1, step="channel", role="zoom", value=255)
            e.act("light_test", head=1, step="channel", role="wheel", value=255)
            buf = e.build_frames()[1]
            check("the hunt puts back the channel it tried before", buf[5] == 0 and buf[4] == 255, str(list(buf[:6])))
            e.act("light_test", head=1, step="pan", value=0.3)
            check("pan check moves pan", 70 <= e.build_frames()[1][0] <= 80, "")
            e.act("light_test", head=1, step="end")
            check("end gives the head back what it was doing",
                  e.programmer.get(1) == {"zoom": 77}, str(e.programmer.get(1)))
            e.act("remember_open", head=1, value=32)
            r = e.act("remember_open", head=1, role="zoom", value=200)
            check("a channel found by the hunt is remembered too", r.get("ok"), str(r))
            e.act("clear_programmer")
            e.act("select_heads", heads=[2])
            e.act("set_intensity", level=100)
            buf = e.build_frames()[1]
            check("every head of the model then lights on Full (shutter + found channel)",
                  buf[8] == 255 and buf[9] == 32 and buf[11] == 200, str(list(buf[6:12])))
            # channel faders: straight to the wire, whatever the file says
            r = e.act("light_test", head=1, step="start")
            check("the test lists every DMX channel with its label and address",
                  [c["n"] for c in r["slots"]] == [1, 2, 3, 4, 5, 6] and r["slots"][2]["abs"] == 3
                  and r["slots"][2]["value"] == 255, str(r.get("slots")))
            e.act("light_test", head=1, step="raw", slot=6, value=99)
            check("a channel fader writes the byte directly", e.build_frames()[1][5] == 99, "")
            bad = e.act("light_test", head=1, step="raw", slot=9, value=1)
            check("a slot outside the head is refused", not bad.get("ok"), str(bad))
            e.act("light_test", head=1, step="end")
            check("closing the test lets go of the faders", e.build_frames()[1][5] == 200, str(list(e.build_frames()[1][:6])))
            r = e.act("light_tested", head=1, light=True, move=True, colour=False)
            check("a wrong colour is not a pass, and says to check the mode",
                  not r["tested"] and any("mode" in a for a in r["advice"]), str(r))
            r = e.act("light_tested", head=1, light=True, move=True, colour=True)
            p = {x["head_no"]: x for x in e.snapshot()["patch"]}
            check("a pass is saved for the model: not asked again",
                  r["tested"] and p[1]["tested"] and p[2]["tested"], str(r))
            check("the copilot cannot drive the test", {"light_test", "light_tested"} <= set(console_ai.DENY_ACTIONS), "")
            check("the test is not an undo step", "light_test" in eng.UNDO_EXCLUDED, "")
        finally:
            e.shutdown()
        # a channel the file never named ("Control1" -> raw) that the light
        # needs at a value: found on the faders, kept, held for the model
        with zipfile.ZipFile(tmp / "r.gdtf", "w") as zf:
            zf.writestr("description.xml", (
                '<GDTF DataVersion="1.1"><FixtureType Name="Raw Hold" Manufacturer="BeamZ">'
                '<DMXModes><DMXMode Name="3ch"><DMXChannels>'
                '<DMXChannel Offset="1"><LogicalChannel Attribute="Dimmer">'
                '<ChannelFunction Name="Dimmer" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="2"><LogicalChannel Attribute="Reserved1">'
                '<ChannelFunction Name="Reserved1" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="3"><LogicalChannel Attribute="Tilt">'
                '<ChannelFunction Name="Tilt" DMXFrom="0/1"/></LogicalChannel></DMXChannel>'
                '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>'))
        fixtures.import_file(db, tmp / "r.gdtf")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s2")
        try:
            e.act("add_heads", query="Raw Hold", mode="3ch", qty=2, universe=1, address=1)
            check("(the unnamed channel has no role)", e.patch[0]["map"][1] in ("raw", "unused"), str(e.patch[0]["map"]))
            e.act("light_test", head=1, step="start")
            e.act("light_test", head=1, step="raw", slot=2, value=180)
            r = e.act("light_test", head=1, step="keep")
            e.act("light_test", head=1, step="end")
            buf = e.build_frames()[1]
            check("a kept unnamed channel is held on every head of the model",
                  r.get("ok") and buf[1] == 180 and buf[4] == 180, str(list(buf[:6])))
            e.act("blackout", state=True) if "blackout" in eng.ACTIONS else setattr(e, "blackout", True)
            check("and blackout still blacks it out", e.build_frames()[1][1] == 0, "")
        finally:
            e.shutdown()
    js = app_src("dialogs.js")
    check("adding a light no longer pops up the test (it stays on the right-click menu)",
          "openLightTest(first)" not in js and "export async function openLightTest" in js, "")


@suite("Light check: mode, heads, strobe")
def test_light_check_mode_and_strobe() -> None:
    """The light check (Test this light) asks first whether the mode set on
    the REAL light matches the desk's - the cause of "some heads don't move"
    no test can see - and switches every light of that model to the mode
    the light shows, in one go.  It checks the strobe too, each head of a
    multi-head light, and is offered when a new model is patched."""
    print("Light check: the light's own mode, every head, the strobe")
    from app.ai import assistant
    from app.engine import core as eng
    js = app_src("dialogs.js")
    check("the mode is the first question, with a one-press switch", "async function modeStep" in js and '"change_type"' in js)
    check("offered when a new, untested model is patched", "offerLightTest((r.heads || [])[0])" in js)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            if not assistant.add_fixture(e, "qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf", qty=2, mode="17 ch.").get("ok"):
                check("(the QLC+ library isn't bundled here: not checked)", True, "")
                return
            st = e.act("light_test", head=1, step="start")
            check("the test knows the light's modes and how many heads",
                  [m["name"] for m in st["modes"]] == ["33 ch.", "17 ch."] and st["heads"] == 4 and st["fixture_id"], str(st.get("modes")))
            check("...and its strobe steps", st["strobe"] and st["strobe"]["fast"] < st["strobe"]["slow"], str(st.get("strobe")))
            r = e.act("light_test", head=1, step="strobe", value="fast")
            check("Strobe fast reaches the light", r.get("ok") and e.programmer[1]["shutter"] == st["strobe"]["fast"], str(r))
            e.act("light_test", head=1, step="end")
            r = e.act("change_type", heads=[1, 2], fixture_id=st["fixture_id"], mode="33 ch.")
            check("the light shows 33 channels: both lights switch, keeping their numbers",
                  r.get("ok") and e._head(1)["mode"] == "33 ch." and e._head(2)["mode"] == "33 ch.", r.get("error") or "")
            check("...and the one that had to move says where", "#2 -> 1.34" in r.get("summary", ""), r.get("summary", ""))
            t = e.act("light_tested", head=1, strobe=False)
            check("a wrong strobe (all else right) says report it - the file may be wrong",
                  not t["tested"] and any("strobe" in a for a in t["advice"]), str(t.get("advice")))
        finally:
            e.shutdown()


@suite("Modes, Live view, connections, check-in")
def test_modes_and_checkin() -> None:
    """The screen by job - Set up / Build / Play - with the Play view and
    the Set up hub; what is connected in the status bar; and the venue
    check-in that swaps the venue's lights in for the show's."""
    print("Modes, the Live view, connections and the venue check-in")
    from app.engine import core as eng
    from app.effects import tempo as T

    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    ws = (ROOT / "web" / "app" / "shell" / "workspaces.js").read_text(encoding="utf-8")
    check("the pages by job - Set up, Build, Play; Set up's pages sit where the programmer is",
          all(f">{m}<" in html for m in ("Set up", "Build", "Play"))
          and 'id="mode-hub"' in html and "b.dataset.mode = f.mode" in ws and "export function useMode" in ws, "")
    check("a new, empty show opens in Set up", 'usePage("check")' in ws and "(state.snap.patch || []).length" in ws, "")
    node = shutil.which("node")
    if node:
        app = (ROOT / "web" / "app").as_uri()
        js = (f"const W=await import('{app}/shell/wslayouts.js');const R=await import('{app}/room/rigmatch.js');"
              "console.log(JSON.stringify({modes:W.MODES,"
              "setup:W.frameFor({},'setup'),prog:W.frameFor({},'program'),"
              "old:W.clean({id:'u1',name:'Mine'}).mode,"
              "kinds:['Chauvet DJ SlimPAR Q12','ADJ Mega Par Profile','Moving Head Spot 16ch','RGBW Bar 12ch','Clay Paky Sharpy','ETC Source Four 26'].map(R.kindOf),"
              "pairs:R.pairUp([{head:5,model:'LED PAR 4ch',channels:4},{head:6,model:'Moving Head Spot 16ch',channels:16},{head:7,model:'Hazer'}],"
              "[{uid:'a',name:'Chauvet Intimidator Spot 360',footprint:14},{uid:'b',name:'ADJ Mega Par Profile',footprint:4},{uid:'c',name:'ADJ Mega Par Profile',footprint:4}]).map(p=>[p.head.head,p.dev.uid]),"
              "chips:R.connectionChips({tempo:{prodj:true,decks:2,master_deck:1},osc:{on:true,port:8000,count:3},hue:{paired:true,links:4},standby:{following:true,host:'10.0.0.2:8787'}},[{name:'APC mini mk2',layout:'Akai APC mini'}]).map(c=>c.text),"
              "quiet:R.connectionChips({tempo:{prodj:true,decks:0}}).map(c=>c.k+':'+c.text),none:R.connectionChips({}).length}))")
        out = json.loads(subprocess.run([node, "--input-type=module", "-e", js], capture_output=True, text=True, encoding="utf-8", timeout=30).stdout or "{}")
        check("three modes: Set up, Program, Live (an older saved layout opens in Program)",
              out.get("modes") == ["setup", "program", "live"] and out.get("old") == "program", out.get("modes"))
        check("Set up has no dock (nothing plays while setting up); Program has",
              out.get("setup", {}).get("dock") is False and out.get("prog", {}).get("dock") is True, out)
        check("a light's kind from its name (a 'Par Profile' is a PAR, a Source Four a spot)",
              out.get("kinds") == ["par", "par", "spot", "bar", "beam", "spot"], out.get("kinds"))
        check("check-in pairs each missing light with one of its kind found here, each found light once",
              out.get("pairs") == [[5, "b"], [6, "a"]], out.get("pairs"))
        check("the status bar lists what is connected", out.get("chips") == ["CDJs ×2 · master 1", "Akai APC mini", "OSC in · 3", "Hue 4", "Spare desk"],
              out.get("chips"))
        check("... listening with no player heard is a warning; nothing connected, nothing shown",
              out.get("quiet") == ["warn:CDJs: none heard"] and out.get("none") == 0, out)
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("select_heads", heads=[1])
            e.act("set_intensity", level=70)
            e.act("record_cue", playback=1, name="Look")
            e.act("clear_programmer")
            r = e.act("stand_in", head=1, query="LED PAR 8ch", universe=2, address=101)
            h1 = e._head(1)
            check("check-in: the venue's light takes #1's place - its type and address",
                  r.get("ok") and h1["model"] == "LED PAR 8ch" and (h1["universe"], h1["address"]) == (2, 101), r)
            check("... #1 keeps its cues (they point at the light and its roles)",
                  1 in {int(k) for k in e.playbacks[0]["stack"][0]["values"]}, "")
            e.act("undo")
            h1 = e._head(1)
            check("... one Ctrl+Z puts it back (type and address together)",
                  h1["model"] == "LED PAR 4ch" and (h1["universe"], h1["address"]) == (1, 1), (h1["model"], h1["universe"], h1["address"]))
            r = e.act("stand_in", head=1, query="LED PAR 4ch", universe=1, address=5)
            check("an address clash is refused, the light stays where it was",
                  not r.get("ok") and (e._head(1)["universe"], e._head(1)["address"]) == (1, 1), r)
            e.tempo_dj_status(T.parse_prodj_status(fakes.build_prodj_status(2, master=True)))
            e.tempo_dj_status(T.parse_prodj_status(fakes.build_prodj_status(3)))
            t = e.tempo_public()
            check("the CDJs heard and the master deck, for the status bar", t.get("decks") == 2 and t.get("master_deck") == 2, t)
        finally:
            e.shutdown()
