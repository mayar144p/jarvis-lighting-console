"""Effects: the library, step effects, gradients, shapes, through the room."""
from __future__ import annotations

import json
import tempfile
import time
from pathlib import Path
from app.lights import fixtures
from tests.common import ROOT, check, desk_css, suite


SETS: dict[str, list[str]] = {
    "PAR r/g/b only (#7-12)": ["red", "green", "blue", "raw"],
    "Intimidator 8ch, no dimmer (#5,6)": [
        "pan", "tilt", "wheel", "gobo", "gobo_rot", "prism", "focus",
        "shutter"],
    "COLOR STRIKE 29ch (#1-4)": [
        "tilt", "tilt_fine", "frost", "dimmer", "dimmer_fine", "dimmer",
        "dimmer_fine", "strobe", "strobe", "strobe", "strobe", "strobe",
        "strobe", "raw", "raw", "raw", "raw", "raw", "raw", "red", "green",
        "blue", "white", "red", "green", "blue", "white"],
    "Slim Par T12 4ch (#13,14)": [
        "red", "green", "blue", "raw", "strobe", "raw", "dimmer", "unused"],
}

# TWO-STATE effects are two-state on purpose: a square wave has two values,
# a random flicker has on and off.  Demanding three distinct outputs of
# "Alternate" is demanding a third colour it was never going to have.
TWO_STATE = {"alternate", "fan", "pulse", "shutter_flicker", "sparks",
             "strobe_random"}


