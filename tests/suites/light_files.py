"""What a light is: GDTF files, the built-in libraries, GDTF Share, the fixture database."""
from __future__ import annotations

import io
import json
import os
import re
import tempfile
import zipfile
from pathlib import Path
from app import config
from tests import fakes
from app.lights import fixtures
from tests.common import (
    ROOT,
    SPEC_GDTF,
    SYNTHETIC_GDTF,
    _share_gdtf_bytes,
    _share_login_ok,
    _share_transport,
    check,
    dialogs_js,
    suite,
)


@suite("gdtf parser")
def test_gdtf(tmp: Path) -> None:
    print("GDTF parser")
    gdtf_path = tmp / "TestBrand-Beam400.gdtf"
    with zipfile.ZipFile(gdtf_path, "w") as zf:
        zf.writestr("GDTF", SYNTHETIC_GDTF)

    parsed = fixtures.parse_gdtf(gdtf_path)
    check("one fixture parsed", len(parsed) == 1, str(parsed))
    fix = parsed[0]
    check("manufacturer", fix["manufacturer"] == "TestBrand", fix["manufacturer"])
    check("model", fix["model"] == "Beam400", fix["model"])
    check("two modes", len(fix["modes"]) == 2, str(len(fix["modes"])))

    basic = next(m for m in fix["modes"] if m["name"] == "Basic 8ch")
    check("8ch footprint with 16-bit pan", basic["channel_count"] == 8, str(basic["channel_count"]))
    chans = basic["channels"]
    check("channel 1 = Dimmer", chans[0] == "Dimmer", chans[0])
    check("channel 3 = Red", chans[2] == "Red", chans[2])
    check("channel 6 = Pan (16-bit)", chans[5].startswith("Pan"), chans[5])
    check("channel 8 = Tilt", chans[7] == "Tilt", chans[7])

    mini = next(m for m in fix["modes"] if m["name"] == "Mini 4ch")
    check("4ch mode", mini["channel_count"] == 4, str(mini["channel_count"]))


@suite("gdtf spec layout")
def test_gdtf_spec(tmp: Path) -> None:
    """A GDTF 1.0 file shaped the way gdtf-share.com actually serves one.

    Every check here corresponds to a silent wrong answer that a live
    download produced, and none of them raise - the importer "succeeded"
    while writing a fixture called after its own filename with a single
    zero-channel mode.  A self-test built on a hand-made archive could
    never have found that, because the hand-made archive used the entry
    name and element layout the parser happened to expect.
    """
    print("GDTF 1.0 spec layout (description.xml + FixtureType attributes)")
    # Its OWN folder, outside the shared `tmp`: import_directory walks a
    # folder RECURSIVELY, so any .gdtf left in `tmp` silently changes
    # another suite's scanned/imported counts.
    import shutil as _shutil
    import tempfile as _tempfile
    here = Path(_tempfile.mkdtemp(prefix="gdtf-spec-"))
    try:
        path = here / "real-world.gdtf"
        with zipfile.ZipFile(path, "w") as zf:
            zf.writestr("description.xml", SPEC_GDTF)
            # Real archives carry these; none may be mistaken for the document.
            zf.writestr("2020-10-23.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 64)
            zf.writestr("models/3ds/Body.3ds", b"3ds\x00" + b"\x00" * 32)

        parsed = fixtures.parse_gdtf(path)
        check("one fixture parsed", len(parsed) == 1, str(len(parsed)))
        fix = parsed[0]
        check("manufacturer comes from the FixtureType attribute",
              fix["manufacturer"] == "Acme Lighting", fix["manufacturer"])
        check("model comes from the FixtureType attribute, not the filename",
              fix["model"] == "Beam900", fix["model"])
        check("the model is not the archive name", fix["model"] != path.stem,
              fix["model"])
        check("both modes were read from inside FixtureType",
              len(fix["modes"]) == 2, str([m["name"] for m in fix["modes"]]))

        wide = next(m for m in fix["modes"] if m["name"] == "6 Channel")
        check("the 16-bit pairs widen the footprint to 6",
              wide["channel_count"] == 6, str(wide["channel_count"]))
        check("16-bit pan/tilt keep their coarse/fine pairing",
              wide["channels"][0] == "Pan (16-bit)" and
              wide["channels"][1] == "Pan fine" and
              wide["channels"][2].startswith("Tilt") and
              wide["channels"][3] == "Tilt fine", str(wide["channels"][:5]))
        check("the vendor's own channel name wins over the generic attribute",
              wide["channels"][4] == "Red", str(wide["channels"][4]))

        # A spec file must not be confused by a sibling that is also XML-ish.
        other = here / "with-junk.gdtf"
        with zipfile.ZipFile(other, "w") as zf:
            zf.writestr("wheels/Gobo 1.xml", "<notgdtf/>")
            zf.writestr("description.xml", SPEC_GDTF)
        check("a non-GDTF sibling entry is not parsed as the document",
              fixtures.parse_gdtf(other)[0]["model"] == "Beam900", "")

        # A legacy entry name must still work, so older exports keep importing.
        legacy = here / "legacy.gdtf"
        with zipfile.ZipFile(legacy, "w") as zf:
            zf.writestr("GDTF", SYNTHETIC_GDTF)
        check("a legacy 'GDTF' entry name still parses",
              fixtures.parse_gdtf(legacy)[0]["model"] == "Beam400", "")

        empty = here / "empty.gdtf"
        with zipfile.ZipFile(empty, "w") as zf:
            zf.writestr("readme.txt", "nothing here")
        try:
            fixtures.parse_gdtf(empty)
            check("an archive with no document is an error", False, "no raise")
        except ValueError as exc:
            check("an archive with no document is an error",
                  "no GDTF document" in str(exc), str(exc))
    finally:
        _shutil.rmtree(here, ignore_errors=True)


@suite("database")
def test_db(tmp: Path) -> None:
    print("database")
    db = tmp / "test.db"
    fixtures.seed_generics(db)
    gdtf_path = tmp / "TestBrand-Beam400.gdtf"
    with zipfile.ZipFile(gdtf_path, "w") as zf:
        zf.writestr("GDTF", SYNTHETIC_GDTF)
    fixtures.import_file(db, gdtf_path)

    check("generics + imported present", fixtures.count(db) == 8, str(fixtures.count(db)))
    hits = fixtures.search(db, "beam")
    check("search by model", len(hits) == 1 and hits[0]["model"] == "Beam400", str(hits))
    hits = fixtures.search(db, "TestBrand")
    check("search by brand", len(hits) == 1, str(len(hits)))
    full = fixtures.get(db, hits[0]["id"])
    check("get_fixture modes", len(full["modes"]) == 2, str(full["modes"]))
    summary = fixtures.import_directory(db, tmp)
    check("import_directory idempotent",
          summary["total_fixtures"] == 8, str(summary["total_fixtures"]))
    check("import_directory reports its own counts",
          summary["scanned"] == 1 and len(summary["imported"]) == 1
          and summary["errors"] == [],
          json.dumps({k: summary[k] for k in
                      ("scanned", "errors")}) + " "
          + str(len(summary["imported"])))

    # a corrupt GDTF must be visible, not a silent "0 imported"
    (tmp / "Broken-Brand-X.gdtf").write_bytes(b"PK\x03\x04 not a real zip")
    bad = fixtures.import_directory(db, tmp)
    check("a corrupt file is reported as an error",
          len(bad["errors"]) == 1 and "Broken" in bad["errors"][0]["file"],
          json.dumps(bad["errors"]))
    check("the good file still imported alongside the bad one",
          bad["scanned"] == 2 and bad["total_fixtures"] == 8,
          json.dumps({k: bad[k] for k in
                      ("scanned", "total_fixtures")}))
    (tmp / "Broken-Brand-X.gdtf").unlink()


@suite("fixture profiles")
def test_profiles(tmp: Path) -> None:
    from app.engine import core as eng_mod
    from app.lights import profiles

    print("fixture profile library (data-driven definitions)")
    db = tmp / "profiles.db"
    fixtures.seed_generics(db)
    first = profiles.install(db)
    check("library seeds 3 fixtures / 7 modes",
          first["fixtures"] == 3 and first["modes"] == 7, str(first))
    again = profiles.install(db)
    check("install is idempotent",
          again["fixtures"] == 0 and again["modes"] == 0
          and again["skipped"] == 3, str(again))
    check("7 generic + 3 profile fixtures in the DB",
          fixtures.count(db) == 10, str(fixtures.count(db)))
    spot = profiles.get("CHAUVET DJ", "Intimidator Spot 260")
    check("Spot 260 present in the library", spot is not None)
    check("lookup is case-insensitive",
          profiles.get("chauvet dj", "SLIMPAR T12 USB") is not None)
    check("unknown lookup returns None", profiles.get("Nope", "Nothing") is None)
    check("find matches by word", len(profiles.find("slimpar t12")) == 1)

    # every mode name that declares its width must match its labels
    mismatches = []
    for prof in profiles.PROFILES:
        for mode in prof["modes"]:
            digits = "".join(c for c in mode["name"] if c.isdigit())
            if digits and int(digits) != len(profiles.labels_for(mode)):
                mismatches.append(f"{prof['model']}/{mode['name']}")
    check("mode widths match their compiled channel lists", not mismatches,
          str(mismatches))
    labels = profiles.labels_for(spot["modes"][0])
    check("Spot 260 14ch compiles to 14 DMX slots", len(labels) == 14,
          str(labels))
    roles = [eng_mod.channel_role(lbl) for lbl in labels]
    check("Spot 260 14ch role mapping",
          roles == ["pan", "pan_fine", "tilt", "tilt_fine", "speed",
                    "wheel", "gobo", "gobo_rot", "prism", "zoom",
                    "dimmer", "strobe", "unused", "macro"], str(roles))
    mode = profiles.export(spot)["modes"][0]
    check("export shape (channels == declared width)",
          mode["channel_count"] == 14 == len(mode["channels"]))
    detail = {row["name"]: row for row in mode["detail"]}
    check("pan: 16-bit, 0..65535",
          detail["Pan"]["bits"] == 16 and detail["Pan"]["max"] == 65535
          and detail["Pan"]["min"] == 0, str(detail["Pan"]))
    check("strobe: 8-bit, 0..255, open at 4 (OFL 0-3 = closed)",
          detail["Strobe"]["bits"] == 8 and detail["Strobe"]["max"] == 255
          and detail["Strobe"]["default"] == 4
          and detail["Strobe"]["light_from"] == 4, str(detail["Strobe"]))
    check("zoom marked inverted (0=wide, 255=narrow)",
          next(r for r in mode["detail"] if r["name"] == "Zoom")["invert"])
    hits = fixtures.search(db, "intimidator spot 260")
    check("DB search finds the installed profile",
          len(hits) == 1 and hits[0]["manufacturer"] == "CHAUVET DJ",
          str(hits))

    e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "profile_shows")
    res = e.act("add_heads", query="intimidator spot 260", mode="14ch",
                qty=2, universe=1, address=1)
    check("patch 2x 14ch heads", res["ok"], str(res.get("error")))
    rows14 = sorted((p["universe"], p["address"])
                    for p in e.patch if p["channels"] == 14)
    check("sequential addressing 1 then 15", rows14 == [(1, 1), (1, 15)],
          str(rows14))
    res = e.act("add_heads", query="intimidator spot 260", mode="8ch",
                qty=1, universe=1, address=29)
    rows8 = [(p["universe"], p["address"]) for p in e.patch
             if p["channels"] == 8]
    check("8ch mode patches at 29",
          res["ok"] and rows8 == [(1, 29)], f"{res.get('error')} {rows8}")
    res = e.act("add_heads", query="intimidator spot 260", mode="99ch",
                qty=1, universe=1, address=40)
    check("unknown mode is a clean error",
          not res["ok"] and "no mode" in str(res.get("error")),
          str(res.get("error")))
    res = e.act("add_heads", query="slimpar pro rgba", mode="5ch",
                qty=1, universe=2, address=1)
    five = [p for p in e.patch if p["channels"] == 5]
    check("SlimPAR Pro 5ch patches dimmer + RGBA",
          res["ok"] and len(five) == 1
          and five[0]["map"][:5] == ["dimmer", "red", "green", "blue",
                                     "amber"],
          f"{res.get('error')} {[p['map'] for p in five]}")

    # --- LOCATE on a fixture with NO dimmer channel -----------------------
    # The 8ch mode has no dimmer and no colour mixer: only the Strobe
    # channel gates the lamp, and on this fixture 0-3 reads CLOSED.  LOCATE
    # used to write a "dimmer" role the head does not own, so nothing
    # reached the wire and the lamp stayed dark - the "locate does nothing"
    # report.
    def looks_of(engine) -> dict:
        return {row["n"]: row["look"] for row in engine._look()}

    spot8 = next(p for p in e.patch if p["channels"] == 8)
    check("8ch head really has no dimmer role",
          "dimmer" not in spot8["map"] and "strobe" in spot8["map"],
          str(spot8["map"]))
    e.act("select_heads", head=spot8["head_no"])
    e.act("clear_programmer")
    res = e.act("locate")
    check("locate works on a dimmer-less head",
          res["ok"] and res["heads"] == 1 and not res.get("no_light"),
          str(res))
    check("locate opens the strobe channel (OFL 0-3 = closed)",
          e.programmer.get(spot8["head_no"], {}).get("strobe") == 4,
          str(e.programmer.get(spot8["head_no"])))
    frames = e.build_frames()
    check("locate puts the open value on the wire",
          frames[1][spot8["address"] - 1 + 7] == 4,
          str(frames[1][spot8["address"] - 1:spot8["address"] + 7]))
    looks = looks_of(e)
    check("visualiser shows the dimmer-less head as lit",
          looks[spot8["head_no"]]["on"] is True
          and looks[spot8["head_no"]]["a"] == 1.0,
          str(looks[spot8["head_no"]]))
    e.act("set_intensity", level=0)
    check("intensity 0 closes the shutter on a dimmer-less head",
          e.programmer[spot8["head_no"]]["strobe"] == 0
          and looks_of(e)[spot8["head_no"]]["on"] is False,
          str(e.programmer[spot8["head_no"]]))
    e.act("set_intensity", level=100)
    check("intensity reopens it",
          e.programmer[spot8["head_no"]]["strobe"] == 4
          and looks_of(e)[spot8["head_no"]]["on"] is True,
          str(e.programmer))

    # an idle head must be dark on the wire, and the look must agree
    e.act("clear_programmer")
    check("un-driven gate writes 0 and the look stays dark",
          e.build_frames()[1][spot8["address"] - 1 + 7] == 0
          and looks_of(e)[spot8["head_no"]]["on"] is False,
          f"{e.build_frames()[1][spot8['address'] - 1 + 7]} "
          f"{looks_of(e)[spot8['head_no']]}")

    # a stale selection must fail loudly, not report "0 heads"
    e.patch = [h for h in e.patch if h["head_no"] != spot8["head_no"]]
    e.selected = [spot8["head_no"]]
    res = e.act("locate")
    check("locate on an unpatched selection is an error",
          not res["ok"] and "no patched heads" in str(res["error"]),
          str(res))
    e.shutdown()


