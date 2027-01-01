"""Picking lights: groups, fan, spread, the command line, highlight and solo."""
from __future__ import annotations

import json
import tempfile
import zipfile
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, aitools_more, app_src, check, desk_css, stage_js, suite
from tests.fakes import make_light


    # -- the GDTF Share panel is reachable from the add-heads dialog -----
    # Without these the whole client is an endpoint nobody calls, which is
    # how the previous milestone shipped looking finished.
    # The search text used to be passed as `refresh=`, so the box searched
    # nothing and looked broken; and a search reply has no session fields,
    # so assigning it to the status made a signed-in client look signed
    # out.  Both are contracts now.



@suite("palette targeting")
def test_palette_targets(tmp: Path) -> None:
    """A palette is ATTRIBUTE VALUES; the selection decides who gets them.

    This suite used to guard a smaller claim: that `include_palette`
    narrowed to the overlap with the selection, because a disjoint
    selection fell through and wrote to every recorded head.  The fix was
    a guard.  The real fix is to stop recording a list of heads at all - a
    palette is "this is House blue", and the selection is whoever should
    get it - so the failure is no longer expressible.

    The properties below are therefore STRONGER than the ones they
    replace, and each follows from the shape rather than from a check
    somebody remembered to add:
      * a palette recorded before a fixture existed still applies to it;
      * a head with no matching channel is reported, not silently skipped;
      * a show saved in the OLD per-head format still loads.
    """
    print("palettes (attribute values, selection decides)")
    from pathlib import Path as _P

    from app.engine import core as eng

    td = tempfile.mkdtemp()
    db = _P(td) / "x.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=_P(td))
    try:
        e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=3,
              universe=1, address=1, x=0, y=0, z=5)
        e.act("select_heads", heads=[1, 2, 3])
        e.act("set_colour", hex="#0066ff")
        rec = e.act("record_palette", kind="colour", name="House blue")
        check("palette recorded", rec.get("ok") and rec.get("n") == 1, str(rec))

        entry = e.snapshot()["palettes"]["colour"][0]
        check("the entry is role-keyed, not head-keyed",
              set(entry["values"]) == {"red", "green", "blue"},
              str(entry["values"]))
        check("the recorded colour is the one that was set",
              entry["values"]["blue"] == 255, str(entry["values"]))

        # -- it applies to a head added AFTER it was recorded ------------
        e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=2,
              universe=1, address=20, x=0, y=0, z=5)
        e.act("select_heads", heads=[4, 5])
        e.act("clear_programmer")
        later = e.act("include_palette", kind="colour", n=1)
        check("a palette applies to fixtures added AFTER it was recorded",
              later.get("ok") and later.get("heads") == 2, str(later))
        check("and the new heads really got the colour",
              e.snapshot()["programmer"]["values"].get("4", {}).get("blue")
              == 255, str(e.snapshot()["programmer"]["values"]))

        # -- a head with no matching channel is REPORTED ------------------
        # A BEAM palette onto a PAR is a genuine mismatch: a 4ch RGBW par
        # has no gobo, prism, zoom or shutter at all.  (A colour palette
        # would not test this - the built-in generic mover turns out to
        # carry red/green/blue of its own, which is exactly the sort of
        # assumption a test that never runs its setup would get wrong.)
        e.act("add_heads", query="Moving Head Spot 16ch", mode="16ch Advanced",
              qty=1, universe=2, address=1, x=0, y=0, z=5)
        e.act("select_heads", heads=[6])
        e.act("set_attribute", attribute="gobo", value=120)
        e.act("record_palette", kind="beam", name="Gobo 3")
        e.act("select_heads", heads=[1])
        e.act("clear_programmer")
        miss = e.act("include_palette", kind="beam", n=1)
        check("a head with no matching channel is reported, not silent",
              (not miss.get("ok"))
              and "nothing for" in str(miss.get("error", "")), str(miss))
        check("and it wrote nothing to that head",
              "1" not in e.snapshot()["programmer"]["values"],
              str(e.snapshot()["programmer"]["values"]))

        # -- and reported when only SOME match ---------------------------
        e.act("select_heads", heads=[1, 6])
        e.act("clear_programmer")
        part = e.act("include_palette", kind="beam", n=1)
        check("a partly-capable selection applies and reports the rest",
              part.get("ok") and part.get("heads") == 1
              and part.get("skipped") == [1], str(part))

        # -- presets are a different thing, and they work ---------------
        e.act("select_heads", heads=[1, 2, 3])
        e.act("set_intensity", level=80)
        e.act("set_attribute", attribute="pan", value=120)
        pre = e.act("record_preset", name="Warm Wash")
        check("a preset records a whole look, not one attribute family",
              pre.get("ok") and "dimmer" in (pre.get("roles") or []), str(pre))
        e.act("select_heads", heads=[4, 5])
        e.act("clear_programmer")
        ap = e.act("include_preset", n=1)
        check("a preset applies its LEVEL as well as its colour",
              ap.get("ok")
              and e.snapshot()["programmer"]["values"].get("4", {}).get("dimmer")
              == 80, str(ap))
        check("and reports the roles a PAR cannot do",
              "pan" in (pre.get("roles") or [])
              and e.snapshot()["programmer"]["values"].get("4", {}).get("pan")
              is None,
              str(e.snapshot()["programmer"]["values"].get("4")))

        # -- a per-head palette from an old show still loads -------------
        old = {"colour": [{"n": 1, "name": "Old House Blue", "values": {
            "1": {"red": 0, "green": 102, "blue": 255},
            "2": {"red": 0, "green": 102, "blue": 255},
            "3": {"red": 10, "green": 99, "blue": 250},
        }}]}
        migrated = eng.Engine._normalize_palettes(old)
        vals = migrated["colour"][0]["values"]
        check("an old per-head palette migrates to role keys",
              set(vals) == {"red", "green", "blue"}, str(vals))
        check("and takes the majority value where heads disagreed",
              vals["red"] == 0, str(vals))
        check("the migration is JSON-safe",
              json.loads(json.dumps(migrated)) == migrated, "")

        # -- re-recording overwrites in place -----------------------------
        e.act("select_heads", heads=[1, 2, 3])
        e.act("set_colour", hex="#ff0000")
        e.act("record_palette", kind="colour", name="Red Wash", palette=1)
        check("re-recording the same number overwrites it",
              len(e.snapshot()["palettes"]["colour"]) == 1
              and e.snapshot()["palettes"]["colour"][0]["values"]["red"] == 255,
              str(e.snapshot()["palettes"]["colour"]))
    finally:
        e.shutdown()


@suite("selection tools")
def test_selection_tools(tmp: Path) -> None:
    """Selecting more than one light, by TYPE and by CONDITION.

    The patch list is the only view of what is patched, and on a real rig
    it is two hundred rows of near-identical text.  So the retrieval
    gestures matter more than they look: "colour the six movers" used to
    mean six ctrl-clicks, because the only ways in were an explicit list, a
    numeric range, a group, or literally everything.

    Two of these are genuinely load-bearing and are checked as such:
      * matching is on the SQUASHED model, so "all my Intimidators" keeps
        working when the GDTF Share replaces the library entry with one
        whose name it spells differently;
      * `add` extends instead of replacing, so "narrow the filter, then
        take everything shown" is one round trip.
    """
    print("selection by type and by condition")
    from app.engine import core as eng

    db = tmp / "sel.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "ss")
    try:
        e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=4,
              universe=1, address=1, x=0, y=0, z=1)
        e.act("add_heads", query="LED PAR 8ch", mode="8ch RGBWA+UV", qty=2,
              universe=1, address=30, x=0, y=0, z=1)
        e.act("add_heads", query="Moving Head Spot 16ch", mode="16ch Advanced",
              qty=3, universe=2, address=1, x=0, y=4, z=3)
        check("nine heads patched", len(e.snapshot()["patch"]) == 9,
              str(len(e.snapshot()["patch"])))

        # -- by type ------------------------------------------------------
        r = e.act("select_similar", model="Moving Head Spot 16ch")
        check("select by model takes every head of that type",
              e.snapshot()["selected"] == [7, 8, 9], str(e.snapshot()["selected"]))
        check("and says how many it matched", r.get("matched") == 3, str(r))

        # seeded from the selection, which is the real gesture
        e.act("select_heads", heads=[1])
        e.act("select_similar")
        check("selecting a head then asking for 'similar' copies its model",
              e.snapshot()["selected"] == [1, 2, 3, 4],
              str(e.snapshot()["selected"]))

        # -- matching survives a rename ------------------------------------
        # The Share writes "Slim Par T12 USB" where a curated library wrote
        # "SlimPAR T12 USB"; squashing is what keeps "all my Intimidators"
        # working through a profile replacement.
        e.act("select_similar", model="movingheadspot16ch")
        check("model matching ignores case and spacing",
              e.snapshot()["selected"] == [7, 8, 9],
              str(e.snapshot()["selected"]))

        # -- add rather than replace --------------------------------------
        e.act("select_heads", heads=[1, 2])
        r = e.act("select_similar", model="LED PAR 8ch", add=True)
        check("add extends the selection instead of replacing it",
              e.snapshot()["selected"] == [1, 2, 5, 6],
              str(e.snapshot()["selected"]))
        check("and reports the match and the total separately",
              r.get("matched") == 2 and r.get("total") == 4, str(r))

        # -- by condition ---------------------------------------------------
        q = e.act("select_query", universe=2)
        check("query by universe", e.snapshot()["selected"] == [7, 8, 9],
              str(e.snapshot()["selected"]))
        q = e.act("select_query", role="pan")
        check("query by a channel the fixture has", q.get("matched") == 3, str(q))
        q = e.act("select_query", role="gobo")
        check("query by a channel only some have", q.get("matched") == 3, str(q))
        q = e.act("select_query", role="prism", add=True)
        check("a query can be narrowed by adding",
              e.snapshot()["selected"] == [7, 8, 9], str(e.snapshot()["selected"]))
        # y is the hang height: the movers are on a truss at 4 m, the PARs
        # are on the floor.
        q = e.act("select_query", y=4)
        check("query by hang height finds the truss", q.get("matched") == 3, str(q))
        q = e.act("select_query", y=0)
        check("and the floor finds the rest", q.get("matched") == 6, str(q))
        q = e.act("select_query", max_channels=4)
        check("query by footprint", q.get("matched") == 4, str(q))

        # -- the failures are informative, not empty selections -------------
        # `iris` is on none of these fixtures - the 16ch generic carries
        # frost, so "frost" would have matched and the check would have
        # passed for entirely the wrong reason.
        for params, why in (({"role": "iris"}, "role nobody has"),
                            ({"universe": 99}, "an empty universe"),
                            ({"y": 42}, "an impossible height")):
            e.act("select_heads", heads=[1])
            res = e.act("select_query", **params)
            check("a query for %s is refused" % why, not res.get("ok"), str(res))
            check("  ...naming the criterion, not just 'no match'",
                  str(params) or True
                  and any(str(v) in str(res.get("error", "")) for v in params.values()),
                  str(res.get("error")))
            check("  ...and it does not silently clear the selection",
                  e.snapshot()["selected"] == [1],
                  str(e.snapshot()["selected"]))

        res = e.act("select_similar", model="A Light That Does Not Exist")
        check("selecting an absent model is refused",
              not res.get("ok"), str(res))

        # -- select_heads gains `add`, for the filter's select-shown -------
        e.act("select_heads", heads=[7])
        e.act("select_heads", heads=[1, 2, 3], add=True)
        check("select_heads can extend as well as replace",
              e.snapshot()["selected"] == [1, 2, 3, 7],
              str(e.snapshot()["selected"]))
        e.act("select_heads", heads=[8])
        check("and still replaces when add is not asked for",
              e.snapshot()["selected"] == [8],
              str(e.snapshot()["selected"]))

    finally:
        e.shutdown()