@suite("fx library")
def test_fx_library() -> None:
    """An effect is offered only to a light that can do it: a picker that lists
    Circle for a PAR is found out on the rig, when nothing happens.  The four
    sets of channels are real ones - also a spot with no dimmer at all, whose
    shutter is the dimmer."""
    print("fx library (capability filter, purity, movement)")
    from app.effects import fxlib as FX

    bad = 0

    def ok(cond, label, detail=""):
        nonlocal bad
        if not cond:
            bad += 1
        check(label, bool(cond), detail if not cond else "")

    intim = SETS["Intimidator 8ch, no dimmer (#5,6)"]
    par = SETS["PAR r/g/b only (#7-12)"]
    cs = SETS["COLOR STRIKE 29ch (#1-4)"]

    # ---- the filter, on the rig's real capability sets ---------------------
    ok("circle" in FX.available(intim),
       "a head with pan AND tilt is offered Circle")
    ok("circle" not in FX.available(par),
       "a PAR with no pan is NOT offered Circle")
    ok("rainbow" not in FX.available(intim),
       "a head with no colour is NOT offered Rainbow")
    ok("rainbow" in FX.available(par), "an RGB PAR IS offered Rainbow")
    ok("gobo_spin" in FX.available(intim),
       "a head with gobo_rot IS offered Gobo spin")
    ok("gobo_spin" not in FX.available(par), "a PAR is NOT offered Gobo spin")
    ok("shutter_flicker" in FX.available(intim),
       "a head with a shutter IS offered Shutter flicker")
    ok("shutter_flicker" not in FX.available(par),
       "a PAR is NOT offered Shutter flicker")
    ok("strobe_random" not in FX.available(intim),
       "the Intimidator has NO strobe channel, so it is not offered one")
    ok("strobe_random" in FX.available(cs),
       "the 29ch head has a strobe channel and IS offered one")
    ok("breathe" in FX.available(intim),
       "a head with NO dimmer is still offered Breathe, because its shutter "
       "is the dimmer - requiring `dimmer` would offer that fixture nothing")
    ok("breathe" not in FX.available(["raw", "unused"]),
       "a fixture with only raw channels is offered nothing at all")
    ok("tilt" in FX.normalise(cs) and "tilt_fine" not in FX.normalise(cs),
       "a tilt_fine channel folds into the coarse `tilt` role")
    ok("dimmer" in FX.normalise(cs),
       "and dimmer_fine folds into `dimmer`, so a 16-bit head is not "
       "excluded from anything")
    ok(not any("raw" in FX.normalise(r) for r in SETS.values()),
       "`raw` and `unused` never survive normalisation")
    ok(FX.available([]) == [], "an empty role set offers nothing")
    ok(FX.available(None) == [], "a null role set offers nothing, not a crash")

    # ---- `needs` written as a bare string must not silently match nothing --
    # This is the bug that made EVERY beam effect unavailable to EVERY
    # fixture: `needs=("gobo_rot",)` is a string, and _satisfies iterated it
    # character by character.  What has to hold is that _groups() turns
    # both spellings into the same thing - NOT that some fixture satisfies
    # it, which is a different question and was the first version of this
    # check getting it wrong.
    for name, spec in FX.FX.items():
        bare = spec.get("needs") or ()
        as_groups = FX._groups(spec)
        ok(len(as_groups) == len(bare),
           "effect %s keeps one group per declared need" % name,
           "%d groups for %d needs" % (len(as_groups), len(bare)))
        for g, grp in zip(bare, as_groups):
            want = (g,) if isinstance(g, str) else tuple(g)
            ok(grp == want,
               "effect %s reads a need written as %r as a group, not as "
               "%d separate items" % (name, g, len(g) if isinstance(g, str)
                                      else 0),
               "%r vs %r" % (grp, want))

    # ---- every effect is pure, moves, and writes only roles it has -------
    for name in sorted(FX.FX):
        roles = next((r for r in SETS.values() if name in FX.available(r)), None)
        if roles is None:
            # Not a failure: an effect no fixture here supports is the
            # filter working.  Nothing in this rig has a zoom channel.
            check("effect %s is offered to nobody on this rig, because no "
                  "fixture has %s" % (name, FX.why_not(cs, name)),
                  True, "")
            continue
        have = FX.normalise(roles)
        # A SWEEP, not three samples: three points can coincide on a
        # stepped effect and make a working one look static.
        sweep = [FX.apply(name, {}, roles, elapsed=t, index=1, count=4)
                 for t in (0.0, 0.31, 0.62, 0.94, 1.25, 1.57, 1.88, 2.19)]
        distinct = len({json.dumps(s, sort_keys=True) for s in sweep})
        want = 2 if name in TWO_STATE else 3
        ok(distinct >= want,
           "effect %s moves over time (%d distinct values in 2.2 s, "
           "wants %d)" % (name, distinct, want), json.dumps(sweep[0]))
        # "_level" / "_flash" are notes to the engine (it turns them into
        # this light's own open / closed / strobe values), never DMX
        stray = sorted({r for s in sweep for r in s if not r.startswith("_")} - have)
        ok(not stray,
           "effect %s writes only roles the fixture has" % name,
           "wrote %s" % ", ".join(stray))

    # ---- the fan reaches the middle head ---------------------------------
    # An earlier version scaled the whole value by distance from the centre,
    # so the head AT the centre never moved - and the centre was computed
    # with //2, which for four heads is 1, putting two heads at zero.
    for count in (2, 3, 4, 7):
        for idx in range(count):
            a = FX.apply("fan_pan", {}, intim, elapsed=0.0, index=idx,
                         count=count)
            b = FX.apply("fan_pan", {}, intim, elapsed=0.9, index=idx,
                         count=count)
            ok(a != b,
               "fan_pan moves the head at index %d of %d, including the "
               "middle one" % (idx, count),
               "%s vs %s" % (json.dumps(a), json.dumps(b)))

    # ---- an effect a light cannot do is refused, not silently ignored -----
    for name, roles in (("circle", par), ("gobo_spin", par),
                        ("rainbow", intim), ("strobe_random", intim)):
        try:
            FX.apply(name, {}, roles)
            ok(False, "%s is refused on a light that lacks it" % name)
        except ValueError as exc:
            ok(bool(str(exc)),
               "%s is refused on a light that lacks it" % name, str(exc))

    # ---- describe() is the picker's data, and matches available() ---------
    for label, roles in SETS.items():
        got = [d["name"] for d in FX.describe(roles)]
        ok(got == FX.available(roles),
           "describe() and available() agree for the %s" % label,
           "%s vs %s" % (got, FX.available(roles)))
        for d in FX.describe(roles):
            keys = {p["key"] for p in d["params"]}
            ok(d["params"] == [] or keys,
               "effect %s publishes its knobs to the picker" % d["name"])
            # a knob an effect ignores is worse than no knob
            params = dict((k, v) for (k, _l, v, _a, _b)
                          in FX.FX[d["name"]]["params"])
            ok(set(params) == keys,
               "effect %s's published knobs are exactly its declared params"
               % d["name"], "%s vs %s" % (sorted(params), sorted(keys)))