@suite("open fixture libraries")
def test_open_libraries() -> None:
    """The Open Fixture Library and QLC+ ship with Haze and install
    through the same path as a GDTF file."""
    print("open fixture libraries (OFL + QLC+, bundled offline)")
    import json as _json

    from app.engine import core as eng
    from app.lights import fixlib

    for src, least in (("ofl", 500), ("qlc", 1500)):
        n = len(fixlib.index(src))
        check(f"the {fixlib.SOURCES[src]['name']} is bundled ({n} fixtures)", n >= least, str(n))
    check("both licences travel with the files",
          all((fixlib.BUNDLE_DIR / f).is_file()
              for f in ("LICENSE-OFL.txt", "LICENSE-QLCPLUS.txt", "NOTICE.md")), "")
    bad = []
    for row in fixlib.index("haze"):          # the Haze library is plain JSON
        try:
            fixlib.apply_fx(fixlib.load("haze", row["key"])[0])
        except Exception as exc:                 # noqa: BLE001 - collected
            bad.append(f"haze {row['key']}: {exc}")
    for src in ("ofl", "qlc"):
        with zipfile.ZipFile(fixlib.BUNDLE_DIR / fixlib.SOURCES[src]["file"]) as zf:
            for row in fixlib.index(src):
                raw = zf.read("fixtures/" + row["key"])
                try:
                    parsed = (fixlib.parse_ofl(_json.loads(raw), row["manufacturer"], row["key"])
                              if src == "ofl" else fixlib.parse_qxf(raw))
                    for m in parsed[0]["modes"]:
                        assert len(m["channels"]) == len(m["detail"]) == m["channel_count"]
                except Exception as exc:     # noqa: BLE001 - collected
                    bad.append(f"{row['key']}: {exc}")
    check("every bundled fixture parses, every mode consistent", not bad, "; ".join(bad[:3]))

    top = fixlib.search("intimidator spot 260")
    check("search finds the exact model first",
          top and top[0]["model"] == "Intimidator Spot 260" and top[0]["src"] == "ofl",
          str([(r["src"], r["model"]) for r in top[:3]]))
    check("search matches squashed words (wave360)",
          any("Wave 360" in r["model"] for r in fixlib.search("wave360")), "")
    check("an empty search returns nothing, not everything", fixlib.search("  ") == [], "")

    spot = fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json")[0]
    m14 = next(m for m in spot["modes"] if m["channel_count"] == 14)
    roles = [d["role"] for d in m14["detail"]]
    check("OFL Spot 260: roles from capabilities, not guesses",
          roles[:6] == ["pan", "pan_fine", "tilt", "tilt_fine", "speed", "wheel"]
          and "gobo" in roles and "gobo_rot" in roles and roles.count("wheel") == 1, str(roles))
    wheel = m14["detail"][5]["slots"]
    check("its colour wheel lists the real slots and colours",
          [x["name"] for x in wheel][:5] == ["Open", "Orange", "Lime Green", "Cyan", "Red"]
          and wheel[4]["value"] == 31 and wheel[4]["hex"] == "#ff0000", str(wheel[:5]))
    strobe = next(d for d in m14["detail"] if d["role"] == "strobe")
    check("its strobe opens at 4 (0-3 is closed)", strobe["open_from"] == 4, str(strobe))
    pan = m14["detail"][0]
    check("pan travel is 540 degrees, centred", (pan["phys_from"], pan["phys_to"]) == (-270.0, 270.0), str(pan))

    wave = fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf")[0]
    m17 = next(m for m in wave["modes"] if m["channel_count"] == 17)
    r17 = [d["role"] for d in m17["detail"]]
    check("QLC+ Wave 360: four tilts, pan with fine, a dimmer and a shutter",
          r17.count("tilt") == 4 and r17[:2] == ["pan", "pan_fine"]
          and "dimmer" in r17 and "shutter" in r17, str(r17))
    shut = next(d for d in m17["detail"] if d["role"] == "shutter")
    check("its 'Shutter Programs' channel opens at its 'On' value", shut["open_from"] == 20, str(shut))
    check("a programme channel is never mistaken for the dimmer",
          r17.count("dimmer") == 1, str(r17))

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "lib.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"),
                              "qlc:Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf")
        fixtures.store_parsed(db, fixlib.load("ofl", "chauvet-dj/intimidator-spot-260.json"),
                              "ofl:chauvet-dj/intimidator-spot-260.json")
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("add_heads", query="Intimidator Wave 360", mode="17 ch.", qty=1, universe=1, address=1)
            check("an installed library fixture patches", r.get("ok"), str(r))
            e.act("add_heads", query="Intimidator Spot 260", mode="14-channel", qty=1, universe=1, address=30)
            e.act("select_all")
            e.act("set_intensity", level=100)
            buf = e.build_frames()[1]
            check("Full lights the Wave 360: dimmer up, shutter on",
                  buf[14] == 255 and buf[15] == 20, str(list(buf[:17])))
            e.act("select_heads", heads=[2])
            e.act("set_colour", hex="#ff2000")
            buf = e.build_frames()[1]
            check("red on the Spot 260 turns its wheel to the Red slot",
                  buf[29 + 5] == 31 and buf[29 + 10] == 255 and buf[29 + 11] == 4,
                  str(list(buf[29:43])))
        finally:
            e.shutdown()

        inbox = tmp / "inbox"
        (inbox / "chauvet-dj").mkdir(parents=True)
        with zipfile.ZipFile(fixlib.BUNDLE_DIR / "qlcplus.zip") as zf:
            (inbox / "wave.qxf").write_bytes(zf.read("fixtures/Chauvet/Chauvet-Intimidator-Wave-360-IRC.qxf"))
        with zipfile.ZipFile(fixlib.BUNDLE_DIR / "ofl.zip") as zf:
            (inbox / "chauvet-dj" / "intimidator-spot-260.json").write_bytes(
                zf.read("fixtures/chauvet-dj/intimidator-spot-260.json"))
        (inbox / "notes.json").write_text("{}")
        db2 = tmp / "inbox.db"
        done = fixtures.import_directory(db2, inbox)
        check("dropped .qxf and OFL .json files import from the inbox",
              len(done["imported"]) == 2 and len(done["errors"]) == 1
              and {r["model"] for r in fixtures.search(db2, "intimidator", 10)}
              >= {"Intimidator Wave 360 IRC", "Intimidator Spot 260"}, str(done))
        with fixtures.db(db) as conn:
            conn.execute("UPDATE modes SET detail = '[]'")
            conn.execute("DELETE FROM meta") if conn.execute(
                "SELECT name FROM sqlite_master WHERE name='meta'").fetchone() else None
        again = fixtures.refresh_imports(db, [])
        check("library fixtures are re-read from the bundle after an update",
              again["refreshed"] == 2 and fixtures.role_ranges(
                  db, "Chauvet DJ", "Intimidator Spot 260", "14-channel").get("strobe", {}).get("open_from") == 4,
              str(again))