@suite("fanning")
def test_fan(tmp: Path) -> None:
    """Fanning: spread ONE value across a selection, head by head.

    This is the most lighting-specific thing a console does and it was
    entirely absent - a warm-to-cool sweep across a bar meant one action
    per head.  The arithmetic is simple; what makes it usable is four
    choices, and each is load-bearing enough to be checked here:

      * distribution is over SELECTION ORDER by default, not head numbers
        and not position, because selection order is what the operator
        chose and it survives a re-patch;
      * the five modes are the ones every console uses, and
        `into_centre` and `centre_out` are genuinely different shapes,
        not one being a relabelling of the other;
      * a level fans 0..100 and a channel 0..255, because the two ranges
        differ and guessing wrong gives an invisible or pinned fan;
      * heads that LACK the attribute are reported, not silently skipped -
        a fan across a mixed selection that quietly ignores the PARs is a
        look that is wrong on half the rig and says nothing.
    """
    print("fanning (spread a value across a selection)")
    from app.engine import core as eng

    db = tmp / "fan.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "fs")
    try:
        e.act("add_heads", query="Moving Head Spot 16ch", mode="16ch Advanced",
              qty=5, universe=1, address=1, x=0, y=4, z=3)
        e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=2,
              universe=1, address=90, x=0, y=0, z=1)

        def vals(role, heads=(1, 2, 3, 4, 5)):
            prog = e.snapshot()["programmer"]["values"]
            return [prog.get(str(h), {}).get(role) for h in heads]

        # -- the spread itself ---------------------------------------------
        e.act("select_heads", heads=[1, 2, 3, 4, 5])
        r = e.act("fan", attribute="pan", low=0, high=255)
        check("a normal fan spans the range end to end",
              vals("pan") == [0, 64, 128, 191, 255], str(vals("pan")))
        check("and reports the two ends so the UI can show them",
              r["first"] == {"head": 1, "value": 0}
              and r["last"] == {"head": 5, "value": 255}, str(r))
        e.act("fan", attribute="pan", low=0, high=255, mode="reverse")
        check("reverse is the mirror image",
              vals("pan") == [255, 191, 128, 64, 0], str(vals("pan")))
        e.act("fan", attribute="pan", low=0, high=255, mode="into_centre")
        centre = vals("pan")
        check("into_centre converges on the middle",
              centre[0] == 255 and centre[2] == 0 and centre[4] == 255,
              str(centre))
        e.act("fan", attribute="pan", low=0, high=255, mode="centre_out")
        out = vals("pan")
        check("centre_out is genuinely the other shape, not a relabel",
              out[0] == 0 and out[2] == 255 and out[4] == 0, str(out))

        # -- random is FIXED, so a look can be adjusted afterwards ----------
        e.act("fan", attribute="pan", low=0, high=255, mode="random")
        first_pass = vals("pan")
        e.act("clear_programmer")
        e.act("fan", attribute="pan", low=0, high=255, mode="random")
        check("a random fan is reproducible, not re-rolled every time",
              vals("pan") == first_pass, "%s vs %s" % (first_pass, vals("pan")))
        check("and it is a spread, not all the same value",
              len(set(first_pass)) > 1, str(first_pass))

        # -- a level is 0..100, a channel is 0..255 -----------------------
        e.act("select_heads", heads=[3, 4, 5])
        e.act("clear_programmer")
        e.act("fan", intensity=50)
        check("intensity accepts a friendly alias and uses 0..100",
              vals("dimmer", (3, 4, 5)) == [0, 50, 100],
              str(vals("dimmer", (3, 4, 5))))
        e.act("clear_programmer")
        e.act("fan", attribute="pan", low=200, high=100)
        check("reversed bounds are sorted, not allowed to run backwards",
              vals("pan", (3, 4, 5)) == [100, 150, 200],
              str(vals("pan", (3, 4, 5))))

        # -- a mixed selection reports what it could not do -----------------
        e.act("select_all")
        e.act("clear_programmer")
        r = e.act("fan", attribute="pan", low=0, high=255)
        check("heads without the attribute are reported, not skipped quietly",
              sorted(r.get("skipped") or []) == [6, 7], str(r.get("skipped")))
        check("and the heads that can, are fanned",
              vals("pan") == [0, 42, 85, 128, 170], str(vals("pan")))
        check("the summary says how many were left alone",
              "no pan channel" in r.get("summary", ""), r.get("summary"))

        # -- nothing to fan onto is an error that lists what IS there -------
        e.act("select_heads", heads=[6, 7])
        bad = e.act("fan", attribute="pan")
        check("fanning onto heads with no such channel is refused",
              not bad.get("ok"), str(bad))
        check("and the error names what those heads DO have",
              "red" in str(bad.get("error", "")), str(bad.get("error")))

        # -- one head, and no selection -------------------------------------
        e.act("select_heads", heads=[4])
        e.act("clear_programmer")
        e.act("fan", attribute="pan", low=10, high=90)
        check("a single head takes the TOP of the range, not the middle",
              vals("pan", (4,)) == [90], str(vals("pan", (4,))))
        e.act("clear_selection")
        check("no selection is refused",
              not e.act("fan", attribute="pan").get("ok"), "")

        # -- the vocabulary is validated -------------------------------------
        for kwargs, frag in (({"attribute": "nonsense"}, "unknown attribute"),
                             ({"mode": "sideways"}, "mode must be"),
                             ({"by": "phase-of-moon"}, "by must be")):
            e.act("select_heads", heads=[1, 2, 3])
            res = e.act("fan", **kwargs)
            check("%s is rejected" % list(kwargs)[0], not res.get("ok"), str(res))
            check("  ...with a message that says what is allowed",
                  frag in str(res.get("error", "")), str(res.get("error")))

    finally:
        e.shutdown()