@suite("fx engine path")
def test_fx_engine_path() -> None:
    """The same through a real engine: available, start, run, skip, refuse,
    publish, expire, stop - with two PARs and two movers without a dimmer."""
    print("fx engine path (available, start, skip, refuse, publish, expire)")
    from app.engine.core import Engine

    bad = 0

    def ok(cond, label, detail=""):
        nonlocal bad
        if not cond:
            bad += 1
        check(label, bool(cond), str(detail) if not cond else "")

    tmp = Path(tempfile.mkdtemp())
    eng = Engine(db_path=tmp / "fx.db", dry_run=True, show_dir=tmp / "shows",
                 autosave_path=tmp / "auto.json", restore=False)

    def head(no, name, roles, kind, y, x, addr, model):
        return {"head_no": no, "name": name, "model": model, "mode": "test",
                "channels": len(roles), "universe": 1, "address": addr,
                "x": x, "y": y, "z": 0, "kind": kind, "role": "generic",
                "curve": "linear", "map": list(roles), "mapped": True}

    # Two PARs with red/green/blue/dimmer, and two movers with pan, tilt
    # and a shutter but NO dimmer - the shape that made "require dimmer"
    # offer the commonest fixture in the rig nothing at all.
    eng.patch = [
        head(1, "PAR 1", ("red", "green", "blue", "dimmer"), "floor", 0, -3, 1,
             "LED PAR"),
        head(2, "PAR 2", ("red", "green", "blue", "dimmer"), "floor", 0, -1.5,
             5, "LED PAR"),
        head(3, "Mover 3",
             ("pan", "tilt", "wheel", "gobo", "gobo_rot", "prism", "focus",
              "shutter"), "truss", 6, 0, 9, "Intimidator"),
        head(4, "Mover 4",
             ("pan", "tilt", "wheel", "gobo", "gobo_rot", "prism", "focus",
              "shutter"), "truss", 6, 1.5, 17, "Intimidator"),
    ]

    # ---- fx_available: the picker's only source of truth ------------------
    av = eng.act("fx_available", heads=[1, 2, 3, 4])
    ok(av.get("ok", True) and "rainbow" in av["names"],
       "a mixed selection is offered Rainbow, because the PARs can do it")
    ok("circle" in av["names"],
       "...and Circle, because the movers can do that")
    ok("strobe_random" not in av["names"],
       "...and NOT Random strobe, because no fixture here has a strobe "
       "channel - the filter is per capability, not per fixture count")
    ok(av.get("per_head", {}).get("1")
       and "circle" not in av["per_head"]["1"],
       "and it reports PER HEAD, so the picker can say who can do what",
       av.get("per_head", {}).get("1"))
    ok(all(d["name"] in av["names"] for d in av.get("available", [])),
       "describe() and names[] agree, so the list and the buttons cannot "
       "drift apart")

    # ---- a named effect, running -----------------------------------------
    eng.fx = []
    r = eng.act("run_fx", name="rainbow", heads=[1, 2])
    ok(r.get("effect") == "rainbow" and r.get("heads") == 2,
       "Rainbow starts on both PARs", r)
    vals = eng._fx_values()
    ok(set(vals.get(1, {})) >= {"red", "green", "blue"},
       "and writes SEVERAL roles on one head - which the single-role fx "
       "path cannot, and which is the whole reason named effects exist",
       vals.get(1))
    time.sleep(0.25)
    ok(vals.get(1) != eng._fx_values().get(1),
       "and the values MOVE over time")
    ok(all(0 <= x <= 255 for x in eng._fx_values().get(1, {}).values()),
       "and stay inside the 0-255 wire range",
       eng._fx_values().get(1))

    # ---- a MIXED selection ------------------------------------------------
    eng.fx = []
    r = eng.act("run_fx", name="circle", heads=[1, 2, 3, 4],
                params={"speed": 1.0, "size": 90})   # fast + wide: visible in 0.7 s
    ok(r.get("heads") == 2 and sorted(r.get("skipped") or []) == [1, 2],
       "Circle on a mixed selection runs on the movers and SKIPS the PARs",
       r)
    ok("skipped" in (r.get("summary") or ""),
       "and the summary says which were skipped - a silent skip reads as an "
       "effect that did not run")
    vals = eng._fx_values()
    ok("pan" in vals.get(3, {}) and 1 not in vals,
       "the PARs are genuinely absent from the output, not driven silently")
    # Over TIME, not at t=0: a sine at elapsed 0 IS 0, so an immediate
    # assertion only tests that the clock has not started.
    pans = []
    for _ in range(6):
        pans.append(eng._fx_values().get(3, {}).get("pan"))
        time.sleep(0.12)
    ok(max(p for p in pans if p is not None) > 20,
       "and pan reaches a real 0-255 value, not the 0-or-1 the first "
       "version of the effects wrote", pans)
    ok(len(set(pans)) > 2, "and actually sweeps", pans)

    # ---- refused ----------------------------------------------------------
    # `act` RETURNS an error, it does not raise - that is the console API's
    # contract, and a test expecting a raise tests nothing.
    eng.fx = []
    r = eng.act("run_fx", name="circle", heads=[1, 2])
    ok(not r.get("ok", True), "Circle on PARs only is REFUSED", r)
    ok("pan" in str(r.get("error") or ""),
       "and the reason names the channel that is missing, so it is "
       "actionable", r.get("error"))
    r = eng.act("run_fx", name="no_such_effect", heads=[1])
    ok(not r.get("ok", True) and "unknown effect" in str(r.get("error") or ""),
       "an unknown effect name is refused and says so", r)

    # ---- the 10 Hz snapshot -----------------------------------------------
    eng.fx = []
    eng.act("run_fx", name="breathe", heads=[1, 2])
    try:
        pub = eng._fx_public()
        ok(len(pub) == 1 and pub[0].get("lib") == "breathe",
           "the snapshot publishes a NAMED effect without raising - it "
           "indexes row['role'], which a named row does not have", pub)
        ok("label" in pub[0], "and gives it a human label for the UI")
        ok(bool(eng.snapshot().get("fx")),
           "and the whole snapshot survives one running")
    except KeyError as exc:
        ok(False, "the snapshot raises KeyError during a named effect: %s" % exc)

    # ---- expiry -----------------------------------------------------------
    eng.fx = []
    eng.act("run_fx", name="pulse", heads=[1, 2], duration=0.05)
    ok(len(eng.fx) == 1, "a named effect can be given a duration")
    time.sleep(0.2)
    ok(eng._fx_values() == {}, "and expires itself", eng._fx_values())

    # ---- the ORIGINAL single-role path is untouched -----------------------
    eng.fx = []
    r = eng.act("run_fx", attribute="dimmer", wave="sine", speed=2,
                heads=[1, 2])
    ok(bool(r.get("fx")), "the original LFO still starts", r)
    pub = eng._fx_public()
    ok(pub and pub[0].get("role") == "dimmer"
       and pub[0].get("kind") == "sine",
       "and still publishes role and kind", pub)
    ok(set(eng._fx_values().get(1, {})) == {"dimmer"},
       "and still writes exactly one role, so nothing regressed",
       eng._fx_values().get(1))

    # ---- stop -------------------------------------------------------------
    eng.fx = []
    eng.act("run_fx", name="rainbow", heads=[1, 2])
    ok(len(eng.fx) == 1, "a named effect is an ordinary stoppable fx row")
    r = eng.act("stop_fx", id=eng.fx[0]["id"])
    ok(r.get("stopped") == 1 and not eng.fx, "and stop_fx stops it", r)