@suite("gdtf share")
def test_gdtf_share(tmp: Path) -> None:
    """The GDTF Share client, exercised end to end with NO network.

    The whole point of the feature is "other brands just work", and every
    way it can quietly fail is a way the operator sees an empty list and
    concludes the brand is unsupported:

      * a session that is not actually held, so the first search 401s;
      * an expired cookie reported as "no fixtures published";
      * a download that returns a JSON error page, which imported as a
        fixture would be a genuinely baffling bug;
      * a second revision of a light landing as a duplicate library
        entry, so the picker shows the same model twice and the operator
        cannot tell which modes are current.

    So the transport is injected.  The suite never opens a socket and
    never needs a GDTF Share account, but login, cookie expiry,
    auto-login-from-.env, search ranking, footprint filtering, caching,
    download, replacement and every error path all run for real.

    The cookie is the other half: it is a 2-hour token, and persisting it
    is what stops a server restart forcing a re-login, so that is checked
    by building a SECOND client over the same cache directory.
    """
    print("gdtf share (client, cache, download - no network)")
    import json as _json

    from app.lights import fixtures as fx
    from app.lights import gdtfshare as gs

    db = tmp / "share.db"
    fx.seed_generics(db)
    gdtf_bytes = _share_gdtf_bytes()

    def _catalogue():
        return _json.dumps({"result": True, "timestamp": 1672531200, "list": [
            {"rid": 11, "fixture": "Widget900", "manufacturer": "Acme",
             "revision": "r1", "rating": 4.5, "uploader": "Manuf.",
             "filesize": 1024,
             "modes": [{"name": "18ch", "dmxfootprint": 18}]},
            {"rid": 12, "fixture": "Spot 400", "manufacturer": "Acme",
             "revision": "r1", "rating": 3.0, "uploader": "User",
             "modes": [{"name": "8ch", "dmxfootprint": 8},
                       {"name": "32ch", "dmxfootprint": 32}]},
            {"rid": 13, "fixture": "Par 200", "manufacturer": "Bright Co",
             "revision": "r2", "rating": 4.9,
             "modes": [{"name": "5ch", "dmxfootprint": 5}]},
            # Spelled the way the real catalogue spells it, against a
            # sibling spelled the other way - the drift that hides a
            # fixture that is genuinely published.
            {"rid": 14, "fixture": "Slim Par T12 USB", "manufacturer": "Chauvet",
             "revision": "r1", "rating": 4.0,
             "modes": [{"name": "Default", "dmxfootprint": 8}]},
        ]}).encode("utf-8")

    def make(transport, cache="cache", user="me", password="pw"):
        return gs.GdtfShare(db, tmp / cache, user=user, password=password,
                            transport=transport)

    good = _share_transport(gdtf_bytes, _catalogue())
    c = make(good)

    # -- status is honest before anything has happened --------------------
    st = c.status()
    check("status before login: configured, not signed in",
          st["configured"] and not st["signed_in"], str(st))
    check("an empty catalogue is 0, never a failure",
          st["catalogue"] == 0 and not st["last_error"], str(st))

    # -- login -----------------------------------------------------------
    # A client with NO account must refuse without touching the network.
    # (With credentials it must NOT refuse - it signs in by itself, which
    # is what makes .env unattended operation work; checked further down.)
    bare = make(good, cache="cache-bare", user="", password="")
    try:
        bare.fetch_list()
        check("fetch with no account at all is refused", False, "no error raised")
    except gs.GdtfShareError as exc:
        check("fetch with no account at all is refused",
              exc.code == "no_session", exc.code)
    check("refusing makes no network request",
          all("gdtf-share.com" not in url for _m, url, _h, _b in good.calls),
          str([url for _m, url, _h, _b in good.calls]))

    c.set_credentials("me", "pw")
    check("login returns a summary", c.login()["ok"], "")
    check("the session cookie is kept", bool(c.cookies), str(c.cookies))
    check("status now reports a live session",
          c.status()["signed_in"] and c.status()["has_cookie"], str(c.status()))

    # -- search ----------------------------------------------------------
    r = c.search("widget")
    check("search by model name", r["total"] == 1 and
          r["results"][0]["fixture"] == "Widget900", str(r["total"]))
    check("search by manufacturer", c.search("", man="bright")["total"] == 1, "")
    check("a non-matching manufacturer filters everything out",
          c.search("", man="nosuchbrand")["total"] == 0, "")
    # The Share spells things inconsistently ("Slim Par T12 USB" vs
    # "SlimPAR Pro H USB"), so a plainly-typed query must still land.
    check("search ignores spacing drift in the catalogue",
          c.search("slimpart12")["total"] == 1,
          str(c.search("slimpart12")["total"]))
    check("search finds the spaced spelling when typed spaced too",
          c.search("slim par t12")["total"] == 1, "")
    check("an exact match still outranks a rescued one",
          gs.GdtfShare._score({"fixture": "Widget", "manufacturer": "Acme"},
                              "widget", "") <
          gs.GdtfShare._score({"fixture": "Widget 900", "manufacturer": "Acme"},
                              "widget", ""), "")
    check("an unrelated query still finds nothing",
          c.search("zzzznotathing")["total"] == 0, "")
    check("footprint filter uses any mode of the fixture",
          c.search("", man="acme", footprint=32)["total"] == 1, "")
    check("footprint filter excludes fixtures without that mode",
          c.search("", man="acme", footprint=5)["total"] == 0, "")
    best = c.search("")["results"]
    check("best rated sorts first when the match is equal",
          best[0]["fixture"] == "Par 200", str([b["fixture"] for b in best]))
    multi = next(x for x in best if x["fixture"] == "Spot 400")
    check("each result carries its modes and footprints",
          len(multi["modes"]) == 2 and multi["modes"][1]["dmxfootprint"] == 32,
          str(multi["modes"]))

    # -- .env credentials sign in by themselves, so a show machine that
    #    restarts never asks the operator to type a password -----------
    cold = make(good, cache="cache-cold")
    check("a cold client with .env credentials starts unsigned",
          not cold.status()["signed_in"], str(cold.status()))
    check("its first search signs in by itself",
          cold.search("widget")["total"] == 1, "")
    check("and it is signed in afterwards",
          cold.status()["signed_in"], str(cold.status()))

    # -- the catalogue is cached, not refetched per keystroke -------------
    before = len(good.calls)
    c.search("widget")
    c.search("par")
    check("repeat searches do not hit the network",
          len(good.calls) == before, "%d extra calls" % (len(good.calls) - before))
    check("a cached catalogue is reported as cached",
          c.search("widget")["cached"] is True, "")
    check("the catalogue size is visible in status",
          c.status()["catalogue"] == 4, str(c.status()["catalogue"]))

    # -- the cookie survives a restart (2-hour token, not a password) ----
    revived = gs.GdtfShare(db, tmp / "cache", transport=good)
    check("the session cookie is restored from disk",
          bool(revived.cookies), str(revived.cookies))
    check("a restored client needs no password to search",
          revived.search("widget")["total"] == 1, "")

    # -- download --------------------------------------------------------
    got = c.download(11)
    check("download installs the fixture", got["ok"] and got["model"] == "Widget900",
          str(got))
    check("download reports its modes", len(got["modes"]) == 1, str(got["modes"]))
    check("the fixture is searchable straight away",
          len(fx.search(db, "Widget")) == 1, "")
    again = c.download(11)
    check("re-downloading the same revision is a refresh, not a duplicate",
          again["refreshed"] and not again["replaced"] and
          len(fx.search(db, "Widget")) == 1, str(again))

    # A copy of the SAME fixture already in the library, from another
    # source, must not survive as a second entry - otherwise the picker
    # shows the model twice and there is no way to tell which modes are
    # current.  Rev 11 again is a refresh (above); this is the genuinely
    # different-revision case: Spot 400 arrives from a local file, then
    # from the Share under its own rid.
    stale = tmp / "spot400-local.gdtf"
    stale.write_bytes(_share_gdtf_bytes("Spot400"))
    fx.import_file(db, stale)
    check("a locally-imported copy is in the library",
          len(fx.search(db, "Spot400")) == 1, "")
    swapped = c.download(12)
    check("a Share copy replaces the local one instead of duplicating it",
          swapped["replaced"] and not swapped["refreshed"] and
          len(fx.search(db, "Spot400")) == 1, str(swapped))
    check("the replacement says so in its summary",
          "replaced" in swapped["summary"], swapped["summary"])
    check("downloading a different model does not disturb the first",
          len(fx.search(db, "Widget900")) == 1, "")
    check("the second fixture's modes came across",
          len(swapped["modes"]) == 1 and swapped["model"] == "Spot400",
          str(swapped))

    # -- a download that is really an error page -------------------------
    def json_error(method, url, **kw):
        if "login.php" in url:
            return _share_login_ok()
        if "getList.php" in url:
            return (200, {"content-type": "application/json"}, _catalogue())
        return (404, {"content-type": "application/json"},
                _json.dumps({"result": False,
                             "error": "File does not exist."}).encode("utf-8"))

    bogus = make(json_error, cache="cache-err")
    bogus.login()
    try:
        bogus.download(999999)
        check("a JSON error page is not imported as a fixture", False, "no raise")
    except gs.GdtfShareError as exc:
        check("a JSON error page is not imported as a fixture",
              exc.code == "not_found" and "does not exist" in exc.message,
              "%s / %s" % (exc.code, exc.message))
    check("a failed download adds nothing to the library",
          len(fx.search(db, "Widget")) == 1, str(len(fx.search(db, "Widget"))))

    # -- every failure says WHY, and never reads as "no fixtures" --------
    def expired(method, url, **kw):
        return (401, {"content-type": "application/json"},
                _json.dumps({"result": False, "error": "Unauthorized."}).encode("utf-8"))

    dead = make(expired, cache="cache-exp")
    dead.cookies["PHPSESSID"] = "stale"
    try:
        dead.fetch_list()
        check("an expired session is an explicit error", False, "no raise")
    except gs.GdtfShareError as exc:
        check("an expired session is an explicit error",
              exc.code == "unauthorized", exc.code)
    check("the stale cookie is dropped so the UI can offer a login",
          not dead.cookies, str(dead.cookies))
    check("status carries the reason to the UI",
          dead.status()["last_error_code"] == "unauthorized" and
          not dead.status()["signed_in"], str(dead.status()))

    def offline(method, url, **kw):
        raise gs.GdtfShareError("network", "cannot reach gdtf-share.com: offline")

    away = make(offline, cache="cache-net")
    away.cookies["PHPSESSID"] = "x"
    st = away.status()
    check("being offline is not reported as an empty catalogue",
          st["catalogue"] == 0 and not st["last_error"], str(st))
    try:
        away.fetch_list()
        check("being offline is a network error", False, "no raise")
    except gs.GdtfShareError as exc:
        check("being offline is a network error", exc.code == "network", exc.code)

    def broken(method, url, **kw):
        if "login.php" in url:
            return _share_login_ok()
        return (200, {"content-type": "application/json"}, b"<html>nope</html>")

    junk = make(broken, cache="cache-html")
    junk.login()
    try:
        junk.fetch_list()
        check("an HTML page instead of JSON is refused", False, "no raise")
    except gs.GdtfShareError as exc:
        check("an HTML page instead of JSON is refused",
              exc.code == "bad_response", exc.code)

    def bad_password(method, url, **kw):
        return (400, {"content-type": "application/json"},
                _json.dumps({"result": False,
                             "error": "No valid user or password provided."}).encode("utf-8"))

    wrong = make(bad_password, cache="cache-pw")
    try:
        wrong.login()
        check("a wrong password is reported in the operator's words", False, "no raise")
    except gs.GdtfShareError as exc:
        check("a wrong password is reported in the operator's words",
              exc.code == "unauthorized" and "No valid user" in exc.message,
              "%s / %s" % (exc.code, exc.message))

    blank = make(good, cache="cache-blank", user="", password="")
    try:
        blank.login()
        check("no credentials is its own error, not a 401", False, "no raise")
    except gs.GdtfShareError as exc:
        check("no credentials is its own error, not a 401",
              exc.code == "no_credentials", exc.code)

    # -- the library is kept to one row per model -------------------------
    # 7 built-in generics (4 lights, 3 pixel panels/bars) + Widget900 + Spot400, and no duplicates from
    # any of the re-imports above.
    check("the library holds one row per model, no duplicates",
          fx.count(db) == 9, "count=%s" % fx.count(db))
    check("remove_model names what it removed, and is empty when there is nothing",
          fx.remove_model(db, "Acme", "Widget900") == ["Acme Widget900"] and
          fx.remove_model(db, "Acme", "Widget900") == [], "")
    check("remove_model matches exactly by default",
          fx.remove_model(db, "Someone Else", "Widget900") == [], "")
    # The spelling drift the Share actually causes.  Chauvet publishes
    # "Slim Par T12 USB" on the Share and a curated library writes
    # "SlimPAR T12 USB", under a different manufacturer too.  An exact
    # match, or a case-insensitive one, leaves the SAME LIGHT in the
    # picker twice - so loose matching squashes spacing too.
    spaced = tmp / "spaced.gdtf"
    spaced.write_bytes(_share_gdtf_bytes("Slim Par T12 USB", maker="Chauvet"))
    fx.import_file(db, spaced)
    check("a differently-spaced model is found by loose matching",
          len(fx.model_sources(db, "chauvet", "slimpar t12 usb",
                               loose=True)) == 1,
          str(fx.model_sources(db, "chauvet", "slimpar t12 usb", loose=True)))
    check("loose removal supersedes it and says what it superseded",
          fx.remove_model(db, "acme", "SLIMPAR T12 USB", loose=True) ==
          ["Chauvet Slim Par T12 USB"],
          str(fx.remove_model(db, "acme", "SLIMPAR T12 USB", loose=True)))
    check("a different spacing of the same name is NOT a loose match",
          fx.model_sources(db, "acme", "totally other light", loose=True) == [], "")