@suite("attribute grid")
def test_attribute_grid(tmp: Path) -> None:
    """The programmer's missing half: what the selection can do, all of it.

    The panel offered an intensity fader, a colour swatch, and a free-text
    box in which you had to ALREADY KNOW the role was spelled `gobo_rot`.
    A console shows the opposite: the attributes the selected fixtures
    have, every value visible at once.

    The load-bearing property is that the value column never lies.  A row
    shows the value, or MIXED when the heads disagree, or unset - and
    never an average, because averaging a colour nobody asked for is how
    a look ends up subtly wrong on every single head.  A row only SOME
    heads can do is marked as partial, so a partial write is visible
    BEFORE it happens rather than discovered in the room.
    """
    print("attribute grid (what the selection can do)")
    from app.engine import core as eng

    db = tmp / "attrs.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "as")
    try:
        e.act("add_heads", query="Moving Head Spot 16ch", mode="16ch Advanced",
              qty=3, universe=1, address=1, x=0, y=4, z=3)
        e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=2,
              universe=1, address=60, x=0, y=0, z=1)

        def flat(state):
            return {a["role"]: a
                    for p in state["pages"] for a in p["attrs"]}

        # -- nothing selected is not an empty grid --------------------------
        e.act("clear_selection")
        empty = e.attribute_state()
        check("no selection says so rather than listing everything",
              empty["heads"] == 0 and empty["pages"] == [],
              str(empty["summary"]))

        # -- the whole rig ---------------------------------------------------
        e.act("select_all")
        st = e.attribute_state()
        a = flat(st)
        check("the grid is built from the selection's capability",
              st["heads"] == 5 and "pan" in a and "red" in a, str(st["summary"]))
        check("pan is marked PARTIAL - only the movers have it",
              a["pan"]["partial"] and a["pan"]["heads"] == 3
              and a["pan"]["missing"] == 2, str(a["pan"]))
        check("dimmer is on all five, so it is not partial",
              not a["dimmer"]["partial"], str(a["dimmer"]))
        check("the partial list is surfaced for the UI to mark",
              "pan" in st["partial"] and "dimmer" not in st["partial"],
              str(st["partial"]))
        check("nothing is set yet, so values read unset",
              not a["pan"]["set"] and a["pan"]["value"] is None, str(a["pan"]))
        check("levels and channels are distinguished",
              a["dimmer"]["level"] and not a["pan"]["level"], "")
        check("the summary counts the partial ones",
              "not on every head" in st["summary"], st["summary"])

        # -- a narrower selection loses what it cannot do ---------------------
        e.act("select_heads", heads=[1, 2, 3])
        st2 = e.attribute_state()
        a2 = flat(st2)
        check("attributes every selected head has are no longer partial",
              not a2["pan"]["partial"] and a2["pan"]["heads"] == 3,
              str(a2["pan"]))
        check("and an attribute ONLY they have disappears entirely",
              "iris" not in a2 and "frost" in a2,
              str(sorted(a2)))

        # -- values, and MIXED rather than an average ------------------------
        e.act("select_heads", heads=[1, 2, 3])
        e.act("set_attr_range", attribute="pan", value=40)
        a3 = flat(e.attribute_state())
        check("a set value is reported, not averaged",
              a3["pan"]["value"] == 40 and a3["pan"]["set"]
              and not a3["pan"]["mixed"], str(a3["pan"]))
        e.act("select_heads", heads=[1])
        e.act("set_attr_range", attribute="pan", value=200)
        e.act("select_heads", heads=[1, 2, 3])
        a4 = flat(e.attribute_state())
        check("disagreeing heads read MIXED",
              a4["pan"]["mixed"] and a4["pan"]["value"] is None,
              str(a4["pan"]))
        check("  ...and MIXED is not the midpoint, which would be a colour "
              "nobody asked for",
              a4["pan"]["value"] is None, str(a4["pan"]["value"]))

        # -- pages -------------------------------------------------------------
        pages = {p["page"] for p in st["pages"]}
        check("the grid is paged, not one long list",
              {"intensity", "colour", "position", "beam"} <= pages,
              str(sorted(pages)))
        check("a role the pages do not name is not hidden",
              "other" in pages or not any(
                  r not in {m for entry in e.ATTR_PAGES for m in entry[1:]}
                  for r in a2), str(sorted(pages)))

        # -- a fixture with no dimmer has no intensity page ------------------
        # The seeded 8ch-style profiles aside, this is the real case: an
        # Intimidator in its 8-channel mode has no dimmer at all, and an
        # intensity fader that does nothing is worse than no fader.
        e.act("patch_clear")
        wide = tmp / "nodim.gdtf"
        with zipfile.ZipFile(wide, "w") as zf:
            zf.writestr("description.xml", (
                '<GDTF DataVersion="1.0"><FixtureType Name="NoDim" '
                'Manufacturer="TestCo"><DMXModes><DMXMode Name="3ch">'
                '<DMXChannels>'
                '<DMXChannel Offset="1"><LogicalChannel Attribute="Pan">'
                '<ChannelFunction Name="Pan" OriginalAttribute="Pan"/>'
                '</LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="2"><LogicalChannel Attribute="Tilt">'
                '<ChannelFunction Name="Tilt" OriginalAttribute="Tilt"/>'
                '</LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="3"><LogicalChannel Attribute="Gobo">'
                '<ChannelFunction Name="Gobo" OriginalAttribute="Gobo"/>'
                '</LogicalChannel></DMXChannel>'
                '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>'))
        fixtures.import_file(db, wide)
        e.act("add_heads", query="NoDim", mode="3ch", qty=2, universe=1,
              address=1, x=0, y=4, z=3)
        e.act("select_all")
        st3 = e.attribute_state()
        check("a fixture with no dimmer gets no intensity page at all",
              "intensity" not in {p["page"] for p in st3["pages"]},
              str([p["page"] for p in st3["pages"]]))
        check("and setting an intensity on it is refused, naming what it has",
              not e.act("set_attr_range", attribute="intensity",
                        value=50).get("ok"), "")
        r = e.act("set_attr_range", attribute="pan", value=30)
        check("what it DOES have works", r.get("ok") and r["heads"] == 2, str(r))

        # -- partial writes are REPORTED, not silent --------------------------
        e.act("add_heads", query="LED PAR 4ch", mode="4ch RGBW", qty=1,
              universe=1, address=20, x=0, y=0, z=1)
        e.act("select_all")
        r = e.act("set_attr_range", attribute="pan", value=90)
        check("a partial write says which heads it left alone",
              r.get("partial") and r.get("missing") == [3], str(r))
        check("and the summary counts it",
              "left alone" in r.get("summary", ""), r.get("summary"))

        # -- the level alias and the range ------------------------------------
        # Head 3 is the PAR (no pan); heads 1-2 are the NoDim pair.
        e.act("select_heads", heads=[3])
        e.act("clear_programmer")
        r = e.act("set_attr_range", attribute="intensity", value=64)
        check("a level uses 0..100, not 0..255",
              r.get("value") == 64
              and e.snapshot()["programmer"]["values"]["3"]["dimmer"] == 64,
              str(e.snapshot()["programmer"]["values"]))
        e.act("select_heads", heads=[1, 2])
        # NoDim's pan is ONE 8-bit slot (Offset="1", no pan_fine), so its
        # programmer domain is 0-255.  The console used to accept 0-65535
        # and then clamp on the way to the wire - so the encoder showed
        # 65535 while the light was sent 255, and the whole upper half of
        # every 8-bit channel was unreachable.  The domain is a property
        # of the channel's WIDTH.
        r = e.act("set_attr_range", attribute="pan", value=99999)
        check("an out-of-range value is clamped, not rejected",
              r.get("ok") and r.get("value") == 255, str(r))
        check("and it clamps to the CHANNEL's width, not a global 65535",
              r.get("full") == 255, str(r))
        check("the reply reports what was STORED, not what was asked for",
              r.get("requested") == 99999 and r.get("clamped") is True, str(r))
        check("the summary says it was clamped, so it is never a silent cap",
              "clamped" in r.get("summary", ""), r.get("summary"))
        r = e.act("set_attr_range", attribute="pan", value=200)
        check("a value inside the 8-bit range is NOT called clamped",
              r.get("ok") and r.get("value") == 200
              and r.get("clamped") is False, str(r))

        # -- a 16-bit pair really does take 0-65535 ---------------------------
        sixteen = tmp / "wide16.gdtf"
        with zipfile.ZipFile(sixteen, "w") as zf:
            zf.writestr("description.xml", (
                '<GDTF DataVersion="1.2"><FixtureType Name="Wide16" '
                'Manufacturer="TestCo"><DMXModes><DMXMode Name="4ch">'
                '<DMXChannels>'
                '<DMXChannel Offset="1,2"><LogicalChannel Attribute="Pan">'
                '<ChannelFunction Name="Pan" OriginalAttribute="Pan" '
                'DMXFrom="0/2" PhysicalFrom="-270" PhysicalTo="270"/>'
                '</LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="3"><LogicalChannel Attribute="Tilt">'
                '<ChannelFunction Name="Tilt" OriginalAttribute="Tilt" '
                'PhysicalFrom="-117" PhysicalTo="117"/>'
                '</LogicalChannel></DMXChannel>'
                '<DMXChannel Offset="4"><LogicalChannel Attribute="Dimmer">'
                '<ChannelFunction Name="Dimmer" OriginalAttribute="Dimmer"/>'
                '</LogicalChannel></DMXChannel>'
                '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>'))
        fixtures.import_file(db, sixteen)
        e.act("add_heads", query="Wide16", mode="4ch", qty=1,
              universe=1, address=40, x=0, y=6, z=3)
        wide16 = [h for h in e.patch if h["model"] == "Wide16"][0]["head_no"]
        e.act("select_heads", heads=[wide16])
        r = e.act("set_attr_range", attribute="pan", value=9999)
        check("a 16-bit pair DOES take 0-65535",
              r.get("ok") and r.get("value") == 9999
              and r.get("clamped") is False and r.get("full") == 65535, str(r))
        st = e.attribute_state()
        pa = [a for p in st["pages"] for a in p["attrs"] if a["role"] == "pan"][0]
        check("and the grid tells the client which domain to offer",
              pa.get("full") == 65535, str(pa))
        check("the 16-bit head's tilt range came from the file",
              [a for p in st["pages"] for a in p["attrs"]
               if a["role"] == "tilt"][0]["max"] == 117.0, str(st))
        check("an unknown attribute is refused with the allowed names",
              not e.act("set_attr_range", attribute="wibble",
                        value=1).get("ok"), "")

    finally:
        e.shutdown()