@suite("spatial effects: through the room by where the lights are")
def test_spatial_fx() -> None:
    """Effects through the room by where the lights are: a wave left to
    right follows the lights' x, not their numbers; centre-out gives two
    lights the same distance the same phase."""
    print("spatial effects")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            # numbered 1..4, but hung right to left, with a gap
            for n, x in ((1, 6.0), (2, 4.0), (3, -4.0), (4, -6.0)):
                e.act("set_place", head=n, x=x, y=4.0, z=5.0)
            e.act("select_all")
            e.act("set_intensity", level=100)
            r = e.act("run_fx", name="rainbow", params={"space": "left-right"})
            row = e.fx[0]
            idx = e._space_index(row, row["heads"])
            check("left to right: the leftmost light (#4) is first, #1 last", r.get("ok")
                  and idx[4] == 0 and abs(idx[1] - 3) < 1e-9, str(idx))
            check("...and the gap in the rig is a gap in the wave", abs(idx[3] - 0.5) < 1e-9 and abs(idx[2] - 2.5) < 1e-9, str(idx))
            e.act("fx_space", id=row["id"], space="centre-out")
            idx = e._space_index(row, row["heads"])
            check("centre out: the two inner lights together, then the outer two", abs(idx[2] - idx[3]) < 1e-9
                  and abs(idx[1] - idx[4]) < 1e-9 and idx[2] < idx[1], str(idx))
            e.act("fx_space", id=row["id"], space=None)
            check("back to light order", e._space_index(row, row["heads"]) is None, "")
            r = e.act("fx_space", id=row["id"], space="sideways")
            check("a way that isn't one is refused", not r.get("ok"), str(r))
            vals = e._fx_values()
            check("it still runs", len(vals) == 4, str(vals))
        finally:
            e.shutdown()
    pj = (ROOT / "web" / "app" / "program" / "effects.js").read_text(encoding="utf-8")
    check("running effects and movements can pick which way they run through the room",
          '"fx_space"' in pj and '"fx_space"' in (ROOT / "web" / "app" / "program" / "movepanel.js").read_text(encoding="utf-8")
          and "export function spreadRow(" in (ROOT / "web" / "app" / "program" / "fxrows.js").read_text(encoding="utf-8"), "")