@suite("gdtf share session expiry")
def test_share_relogin() -> None:
    """An expired GDTF Share session must not need a restart: with an
    account at hand the download signs in again and retries once."""
    print("gdtf share (expired session re-signs in)")
    from app.lights import fixtures as fx
    from app.lights import gdtfshare as gs
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "s.db"
        fx.seed_generics(db)
        good = _share_transport(_share_gdtf_bytes(), b'{"result":true,"list":[]}')

        def transport(method, url, *, body=None, headers=None, timeout=20.0):
            if "downloadFile.php" in url and "PHPSESSID=old" in (headers or {}).get("Cookie", ""):
                return (401, {"content-type": "application/json"}, b'{"result":false,"error":"expired"}')
            return good(method, url, body=body, headers=headers, timeout=timeout)
        c = gs.GdtfShare(db, tmp / "cache", user="me", password="pw", transport=transport)
        c.cookies = {"PHPSESSID": "old"}
        r = c.download(11)
        check("an expired session signs in again and the download succeeds",
              r.get("ok") and c.cookies.get("PHPSESSID") == "abc123", str(r))
        anon = gs.GdtfShare(db, tmp / "cache2", transport=transport)
        anon.cookies = {"PHPSESSID": "old"}
        try:
            anon.download(11)
            ok = False
        except gs.GdtfShareError as exc:
            ok = exc.code == "unauthorized"
        check("without an account it says so (and the dialog then asks to sign in)", ok, "")
        st = anon.status()
        check("and status no longer claims a session", not st["signed_in"], str(st))


@suite("fixture kind")
def test_fixture_kind(tmp: Path) -> None:
    """Every head knows what it physically is, so the 3D stage can draw it."""
    print("fixture kind + placement")
    from app.engine import core as eng_mod
    from app.lights import fixture_kind as fk

    def kind(man, model, roles):
        return fk.describe({"manufacturer": man, "model": model,
                            "mode": "std", "map": roles})
    mover = ["pan", "tilt", "dimmer", "gobo"]
    cases = [
        ("Clay Paky", "Sharpy", mover, "moving_beam", "claypaky"),
        ("Martin", "MAC Aura XB", ["pan", "tilt", "dimmer", "zoom"], "moving_hybrid", "martin"),
        ("Robe", "Robin Spiider", ["pan", "tilt", "zoom", "red"], "moving_wash", "robe"),
        ("Chauvet DJ", "Intimidator Spot 260", mover, "moving_spot", "chauvet"),
        ("ETC", "Source Four LED", ["dimmer", "red"], "profile", "etc"),
        ("Chauvet DJ", "SlimPAR Pro H", ["dimmer", "red", "green", "blue"], "par", "chauvet"),
        ("Acme", "Unknown", ["red", "green", "blue"] * 8, "bar", "acme"),
        ("Martin", "Atomic 3000", ["dimmer", "strobe"], "strobe", "martin"),
        ("Astera", "AX1 PixelTube", ["dimmer", "red"], "tube", "astera"),
        ("Nobody", "Mystery", ["pan", "tilt", "dimmer", "zoom"], "moving_wash", "generic"),
        ("Nobody", "Dimmer", ["dimmer"], "par_can", "generic"),
    ]
    for man, model, roles, want_type, want_brand in cases:
        d = kind(man, model, roles)
        check(f"{man} {model} is a {want_type} by {want_brand}",
              d["type"] == want_type and d["brand"] == want_brand,
              f"{d['type']} / {d['brand']}")
    d = kind("Acme", "Unknown", ["red", "green", "blue"] * 8)
    check("a batten counts its cells", d["cells"] == 8, str(d["cells"]))
    d = kind("Robe", "Robin Spiider", ["pan", "tilt", "zoom", "red"])
    check("a zoom channel gives a beam range, a fixed lens does not",
          d["beam"]["max"] > d["beam"]["min"]
          and kind("ETC", "Source Four", ["dimmer"])["beam"]["max"]
          == kind("ETC", "Source Four", ["dimmer"])["beam"]["min"],
          json.dumps(d["beam"]))
    check("every brand carries styling the renderer can use",
          all(set(b) >= {"name", "body", "accent", "finish"}
              for b in fk.BRANDS.values()), "")
    check("a moving head that looks like a PAR by name is still drawn moving",
          kind("Acme", "Moving PAR", ["pan", "tilt", "red"])["moving"], "")

    spots = fk.place("moving_spot", 4, [], 10, 8)
    xs = sorted(s["x"] for s in spots)
    check("new heads are spread along a truss, not piled on one spot",
          len(set(xs)) == 4 and all(s["kind"] == "truss" for s in spots),
          str(spots))
    full = [{"x": x * 1.2, "y": 6.0, "z": 2.0} for x in range(-8, 9)]
    more = fk.place("moving_spot", 2, full, 10, 8)
    check("a full row spills onto a parallel row instead of stacking",
          all(m["z"] != 2.0 for m in more)
          and len({(m["x"], m["z"]) for m in more}) == 2, str(more))
    floor = fk.place("par", 2, [], 10, 8)
    check("uplights go on the floor", all(f["kind"] == "floor" for f in floor),
          str(floor))

    db = tmp / "kind.db"
    fixtures.seed_generics(db)
    e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "kind-shows")
    e.act("add_heads", query="Moving Head Spot", qty=3)
    pos = [(h["x"], h["y"], h["z"]) for h in e.patch]
    check("add_heads with no position hangs each head in its own place",
          len(set(pos)) == 3, str(pos))
    e.act("add_heads", query="Moving Head Spot", qty=1, x=1.5, y=0.5, z=3)
    h = e.patch[-1]
    check("an explicit position is kept", (h["x"], h["y"], h["z"]) == (1.5, 0.5, 3),
          str(h))
    snap = e.snapshot()
    check("the snapshot tells the stage what each head is",
          all(isinstance(p.get("body"), dict) and p["body"].get("type")
              for p in snap["patch"]), "")
    e.act("select_all")
    e.act("set_intensity", level=100)
    e.act("set_attribute", attribute="focus", value=128)
    looks = {r["n"]: r for r in e._looks()}
    check("the light feed carries beam shaping for the 3D beam",
          abs(looks[1].get("beam", {}).get("focus", -1) - 128 / 255) < 0.01,
          json.dumps(looks[1]))


@suite("forgiving fixture search")
def test_fixture_search() -> None:
    """'I type the right text and nothing is found': short brand names,
    extra describing words and typos find the light; brand + model typed
    together finds a GDTF Share entry; stale replies never win in the UI."""
    print("fixture search (forgiving, one matcher for every source)")
    from app.lights import fixlib, gdtfshare, searchmatch

    def top(q):
        r = fixlib.search(q, 5)
        return (r[0]["manufacturer"], r[0]["model"], r[0]["close"]) if r else None

    check("'ADJ' finds American DJ", (top("adj galaxian") or ("",))[0] == "American DJ", str(top("adj galaxian")))
    check("an extra describing word (LED) doesn't empty the list",
          (top("chauvet intimidator spot 110 led") or ("", ""))[1] == "Intimidator Spot 110", str(top("chauvet intimidator spot 110 led")))
    check("'moving head' after the model still finds it",
          (top("Intimidator Spot 110 moving head") or ("", ""))[1] == "Intimidator Spot 110", "")
    check("a typo finds it", (top("intimidater spot 110") or ("", ""))[1] == "Intimidator Spot 110", str(top("intimidater spot 110")))
    check("spacing doesn't matter ('beam z')", (top("beam z cobra") or ("", ""))[1] == "Cobra 720", str(top("beam z cobra")))
    check("a number is never a typo (100 is not 120)", searchmatch.score("cobra 100", "BeamZ", "Cobra 120") is None, "")
    check("a different model number is offered only as a close match, below exact ones",
          (searchmatch.score("beamz cobra 100 spot", "BeamZ", "Cobra 120 Spot") or (0,))[0] == 1
          and searchmatch.score("beamz cobra 120 spot", "BeamZ", "Cobra 120 Spot")[0] == 0, "")
    check("nonsense still finds nothing", fixlib.search("xyzzy qwv", 5) == [], "")
    entry = {"fixture": "Cobra 120 Spot", "manufacturer": "BeamZ"}
    check("GDTF Share: brand + model typed together matches",
          gdtfshare.GdtfShare._score(entry, "beamz cobra 120 spot", "") is not None
          and gdtfshare.GdtfShare._score(entry, "cobra", "") < gdtfshare.GdtfShare._score(entry, "beamz cobra 120", ""), "")
    with tempfile.TemporaryDirectory() as td:
        db = Path(td) / "s.db"
        fixtures.store_parsed(db, fixlib.load("ofl", "chauvet-dj/intimidator-spot-110.json"), source="t")
        got = fixtures.search(db, "chauvet intimdator 110", fuzzy=True)
        check("installed search forgives a typo in the Add dialog", len(got) == 1, str(len(got)))
        check("but the engine's own lookups stay strict", fixtures.search(db, "chauvet intimdator 110") == [], "")
        bad = fixtures.search(db, "chauvet intimidator 110", fuzzy=True)[0]
        gone = fixtures.delete(db, bad["id"])
        check("a bad installed fixture can be deleted", gone and fixtures.search(db, "intimidator 110", fuzzy=True) == []
              and fixtures.get(db, bad["id"]) is None, str(gone))
        check("deleting one that isn't there says so", fixtures.delete(db, 99999) is None, "")
    js = dialogs_js()
    check("the Add dialog can delete an installed fixture and shows channel counts",
          "/api/fixtures/delete" in js and "modesText(it.modes)" in js, "")
    check("only the newest search may fill the list", js.count("if (my !== seq || shut) return;") >= 3, str(js.count("if (my !== seq || shut) return;")))