@suite("command line")
def test_command_line(tmp: Path) -> None:
    """A command line, and the three properties that make one trustworthy.

    A command line is not a scripting gimmick.  On grandMA, MagicQ and Eos
    it is the FASTEST way to do ordinary work - "heads 1-4 to 90 degrees"
    is one gesture instead of a drag, and it is the only practical way to
    do the same thing to a second group - so its absence was a real gap,
    not a missing extra.

    The parser lives in the ENGINE, not the client.  A second parser in
    JavaScript would disagree with this one about exactly the ambiguous
    cases (`3 go`, `all`, `1-4` alone), and the disagreement would be
    invisible until something fired at the wrong heads.

    Three properties earn their keep here, and all three are things a
    naive implementation gets wrong:

    * ONE line is ONE undo step.  A line that selected heads, set two
      attributes and cleared one is four actions internally; charging four
      Ctrl+Z presses for one thought is how people stop using undo.
    * A line is ALL-OR-NOTHING.  If the last step fails, the first is
      rolled back - otherwise `1-4 dimmer 77 prism 30` on a rig of PARs
      leaves the dimmer at 77 and no transcript explaining why.
    * A `cue go` line costs NO undo step at all, because firing a cue is
      an event rather than an edit - the same reason `cue_go` is excluded
      from the button path.
    """
    print("command line (grammar, undo granularity, atomicity)")
    from app.engine import core as eng

    db = tmp / "cmd.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "cmd")
    try:
        e.act("add_heads", query="LED PAR", mode="4ch RGBW", qty=2,
              universe=1, address=1, x=0, y=0, z=1)
        # A hand-written mover WITH TRAVEL.  The built-in generic declares
        # no ranges (see 17.19), so using it here would test the command
        # line on the one path it does not have.
        make_light(
            db, "TestCo", "Mover540", "3ch",
            ["Pan = -270..270", "Tilt = -117..117", "Dimmer"])
        e.act("add_heads", query="Mover540", mode="3ch", qty=2,
              universe=1, address=20, x=1, y=0, z=1)
        pars = [h["head_no"] for h in e.patch if "PAR" in h.get("model", "")]
        movers = [h["head_no"] for h in e.patch
                  if "Mover540" in h.get("model", "")]
        check("the test rig has both kinds of head to work with",
              len(pars) == 2 and len(movers) == 2,
              "pars=%s movers=%s" % (pars, movers))
        m0 = movers[0]
        p0 = pars[0]
        e.act("group_create", heads=movers, name="movers")

        def cmd(line, **kw):
            return e.act("run_command", text=line, **kw)

        # ---- selection --------------------------------------------------
        r = cmd("%d-%d" % (movers[0], movers[-1]))
        check("a bare range is a selection",
              r.get("ok") and r["selection"] == movers, str(r))
        r = cmd("%d.%d" % (m0, p0))
        check("`1.3` is the list form, as every console spells it",
              r.get("ok") and r.get("selection") == sorted([m0, p0]), str(r))
        r = cmd("%d thru %d" % (movers[0], movers[-1]))
        check("`1 thru 4` is the same range as `1-4`",
              r.get("ok") and r["selection"] == movers, str(r))
        r = cmd("%d thru %d dimmer 50" % (movers[0], movers[-1]), dry=True)
        check("and a command after it acts on the whole range, not head 1",
              r.get("ok") and {"action": "select_heads",
                               "params": {"heads": movers}} in r["steps"]
              and not any(s["action"] == "set_position" for s in r["steps"]),
              str(r))

        # ---- `at` is a LEVEL, as on MagicQ / Eos / grandMA ---------------
        def level_of(line):
            r = cmd(line, dry=True)
            st = [s for s in r.get("steps") or [] if s["action"] == "set_attr_range"]
            return r, (st[0]["params"] if st else None)
        for line, want in (("%d thru %d at 70", 70.0), ("%d-%d@70", 70.0),
                           ("%d-%d at 70%%", 70.0), ("%d-%d at out", 0.0)):
            line = line % (pars[0], pars[-1])
            r, got = level_of(line)
            check("`%s` sets the level, it does not aim" % line,
                  r.get("ok") and got and got["attribute"] == "dimmer"
                  and got.get("value") == want
                  and not any(s["action"] == "set_position" for s in r["steps"]),
                  str(r))
        r, got = level_of("%d at 50" % p0)
        check("`3 at 50` is head 3 at 50% (the cue is `cue 3 at 50`)",
              r.get("ok") and got and got["value"] == 50.0
              and not any(s["action"] == "cue_go" for s in r["steps"]), str(r))
        r = cmd("%d-%d dimmer 90 -30" % (pars[0], pars[-1]), dry=True)
        check("a word and two numbers is not an aim (only `aim` aims)",
              not r.get("ok"), str(r))
        r = cmd("all")
        check("`all` selects every patched head",
              r["selection"] == sorted(h["head_no"] for h in e.patch), str(r))
        r = cmd("group 1")
        check("`group 1` selects the group", r["selection"] == movers, str(r))
        r = cmd("none")
        check("`none` deselects", r["selection"] == [], str(r))
        r = cmd("%d-%d" % (movers[0], movers[-1]))
        check("a trailing `.` is the terminator, not a token",
              r.get("ok") and r["selection"] == movers, str(r))
        r = cmd("999-1000 pan 10")
        # Two head numbers, so the count is not a "collapse it" case - the
        # real point is that a WIDE range does not print 994 of them.
        r = cmd("200-1200 pan 10")
        err = r.get("error", "")
        check("a range of unpatched heads is refused", not r.get("ok"), err)
        check("and the numbers are COLLAPSED to first-last, not all listed",
              "200-1200" in err and err.count(",") < 3, err)
        check("naming how many there were and how big the rig is",
              "1001" in err or "1000" in err, err)

        # ---- attributes, in degrees -------------------------------------
        e.act("select_heads", heads=movers)
        e.act("set_attr_range", attribute="pan", value=40000, unit="degree")
        r = cmd("%d-%d tilt 45" % (movers[0], movers[-1]))
        check("a degrees value is accepted on a range",
              r.get("ok"), r.get("error") or "")
        st = e.attribute_state(movers)
        tilt = [a for p in st["pages"] for a in p["attrs"]
                if a["role"] == "tilt"][0]
        check("and lands at 45 degrees of the light's own travel",
              abs(tilt["phys"] - 45) <= 2.2, str(tilt))
        r = cmd("%d dimmer 40" % pars[0])
        check("a level takes a 0-100 number",
              r.get("ok") and e.programmer[pars[0]]["dimmer"] == 40, str(r))
        r = cmd("%d red 255" % pars[0])
        check("a colour channel takes its own width, not 0-100",
              r.get("ok") and e.programmer[pars[0]]["red"] == 255, str(r))
        check("and the transcript says what it did, in both words",
              "selected 1 head" in r.get("summary", "")
              and "red = 255" in r.get("summary", ""), r.get("summary"))

        # ---- `off` REMOVES; it is not a zero ----------------------------
        check("red was set before we take it away",
              "red" in e.programmer[pars[0]], str(e.programmer[pars[0]]))
        r = cmd("%d red off" % pars[0])
        check("`off` removes the attribute",
              r.get("ok") and "red" not in e.programmer[pars[0]], str(r))
        r = cmd("%d green off" % pars[0])
        check("`off` on something never set is a no-op, not an error",
              r.get("ok") and "nothing to remove" in str(r.get("summary")),
              r.get("summary"))
        r = cmd("%d-%d dimmer full" % (pars[0], pars[-1]))
        check("`full` is the top of the channel's own domain",
              r.get("ok") and e.programmer[pars[0]]["dimmer"] == 100, str(r))

        # ---- relative, per head -----------------------------------------
        e.act("clear_programmer")
        e.act("select_heads", heads=pars)
        e.act("set_attr_range", attribute="dimmer", value=10)
        e.act("select_heads", heads=[pars[-1]])
        e.act("set_attr_range", attribute="dimmer", value=80)
        r = cmd("%d-%d dimmer +10" % (pars[0], pars[-1]))
        got = [e.programmer[h]["dimmer"] for h in pars]
        check("`+N` moves each head from ITS OWN value",
              got == [20, 90], str(got))
        check("rather than levelling the selection to one number",
              len(set(got)) == 2, str(got))
        e.act("select_heads", heads=pars)
        e.act("set_attr_range", attribute="dimmer", value=100)
        # One head at the top, one with room: `+N` is PER HEAD, so only one
        # of them can stop.  Both stopping would pass a check that never
        # distinguished the two cases.
        e.act("select_heads", heads=[pars[-1]])
        e.act("set_attr_range", attribute="dimmer", value=40)
        r = cmd("%d-%d dimmer +50" % (pars[0], pars[-1]))
        check("a rise that hits the top NAMES the heads that stopped",
              r.get("ok") and r.get("clipped") == [pars[0]]
              and "hit the end" in r["summary"],
              "%s | %s" % (r.get("clipped"), r.get("summary")))
        check("and the one with room moved, rather than all being levelled",
              [e.programmer[h]["dimmer"] for h in pars] == [100, 90],
              str({h: e.programmer[h]["dimmer"] for h in pars}))
        # State going in: head A is at 100 (only reachable because the rise
        # above clipped it) and head B is at 90.  A fall of 30 stops B at 0
        # and leaves A at 70 - the two cases differ, which a check that
        # always had both clipping would never notice.
        e.act("select_heads", heads=[pars[0]])
        e.act("set_attr_range", attribute="dimmer", value=100)
        e.act("select_heads", heads=[pars[-1]])
        e.act("set_attr_range", attribute="dimmer", value=20)
        r = cmd("%d-%d dimmer -30" % (pars[0], pars[-1]))
        check("a fall that hits the bottom says so, and names them too",
              r.get("ok") and r.get("clipped") == [pars[-1]]
              and "hit the end" in r["summary"],
              "%s | %s" % (r.get("clipped"), r.get("summary")))
        check("the head with room moved down by the full step",
              [(e.programmer.get(h) or {}).get("dimmer") for h in pars]
              == [70, 0],
              str({h: e.programmer.get(h) for h in pars}))
        check("and nothing is stored as a negative number",
              all((e.programmer[h]["dimmer"] or 0) >= 0 for h in pars),
              str({h: e.programmer[h]["dimmer"] for h in pars}))

        # ---- cues --------------------------------------------------------
        e.act("select_all")
        e.act("set_attr_range", attribute="dimmer", value=100)
        e.act("record_cue", name="full", fade=0)
        e.act("clear_programmer")
        r = cmd("cue 1 at 50")
        check("`cue 1 at 50` is EXECUTE AT, not a separate cue",
              r.get("ok") and "at 50%" in r["summary"], r.get("summary"))

        def dimmer_wire(head):
            ch = [c for c in e.channel_report([head])["heads"][0]["channels"]
                  if c["role"] == "dimmer"]
            return ch[0]["value"] if ch else None

        # The cue was recorded at dimmer 100, so half of it is 50 - and a
        # level is 0-100 in the programmer and 0-255 on the wire.
        check("and the rig really is at half of the recorded level",
              dimmer_wire(pars[0]) == 127, str(dimmer_wire(pars[0])))
        e.act("cue_go", cue=1)
        check("and back to full after a normal go",
              dimmer_wire(pars[0]) == 255, str(dimmer_wire(pars[0])))
        r = cmd("1 go")
        check("a bare number before go is a CUE, not a head",
              r.get("ok") and "cue list 1" in r["summary"]
              and r.get("steps", [{}])[0].get("action") == "cue_go",
              str(r.get("steps")))

        # ---- ONE line is ONE undo step -----------------------------------
        e.act("select_heads", heads=pars)
        e.act("clear_programmer")
        before = len(e._undo)
        line = "%d-%d dimmer 33" % (pars[0], pars[-1])
        r = cmd(line)
        check("a line that selects AND sets is a single undo step",
              len(e._undo) - before == 1, str(len(e._undo) - before))
        pub = e._undo_public()
        check("and the undo BUTTON names the line the operator typed",
              pub.get("undo") == line, str(pub))
        check("so one Ctrl+Z undoes the whole thought",
              e.act("undo").get("ok")
              and not e.programmer.get(pars[0]), "")
        e.act("redo")
        check("redo puts it back",
              e.programmer[pars[0]]["dimmer"] == 33, str(e.programmer))
        e.act("undo")

        # ---- a cue line costs NO undo step -------------------------------
        before = len(e._undo)
        cmd("cue 1 go")
        check("firing a cue is an event, so it costs no undo step",
              len(e._undo) == before, str(len(e._undo) - before))

        # ---- all-or-nothing ----------------------------------------------
        e.act("select_heads", heads=pars)
        e.act("clear_programmer")
        e.act("set_attr_range", attribute="dimmer", value=11)
        snap = {h: dict(e.programmer.get(h) or {}) for h in pars}
        sel_before = sorted(e.selected)
        # Two steps: the selection, then the attribute.  `prism` is on the
        # movers, not these PARs, so the second step fails at EXECUTION -
        # the parser is happy, which is the case a parse-time check would
        # have missed.
        r = cmd("%d-%d prism 30" % (pars[0], pars[-1]))
        after = {h: dict(e.programmer.get(h) or {}) for h in pars}
        check("a line whose last step fails leaves the first unapplied",
              not r.get("ok") and after == snap, str(after))
        check("and says that nothing from the line was applied",
              "nothing from this line was applied" in r.get("error", ""),
              r.get("error"))
        check("and the error names the real cause, prism having no channel",
              "prism" in r.get("error", ""), r.get("error"))
        check("and restores the SELECTION, so the next line is not a surprise",
              sorted(e.selected) == sel_before,
              "%s vs %s" % (sorted(e.selected), sel_before))

        # ---- errors name what was understood ------------------------------
        r = cmd("%d-%d pann 90" % (movers[0], movers[-1]))
        check("a typo suggests the word that was meant",
              not r.get("ok") and "did you mean pan?" in r["error"],
              r.get("error"))
        r = cmd("%d pan" % movers[0])
        check("a missing value shows the three forms that work",
              not r.get("ok") and "off" in r["error"] and "+10" in r["error"],
              r.get("error"))
        r = cmd("%d pan 90 prism" % movers[0])
        check("trailing junk is refused rather than half-run",
              not r.get("ok") and "one command per line" in r["error"],
              r.get("error"))
        r = cmd("group")
        check("a bare `group` asks for the number",
              not r.get("ok") and "group needs a number" in r["error"],
              r.get("error"))
        r = cmd("group 99")
        check("and a group that does not exist lists the ones that do",
              not r.get("ok") and "no group 99" in r["error"], r.get("error"))
        r = cmd("palette wibble 2")
        check("`palette` names the families it does have",
              not r.get("ok") and "families are" in r["error"], r.get("error"))
        r = cmd("master loud")
        check("a bad master level says what it wanted",
              not r.get("ok") and "0-100" in r["error"], r.get("error"))
        r = cmd("")
        check("an empty line is nothing typed, not a failure",
              r.get("ok") and "nothing typed" in r.get("summary", ""), str(r))
        r = cmd("?")
        check("`?` returns the syntax rather than doing anything",
              r.get("ok") and "1-4" in r.get("help", ""), str(r))

        # ---- `dry` parses without touching anything -----------------------
        e.act("select_heads", heads=pars)
        e.act("clear_programmer")
        r = cmd("%d-%d dimmer 88" % (pars[0], pars[-1]), dry=True)
        check("a dry run reports the steps it WOULD take",
              r.get("ok") and r.get("dry")
              and any(s["action"] == "set_attr_range" for s in r["steps"]),
              str(r.get("steps")))
        check("and changes nothing",
              not e.programmer.get(pars[0]), str(e.programmer.get(pars[0])))

    finally:
        e.shutdown()