@suite("step effects: from your own looks and palettes")
def test_step_fx() -> None:
    """Effects made of your own looks: steps from the programmer or from
    palettes, a time and a crossfade each, a curve, a spread; saved with
    the show; a palette step follows the palette."""
    print("step effects")
    from app.engine import core as eng
    from app.effects import stepfx

    fx = stepfx.clean({"name": "Warm cold", "curve": "linear", "steps": [
        {"values": {"1": {"dimmer": 100, "red": 255, "blue": 0}}, "time": 2, "fade": 0.5},
        {"values": {"1": {"dimmer": 0, "red": 0, "blue": 255, "gobo": 40}}, "time": 2, "fade": 0.5}]}, "x1")
    roles = ["dimmer", "red", "blue", "gobo"]
    at = lambda t: stepfx.values(fx, 1, roles, {}, t)       # noqa: E731
    check("holding a step: its look", at(3.5) == {"dimmer": 0, "red": 0, "blue": 255, "gobo": 40}, str(at(3.5)))
    check("half way through the fade in: half way between",
          at(2.5)["dimmer"] == 50 and at(2.5)["blue"] == 128, str(at(2.5)))
    check("a gobo doesn't slide through the wheel: it changes at the middle of the fade",
          "gobo" not in at(2.2) and at(2.6)["gobo"] == 40, str((at(2.2), at(2.6))))
    check("round again: back to the first step", at(4.0 + 1.5)["red"] == 255, str(at(5.5)))
    try:
        stepfx.clean({"steps": [{"values": {"1": {"dimmer": 1}}}]}, "x2")
        one = True
    except ValueError:
        one = False
    check("one step is not an effect", not one, "")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            e.act("select_all")
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#ff0000")
            s1 = e.act("step_capture")["step"]
            e.act("set_colour", hex="#0000ff")
            s2 = e.act("step_capture")["step"]
            check("taking a step changes nothing (no undo step)", not e._undo or e._undo[-1].get("action") != "step_capture", "")
            e.act("set_colour", hex="#00ff00")
            e.act("record_palette", kind="colour", name="Green")
            r = e.act("step_fx_save", fx={"name": "RGB", "spread": 90, "steps": [
                dict(s1, time=1, fade=0), dict(s2, time=1, fade=0), {"palette": {"kind": "colour", "n": 1}, "time": 1, "fade": 0}]})
            check("a step effect is saved", r.get("ok") and len(e.step_fx) == 1, str(r.get("error")))
            e.act("clear_programmer")
            r = e.act("step_fx_run", id=r["id"])
            check("...and runs on the lights it was made on", r.get("ok") and sorted(e.fx[-1]["heads"]) == [1, 2, 3, 4], str(r))
            row = e.fx[-1]
            row["_v"] = 0.5                                  # half way through step 1
            vals = e._step_values(row, 0.5, out := {}) or out
            reds = [vals[n].get("red") for n in (1, 2, 3, 4)]
            check("spread 90: each light a quarter of the cycle behind the one before",
                  reds[0] == 255 and len(set(map(str, [vals[n] for n in (1, 2, 3, 4)]))) > 1, str(vals))
            check("it shows as running, by its name", any(f.get("label") == "RGB" for f in e._fx_public()), "")
            # a palette step follows the palette
            e.palettes["colour"][0]["values"] = {"red": 10, "green": 20, "blue": 30}
            out2 = {}
            e._step_values(row, 2.5, out2)
            check("change the palette, the effect changes", out2[1].get("red") == 10 and out2[1].get("green") == 20, str(out2[1]))
            e.act("save_show", name="steps")
            e.act("step_fx_delete", id="x1")
            check("deleting it stops it", not any(f.get("steps") for f in e.fx), "")
            e.act("load_show", name="steps")
            check("saved with the show", [f["name"] for f in e.step_fx] == ["RGB"], str(e.step_fx))
            e.act("undo")
        finally:
            e.shutdown()
    sj = (ROOT / "web" / "app" / "program" / "stepfx.js").read_text(encoding="utf-8")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("Saved lists step effects; the editor takes looks and palettes as steps",
          'id="stepfx-new"' in html and '"step_fx_run"' in (ROOT / "web" / "app" / "program" / "savedfx.js").read_text(encoding="utf-8") and '"step_capture"' in sj and '"step_fx_save"' in sj and "palette" in sj, "")