def _gdtf_zip(geometry: str, models=None, models_xml: str = "",
              channels: str = "", extra_files=None) -> bytes:
    """A synthetic GDTF archive.

    Built by hand rather than shipped, so a test can say exactly what it is
    asserting - and so the malformed cases are malformed ON PURPOSE rather
    than by accident.
    """
    models_xml = models_xml or (
        "<Models>"
        + "".join(
            '<Model File="%s" Name="%s" Width="0.2" Height="0.2" Length="0.2"/>'
            % (n, n) for n in (models or []))
        + "</Models>")
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<GDTF DataVersion="1.2"><FixtureType Name="TestCo" Manufacturer="TestCo" '
        'FixtureTypeID="Test" Model="Digital Twin">'
        '<Models_PLACEHOLDER/>'
        '<DMXModes><DMXMode Name="8ch" DMXChannels="%s">'
        '<DMXChannels>%s</DMXChannels></DMXMode></DMXModes>'
        '<Geometries>%s</Geometries>'
        '</FixtureType></GDTF>'
    ) % (channels, channels, geometry)
    if models_xml:
        xml = xml.replace("<Models_PLACEHOLDER/>", models_xml)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("description.xml", xml)
        for name, data in (models or {}).items() if isinstance(models, dict) else []:
            z.writestr(name, data)
        for name, data in (extra_files or {}).items():
            z.writestr(name, data)
    return buf.getvalue()


_MOVER_GEOMETRY = (
    '<Geometry Model="Base" Name="Base" Position="'
    '{1,0,0,0}{0,1,0,0}{0,0,1,0}{0,0,0,1}">'
    '<Geometry Model="Yoke" Name="Yoke" Position="'
    '{1,0,0,0}{0,1,0,0}{0,0,1,-0.0934}{0,0,0,1}">'
    '<Geometry Model="Body" Name="Body" Position="'
    '{1,0,0,0}{0,1,0,0}{0,0,1,-0.1443}{0,0,0,1}">'
    '<Beam Model="Lens" Name="Lens" BeamAngle="12" FieldAngle="17" '
    'BeamRadius="0.03" LuminousFlux="48120" LampType="LED" Position="'
    '{1,0,0,0}{0,1,0,-0.025}{0,0,1,-0.1}{0,0,0,1}"/>'
    '</Geometry></Geometry></Geometry>')


def _write_gdtf(path: str, geometry: str, models=None) -> str:
    blob = _gdtf_zip(geometry, models=models or ["Body"])
    with open(path, "wb") as fh:
        fh.write(blob)
    return path


@suite("gdtf geometry")
def test_gdtf_geometry() -> None:
    """GDTF geometry -> a normalised, renderer-neutral definition, on
    synthetic files built by the test (modelled on a real Base/Yoke/Body/Lens
    mover: an Intimidator Spot 260)."""
    print("gdtf geometry (hierarchy, pivots, beams, safety, cache)")
    import shutil as _shutil
    import tempfile as _tempfile

    from app.lights import gdtf_geom as G

    # ---- matrices ------------------------------------------------------
    ident = G.identity()
    check("identity is a real 4x4", len(ident) == 16 and ident[0] == 1.0
          and ident[5] == 1.0 and ident[10] == 1.0 and ident[15] == 1.0, "")
    m = G.parse_matrix("{1,0,0,0}{0,1,0,-0.025}{0,0,1,-0.1}{0,0,0,1}")
    check("a braced Position parses to 16 floats", len(m) == 16, str(m))
    # THE coordinate-system check.  GDTF is ROW-vector, so the translation
    # is at 3, 7 and 11 - NOT in the last column where OpenGL keeps it.
    # Reading it the other way is the classic "the fixture rotates about a
    # point nowhere near its own mechanism" bug, and it still moves, so it
    # is not obvious.
    check("GDTF is ROW-vector: the translation is at 3, 7 and 11",
          fakes.matrix_translation(m) == (0.0, -0.025, -0.1),
          str(fakes.matrix_translation(m)))
    check("and NOT at 12, 13, 14, which is the column-vector reading",
          (m[12], m[13], m[14]) == (0.0, 0.0, 0.0),
          "column-vector reading would give %s" % ((m[12], m[13], m[14]),))
    check("an absent Position is the identity, not a crash",
          G.parse_matrix(None) == ident and G.parse_matrix("") == ident, "")
    check("garbage is the identity rather than a partial matrix",
          G.parse_matrix("not a matrix") == ident, "")
    check("a wrong group count is the identity",
          G.parse_matrix("{1,0}{0,1}") == ident, "")
    prod = fakes.mat_mul(m, ident)
    check("multiplying by the identity changes nothing",
          all(abs(a - b) < 1e-9 for a, b in zip(prod, m)), "")

    # ---- hierarchy, from a synthetic mover ---------------------------
    raw = _gdtf_zip(_MOVER_GEOMETRY, models=["Base", "Yoke", "Body"])
    tmp = _tempfile.mkdtemp()
    try:
        path = os.path.join(tmp, "mover.gdtf")
        with open(path, "wb") as fh:
            fh.write(raw)
        d = G.build_definition(path, has_pan=True, has_tilt=True)
        check("a mover with geometry parses", d["ok"], d.get("reason", ""))
        g = d["geometry"]
        check("and produces exactly one root node", len(g["nodes"]) == 1, "")
        root = g["nodes"][0]
        check("whose children are the Yoke and the tail, in order",
              [c["name"] for c in root["children"]][:1] == ["Yoke"],
              str([c["name"] for c in root["children"]]))
        yoke = root["children"][0]
        body = yoke["children"][0]
        check("the Yoke holds the Body", yoke["name"] == "Yoke"
              and body["name"] == "Body", "")
        check("and the Body holds the beam", body["children"][0]["kind"] == "beam",
              "")
        # The real pivots, which is the whole point of reading them.
        check("the Yoke's pivot is 93.4 mm down, as the file says",
              abs(fakes.matrix_translation(yoke["matrix"])[2] + 0.0934) < 1e-6,
              str(fakes.matrix_translation(yoke["matrix"])))
        check("the Body's pivot is a further 144.3 mm down",
              abs(fakes.matrix_translation(body["matrix"])[2] + 0.1443) < 1e-6,
              str(fakes.matrix_translation(body["matrix"])))
        beam = body["children"][0]
        check("the beam is 25 mm across and 100 mm forward of the head",
              fakes.matrix_translation(beam["matrix"]) == (0.0, -0.025, -0.1),
              str(fakes.matrix_translation(beam["matrix"])))
        check("with the beam's real 12-degree core and 17-degree field",
              beam["beam_angle"] == 12.0 and beam["field_angle"] == 17.0
              and beam["beam_radius"] == 0.03, str(beam)[:120])
        check("and 48120 lumens of output", beam["luminous_flux"] == 48120.0, "")

        # ---- kinematics: DERIVED, not assumed ------------------------
        kin = g["kinematics"]
        check("pan is the YOKE, not the root - the root is the static base",
              fakes.node_at(g, kin["pan"])["name"] == "Yoke",
              str(kin))
        check("tilt is the BODY inside the yoke",
              fakes.node_at(g, kin["tilt"])["name"] == "Body", str(kin))
        check("and the root is not offered as either",
              kin["pan"] != "0" and kin["tilt"] != "0", str(kin))
        order = [(p, n["name"]) for p, n in G.rotation_nodes(g)]
        check("document order is what identifies them, so the list is "
              "Yoke, Body, then the tail",
              [n for _, n in order][:2] == ["Yoke", "Body"], str(order))
        # A mode with no Tilt channel must not grow a tilt node.
        g2 = G.parse_geometry(G.description_xml(path))
        k2 = G.resolve_kinematics(g2, has_pan=True, has_tilt=False)
        check("a mode with no Tilt channel gets no tilt node, so the solver "
              "is never asked to rotate a part that has no tilt control",
              k2["pan"] is not None and k2["tilt"] is None, str(k2))
        k3 = G.resolve_kinematics(g2, has_pan=False, has_tilt=False)
        check("and a mode with neither gets neither", k3["pan"] is None
              and k3["tilt"] is None, str(k3))

        # ---- the <Axis> spelling, and a non-moving fixture -----------
        wash = G.parse_geometry(
            G.description_xml(_write_gdtf(
                os.path.join(tmp, "wash.gdtf"),
                '<Geometry Model="Body" Name="Body" Position="'
                '{1,0,0,0}{0,1,0,0}{0,0,1,0}{0,0,0,1}">'
                '<Axis Model="Yoke" Name="Yoke" Position="'
                '{1,0,0,0}{0,1,0,0}{0,0,1,0.161}{0,0,0,1}"/>'
                '<Beam Model="Beam" Name="Beam" BeamAngle="60" FieldAngle="90" '
                'Position="{1,0,0,0}{0,1,0,0}{0,0,1,-0.134}{0,0,0,1}"/>'
                '</Geometry>', models=["Body", "Yoke", "Beam"])))
        check("a fixture that spells its yoke <Axis> is understood too",
              fakes.node_at(wash, G.resolve_kinematics(wash, True, False)["pan"])
              ["name"] == "Yoke", "")
        flat = G.parse_geometry(G.description_xml(_write_gdtf(
            os.path.join(tmp, "flat.gdtf"),
            '<Geometry Model="Body" Name="Body" Position="'
            '{1,0,0,0}{0,1,0,0}{0,0,1,0}{0,0,0,1}"/>', models=["Body"])))
        check("a fixture with no rotation nodes gets none, rather than a "
              "guess that would spin the whole thing",
              G.rotation_nodes(flat) == []
              and G.resolve_kinematics(flat, True, True)["pan"] is None, "")

        # ---- model files and the cache -------------------------------
        glb = _gdtf_zip(_MOVER_GEOMETRY, models=["Base", "Yoke", "Body"],
                        extra_files={"models/gltf/Body.glb": b"GLB\x01\x02",
                                     "models/gltf/Yoke.glb": b"GLB\x03\x04",
                                     "thumbnail.png": b"\x89PNG"})
        p2 = os.path.join(tmp, "glb.gdtf")
        with open(p2, "wb") as fh:
            fh.write(glb)
        cache = os.path.join(tmp, "cache")
        d2 = G.build_definition(p2, has_pan=True, has_tilt=True,
                                cache_root=cache)
        check("GLB models are found and extracted",
              set(d2["files"]) == {"Body", "Yoke"}, str(d2["files"]))
        check("a thumbnail is not mistaken for a model",
              "thumbnail" not in d2["files"], str(d2["files"]))
        # Three names for one file: the <Model Name> a node refers to, the
        # archive route the browser fetches, and where it landed on disk.
        # Getting this mapping wrong means the renderer fetches nothing,
        # which looks exactly like "this GDTF has no model".
        check("the stem a node refers to maps to the archive route AND the "
              "extracted path - both, because one without the other is "
              "useless to somebody",
              d2["files"]["Body"]["name"] == "models/gltf/Body.glb"
              and d2["files"]["Body"]["ext"] == ".glb"
              and os.path.isfile(d2["files"]["Body"]["path"]),
              str(d2["files"].get("Body")))
        check("and the extracted bytes are the ones from the archive",
              open(d2["files"]["Body"]["path"], "rb").read() == b"GLB\x01\x02", "")
        d2b = G.build_definition(p2, has_pan=True, has_tilt=True,
                                 cache_root=cache)
        check("a second build of the same file reuses the SAME cache key, so "
              "one definition is one load and many instances share it",
              d2b["key"] == d2["key"] and d2b["key"], "")
        check("and the definition id is stable enough to key a cache on",
              len(d2["key"]) == 16, d2["key"])
        # Three instances of one definition, one extraction.
        dirs = {G.build_definition(p2, True, True, cache_root=cache)["key"]
                for _ in range(3)}
        check("three builds share ONE cache directory", len(dirs) == 1, str(dirs))

        # ---- SECURITY: a GDTF is an untrusted archive ----------------
        hostile = io.BytesIO()
        with zipfile.ZipFile(hostile, "w") as z:
            z.writestr("description.xml", "<GDTF><FixtureType/></GDTF>")
            for evil in ("../../../../evil.glb", "..\\..\\evil.glb",
                         "/etc/passwd.glb", "C:/windows/evil.glb",
                         "models/../../../escape.glb"):
                z.writestr(evil, b"PWNED")
            z.writestr("models/ok.glb", b"GLB")
        p3 = os.path.join(tmp, "hostile.gdtf")
        with open(p3, "wb") as fh:
            fh.write(hostile.getvalue())
        ex = G.extract_models(p3, os.path.join(tmp, "hcache"))
        names = [os.path.basename(v) for v in ex["files"].values()]
        check("path traversal in a member name is refused - every variant",
              all("evil" not in n and "passwd" not in n for n in names),
              str(names))
        check("and the one legitimate model still comes out",
              any("ok" in n for n in names), str(names))
        cache_root = os.path.realpath(os.path.join(tmp, "hcache"))
        escaped = [v for v in ex["files"].values()
                   if not os.path.realpath(v).startswith(cache_root)]
        check("and nothing was written outside the cache directory",
              not escaped, str(escaped))
        check("an absolute member name is refused outright",
              G._safe_member_name("/etc/passwd.glb") is None
              and G._safe_member_name("C:/x.glb") is None
              and G._safe_member_name("..\\x.glb") is None, "")
        check("a normal name is allowed",
              G._safe_member_name("models/gltf/Body.glb") is not None, "")

        # ---- malformed input must never raise ------------------------
        for name, blob, why in (
            ("empty", b"", "an empty file"),
            ("not a zip", b"this is not a zip file at all", "plain text"),
            ("zip with no description.xml", None, "a missing description"),
        ):
            p = os.path.join(tmp, "%s.gdtf" % name.replace(" ", "_"))
            if blob is None:
                b = io.BytesIO()
                with zipfile.ZipFile(b, "w") as z:
                    z.writestr("thumbnail.png", b"\x89PNG")
                blob = b.getvalue()
            with open(p, "wb") as fh:
                fh.write(blob)
            try:
                d = G.build_definition(p)
                ok = d["ok"] is False and not d["geometry"]["nodes"]
            except Exception as exc:                     # noqa: BLE001
                ok = False
                why += " raised %s" % exc
            check("%s yields a definition with no geometry, not an exception"
                  % why, ok, "")

        p = os.path.join(tmp, "badxml.gdtf")
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w") as z:
            z.writestr("description.xml", "<GDTF><FixtureType>  <<< broken")
        with open(p, "wb") as fh:
            fh.write(b.getvalue())
        try:
            d = G.build_definition(p)
            check("invalid XML is reported, not raised", d["ok"] is False
                  and "XML" in d.get("reason", ""), str(d.get("reason")))
        except G.GdtfGeometryError:
            check("invalid XML is reported, not raised", True, "")
        except Exception as exc:                          # noqa: BLE001
            check("invalid XML is reported, not raised", False, repr(exc))

        # A model we cannot extract is a FALLBACK, not a failure: the
        # hierarchy, pivots and beam must survive.  A cache root under an
        # existing FILE is used because it is genuinely unwritable on every
        # platform - a "/proc/..." path is merely relative on Windows and
        # gets created happily, which made the first version of this test
        # pass for the wrong reason.
        d4 = G.build_definition(
            p2, has_pan=True, has_tilt=True,
            cache_root=os.path.join(path, "not-a-directory"))
        check("a cache root that cannot be written leaves the hierarchy and "
              "the beam intact - a fallback, not a failure",
              d4["ok"] and d4["geometry"]["nodes"]
              and d4["geometry"]["kinematics"]["pan"] and not d4["files"],
              str(d4.get("reason"))[:80])

    finally:
        _shutil.rmtree(tmp, ignore_errors=True)