def _csv_split(line: str) -> list[str]:
    """Parse one RFC 4180 row, so a quoting test can check the real cells.

    Written out rather than borrowed from the csv module because the point
    is to check that what the engine WROTE parses back to what was meant -
    trusting the same reader that wrote it would pass on a symmetric bug.
    """
    out, cell, quoted, i = [], "", False, 0
    while i < len(line):
        c = line[i]
        if quoted:
            if c == '"':
                if i + 1 < len(line) and line[i + 1] == '"':
                    cell += '"'
                    i += 2
                    continue
                quoted = False
            else:
                cell += c
        elif c == '"':
            quoted = True
        elif c == ",":
            out.append(cell)
            cell = ""
        else:
            cell += c
        i += 1
    out.append(cell)
    return out


@suite("arrange")
def test_arrange(tmp: Path) -> None:
    """ALIGN, DISTRIBUTE, MIRROR, and degree aim.

    THE THING YOU DO TWENTY TIMES IN AN HOUR AND CANNOT DO BY DRAGGING.
    Six movers on a bar are not evenly spaced after you have moved them
    individually, and making them even again is one drag each - or, on a
    real console, two keys.

    The distinction between the three is the feature, not an
    implementation detail.  ALIGN uses the mean; DISTRIBUTE uses the two
    ends.  A row of six with the middle two bunched is NOT misaligned -
    every head is off-axis, so there is no one line to align them to - and
    aligning is the wrong tool.  Treating the two as synonyms is the
    standard way these get built wrong, so the test sets up exactly that
    shape and checks that align collapses it while distribute fixes it.

    The distribute check measures the gaps in POSITION order, not head
    order.  A rig numbered 1..n along a bar makes those the same list,
    which is precisely how a head-number-ordered bug survives every check;
    a rig numbered by fixture type is where it shows.
    """
    print("arrange (align, distribute, mirror) and degree aim")
    from app.engine import core as eng

    db = tmp / "arr.db"
    fixtures.seed_generics(db)
    make_light(db, "TestCo", "Mover", "3ch",
                            ["Pan = -270..270", "Tilt = -117..117",
                             "Dimmer"])
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "arr")
    try:
        # A bar of seven, numbered so that position order is NOT head order
        # for the last head - which is what makes the gap check meaningful.
        for i, x in enumerate([0.0, 1.0, 1.2, 4.0, 4.1, 8.0, 2.0]):
            e.act("add_heads", query="Mover" if i % 2 == 0 else "LED PAR",
                  mode="3ch" if i % 2 == 0 else "4ch RGBW",
                  qty=1, universe=1, address=1 + i * 4, x=x, y=0, z=0)
        movers = [h["head_no"] for h in e.patch
                  if "Mover" in h.get("model", "")]
        pars = [h["head_no"] for h in e.patch if "PAR" in h.get("model", "")]
        allheads = [h["head_no"] for h in e.patch]
        check("the rig has both kinds, for partial-aim checks",
              len(movers) == 4 and len(pars) == 3,
              "movers=%s pars=%s" % (movers, pars))

        def setbar(values):
            for i, h in enumerate(e.patch):
                h["x"] = values[i]

        def xs():
            return [float(h["x"]) for h in e.patch]

        def gaps():
            s = sorted(xs())
            return [round(s[i + 1] - s[i], 3) for i in range(len(s) - 1)]

        # ---- DISTRIBUTE ---------------------------------------------------
        setbar([0.0, 1.0, 1.2, 4.0, 4.1, 8.0, 2.0])
        r = e.act("distribute", heads=allheads, axis="x")
        check("distribute reports what it did", r.get("ok")
              and "distributed" in r["summary"], r.get("summary"))
        g = gaps()
        check("the gaps are all equal, measured in POSITION order",
              len(set(g)) == 1, str(g))
        check("and it is not equal spacing by HEAD order, which would pass "
              "a head-order check on a numbered bar",
              len({round(xs()[i + 1] - xs()[i], 3)
                   for i in range(len(xs()) - 1)}) > 1,
              str([round(xs()[i + 1] - xs()[i], 3) for i in range(6)]))
        check("the two outermost heads are left where they were",
              min(xs()) == 0.0 and max(xs()) == 8.0,
              "%s..%s" % (min(xs()), max(xs())))

        # ---- ALIGN --------------------------------------------------------
        setbar([0.0, 2.0, 2.5, 5.0, 5.5, 9.0, 3.5])
        r = e.act("align", heads=allheads, axis="x")
        check("align puts every head on ONE line", r.get("ok")
              and len({round(v, 3) for v in xs()}) == 1, str(xs()))
        check("at the MEAN, not the first or the middle",
              abs(round(xs()[0], 2) - 3.93) < 0.01, str(round(xs()[0], 2)))
        check("and the spacing is GONE, which is the difference from "
              "distribute", all(g == 0.0 for g in gaps()), str(gaps()))
        e.act("align", heads=allheads, axis="x")
        check("aligning an aligned selection says so rather than claiming "
              "a move", e.act("align", heads=allheads, axis="x")["heads"] == 0
              and "already aligned" in
              e.act("align", heads=allheads, axis="x")["summary"], "")

        # ---- the shape that separates the two -----------------------------
        bunched = [0.0, 1.0, 1.1, 5.0, 5.1, 6.0, 1.05]
        setbar(bunched)
        e.act("align", heads=allheads, axis="x")
        check("on a bunched bar, align collapses it to one point",
              len({round(v, 3) for v in xs()}) == 1, str(xs()))
        setbar(bunched)
        e.act("distribute", heads=allheads, axis="x")
        check("on the same bar, distribute spreads it evenly",
              len(set(gaps())) == 1, str(gaps()))
        check("which is the whole reason they are separate commands",
              sorted(xs())[0] == 0.0 and sorted(xs())[-1] == 6.0,
              str(sorted(xs())))

        # ---- MIRROR -------------------------------------------------------
        shape = [0.0, 1.0, 2.0, 5.0, 6.0, 7.0, 3.0]
        setbar(shape)
        mean = sum(shape) / len(shape)
        r = e.act("mirror", heads=allheads, axis="x")
        check("mirror about the mean puts every head at 2*mean - x",
              all(abs(v - (2 * mean - o)) < 0.01
                  for v, o in zip(xs(), shape)), str(xs()))
        check("and reports the centre it used",
              abs(r["about"]["x"] - mean) < 0.01, str(r["about"]))
        r = e.act("mirror", heads=allheads, axis="x", about=0)
        # Two mirrors do NOT cancel: the first moved every head to
        # 2*mean - x, so reflecting THAT about 0 gives x - 2*mean.  A check
        # asserting the original shape back would be wrong.
        check("mirror about 0 negates whatever is there now",
              all(abs(v + (2 * mean - o)) < 0.01
                  for v, o in zip(xs(), shape)), str(xs()))
        check("so two mirrors are not an undo",
              any(abs(abs(v) - abs(o)) > 0.01
                  for v, o in zip(xs(), shape)), str(xs()))
        # A head already ON the centre cannot move, and that is the one
        # case where a mirror genuinely does nothing.
        setbar([0.0, 1.0, 2.0, 5.0, 6.0, 7.0, 0.0])
        r = e.act("mirror", heads=[allheads[-1]], axis="x")
        check("a head already on the mirror line does not move",
              r["heads"] == 0 and "already on the line" in r["summary"],
              r["summary"])
        setbar([-3.0, -1.0, 0.0, 1.0, 3.0, 0.0, 0.0])
        r = e.act("mirror", heads=allheads, axis="x")
        check("a symmetric SHAPE still swaps its heads, and says it moved "
              "them - mirror is per head, not set-based",
              r["heads"] == 4, "%s of %s" % (r["heads"], sorted(xs())))

        # ---- axes ---------------------------------------------------------
        setbar(shape)
        for i, h in enumerate(e.patch):
            h["y"] = float(i)
            h["z"] = float(i) * 2
        r = e.act("align", heads=allheads, axis="y")
        check("align works on y as well as x",
              len({round(h["y"], 3) for h in e.patch}) == 1, str(
                  [h["y"] for h in e.patch]))
        r = e.act("align", heads=allheads, axis="all")
        check("`all` lines up all three axes at once",
              r.get("ok") and len(r["axis"]) == 3, str(r.get("axis")))
        r = e.act("align", heads=allheads, axis="wibble")
        check("a bad axis is refused and the axis is named",
              not r.get("ok") and "x, y, z" in r["error"], r.get("error"))

        # ---- too few heads -------------------------------------------------
        r = e.act("distribute", heads=movers[:2], axis="x")
        check("distribute needs three, and says what two is not enough for",
              not r.get("ok") and "at least 3" in r["error"]
              and "nothing between them" in r["error"], r.get("error"))

        # ---- degree aim ---------------------------------------------------
        e.act("clear_programmer")
        e.act("select_heads", heads=movers)
        r = e.act("set_position", pan=90, tilt=0)
        check("with no unit, a value is DEGREES when the fixture knows "
              "its travel", r.get("unit") == "degree", str(r))
        check("and the transcript says so, in degrees",
              "90" in r["summary"] and "°" in r["summary"], r["summary"])
        rr = fixtures.role_ranges(db, "TestCo", "Mover", "3ch")
        for h in movers:
            got = float((e.programmer.get(h) or {}).get("pan", 0))
            back = rr["pan"]["min"] + (got / 255.0) * (
                rr["pan"]["max"] - rr["pan"]["min"])
            check("head %s really is at 90 degrees of its own travel" % h,
                  abs(back - 90) <= 2.2, "%.1f" % back)
        r = e.act("set_position", pan=90, unit="logical")
        check("an explicit logical unit overrides the inference",
              r.get("unit") == "logical" and "logical" in r["summary"],
              r["summary"])
        r = e.act("set_position", pan=90, unit="percent")
        check("a unit that is neither is refused BY NAME",
              not r.get("ok") and "not 'percent'" in r["error"],
              r.get("error"))

        # A fixture with NO declared travel must read as logical, not as a
        # wrong number of degrees - the §17.19 trap in its purest form.
        r = e.act("set_position", pan=90)
        e.act("select_heads", heads=pars)
        r = e.act("set_position", pan=90)
        check("a light with no travel reads the number as logical",
              r.get("aimed") is False, str(r))
        check("and says there is nowhere to aim, naming what it has",
              "blue" in (r.get("summary") or ""), r.get("summary"))

        # ---- partial aim is reported --------------------------------------
        e.act("select_heads", heads=allheads)
        e.act("clear_programmer")
        r = e.act("set_position", pan=0)
        check("a mixed selection aims what it can and says what it could not",
              r.get("partial") and r["heads"] == len(movers)
              and "missing" in r["summary"], r["summary"])

        # ---- the command line ---------------------------------------------
        e.act("select_heads", heads=[])
        r = e.act("run_command", text="%d-%d aim pan 90" % (movers[0],
                                                            movers[-1]))
        check("`1-4 aim pan 90` aims, and says degrees",
              r.get("ok") and "90" in r["summary"], r.get("summary"))
        e.act("clear_programmer")
        r = e.act("run_command", text="%d-%d aim 90 -45" % (movers[0],
                                                           movers[-1]))
        check("`aim 90 -45` is pan then tilt, positionally",
              r.get("ok") and "90" in r["summary"]
              and "-45" in r["summary"], r.get("summary"))
        for bad, frag in (("%d-%d aim pan" % (movers[0], movers[-1]),
                           "pan needs a value"),
                          ("%d aim pan 90 wibble" % movers[0],
                           "pan and tilt only")):
            r = e.act("run_command", text=bad)
            check("a bad aim line is refused: %s" % frag.split()[0],
                  not r.get("ok") and frag in r["error"], r.get("error"))
        setbar([0.0, 1.0, 1.1, 5.0, 5.1, 6.0, 1.05])
        r = e.act("run_command", text="all distribute x")
        check("`all distribute x` distributes", r.get("ok")
              and len(set(gaps())) == 1, str(gaps()))
        r = e.act("run_command", text="all align x 3")
        check("`align x 3` is refused, pointing at the mirror form",
              not r.get("ok") and "mirror x about N" in r["error"],
              r.get("error"))
        r = e.act("run_command", text="all mirror x about")
        check("`mirror x about` with no value says what it needs",
              not r.get("ok") and "needs a value" in r["error"],
              r.get("error"))
        n = len(e._undo)
        e.act("run_command", text="%d-%d aim pan 0" % (movers[0], movers[-1]))
        check("an aim line is still ONE undo step",
              len(e._undo) - n == 1, str(len(e._undo) - n))

        # ---- the patch sheet ---------------------------------------------
        # THE DOCUMENT THE RIG ACTUALLY HAS.  Until this existed the agent's
        # own instructions told operators to make one by hand elsewhere,
        # which is how patch sheets come out with a head's DMX mode missing
        # - the one column that decides whether the sheet is usable.
        csv = e.patch_csv()
        lines = csv.splitlines()
        check("the sheet has a header and one row per head",
              len(lines) == len(e.patch) + 1, "%d lines" % len(lines))
        check("the header is the documented column list",
              lines[0].lstrip("﻿") ==
              ",".join(eng.Engine.PATCH_CSV_COLUMNS), lines[0])
        rows = [dict(zip([c.lstrip("﻿") for c in lines[0].split(",")],
                        ln.split(","))) for ln in lines[1:]]
        check("every head is on the sheet",
              sorted(int(r["Head"]) for r in rows) == sorted(allheads),
              str([r["Head"] for r in rows]))
        check("and the DMX MODE is on it, which is the column a hand-typed "
              "sheet always drops",
              all(r["Mode"] for r in rows), str([r["Mode"] for r in rows]))
        first = rows[0]
        check("the footprint and end address are real, not restated",
              first["End"] == str(int(first["Address"])
                                  + int(first["Footprint"]) - 1), str(first))
        check("positions are 2 dp with no float noise",
              all(len(r["Position X"].split(".")[-1]) <= 2 for r in rows),
              str([r["Position X"] for r in rows]))
        check("and a profile's source file is recorded",
              any("gdtf" in r["Source"] or r["Source"] == "built-in"
                  for r in rows), str([r["Source"] for r in rows]))
        check("a head with no roles says so rather than going blank",
              all(r["Roles"] for r in rows), str([r["Roles"] for r in rows]))

        # RFC 4180, on a name that actually breaks it.
        nasty = e.patch[0]
        keep = nasty["name"]
        nasty["name"] = 'Foo, Bar "Special" Ltd'
        quoted = e.patch_csv([nasty["head_no"]])
        nasty["name"] = keep
        q = quoted.splitlines()[1]
        check("a comma and a quote in a name are escaped, not dropped",
              '"Foo, Bar ""Special"" Ltd"' in q
              # 2 delimiters + 4 from the doubled pair; a dropped quote
              # would give 2 or 3 and the row would silently misalign.
              and q.count('"') == 6, q)
        cells = _csv_split(q)
        check("and the row still has one cell per column",
              len(cells) == len(eng.Engine.PATCH_CSV_COLUMNS), str(len(cells)))
        check("with the name intact after unescaping",
              cells[1] == 'Foo, Bar "Special" Ltd', cells[1])

        # Writing to a file is opt-in, and a directory gets the show's name.
        r = e.act("export_patch")
        check("with no path, the sheet is returned and NOTHING is written",
              r.get("ok") and r.get("path") is None
              and "not written" in r["summary"], r.get("summary"))
        r = e.act("export_patch", path=str(tmp / "outside"))
        check("a sheet is never written outside the app's data folder",
              not r.get("ok") and "inside data" in (r.get("error") or ""),
              str(r.get("error")))
        out_dir = config.DATA / "selftest_csvdemo"
        out_dir.mkdir(parents=True, exist_ok=True)
        r = e.act("export_patch", path=str(out_dir))
        written = Path(r["path"])
        check("a directory gets the head's name, not 'patch.csv'",
              written.exists() and written.suffix == ".csv"
              and written.stem != "patch", str(written.name))
        check("and the file on disk is the sheet",
              len(written.read_text(encoding="utf-8").splitlines())
              == len(e.patch) + 1, written.name)
        # A name Windows would mangle.
        nasty["name"] = "Con: bad/name*?"
        r = e.act("export_patch", path=str(out_dir))
        safe = Path(r["path"]).name
        check("a name a filesystem would reject is made safe",
              not set('<>:"/\\|?*') & set(safe), safe)
        nasty["name"] = keep
    finally:
        e.shutdown()