@suite("Effects: gradients, pixels, pictures, step effects in cues, shapes")
def test_paint_and_shapes() -> None:
    """Plan step 5: gradients across the room, bars as pixels, pictures and
    video over the rig, step effects in cues and buttons, shapes of your
    own for movement."""
    print("Effects: gradients, pixels, pictures / video, step effects in cues + buttons, shapes")
    import base64 as _b64

    from app.engine import core as eng
    from app.effects import motion
    from app.effects import pixels

    bar = {"head_no": 1, "map": ["zone_dimmer", "red", "green", "blue"] * 3, "x": 0, "y": 3, "z": 2}
    us = pixels.units([bar, {"head_no": 2, "map": ["dimmer", "pan"], "x": 1, "y": 3, "z": 2}])
    check("a bar is a pixel per cell, along it; a light with no colour is none",
          [u["k"] for u in us] == [1, 2, 3] and us[0]["x"] < us[1]["x"] < us[2]["x"], str(us))
    check("the gradient's stops", pixels.gradient_at(["#ff0000", "#0000ff"], 0) == (255, 0, 0)
          and pixels.gradient_at(["#ff0000", "#0000ff"], 1) == (0, 0, 255)
          and pixels.gradient_at(["#ff0000", "#00ff00", "#0000ff"], 0.5) == (0, 255, 0))
    check("scrolling folds back, never jumps", abs(pixels.scroll(0.9, 0.2) - 0.9) < 1e-9 and pixels.scroll(0.5, 0) == 0.5)
    raw = bytes([255, 0, 0, 0, 0, 255])
    check("a picture is sampled between its pixels", pixels.sample(2, 1, raw, 0, 0) == (255, 0, 0)
          and pixels.sample(2, 1, raw, 1, 0) == (0, 0, 255) and pixels.sample(2, 1, raw, 0.5, 0) == (128, 0, 128))
    bad = 0
    for args in ((0, 1, ""), (2, 1, "!!"), (2, 1, _b64.b64encode(b"abc").decode()), (200, 1, "")):
        try:
            pixels.clean_media(*args)
        except ValueError:
            bad += 1
    check("bad pictures are refused", bad == 4)
    pts = [[0, 1], [1, -1], [-1, -1]]
    check("a shape goes through its points", all(
        max(abs(a - b) for a, b in zip(motion.key_frames(pts, i / 3, smooth), p)) < 1e-9
        for i, p in enumerate(pts) for smooth in (True, False)))
    check("a straight shape is straight between them", motion.key_frames(pts, 1 / 6, False) == (0.5, 0.0))
    try:
        motion.clean_points([[0, 0]])
        check("a shape needs 2 points", False)
    except ValueError:
        check("a shape needs 2 points", True)

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        fixtures.invalidate_cache()
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=3)
            e.act("add_heads", query="RGBW Bar 12ch", qty=1)
            e.act("add_heads", query="Moving Head Spot 16ch", qty=2)
            for i, x in enumerate((-4, 0, 4)):
                e.act("set_place", head=i + 1, x=x, y=3, z=2)
            e.act("set_place", head=4, x=2, y=3, z=2)
            e.act("select_heads", head=1, head_end=4)
            r = e.act("run_gradient", colours=["red", "blue"])
            v = e._fx_values(time.monotonic())
            check("a gradient left to right: red on the left, blue on the right",
                  r.get("ok") and v[1]["red"] > v[1]["blue"] and v[3]["blue"] > v[3]["red"]
                  and v[2]["red"] > 50 and v[2]["blue"] > 50, json.dumps(v)[:300])
            check("the bar takes it cell by cell", {"red@1", "red@2", "red@3"} <= set(v[4]), str(v.get(4)))
            check("the snapshot lists it", any(f.get("pix") == "gradient" and "Gradient" in f["label"] for f in e.snapshot()["fx"]))
            e.act("stop_fx")
            e.act("run_gradient", colours="red, blue", speed=1)
            a = e._fx_values(time.monotonic())[1]
            b = e._fx_values(time.monotonic() + 0.5)[1]
            check("a scrolling gradient moves", a != b, f"{a} {b}")
            e.act("stop_fx")
            e.act("run_gradient", colours="red, blue", speed=0.3)
            check("a slow scroll keeps its speed (not rounded to still)",
                  any(f.get("pix") and f["params"]["speed"] == 0.3 for f in e.fx))
            check("bad gradients are refused", not e.act("run_gradient", colours=["red"]).get("ok")
                  and not e.act("run_gradient", colours=["red", "blue"], space="sideways").get("ok"))
            e.act("stop_fx")
            # a picture: left half red, right half blue
            pic = _b64.b64encode(bytes([255, 0, 0, 0, 0, 255])).decode()
            r = e.act("media_save", name="Split", w=2, h=1, data=pic)
            mid = r.get("id")
            e.act("select_heads", head=1, head_end=3)
            r = e.act("run_media", id=mid, view="front")
            v = e._fx_values(time.monotonic())
            check("a picture over the rig: each light the colour under it",
                  r.get("ok") and v[1]["red"] == 255 and v[1]["blue"] == 0 and v[3]["blue"] == 255 and v[3]["red"] == 0,
                  json.dumps(v)[:200])
            r = e.act("media_save", name="Clip", kind="video")
            vid = r["id"]
            e.act("run_media", id=vid, view="top")
            check("a video nobody plays shows nothing", 1 not in e._fx_values(time.monotonic()))
            e.media_frame(vid, 1, 1, _b64.b64encode(bytes([0, 255, 0])).decode())
            v = e._fx_values(time.monotonic())
            check("a video's frame lights them", v[1]["green"] == 255 and v[2]["green"] == 255, str(v.get(1)))
            try:
                e.media_frame("nope", 1, 1, _b64.b64encode(bytes(3)).decode())
                check("a frame for no video is refused", False)
            except ValueError:
                check("a frame for no video is refused", True)
            check("the media list says it plays", any(m["id"] == vid and m["playing"] for m in e.snapshot()["media"]))
            e.act("stop_fx")
            # step effects and paintings in cues; a step effect on a button
            e.act("select_heads", head=1, head_end=3)
            e.act("set_intensity", level=100)
            e.act("run_gradient", colours=["red", "blue"])
            r = e.act("record_cue", playback=1, name="painted")
            check("a gradient is recorded in a cue", r.get("ok") and any(i.get("pix") for i in e.playbacks[0]["stack"][0].get("fx") or []),
                  str(e.playbacks[0]["stack"][0].get("fx")))
            e.act("clear_programmer")
            e.act("select_heads", head=1, head_end=3)
            e.act("chase_colours", colours=["red", "white"])
            sid = e.step_fx[-1]["id"]
            r = e.act("record_cue", playback=1, name="chase")
            check("a step effect is recorded in a cue", any(i.get("steps") == sid for i in e.playbacks[0]["stack"][1].get("fx") or []))
            e.act("stop_fx")
            e.act("cue_go", playback=1, cue=1)
            check("GO plays the gradient again", any(f.get("pix") == "gradient" and f.get("cue_pb") for f in e.fx))
            e.act("cue_go", playback=1, cue=2)
            check("and the next cue its step effect", any(f.get("steps") == sid and f.get("cue_pb") for f in e.fx)
                  and not any(f.get("pix") for f in e.fx), str([(f.get("pix"), f.get("steps")) for f in e.fx]))
            check("the cue list names them", e.snapshot()["playbacks"][0]["stack"][0]["fx"] == ["Gradient"])
            e.act("playback_release", playback=1)
            r = e.act("quick_set", page=1, slot=1, button={"kind": "fx", "label": "Chase", "fx": f"step:{sid}",
                                                           "target": {"heads": [1, 2, 3]}, "params": {"beats": 2}})
            check("a button can run a step effect", r.get("ok"), str(r.get("error")))
            e.act("quick_press", id="q1-1", down=True)
            running = [f for f in e.fx if f.get("steps") == sid]
            check("pressed, it runs (on the beat)", running and running[0]["params"].get("beats") == 2.0, str(e.fx)[:200])
            e.act("quick_release_all")
            check("a button with a step effect that isn't there is refused",
                  not e.act("quick_set", page=1, slot=2, button={"kind": "fx", "fx": "step:nope"}).get("ok"))
            # shapes
            r = e.act("shape_save", shape={"name": "Tri", "points": pts, "smooth": False})
            shp = r.get("id")
            e.act("select_heads", head=5, head_end=6)
            e.act("set_position", pan=128, tilt=128)
            r = e.act("run_shape", id=shp, speed=0.5, size=30)
            vals = [e._fx_values(time.monotonic() + k * 0.4).get(5) for k in range(4)]
            check("a shape moves the movers round it", r.get("ok") and len({(x["pan"], x["tilt"]) for x in vals}) >= 3, str(vals))
            check("it is listed by name", any(f.get("label") == "Shape: Tri" for f in e.snapshot()["fx"]))
            check("a shape on lights that can't move is refused", not e.act("run_shape", id=shp, heads=[1]).get("ok"))
            r = e.act("record_cue", playback=2, name="tri")
            e.act("stop_fx")
            e.act("cue_go", playback=2)
            check("a shape in a cue plays again", any(f.get("lib") == "shape" and f.get("cue_pb") == 2 for f in e.fx))
            e.act("save_show", name="paint")
            e.act("shape_delete", id=shp)
            check("deleting a shape stops it", not any(f.get("lib") == "shape" for f in e.fx) and not e.shapes)
            e.act("load_show", name="paint")
            check("pictures, videos and shapes are saved with the show",
                  {m["name"] for m in e.media_public()} == {"Split", "Clip"}
                  and e.media[mid]["data"] == pic and [s["name"] for s in e.shapes] == ["Tri"])
            e.act("undo")
            check("undo keeps them in step", isinstance(e.shapes, list))
        finally:
            e.shutdown()