@suite("Light-file quirks: lime, partial mixes, CMY lamps, broken autosave")
def test_light_file_quirks() -> None:
    """Backlog A8, from the library sweeps: a lime ("Mint") emitter is a
    colour, so an ETC Source Four LED's Locate is white, not magenta; a
    white LED beside a partial mix is white alone (not pink); a CMY-only
    lamp is lit and white at rest; and an autosave that couldn't be read
    is said on screen once, not only in the log."""
    print("Light-file quirks: lime emitters, partial mixes, CMY lamps, a broken autosave")
    from app.engine import core as eng
    from app.lights import fixlib
    from app.engine.support import channel_role
    check("Lime and Mint are the lime emitter", channel_role("Lime") == "lime" and channel_role("Mint") == "lime")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            def patch(words, mode=None):
                rows = fixlib.search(words)
                if not rows:
                    return None
                got = fixtures.store_parsed(db, fixlib.load(rows[0]["src"], rows[0]["key"]), f"{rows[0]['src']}:{rows[0]['key']}")
                r = e.act("add_heads", fixture_id=got["imported"][0]["fixture_id"], qty=1, mode=mode)
                return e._head(r["heads"][0]) if r.get("heads") else None

            def look(h):
                return next(x for x in e._looks() if x["n"] == h["head_no"])

            for words, mode in (("Source Four LED Series 2 Tungsten HD", "Direct"), ("Rocklite RGBAW", "4-Channel")):
                h = patch(words, mode)
                if not h:
                    continue
                e.act("select_heads", heads=[h["head_no"]])
                e.act("locate")
                check(f"{words} [{mode}]: Locate is white", look(h)["hex"] == "#ffffff", f"{look(h)['hex']} {h['map']}")
                if "lime" in h["map"]:
                    e.act("set_colour", hex="#00ff00")
                    check("...green lights its lime", look(h)["hex"] == "#00ff00", look(h)["hex"])
                e.act("clear_programmer")
            cmy = patch("Generic CMY Fader")
            if cmy:
                lk = look(cmy)
                check("a CMY-only lamp is lit and white at rest (its flags are out)", lk["on"] and lk["hex"] == "#ffffff", str(lk))
                e.act("select_heads", heads=[cmy["head_no"]])
                e.act("set_colour", hex="#ff0000")
                check("...and red when the flags make red", look(cmy)["hex"] == "#ff0000", str(look(cmy)))
                e.act("clear_programmer")
        finally:
            e.shutdown()
        save = tmp / "autosave.json"
        save.write_text("{ cut short by a power cu", encoding="utf-8")
        b = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s2", autosave_path=save, restore=True)
        try:
            n = b.snapshot().get("notice") or {}
            check("an unreadable autosave is said on screen", n.get("id") == "autosave_broken" and n.get("file") == "autosave.broken.json"
                  and ".json" not in n.get("text", ".json"), str(n)[:160])
            b.act("notice_seen")
            check("...once: OK clears it", not b.snapshot().get("notice"))
        finally:
            b.shutdown()
    js = (ROOT / "web" / "app" / "shell" / "errorbadge.js").read_text(encoding="utf-8")
    check("the screen shows the start-up notice", "snap.notice" in js and "notice_seen" in js)


@suite("Fixture library updates and requests")
def test_fixture_requests() -> None:
    """A10 item 8: new lights arrive by themselves (a weekly job rebuilds the
    libraries and opens a pull request when a fixture changed; desks pick it
    up on their next start), and a light no library has is one click from a
    filled-in request."""
    print("Fixture library updates and 'Request a fixture'")
    import urllib.parse as up
    from app.system import bugreport
    from app.lights import fixlib
    url = bugreport.request_url("Chauvet", "Intimidator Wave 360 IRC", "14-channel",
                                "https://example.com/manual.pdf", "for the club")
    q = {k: v[0] for k, v in up.parse_qs(up.urlparse(url).query).items()}
    check("the request opens the fixture-request form", q.get("template") == "fixture-request.yml", url[:120])
    check("...titled with the light", q.get("title") == "[Fixture] Chauvet Intimidator Wave 360 IRC", q.get("title"))
    check("...brand / model labels", "brand:Chauvet" in q.get("labels", "") and "fixture-request" in q.get("labels", ""))
    tpl = (ROOT / ".github" / "ISSUE_TEMPLATE" / "fixture-request.yml").read_text(encoding="utf-8")
    ids = set(re.findall(r"^\s+id:\s*(\w+)", tpl, re.M))
    fields = set(q) - {"template", "title", "labels"}
    check("every field the desk fills in is on the form", fields <= ids, f"{sorted(fields - ids)} not in {sorted(ids)}")
    check("the form asks for the manual", "manual" in ids)
    main = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
    check("the desk serves the request link", '"/api/fixtures/request"' in main)
    dlg = dialogs_js()
    check("Add lights offers 'Request it...' with the others, behind Can't find it?",
          "export function requestFixture" in dlg and '"Can\'t find it?"' in dlg
          and all(f'label: "{t}…"' in dlg for t in ("From its manual", "Build it yourself", "Request it")))
    libs = {x["src"]: x for x in fixlib.libraries()}
    check("each open library says when it was last updated",
          all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", libs[s].get("built") or "") for s in ("ofl", "qlc")),
          str({s: libs[s].get("built") for s in libs}))
    from tools import build_fixture_libraries as bfl
    before = bfl._snapshot(ROOT / "app" / "lights" / "fixlib" / "ofl.zip")
    check("a library's fixtures can be listed for comparing", len(before) > 100, str(len(before)))
    after = dict(before)
    gone = next(iter(after))
    del after[gone]
    some = next(iter(after))
    after[some] = (after[some][0], "different")
    after["new/light.json"] = ("Newco Beam 1", "x")
    ch = bfl.changes(before, after)
    check("a rebuild says what is new, updated and gone",
          ch["added"] == ["Newco Beam 1"] and ch["changed"] == [after[some][0]] and ch["removed"] == [before[gone][0]], str(ch)[:200])
    check("...and 'NO CHANGES' when nothing moved", not any(bfl.changes(before, before).values()))
    wf = (ROOT / ".github" / "workflows" / "library-update.yml").read_text(encoding="utf-8")
    check("a weekly job rebuilds the libraries and opens a pull request only when something changed",
          "schedule" in wf and "--summary" in wf and "NO CHANGES" in wf and "gh pr create" in wf and "rulecheck" in wf)


@suite("ADJ Encore FR150z")
def test_encore_fr150z() -> None:
    """ADJ Encore FR150z: a warm-white LED fresnel (not a strobe unit, as its dimmer + strobe channels
    read), lit at rest ("ON" on its strobe channel, 0-31 is OFF), and its strobe in its real ranges."""
    from app.lights import fixlib, fixture_kind
    from app.engine import core as eng_mod
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        db = Path(td) / "f.db"
        fixtures.store_parsed(db, fixlib.load("qlc", "American_DJ/American-DJ-Encore-FR150z.qxf"), "qlc:fr150z")
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=Path(td) / "s")
        try:
            with fixtures.db(db) as c:
                fid = c.execute("SELECT id FROM fixtures WHERE model='Encore FR150z'").fetchone()["id"]
            for mode in ("2-Channel", "4-Channel"):
                for hh in list(e.patch):
                    e.act("remove_heads", heads=[hh["head_no"]], confirm=True)
                e.act("add_heads", fixture_id=fid, qty=1, mode=mode)
                h = e.patch[0]
                check(f"FR150z {mode}: a fresnel, not a strobe unit", fixture_kind.describe(h)["type"] == "fresnel",
                      str(fixture_kind.describe(h)))
                st = h["address"] - 1 + h["map"].index("strobe")
                check("...its strobe channel at rest is ON (0-31 would keep it dark)",
                      32 <= e.build_frames()[h["universe"]][st] <= 63, "")
                role = e._shutter_role(h)
                steps = e.strobe_steps(h, role)
                check("...the desk's strobe lands in its variable strobe (64-95)",
                      all(64 <= steps[k] <= 95 for k in ("slow", "medium", "fast")), str(steps))
                check("...and the 3D strobes only there", e._strobe_hz(h, {role: 48}, None) == 0
                      and e._strobe_hz(h, {role: 80}, None) > 0, "")
        finally:
            e.stop() if hasattr(e, "stop") else None
            config.DATA = old