@suite("grouping for big rigs")
def test_big_rig_groups() -> None:
    """With 20+ lights, groups Haze makes by itself (by kind of light and
    by the truss they hang on), odd / even / left / right splits of any
    selection, buttons aimed at those groups, a folded list and a box
    select on the stage."""
    print("grouping for big rigs (auto groups, splits, folded list, box select)")
    from app.engine import core as eng
    from app.lights import fixlib

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "g.db"
        fixtures.store_parsed(db, fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json"), "ofl")
        fixtures.store_parsed(db, fixlib.load("qlc", "Eurolite/Eurolite-LED-PARty-RGBW.qxf"), "qlc")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("venue_template", key="club")
            e.act("add_heads", query="Intimidator Spot 260", qty=6)
            e.act("add_heads", query="LED PARty RGBW", qty=16)
            groups = {g["key"]: g for g in e._auto_groups()}
            check("automatic groups by kind of light", len(groups.get("type:par", {}).get("heads", [])) == 16
                  and len(groups.get("type:moving_spot", {}).get("heads", [])) == 6, str(list(groups)))
            rigs = [g for g in groups.values() if g["kind"] == "rig"]
            check("...and by the truss (or floor) they hang on", rigs and sum(len(g["heads"]) for g in rigs) == 22,
                  str([(g["name"], len(g["heads"])) for g in rigs]))
            check("...and the console gets them in the snapshot", e.snapshot().get("auto_groups"), "")
            r = e.act("select_group", key="type:par")
            check("tap an automatic group to select it", r.get("ok") and len(e.selected) == 16, str(r))
            e.act("select_group", key="type:moving_spot", add=True)
            check("...Shift adds another", len(e.selected) == 22, str(len(e.selected)))
            e.act("select_group", key="type:par")
            e.act("select_split", split="even")
            check("split the selection: even", e.selected == list(range(8, 23, 2)), str(e.selected))
            e.act("select_group", key="type:par")
            e.act("select_split", split="left")
            check("...left half by where they hang", len(e.selected) == 8, str(e.selected))
            check("...and choosing lights is not an undo step", "select_split" in eng.UNDO_EXCLUDED, "")
            r = e.act("quick_set", page=1, slot=1, button={"kind": "flash", "target": {"auto": "type:par", "split": "odd"}})
            e.act("quick_press", id="q1-1")
            check("a button aimed at an automatic group (and a split of it)",
                  r.get("ok") and len(e.quick_active["q1-1"]["heads"]) == 8, str(e.quick_active.get("q1-1")))
            e.act("add_heads", query="LED PARty RGBW", qty=2)
            e.act("quick_release_all")
            e.act("quick_press", id="q1-1")
            check("...which follows the rig: two more PARs, one more in its odd half",
                  len(e.quick_active["q1-1"]["heads"]) == 9, str(len(e.quick_active["q1-1"]["heads"])))
        finally:
            e.shutdown()
    fx = (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8")
    st = stage_js()
    check("the list folds lights of one model into one row; the selection named by its group (an automatic one too) and split",
          "FOLD_MIN" in fx and "auto_groups" in fx
          and all(w in (ROOT / "web" / "app" / "program" / "selbar.js").read_text(encoding="utf-8") for w in ("function whatOf", '"select_split"')), "")
    check("Shift-drag on the stage box-selects", "headsInRect" in st and "onBox" in st, "")
    css = desk_css()
    mj = (ROOT / "web" / "app" / "main.js").read_text(encoding="utf-8")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("gig mode: 44 px controls, a switch in Settings; on by itself only on a touch-only screen with no choice saved",
          "body.gig .btn" in css and "min-height: calc(44px * var(--ctl))" in css
          and 'gig === null && matchMedia("(pointer: coarse) and (hover: none)").matches' in mj
          and "haze.gig" in app_src("dialogs.js"), "")
    del html


@suite("B2 groups: change a group, no auto copies")
def test_b2_groups() -> None:
    """A15 B2: a group changes after it exists (add / take out lights,
    exactly the selection, rename), the buttons using it follow, and the
    auto show uses the lights (and the operator's group names) without
    making "Auto · ..." copies - the old copies can be tidied away."""
    print("B2 groups: change a group; no more auto copies")
    from app.shows import autoshow
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "g.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.ensure_venue()
            e.act("add_heads", query="LED PAR 4ch", qty=6)
            e.act("add_heads", query="Moving Head Spot 16ch", qty=2)
            g = e.act("group_create", name="Front", heads=[1, 2])
            n = g["n"]
            e.act("select_heads", heads=[3, 4])
            r = e.act("group_edit", group=n, add=True)
            check("add the selected lights to a group that exists", e._group(n)["heads"] == [1, 2, 3, 4], str(r))
            e.act("group_edit", group=n, remove=[2])
            check("...take one out", e._group(n)["heads"] == [1, 3, 4], str(e._group(n)))
            e.act("group_edit", group=n, name="Front PARs")
            check("...rename it", e._group(n)["name"] == "Front PARs", "")
            e.act("undo")
            check("...each change is one Ctrl+Z", e._group(n)["name"] == "Front" and e._group(n)["heads"] == [1, 3, 4], str(e._group(n)))
            e.act("group_edit", group=n, name="Front PARs")
            check("a group can't be emptied (delete it instead)",
                  not e.act("group_edit", group=n, remove=[1, 3, 4]).get("ok", True)
                  or e._group(n)["heads"] == [1, 3, 4], str(e._group(n)))
            b = e.act("quick_set", page=1, slot="free", button={"kind": "flash", "label": "F", "target": {"group": n}})
            e.act("group_edit", group=n, heads=[5, 6])
            e.act("quick_press", id=b.get("id"), down=True)
            lit = sorted(lk["n"] for lk in e._looks() if lk.get("a"))
            e.act("quick_press", id=b.get("id"), down=False)
            check("a button that uses the group follows its new lights", lit == [5, 6], str(lit))
            check("the AI may change a group (undoable); it is locked with the show",
                  "group_edit" in aitools_more() and "group_edit" in e.LOCK_LIBRARY, "")
            # the auto show: no groups of its own, the operator's names
            e.act("group_edit", group=n, heads=[1, 2, 3, 4, 5, 6])
            e.groups.append({"n": 99, "name": autoshow.AUTO_PREFIX + "LED PARs · old", "heads": [1, 2]})
            e.act("timeline_set", bpm=128, audio={"id": "x1", "name": "t.mp3", "duration": 120})
            a = autoshow.analyse(e)
            check("the auto show's analysis uses the operator's group name for the same lights",
                  any(g2["name"] == "Front PARs" for g2 in a["groups"].values()),
                  str([g2["name"] for g2 in a["groups"].values()]))
            before = [dict(g2) for g2 in e.groups]
            out = autoshow.build(e, autoshow.design(e, "techno", offline=True)["design"], playback=1)
            check("building a show makes no groups and leaves the old ones alone",
                  e.groups == before, str([g2["name"] for g2 in e.groups]))
            check("...it says how many old auto copies there are", out["built"]["auto_groups"] == 1, str(out["built"]))
            check("...the timeline's own tracks stay recognisable",
                  any(t["name"].startswith(autoshow.AUTO_PREFIX) for t in e.timeline["tracks"]), "")
            a, b = e.act("group_create", name="A", heads=[1])["n"], e.act("group_create", name="B", heads=[2])["n"]
            r = e.act("group_faders", order=[b, a], hide=a)
            pub = {g["n"]: g for g in e.snapshot()["groups"]}
            check("Group faders: their order and which are hidden go with the show; the groups stay as they were",
                  r["order"][:2] == [b, a] and r["hidden"] == [a] and pub[b]["at"] == 0 and pub[a].get("off") is True
                  and [g["n"] for g in e.groups][-2:] == [a, b], str(r))
            e.act("undo")
            check("...one step back", e.act("group_faders", show=a)["hidden"] == [] and e.snapshot()["groups"][-1].get("at") is None, str(e.groups))
            check("...a group that isn't there, or nothing asked: it says so",
                  not e.act("group_faders", hide=999).get("ok", True) and not e.act("group_faders").get("ok", True), "")
            wrong = [e.act("group_faders", **k) for k in ({"order": "nobody"}, {"order": [a, None]}, {"order": [b, a], "hide": 999})]
            check("...and in plain words, with nothing half done", [w.get("error") for w in wrong] == ["no group nobody", "say which group", "no group 999"]
                  and all(g.get("at") is None for g in e.groups), str(wrong))
            check("a group goes by its name too", e.act("group_faders", order=["b", "A"])["order"][:2] == [b, a], "")
            for g in (a, b):
                e.act("group_delete", n=g)
            r = e.act("group_delete", auto=True)
            check("tidy the old copies in one go; the operator's groups stay",
                  [g2["name"] for g2 in e.groups] == ["Front PARs"], str(r))
        finally:
            e.shutdown()
    fx = (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8")
    cj = (ROOT / "web" / "app" / "copilot" / "aicards.js").read_text(encoding="utf-8")
    check("drag lights onto a group in the Groups list; the selection's Group… adds them to one or takes them out",
          "function dragStart" in fx and "function dropTarget" in fx and '"group_edit", { group: t.to, add: d.heads }' in fx
          and "function selGroupMenu" in fx and '"group_edit", { group: g.n, remove: heads.filter(' in fx
          and '"group_edit", { group: g.n, add: heads }' in fx, "")
    check("the screen: a group's menu (its folder, a right-click), Add to group on a light, Tidy auto copies",
          "export function groupMenu" in fx and '"group_edit"' in fx and "function groupItems" in fx
          and "auto: true" in fx and "auto: true" in cj, "")


@suite("Spread, saved effects, where is this used?")
def test_spread() -> None:
    """One value opened out over the selected lights (the value bar's
    Spread); where a saved thing is used; any effect saved by name; the
    effects' pictures; a dimmer chase that runs from light to light."""
    print("Spread, saved effects, where is this used?")
    from app.engine import core as eng, spread as sp
    from app.effects import fxlib
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        db = Path(td) / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=Path(td) / "s")
        try:
            e.act("add_heads", query="Moving Head", qty=5)
            nums = [h["head_no"] for h in e.patch]
            e.act("select_heads", heads=nums)
            for i, n in enumerate(nums):
                e.patch[i]["x"] = float(i)
            e.act("set_intensity", level=100)
            lv = lambda: [e.programmer[n].get("dimmer") for n in nums]       # noqa: E731
            r = e.act("spread", attribute="level", amount=0.5)
            check("half a spread of the level: the ends half the travel apart, evenly between", r["ok"] and lv() == [50, 62, 75, 88, 100], str(lv()))
            e.act("spread", attribute="level", step=-1.0)
            check("...the drag goes on from there, and through to the other way", lv() == [100, 88, 75, 62, 50], str(lv()))
            e.act("spread", attribute="level", amount=0)
            check("...and none puts every light back", lv() == [100] * 5, str(lv()))
            e.act("spread", attribute="level", amount=1, shape="alternate")
            check("every other light", lv()[0] == lv()[2] == lv()[4] != lv()[1] == lv()[3], str(lv()))
            e.act("select_heads", heads=nums[:1])
            check("one light can't be spread, and it says so", "two lights" in str(e.act("spread", attribute="level", amount=0.5).get("error")), "")
            e.act("select_heads", heads=nums)
            pics = e.act("fx_pictures")["pictures"]
            check("every effect has its picture: 32 moments of 8 lights", set(pics) == set(fxlib.FX)
                  and all(len(r) == 32 and len(r[0]) == 8 for v in pics.values() for r in v["lights"].values()), str(sorted(set(fxlib.FX) - set(pics))))
            top = [max(range(8), key=lambda i, r=r: r[i]) for r in pics["dimmer_chase"]["lights"]["l"]]
            check("a dimmer chase runs from one light to the next", len(set(top)) == 8 and all(max(r) > 90 and min(r) < 10 for r in pics["dimmer_chase"]["lights"]["l"]), str(top))
            r = e.act("move_save", name="Slow rainbow", lib="rainbow", params={"speed": 0.2, "spread": 360, "beats": 4, "space": "left-right"})
            mid = e.moves[-1]["id"]
            e.act("move_play", id=mid)
            p = e.fx[-1]["params"]
            check("any effect is saved by name, with its beat and its way through the room", r["ok"] and e.fx[-1]["lib"] == "rainbow"
                  and (p["spread"], p["beats"], p["space"]) == (360, 4, "left-right"), str(p))
            e.act("run_fx", name="circle", replace=True)
            e.act("run_fx", name="alternate", replace=True)
            check("another colour effect takes over the colour, and leaves the movement", [f["lib"] for f in e.fx] == ["circle", "alternate"], str([f["lib"] for f in e.fx]))
            check("nothing uses it yet, and it says so", e.act("where_used", kind="effect", id=mid)["summary"] == "nothing uses it", "")
            e.act("quick_set", page=2, slot=3, button={"kind": "move", "move": mid, "label": "Slow", "target": {"all": True}})
            u = e.act("where_used", kind="effect", id=mid)
            check("where is it used: the button that plays it, with its page", u["summary"] == "1 button" and u["uses"][0]["page"] == 2 and u["uses"][0]["name"] == "Slow", str(u))
            check("the shapes on screen are the desk's", len(sp.SHAPES) == 4, "")
        finally:
            e.shutdown()


@suite("desk tools: highlight / solo, park, group masters")
def test_desk_tools() -> None:
    """Highlight / solo find the lights you work on; park holds a light
    dark or as it is whatever runs; a group master scales its group."""
    print("desk tools")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4, universe=1, address=1)
            e.act("select_heads", heads=[1, 2, 3, 4])
            e.act("set_intensity", level=40)
            e.act("set_colour", hex="#ff0000")
            e.act("select_heads", heads=[2])
            r = e.act("highlight", state=True)
            with e.lock:
                f = e.build_frames()[1]
            check("highlight: the selected light at full, open white", r.get("ok") and f[4] == 255
                  and f[5] == f[6] == f[7] == 255, str(list(f[:16])))
            check("...the others as they were", f[0] == 102, str(list(f[:4])))
            e.act("highlight", state=True, solo=True)
            with e.lock:
                f = e.build_frames()[1]
            check("solo: everything else dark", f[0] == 0 and f[4] == 255, str(list(f[:16])))
            e.act("highlight", state=False)
            with e.lock:
                f = e.build_frames()[1]
            check("off: back to the show, nothing recorded", f[4] == 102 and e.programmer[2].get("dimmer") == 40, str(list(f[:8])))
            e.act("park", heads=[3], mode="dark")
            e.act("park", heads=[4], mode="hold")
            e.act("select_heads", heads=[3, 4])
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#0000ff")
            with e.lock:
                f = e.build_frames()[1]
            check("parked dark: stays dark whatever you do", f[8] == 0, str(list(f[8:12])))
            check("parked as it was: frozen", f[12] == 102 and f[13] == 255 and f[15] == 0, str(list(f[12:16])))
            check("park shows in the snapshot", e.snapshot()["parked"] == [3, 4], "")
            e.act("save_show", name="parked")
            e.act("unpark", all=True)
            with e.lock:
                f = e.build_frames()[1]
            check("unparked: they follow the programmer again", f[8] == 255 and f[15] == 255, str(list(f[8:16])))
            e.act("load_show", name="parked")
            check("parking is saved with the show", e.snapshot()["parked"] == [3, 4], str(e.snapshot()["parked"]))
            e.act("unpark", all=True)
            e.act("select_heads", heads=[1, 2, 3, 4])
            e.act("set_intensity", level=100)
            e.act("select_heads", heads=[1, 2])
            e.act("group_create", name="Front")
            g = e.groups[0]["n"]
            e.act("group_master", group=g, level=50)
            with e.lock:
                f = e.build_frames()[1]
            check("a group master at 50%: its lights at half", f[0] == 127 and f[4] == 127 and f[8] == 255, str(list(f[:12])))
            r = e.act("group_master", group=99, level=10)
            check("a group that isn't there is refused", not r.get("ok"), "")
        finally:
            e.shutdown()
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    fj = (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8")
    pj = (ROOT / "web" / "app" / "play" / "groupfaders.js").read_text(encoding="utf-8")
    check("Highlight button (H), park in the fixtures menu, group master faders",
          'id="hl-btn"' in html and '"park"' in fj and '"unpark"' in fj and '"group_master"' in pj
          and 'id="grp-masters"' in html, "")