@suite("FX speed / size changed live")
def test_fx_tweak_live() -> None:
    """A running effect's speed and size change as it runs (the Effects tab's
    tap buttons): no restart, and the shape carries on from where it is."""
    print("fx_tweak: speed / size live, no jump")
    from app.engine import core as eng
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=3)
            e.act("add_heads", query="Moving Head Spot 16ch", qty=1)
            e.act("select_heads", heads=[1, 2, 3])
            e.act("run_fx", name="rainbow")
            row = e.fx[0]
            t = time.monotonic()
            e._fx_values(t)
            e._fx_values(t + 1.3)
            before = e._fx_values(t + 1.3)
            r = e.act("fx_tweak", id=row["id"], speed=3)
            after = e._fx_values(t + 1.3)
            check("the speed changes in place (same effect, no restart)", r.get("ok") and len(e.fx) == 1
                  and e.fx[0] is row and row["params"]["speed"] == 3, str(r))
            check("no jump: the colours at that moment are the same", before == after, f"{before} vs {after}")
            e.act("fx_tweak", id=row["id"], times=0.5)
            check("½× halves it", abs(row["params"]["speed"] - 1.5) < 1e-9, str(row["params"]))
            check("clamped to the effect's range", e.act("fx_tweak", id=row["id"], speed=999).get("ok")
                  and row["params"]["speed"] == 20.0, str(row["params"]))
            check("an unknown knob is refused", not e.act("fx_tweak", id=row["id"], params={"bogus": 1}).get("ok"))
            e.act("select_heads", heads=[4])
            e.act("run_fx", name="circle", params={"speed": 0.125, "size": 20})
            mv = e.fx[-1]
            r = e.act("fx_tweak", id=mv["id"], speed=0.25, size=45)
            check("a movement: speed and size", r.get("ok") and mv["params"]["speed"] == 0.25 and mv["params"]["size"] == 45, str(r))
            check("a missing effect is an error", not e.act("fx_tweak", id=999, speed=1).get("ok"))
        finally:
            e.shutdown()