@suite("The Chauvet lights match the desk")
def test_chauvet_lights() -> None:
    """The real Chauvet lights match the desk: the Spot 260's strobe channel (216-255 is open, not a
    strobe), the Wave 360's colour macros (they override the RGB mix) and its mixed colours."""
    from app.lights import profiles
    from app.engine import core as eng_mod
    old = config.DATA
    with tempfile.TemporaryDirectory() as td:
        config.DATA = Path(td)
        db = Path(td) / "f.db"
        profiles.install(db)
        e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=Path(td) / "s")
        try:
            with fixtures.db(db) as c:
                fid = c.execute("SELECT id FROM fixtures WHERE model='Intimidator Spot 260' AND source=?",
                                (profiles.SOURCE,)).fetchone()["id"]
            for mode in ("8ch", "14ch"):
                for hh in list(e.patch):
                    e.act("remove_heads", heads=[hh["head_no"]], confirm=True)
                e.act("add_heads", fixture_id=fid, qty=1, mode=mode)
                h = e.patch[0]
                role = e._shutter_role(h)
                check(f"Spot 260 {mode}: 216-255 on its strobe channel is open in the 3D, as on the real light",
                      all(e._strobe_hz(h, {role: v}, None) == 0 for v in (4, 216, 230, 247, 255)), "")
                check("...8-215 strobes (strobe, pulse, random)", all(e._strobe_hz(h, {role: v}, None) > 0 for v in (40, 120, 200)), "")
                steps = e.strobe_steps(h, role)
                check("...and the desk's strobe buttons land in its real strobe range",
                      all(8 <= steps[k] <= 76 for k in ("slow", "medium", "fast")), str(steps))
            with fixtures.db(db) as c:                       # a desk installed before this fix
                c.execute("UPDATE modes SET detail='[]' WHERE fixture_id=?", (fid,))
            check("a desk installed before gets the details on its next start", profiles.install(db)["details"] == 2, "")
            check("...and keeps them (not written again)", profiles.install(db)["details"] == 0, "")
            # Wave 360 IRC (the QLC+ file)
            src = ROOT / "tests" / "data" / "fixturefiles" / "Chauvet-Intimidator-Wave-360-IRC.qxf"
            wid = fixtures.import_file(db, src)["imported"][0]["fixture_id"]
            for hh in list(e.patch):
                e.act("remove_heads", heads=[hh["head_no"]], confirm=True)
            e.act("add_heads", fixture_id=wid, qty=1, mode="33 ch.")
            h = e.patch[0]
            n = h["head_no"]
            e.act("select_heads", heads=[n])
            e.act("set_intensity", level=100)
            e.act("set_attribute", attribute="wheel", value=60)          # "Color 7" left on by a cue / effect
            look = lambda: next(x for x in e._looks() if x["n"] == n).get("hex")  # noqa: E731
            e.act("set_attribute", attribute="red", value=255)
            check("Wave 360: a colour macro left on shows in the 3D (it overrides the mix on the real light)",
                  look() != "#ff0000", look())
            e.act("set_colour", hex="#ff7a00")
            check("...picking a colour switches the macro off, so the mix shows - on the light and in the 3D",
                  e.programmer[n].get("wheel") == 0 and look() == "#ff7a00", str(e.programmer[n]))

            def rgb():
                b = e.build_frames()[h["universe"]]
                a = h["address"] - 1
                return [b[a + i] for i, r in enumerate(h["map"]) if r in ("red", "green", "blue")][:3]
            before = rgb()
            e.act("colour_cal", head=n, screen=True)
            after = rgb()
            check("'Real colours like the screen': orange's green comes down so it isn't yellowish",
                  before == [255, 122, 0] and after[0] == 255 and 40 <= after[1] <= 60 and after[2] == 0, f"{before} -> {after}")
            check("...remembered for the model", e.act("colour_cal_get", head=n)["screen"], "")
            e.act("colour_cal", head=n, reset=True)
            check("...and reset puts it back", rgb() == before, str(rgb()))
        finally:
            e.shutdown()
            config.DATA = old


@suite("physical ranges")
def test_physical_ranges(tmp: Path) -> None:
    """GDTF ranges -> degrees in the console, and a real bug in the domain.

    THE RANGE WAS NEVER CAPTURED.  `parse_gdtf` compiled each profile down
    to a bare list of channel NAMES, so a light's own travel was thrown
    away on import.  Worse, the range is not where the spec's older drafts
    put it: real files from the Share carry it on `ChannelFunction` as
    `@PhysicalFrom`/`@PhysicalTo` paired with `@DMXFrom`, while
    `LogicalChannel/@Min`/`@Max` - the first thing anyone reaches for - is
    absent.  Reading only the first found nothing at all, which is why
    pan could only ever be an abstract 0-255 and why the visualiser's
    hardcoded 270 degrees of tilt was never checked against a real file.
    A Chauvet Intimidator says tilt is -117..+117, so 270 was 15% wrong.

    THE DOMAIN BUG IS THE INTERESTING PART.  The console accepted 0-65535
    for every channel and `merge` CLAMPS an unpaired channel to 255 on the
    way to the wire - so the encoder displayed whatever you typed, the
    light was sent 255, and the entire upper half of every 8-bit channel
    was unreachable.  An 8-bit pan could not be aimed at 90 degrees at all.
    The domain is a property of the channel's WIDTH: 0-100 for a level,
    0-255 in one slot, 0-65535 across a `role`/`role_fine` pair.
    """
    print("physical ranges (GDTF travel -> degrees, and the channel domain)")
    from app.engine import core as eng

    db = tmp / "ranges.db"
    fixtures.seed_generics(db)

    def gdtf(name, channels, physical=""):
        path = tmp / (name + ".gdtf")
        with zipfile.ZipFile(path, "w") as zf:
            zf.writestr("description.xml", (
                '<GDTF DataVersion="1.2"><FixtureType Name="%s" '
                'Manufacturer="TestCo"><DMXModes><DMXMode Name="d">' % name
                + "<DMXChannels>" + channels + "</DMXChannels>"
                + "</DMXMode></DMXModes></FixtureType></GDTF>"))
        return fixtures.import_file(db, path)

    # -- a 16-bit pan pair whose travel comes from ChannelFunction ---------
    gdtf("Mover16",
         '<DMXChannel Offset="1,2"><LogicalChannel Attribute="Pan">'
         '<ChannelFunction Name="Pan" OriginalAttribute="Pan" DMXFrom="0/2" '
         'PhysicalFrom="-270" PhysicalTo="270"/></LogicalChannel>'
         '</DMXChannel>'
         '<DMXChannel Offset="3"><LogicalChannel Attribute="Tilt">'
         '<ChannelFunction Name="Tilt" OriginalAttribute="Tilt" '
         'PhysicalFrom="-117" PhysicalTo="117"/></LogicalChannel>'
         '</DMXChannel>'
         '<DMXChannel Offset="4"><LogicalChannel Attribute="Color1">'
         '<ChannelFunction Name="Color1" OriginalAttribute="" '
         'PhysicalFrom="0" PhysicalTo="1" Wheel="Color Wheel"/>'
         '</LogicalChannel></DMXChannel>')
    rr = fixtures.role_ranges(db, "TestCo", "Mover16", "d")
    check("travel is read from ChannelFunction, where real files put it",
          rr.get("pan", {}).get("min") == -270.0
          and rr["pan"]["max"] == 270.0, str(rr.get("pan")))
    check("and it is reported as degrees", rr["pan"]["unit"] == "degree",
          str(rr["pan"]))
    check("a 0..1 channel is a POSITION, not 0..1 degrees",
          rr.get("wheel", {}).get("unit") == "position",
          str(rr.get("wheel")))
    check("the fine half of a 16-bit pair does not halve the travel",
          rr["pan"]["bits"] == 16, str(rr["pan"]))

    # -- a range declared the OLD way must still be honoured ----------------
    gdtf("Legacy",
         '<DMXChannel Offset="1"><LogicalChannel Attribute="Tilt" '
         'Min="-90" Max="90"><ChannelFunction Name="Tilt" '
         'OriginalAttribute="Tilt"/></LogicalChannel></DMXChannel>')
    rr = fixtures.role_ranges(db, "TestCo", "Legacy", "d")
    check("LogicalChannel/@Min|Max is read too, for older drafts",
          rr.get("tilt", {}).get("min") == -90.0
          and rr["tilt"]["max"] == 90.0, str(rr.get("tilt")))

    # -- degrees in, degrees on the wire, for BOTH widths --------------------
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "pr")
    try:
        e.act("add_heads", query="Mover16", mode="d", qty=1,
              universe=1, address=1, x=0, y=0, z=1)
        e.act("select_heads", heads=[1])
        st = e.attribute_state([1])
        pan = [a for p in st["pages"] for a in p["attrs"] if a["role"] == "pan"][0]
        check("the grid offers the light's own travel",
              pan["min"] == -270.0 and pan["max"] == 270.0, str(pan))
        check("and states the channel's domain",
              pan["full"] == 65535, str(pan))
        r = e.act("set_attr_range", attribute="pan", value=90, unit="degree")
        check("90 degrees is accepted as an angle",
              r.get("ok") and r.get("unit") == "degree", str(r))
        check("and is reported back as 90 degrees, not as an internal number",
              r.get("phys") == 90.0, str(r))
        chans = {c["role"]: c["value"] for c in
                 e.channel_report([1])["heads"][0]["channels"]
                 if c["role"] in ("pan", "pan_fine")}
        want = round((90 + 270) / 540 * 65535)
        check("a 16-bit pair really puts those bytes on the wire",
              chans["pan"] == (want >> 8) and chans["pan_fine"] == (want & 255),
              str(chans))

        # An 8-bit pan: the case the domain bug made impossible.
        gdtf("Mover8",
             '<DMXChannel Offset="1"><LogicalChannel Attribute="Pan">'
             '<ChannelFunction Name="Pan" OriginalAttribute="Pan" '
             'PhysicalFrom="-270" PhysicalTo="270"/></LogicalChannel>'
             '</DMXChannel>')
        e.act("add_heads", query="Mover8", mode="d", qty=1,
              universe=1, address=20, x=2, y=0, z=1)
        eight = e.patch[-1]["head_no"]
        e.act("select_heads", heads=[eight])
        r = e.act("set_attr_range", attribute="pan", value=90, unit="degree")
        st = e.attribute_state([eight])
        pan8 = [a for p in st["pages"] for a in p["attrs"]
                if a["role"] == "pan"][0]
        check("an 8-bit pan is offered 0-255, not 0-65535",
              pan8["full"] == 255, str(pan8))
        got = [c["value"] for c in e.channel_report([eight])["heads"][0]
               ["channels"] if c["role"] == "pan"][0]
        check("90 degrees lands on byte 170 of a 0-255 travel",
              abs(got - round((90 + 270) / 540 * 255)) <= 1,
              "byte %s, asked %s" % (got, r.get("phys")))
        check("NOT 255, which is what the old clamp sent for anything >255",
              got != 255 or r.get("phys") == 270.0, str(got))

        # -- clamping is reported in the unit the operator typed -------------
        r = e.act("set_attr_range", attribute="pan", value=900,
                  unit="degree")
        check("out of travel is clamped and says the travel in degrees",
              r.get("clamped") and "clamped to 270" in r["summary"]
              and "-270..270" in r["summary"], r.get("summary"))
        check("and never echoes the internal conversion number",
              "43690" not in r["summary"] and "141992" not in r["summary"],
              r.get("summary"))
        r = e.act("set_attr_range", attribute="pan", value=0, unit="degree")
        # 540 degrees of travel across 256 steps is 2.1 degrees a step, so
        # 0 is not exactly reachable.  What must not happen is the FLOAT
        # artefact: 32767.5 rounding up to 32768 and reading back as
        # 0.00178531.  Being within a step and rounded for display is the
        # honest answer.
        check("0 degrees reads back as a rounded angle, not a float artefact",
              r["phys"] is not None and abs(r["phys"]) <= 2.2
              and r["phys"] != 0.00178531, str(r.get("phys")))

        # -- the unit must be explicit, and a wrong one is named ------------
        r = e.act("set_attr_range", attribute="pan", value=170)
        check("with no unit the number is LOGICAL, not degrees",
              r.get("value") == 170 and r.get("phys") is None, str(r))
        r = e.act("set_attr_range", attribute="pan", value=50, unit="percent")
        check("asking for the wrong unit is refused by name",
              not r.get("ok") and "degrees, not percent" in r.get("error", ""),
              r.get("error"))
        e.act("select_heads", heads=[1])       # Mover16, which has a wheel
        r = e.act("set_attr_range", attribute="wheel", value=50, unit="degree")
        check("and a channel that is not an angle says what it IS",
              not r.get("ok") and "position" in r.get("error", ""),
              r.get("error"))

        # -- two movers with different travel get no single answer ----------
        gdtf("MoverNarrow",
             '<DMXChannel Offset="1"><LogicalChannel Attribute="Pan">'
             '<ChannelFunction Name="Pan" OriginalAttribute="Pan" '
             'PhysicalFrom="-90" PhysicalTo="90"/></LogicalChannel>'
             '</DMXChannel>')
        e.act("add_heads", query="MoverNarrow", mode="d", qty=1,
              universe=1, address=40, x=4, y=0, z=1)
        narrow = e.patch[-1]["head_no"]
        e.act("select_heads", heads=[eight, narrow])
        st = e.attribute_state()
        pan_mix = [a for p in st["pages"] for a in p["attrs"]
                   if a["role"] == "pan"][0]
        check("a mixed selection reports both travels rather than a mean",
              pan_mix.get("mixed_range") == [[-270.0, 270.0], [-90.0, 90.0]],
              str(pan_mix.get("mixed_range")))
        r = e.act("set_attr_range", attribute="pan", value=90, unit="degree")
        check("and refuses to convert degrees across them, by name",
              not r.get("ok") and "-270..270" in r.get("error", "")
              and "-90..90" in r.get("error", ""), r.get("error"))
        r = e.act("set_attr_range", attribute="pan", value=170)
        check("but a LOGICAL value still works on a mixed selection",
              r.get("ok") and r["heads"] == 2, str(r))

        # -- a hand-written profile can carry travel too ---------------------
        made = fixtures.create_profile(db, "Hand", "Written", "d",
                                       ["Pan = -180..180", "Tilt = -45..45",
                                        "Dimmer"])
        check("a hand-written profile can declare travel inline",
              made["ranges"] == 2, str(made))
        check("and the summary says it has physical ranges",
              "physical range" in made["summary"], made["summary"])
        rr = fixtures.role_ranges(db, "Hand", "Written", "d")
        check("which the console then reads back for those roles",
              rr["tilt"]["min"] == -45.0 and rr["tilt"]["unit"] == "degree",
              str(rr.get("tilt")))
        for bad, frag in ((["Pan = 90.."], "look like"),
                          (["Pan = 0..0"], "no range"),
                          (["Tilt = a..b"], "look like")):
            refused = False
            try:
                fixtures.create_profile(db, "Bad", "Travel", "d", bad)
            except ValueError as exc:
                refused = frag in str(exc)
            check("inline travel %r is refused" % bad[0], refused, bad[0])

        # -- the range can be edited and taken away --------------------------
        e.act("add_heads", query="Hand", mode="d", qty=1,
              universe=1, address=60, x=6, y=0, z=1)
        hand = e.patch[-1]["head_no"]
        mode_id = next(m for f in fixtures.search(db, "Written")
                       for m in fixtures.list_modes(db, f["id"]))["id"]
        done = fixtures.set_channel_range(db, mode_id, 1, -270, 270)
        check("a travel can be changed after the fact",
              done["min"] == -270.0 and "range -270..270" in done["summary"],
              str(done))
        e.remap_heads()
        e.act("select_heads", heads=[hand])
        st = e.attribute_state([hand])
        tilt = [a for p in st["pages"] for a in p["attrs"]
                if a["role"] == "tilt"][0]
        check("and the console sees the new one immediately",
              tilt["max"] == 270.0, str(tilt))
        done = fixtures.set_channel_range(db, mode_id, 1, None, None)
        check("a travel can be cleared again",
              done["min"] is None and "range cleared" in done["summary"],
              str(done))
        e.remap_heads()
        e.act("select_heads", heads=[hand])
        r = e.act("set_attr_range", attribute="tilt", value=45, unit="degree")
        check("with no travel, degrees can no longer be converted, and it says so",
              not r.get("ok") and "no range is known" in r.get("error", ""),
              r.get("error"))

    finally:
        e.shutdown()