@suite("Effects in your own colours")
def test_fx_own_colours() -> None:
    """Colour effects and Breathe go through the colours chosen, in order."""
    from app.effects import fxlib as f
    rgb = ["red", "green", "blue", "dimmer"]
    cols = ["#ff0000", "#00ff00", "#0000ff"]
    seen = {tuple(f.apply("colour_chase", {}, rgb, {"colours": cols}, elapsed=0, index=i, count=3).get(k) for k in ("red", "green", "blue")) for i in range(3)}
    check("Colour chase steps through just the chosen colours", seen == {(255, 0, 0), (0, 255, 0), (0, 0, 255)}, seen)
    row = f.apply("alternate", {}, rgb, {"colours": ["#ff00ff", "#00ffff"]}, elapsed=0, index=1, count=2)
    check("Alternate uses the chosen pair", (row["red"], row["green"], row["blue"]) == (0, 255, 255), row)
    b0 = f.apply("breathe", {}, rgb, {"colours": cols, "speed": 1.0}, elapsed=0.0)
    b1 = f.apply("breathe", {}, rgb, {"colours": cols, "speed": 1.0}, elapsed=1.0)
    check("Breathe changes colour each breath", (b0["red"], b0["green"]) != (b1["red"], b1["green"]), (b0, b1))
    check("a colour list is cleaned (bad entries dropped, 8 at most)",
          f.clean_colours("ff0000, nope, #0f0") == ["#ff0000", "#00ff00"] and len(f.clean_colours(["#fff"] * 20)) == 8, "")
    w = f.apply("colour_chase", {}, ["white", "amber"], {"colours": cols})
    check("a light that can't mix keeps its own colours", "white" in w, w)


@suite("Shapes drawn; palettes that fit")
def test_shapes_drawn_palettes_fit() -> None:
    """A shape is drawn (press, drag, let go) and explained: the box in
    degrees, pan / tilt, the motors' tracks, whether the path stays inside;
    a palette the selected lights can't take is dimmed."""
    print("Shapes drawn and explained; palettes dimmed for lights that can't take them")
    web = ROOT / "web" / "app"
    se = (web / "program" / "shapeeditor.js").read_text(encoding="utf-8")
    dv = (web / "program" / "palettes.js").read_text(encoding="utf-8")
    css = desk_css()
    check("a shape is drawn with one stroke, turned into key points (no clicking point by point)",
          "function fromStroke(raw)" in se and "Draw the path in one stroke. Drag a point to move it, tap the line to add one." in se and "const takeOut = (i) =>" in se and "undoKey" in se and "s.points.splice(best + 1, 0, p)" not in se, "")
    check("...the box says its degrees, which way is pan and tilt, and shows the motors' tracks",
          "`Up ${deg}°`" in se and "`Right ${deg}°`" in se and 'track(zone ? "Across" : "Pan")' in se and "now: pan ${fmt(x)}, tilt ${fmt(y)}" in se, "")
    check("...it says when the curve swings out of the box, with a way to fit it in (and nothing when it is fine)", "function overshoot(pts, smooth)" in se
          and "Fit it in" in se and "status.hidden = !(over > 0.01);" in se, "")
    check("...beside the board the room shows the lights that would play it, without moving the real ones",
          "photoRoom(" in se and "beam(photo, ctx, px, hd, look, 1);" in se and "The real ones stay still." in se and "run(\"set" not in se, "")
    check("a palette the selected lights can't take is dimmed and says why", "export function paletteFits(p)" in dv
          and '(fits === false ? ".na" : "")' in dv and ".pool-tile.na {" in css, "")
    pj = (web / "program" / "programmer.js").read_text(encoding="utf-8")
    check("...and the Beam / Colour / Position tabs list only the palettes the selected lights can take",
          "const fit = (pals[kind] || []).filter((p) => paletteFits(p) !== false);" in pj and "fit.map((p) => paletteTile(kind, p))" in pj, "")
    mj = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    check("the desktop app keeps one address, so the screen settings survive a restart", "function localPort()" in mj
          and "await localPort()" in mj and "saved._localPort" in mj, "")
    st = (ROOT / "web" / "js" / "stage" / "stage.js").read_text(encoding="utf-8")
    vp = (web / "room" / "venuepanel.js").read_text(encoding="utf-8")
    check("the floor's DJ / back / left / right follow where the DJ is, inside the room's own outline",
          "setSides(orient)" in st and "const reach = (u) =>" in st and "stage.setSides(stage.djView)" in (web / "view3d" / "stagepanel.js").read_text(encoding="utf-8"), "")
    dp = (web / "room" / "djplan.js").read_text(encoding="utf-8")
    check("Where the DJ is: dragged, turned, at one of nine places, or worked out", "export function openWhereDj()" in dp
          and 'line("Where the DJ is…"' in vp and 'send("dj_place", { at: key })' in dp and 'send("venue_orient", { clear: "all" })' in dp, "")
    cp = (web / "copilot" / "copilot.js").read_text(encoding="utf-8")
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    check("the Copilot: wider (its edge sizes it), one box, one microphone, no tabs",
          "function wireCopilotWidth()" in cp and "Techno warehouse" not in cp and ".drawer.copilot { width: var(--copilot-w," in css
          and "data-ctab" not in html and html.count('id="ai-mic"') == 1 and 'id="ai-talk"' not in html, "")