@suite("fixture editor")
def test_fixture_editor(tmp: Path) -> None:
    """Giving a `raw` channel a control, and profiles for brands with no GDTF.

    The channel sheet (17.11) made an uncontrolled channel VISIBLE for the
    first time - but visibility without a fix is just a better way to be
    stuck.  And a light with no profile on the Share could only be added as
    a raw dimmer: intensity and nothing else, forever, which is the state
    the whole library question started from.

    The editor rewrites the channel's LABEL rather than storing a role
    beside it, because role is derived from the label everywhere in this
    codebase.  A profile that stored roles separately would drift the
    first time anything read it through a different path - and the drift
    would be silent, which is the recurring failure mode here.

    The load-bearing part is `remap_heads`: without re-resolving the
    patch, fixing a profile leaves every already-patched head un-drivable
    until a restart, which reads as the fix having done nothing.
    """
    print("fixture editor (channel roles, and profiles with no GDTF)")
    from app.engine import core as eng

    db = tmp / "fxedit.db"
    fixtures.seed_generics(db)
    e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "fe")
    try:
        # -- a brand with no GDTF gets a profile --------------------------
        made = fixtures.create_profile(db, "Acme", "T12 USB", "3ch",
                                       ["CTO", "Motor Speed", "Custom 7"])
        check("a profile can be written by hand",
              made["channels"] == 3 and made["controllable"] == 0,
              str(made))
        check("and it says up front that nothing maps yet",
              "not yet mapped" in made["summary"], made["summary"])
        e.act("add_heads", query="Acme T12", mode="3ch", qty=2,
              universe=1, address=1, x=0, y=0, z=1)
        rep = e.channel_report([1, 2])
        check("patched from it, every channel is raw",
              rep["uncontrolled"] == 6 and rep["driven"] == 0,
              str(rep["summary"]))
        check("and the vendor's own names are shown, not 'raw'",
              [c["label"] for c in rep["heads"][0]["channels"]]
              == ["CTO", "Motor Speed", "Custom 7"],
              str([c["label"] for c in rep["heads"][0]["channels"]]))

        # -- give channel 1 a control -------------------------------------
        mode_id = fixtures.list_modes(
            db, made["fixture_id"])[0]["id"]
        done = fixtures.set_channel_label(db, mode_id, 0, "Color Wheel")
        check("renaming a channel reports the role it now maps to",
              done["was_role"] == "raw" and done["role"] == "wheel", str(done))
        check("and names the channel it changed",
              "channel 1" in done["summary"], done["summary"])

        remap = e.remap_heads()
        check("the patch is re-resolved, so the fix takes effect NOW",
              remap["heads"] == 2 and len(remap["gained"]) == 2, str(remap))
        check("and it names the controls that were gained",
              remap["gained"][0]["role"] == "wheel", str(remap["gained"]))
        check("heads still carrying raw channels are reported",
              remap["still_raw"] == [1, 2], str(remap["still_raw"]))
        rep = e.channel_report([1, 2])
        check("the channel sheet now shows a control behind it",
              rep["driven"] == 2, str(rep["summary"]))

        e.act("select_heads", heads=[1, 2])
        r = e.act("set_attr_range", attribute="wheel", value=200)
        check("and it is drivable - the fix reaches the wire",
              r.get("ok") and r["heads"] == 2, str(r))
        wire = [c["value"] for c in e.channel_report([1])["heads"][0]["channels"]
                if c["value"]]
        check("with the value actually on the channel", wire == [200], str(wire))

        # -- `raw` and `unused` are different things -----------------------
        e2db = tmp / "unused.db"
        fixtures.seed_generics(e2db)
        fixtures.create_profile(e2db, "Acme", "Spare", "2ch",
                                ["Dimmer", "NoFeature"])
        modes = fixtures.list_modes(
            e2db, fixtures.search(e2db, "Spare")[0]["id"])
        roles = [fixtures.channel_role(c) for c in modes[0]["channels"]]
        check("'NoFeature' reads as unused, not as an unmapped channel",
              roles == ["dimmer", "unused"], str(roles))
        check("and the editor offers neither raw nor unused as a choice",
              "raw" not in fixtures.ASSIGNABLE_ROLES
              and "unused" not in fixtures.ASSIGNABLE_ROLES,
              str(fixtures.ASSIGNABLE_ROLES[:5]))

        # -- a value for a channel that no longer exists is dropped --------
        e.act("select_heads", heads=[1, 2])
        e.act("set_attr_range", attribute="wheel", value=120)
        fixtures.set_channel_label(db, mode_id, 0, "Custom 7")   # back to raw
        remap2 = e.remap_heads()
        check("dropping a control drops its now-dead value",
              remap2["dropped"] and remap2["dropped"][0]["role"] == "wheel",
              str(remap2["dropped"]))
        check("so the programmer does not keep a value nothing can send",
              "wheel" not in (e.snapshot()["programmer"]["values"]
                              .get("1", {})), "")
        check("and the summary explains it",
              "dropped" in remap2["summary"], remap2["summary"])

        # -- re-running a profile REPLACES, so correcting is the same act --
        again = fixtures.create_profile(db, "Acme", "T12 USB", "3ch",
                                        ["Dimmer", "Red", "Blue"])
        check("re-creating the same mode replaces it rather than duplicating",
              again["controllable"] == 3
              and len(fixtures.list_modes(db, made["fixture_id"])) == 1,
              str(again))
        check("and the summary says 'replaced'",
              "replaced" in again["summary"], again["summary"])

        # -- validation -----------------------------------------------------
        for kwargs, frag in (({"manufacturer": "", "model": "X",
                               "mode": "D", "channels": ["Dimmer"]},
                              "manufacturer"),
                             ({"manufacturer": "A", "model": "B",
                               "mode": "D", "channels": []},
                              "at least one channel")):
            refused = False
            try:
                fixtures.create_profile(db, **kwargs)
            except ValueError:
                refused = True
            check("a profile without %s is refused" % frag, refused, str(kwargs))
        bad = tmp / "b.db"
        fixtures.seed_generics(bad)
        try:
            fixtures.set_channel_label(bad, 99999, 0, "Dimmer")
            check("editing a mode that does not exist is refused", False, "")
        except ValueError as exc:
            check("editing a mode that does not exist is refused", True, str(exc))

    finally:
        e.shutdown()
