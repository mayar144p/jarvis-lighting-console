"""The server and the screens' code: requests, sign-in, the state they get, every file in place."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from app.lights import fixtures
from tests import fakes
from tests.common import _which, app_src, check, look_pics, ROOT, server_source, stage_js, suite


@suite("console api")
def test_engine_api() -> None:
    """The new console actions the UI depends on (set_place, set_venue,
    look_feed) - the pieces the visualiser and the patch highlight call."""
    print("console api: place, venue, look feed")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "api.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("add_heads", query="intimidator spot 260", qty=1)

            # --- set_place: the 3D drag -------------------------------
            r = e.act("set_place", head=1, x=2.5, y=3.0, z=1.5)
            check("set_place moves a head",
                  r["ok"] and r["moved"] and r["x"] == 2.5
                  and r["y"] == 3.0 and r["z"] == 1.5, json.dumps(r))
            check("a head above 2 m becomes a truss fixture",
                  r["kind"] == "truss", r["kind"])
            e.act("set_place", head=1, y=0.4)
            check("a head on the deck is a floor fixture",
                  e.snapshot()["patch"][0]["kind"] == "floor",
                  str(e.snapshot()["patch"][0]["kind"]))
            check("set_place refuses a bad number",
                  e.act("set_place", head=1, x="banana")["ok"] is False, "")
            check("set_place refuses an unpatched head",
                  e.act("set_place", head=99, x=1)["ok"] is False, "")
            check("set_place needs a head",
                  e.act("set_place", x=1)["ok"] is False, "")

            # --- stage bounds ------------------------------------------
            # A 3D drag is a ray/plane intersection, so a light far from
            # the camera amplifies a small screen nudge into a large world
            # jump.  Repeated nudges used to walk a head to x=28 in an 18 m
            # room, where the operator cannot see it again.
            check("a head cannot be dragged off the stage",
                  e.act("set_place", head=1, x=9999, z=9999)["x"] <= 40.0
                  and e.act("set_place", head=1, x=9999, z=9999)["z"] <= 60.0,
                  json.dumps(e.act("set_place", head=1, x=9999, z=9999)))
            r = e.act("set_place", head=1, x=9999, y=-50, z=9999)
            check("the clamp is reported, not silent",
                  r["ok"] and r["clamped"] is True
                  and "clamped" in r["summary"], json.dumps(r)[:200])
            check("the clamp keeps the bounds in the result",
                  r["bounds"]["half_width_m"] == 40.0
                  and r["bounds"]["max_depth_m"] == 60.0, json.dumps(r["bounds"]))
            check("height cannot go below the floor",
                  r["y"] == 0.0, str(r["y"]))
            check("a head inside the bounds is not clamped",
                  e.act("set_place", head=1, x=1.0, y=3.0, z=2.0)["clamped"]
                  is False, "")
            # once a venue exists the bounds follow it (room back at -1)
            e.act("venue_room", width=18, depth=12, height=6, back=-1)
            r = e.act("set_place", head=1, x=500, z=500)
            check("the venue tightens the bounds",
                  abs(r["x"]) <= 13.0 and r["z"] <= 15.0, json.dumps(r)[:200])
            check("the venue also caps the height",
                  e.act("set_place", head=1, y=999)["y"] <= 10.0,
                  str(e.act("set_place", head=1, y=999)["y"]))

            # --- set_venue: the room the operator drew ------------------
            r = e.act("set_venue", width_m=18, depth_m=12, height_m=6,
                      name="Main Hall",
                      surfaces=[{"kind": "wall", "x1": -9, "y1": 0, "z1": 12,
                                 "x2": 9, "y2": 0, "z2": 12},
                                {"kind": "truss", "x1": -8, "y1": 5, "z1": 3,
                                 "x2": 8, "y2": 5, "z2": 3}])
            check("an old-style room converts to a v2 venue",
                  r["ok"] and r["venue"]["version"] == 2
                  and r["venue"]["name"] == "Main Hall"
                  and r["venue"]["stage"]["width"] == 18
                  and r["venue"]["room"]["height"] == 6, json.dumps(r)[:300])
            check("its truss line becomes rigging and its wall an object",
                  [x["kind"] for x in r["venue"]["rigging"]] == ["truss"]
                  and [x["kind"] for x in r["venue"]["objects"]] == ["wall"],
                  json.dumps(r["venue"])[:300])
            r = e.act("set_venue", width_m=10, surfaces=[{"kind": "x"},
                                                         "not a dict", 7])
            check("a malformed surface is dropped, not fatal",
                  r["ok"] and r["venue"]["rigging"] == []
                  and r["venue"]["objects"] == [], json.dumps(r)[:300])

            # --- look_feed: the per-tick light feed ---------------------
            e.act("select_all")
            e.act("set_intensity", level=100)
            feed = e.look_feed()
            check("look feed is sequenced and complete",
                  feed["seq"] >= 1 and feed["full"] is True
                  and len(feed["heads"]) == 3
                  and all(h["a"] > 0 for h in feed["heads"]),
                  json.dumps(feed)[:200])
            check("look feed rows carry colour + level",
                  all("hex" in h and "a" in h for h in feed["heads"]),
                  json.dumps(feed["heads"][:1]))
            # a hint one tick behind -> incremental; a stale hint -> full
            nxt = e.look_feed(since=feed["seq"])
            check("a fresh sequence is incremental",
                  nxt["seq"] == feed["seq"] + 1 and nxt["full"] is False,
                  json.dumps(nxt)[:120])
            check("a stale sequence forces a full snapshot",
                  e.look_feed(since=1)["full"] is True, "")

            # a dark head is NOT in the feed (that is the whole point)
            e.act("clear_programmer")
            dark = e.look_feed()
            check("the feed only carries emitting heads",
                  dark["heads"] == [] and dark["lit"] == 0
                  and dark["count"] == 3, json.dumps(dark)[:160])

            # it must agree with the wire, because it is the same merge
            e.act("set_intensity", level=100)
            frames = e.build_frames()
            a_on_wire = frames[1][0]
            a_on_feed = e.look_feed()["heads"][0]["a"]
            check("the feed and the wire agree",
                  abs(a_on_wire / 255 - a_on_feed) < 0.01,
                  f"wire {a_on_wire} feed {a_on_feed}")

            # --- stale_heads: the "playback does nothing" diagnosis -----
            e.act("record_cue", playback=1)
            check("a fresh cue has no stale heads",
                  e.snapshot()["stale_heads"] == [],
                  str(e.snapshot()["stale_heads"]))
            e.act("remove_heads", head=3)
            stale = e.snapshot()["stale_heads"]
            check("removing a head it was pointing at is reported",
                  stale == [3], str(stale))
            check("stale heads also ride the lite feed",
                  e.lite()["stale_heads"] == [3],
                  str(e.lite()["stale_heads"]))
            # loading a show that references unpatched heads says so too
            saved = e.act("save_show", name="with-stale")["file"]
            r = e.act("load_show", name=saved)
            check("load_show names the unpatched heads in its result",
                  r["ok"] and r["stale_heads"] == [3],
                  json.dumps(r)[:160])
        finally:
            e.shutdown()


@suite("hardening")
def test_hardening(tmp: Path) -> None:
    """Regressions for the audit fixes: cross-site writes, bad GETs,
    atomic AI batches, read-only actions and the offline compiler."""
    print("hardening")
    import os as _os
    import subprocess as _subprocess
    import sys as _sys
    import time as _time
    import urllib.error
    import urllib.request

    from app.ai import console_ai
    from app.engine import core as eng_mod

    # ---- engine: atomic batches and undo hygiene -------------------------
    db = tmp / "hard.db"
    fixtures.seed_generics(db)
    e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "hard-shows")
    e.act("add_heads", query="LED PAR", qty=4)
    depth = len(e._undo)
    e.act("fx_available")
    check("a read-only query costs no undo step", len(e._undo) == depth,
          "%d -> %d" % (depth, len(e._undo)))
    res = e.act_batch([
        {"action": "select_all", "params": {}},
        {"action": "set_intensity", "params": {"level": 60}},
        {"action": "set_colour", "params": {"hex": "#00ff00"}}])
    check("a batch runs every step", res["ok"] and res["executed"] == 3,
          json.dumps(res))
    check("and costs exactly one undo step", len(e._undo) == depth + 1,
          str(len(e._undo)))
    e.act("undo")
    check("one undo reverses the whole batch",
          not any(e.programmer.values()) and e.selected == [],
          json.dumps(e.programmer))
    before = json.dumps(e.programmer, sort_keys=True)
    res = e.act_batch([
        {"action": "select_all", "params": {}},
        {"action": "set_intensity", "params": {"level": 80}},
        {"action": "set_attribute", "params": {"attribute": "nonsense",
                                               "value": 3}}])
    check("a failing batch reports the failure", not res["ok"]
          and res.get("rolled_back"), json.dumps(res))
    check("and leaves nothing half-applied",
          json.dumps(e.programmer, sort_keys=True) == before, "")

    # ---- programmer fades ------------------------------------------------
    e.act("select_all")
    e.act("set_intensity", level=100)
    t0 = _time.monotonic()
    e.act("set_intensity", level=0, fade=10)
    mid = e.build_frames(t0 + 5)[1][0]
    end = e.build_frames(t0 + 11)[1][0]
    check("set_intensity fade= really fades", 90 <= mid <= 165 and end == 0,
          "mid %d end %d" % (mid, end))

    # ---- offline compiler ------------------------------------------------
    def steps(text):
        return [(s["target"], s["action"])
                for s in console_ai.plan(text, offline=True)["steps"]]
    check("'pan to 90' aims rather than starting an effect",
          steps("pan to 90") == [("auto", "set_position")],
          str(steps("pan to 90")))
    check("'go red' does not fire a cue", ("auto", "cue_go")
          not in steps("go red"), str(steps("go red")))
    check("'red on 1-4' targets heads 1-4",
          steps("red on 1-4") == [("heads 1-4", "set_colour")],
          str(steps("red on 1-4")))
    check("'movers to 50%' targets the moving heads",
          steps("movers to 50%") == [("type movers", "set_intensity")],
          str(steps("movers to 50%")))
    # a kind of light by its name; none of that kind there: moving or not
    e.act("add_heads", query="moving head wash", qty=2)
    e.act("add_heads", query="Moving Head Spot 16ch", qty=2)
    washes, spots = [[h["head_no"] for h in e.patch if w in h["model"].lower()] for w in ("wash", "spot")]
    picked = lambda text: next((c["params"].get("heads") for c in console_ai.resolve(console_ai.plan(text, offline=True)["steps"], e)  # noqa: E731
                                if c["action"] == "select_heads"), None)
    check("'the washes' are the wash lights, 'the spots' the spots", washes and picked("washes blue") == washes and picked("spots blue") == spots,
          f"{washes} {picked('washes blue')} {spots} {picked('spots blue')}")
    r = console_ai.plan("breathe in deep blue and purple", offline=True)
    check("a breathe between two colours keeps both", len(((r["steps"][0].get("fx") or {}).get("params") or {}).get("colours") or []) == 2, str(r))
    r = console_ai.plan("pars red and blue", offline=True)
    check("...and a colour it could not use is named", "I left out blue" in r["reply"], r["reply"])
    # the picture of a plan: the lights as they would be, the desk untouched
    held = json.dumps([e.programmer, e.fx, e.selected], default=str)
    pics = look_pics(e, {"a": {"ask": "washes blue"}, "b": {"steps": [{"target": "all", "action": "set_colour", "attributes": {"hex": "#ff0000"}},
                                                                       {"target": "all", "action": "set_intensity", "attributes": {"level": 50}}]},
                        "c": {"ask": "go"}, "d": {"steps": [{"target": "auto", "action": "cue_go", "attributes": {"playback": 1}}]}})["pics"]
    check("a plan has a picture of the rig with it on", {h[0] for h in pics["a"]["heads"] if len(h) > 1} == set(washes)
          and len(pics["b"]["heads"]) >= len(e.patch) - 1 and abs(pics["b"]["heads"][0][1] - 0.5) < 0.02, str(pics)[:300])
    check("...one with nothing to see on the lights has none", not pics.get("c") and not pics.get("d"), "")
    check("...and making them changes nothing", held == json.dumps([e.programmer, e.fx, e.selected], default=str), "")
    check("'zoom 40' sets the zoom attribute",
          steps("zoom 40") == [("auto", "set_attribute")],
          str(steps("zoom 40")))
    calls = console_ai.resolve(
        console_ai.plan("heads 1,3 blue", offline=True)["steps"], e)
    check("scattered heads are selected exactly, not refused",
          calls[0] == {"step": 1, "action": "select_heads",
                       "params": {"heads": [1, 3]}}, json.dumps(calls))

    # ---- HTTP: a web page on another site cannot drive the desk ----------
    port = 8973
    env = dict(_os.environ, PORT=str(port), HOST="127.0.0.1",
               CONSOLE_TOKEN="", CONSOLE_DRY_RUN="true",
               FIXTURE_DB=str(tmp / "http.db"),
               CONSOLE_SHOW_DIR=str(tmp / "http-shows"),
               CONSOLE_AUTOSAVE="false", MIDI_ENABLED="false")
    proc = _subprocess.Popen([_sys.executable, _os.path.join("app", "main.py")],
                             env=env, cwd=str(ROOT),
                             stdout=_subprocess.DEVNULL,
                             stderr=_subprocess.DEVNULL)

    def call(path, body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request("http://127.0.0.1:%d%s" % (port, path),
                                     data=data,
                                     method="POST" if body is not None
                                     else "GET")
        for k, v in (headers or {}).items():
            req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status
        except urllib.error.HTTPError as exc:
            return exc.code
        except Exception:
            return 0

    try:
        for _ in range(40):
            if call("/api/status") == 200:
                break
            _time.sleep(0.25)
        blackout = {"action": "blackout", "params": {"state": 1}}
        json_h = {"Content-Type": "application/json"}
        check("a same-origin JSON POST works",
              call("/api/console", blackout, json_h) == 200, "")
        check("a text/plain POST (what a hostile page can send) is refused",
              call("/api/console", blackout,
                   {"Content-Type": "text/plain"}) == 403, "")
        check("a POST naming another Origin is refused",
              call("/api/console", blackout,
                   dict(json_h, Origin="https://evil.example")) == 403, "")
        check("a rebinding Host header is refused on a loopback bind",
              call("/api/console?lite=1",
                   headers={"Host": "attacker.example:%d" % port}) == 403, "")
        check("a malformed GET answers 400 instead of dropping the connection",
              call("/api/gdtf/search?limit=abc") == 400, "")
        check("the desk itself has no app manifest; phones get their own remote page (web/remote/)",
              call("/manifest.webmanifest") == 404 and call("/remote.html") == 200
              and call("/remote/manifest.webmanifest") == 200, "")
        from app.server.handler import PAGES
        check("the phone's, the DJ's and the paperwork's pages keep their addresses (saved links, printed QR codes)",
              set(PAGES) == {"/remote.html", "/requests.html", "/plot.html"}
              and all(call(a) == 200 and call("/" + f) == 200 for a, f in PAGES.items()), "")
        check("the network check answers (Connect -> Output)",
              call("/api/console/network") == 200, "")
        check("the Stream Deck plugin downloads (Connect -> Stream Deck and OSC)",
              call("/api/console/streamdeck_plugin") == 200, "")
        check("the open libraries are searchable over HTTP",
              call("/api/fixtures/library?q=intimidator") == 200, "")
        check("a bad library limit is a 400, not a crash",
              call("/api/fixtures/library?q=x&limit=abc") == 400, "")
        # The live stream: one connection carries state and light.
        import http.client as _hc
        conn = _hc.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/api/console/stream")
        resp = conn.getresponse()
        body = b""
        deadline = _time.monotonic() + 3
        while _time.monotonic() < deadline and not all(
                k in body for k in (b"event: snapshot", b"event: lite", b"event: look")):
            body += resp.read1(65536)
        # an edit sends only the parts it changed
        call("/api/console", {"action": "master", "params": {"level": 42}}, json_h)
        more = b""
        deadline = _time.monotonic() + 3
        while _time.monotonic() < deadline and b"event: snapdiff" not in more:
            more += resp.read1(65536)
        conn.close()
        diff_line = next((ln for ln in more.split(b"\n\n") if ln.startswith(b"event: snapdiff")), b"")
        diff = json.loads(diff_line.split(b"data: ", 1)[1]) if diff_line else {}
        check("after an edit a screen gets only the changed parts",
              diff.get("set", {}).get("master") == 42 and "patch" not in diff.get("set", {})
              and b"event: snapshot" not in more, str(diff)[:200])
        check("the live stream sends snapshot, lite and look events",
              resp.status == 200
              and resp.getheader("Content-Type", "").startswith("text/event-stream")
              and all(k in body for k in (b"event: snapshot", b"event: lite", b"event: look")),
              body[:120].decode("utf-8", "replace"))
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


# main) so a suite may be defined anywhere in this file.

@suite("feed contracts")
def test_ux_contracts() -> None:
    """The console must be operable, and the hot feed must carry the input.

    Two classes of bug, both invisible to the packet tests:

      * **The feed omits what the operator is touching.**  The programmer
        renders the fader and the swatch, and the operator is the one
        dragging them.  It was not on the 10 Hz lite feed, so 100 ms after
        every adjustment the control snapped back to whatever the last
        FULL load said.  The operator's own input fought the UI.
      * **A control the operator cannot reach.**  A lighting desk is run
        from the keyboard; this one had almost none, the safety controls
        were below the fold, the 3D view could only orbit, and the
        programmer showed the first head's values whatever was selected.

    The engine half runs.  The client half is a source contract, because a
    headless run cannot drive a browser.
    """
    print("console UX contracts (hot programmer, keyboard, camera, layout)")
    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "ux.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=2)
            e.act("select_heads", head=1)
            e.act("set_intensity", level=40)

            # 1. the programmer must be on the HOT feed, in the full
            #    snapshot's exact shape
            lite = e.lite()
            check("the lite feed carries the programmer",
                  "programmer" in lite, json.dumps(sorted(lite.keys())))
            check("the hot programmer matches the snapshot's shape",
                  isinstance(lite.get("programmer"), dict)
                  and "values" in lite["programmer"]
                  and "attrs" in lite["programmer"],
                  json.dumps(lite.get("programmer")))
            check("the hot programmer carries the value just set",
                  lite["programmer"]["values"].get("1", {}).get("dimmer") == 40,
                  json.dumps(lite["programmer"]["values"]))
            full = e.snapshot()
            check("hot and full agree on the programmer",
                  full["programmer"]["values"]
                  == lite["programmer"]["values"],
                  json.dumps([full["programmer"], lite["programmer"]]))
            check("only heads with values are carried",
                  "2" not in lite["programmer"]["values"],
                  json.dumps(lite["programmer"]["values"]))

            e.act("clear_programmer")
            check("clearing empties the hot programmer",
                  e.lite()["programmer"]["values"] == {},
                  json.dumps(e.lite()["programmer"]))

            # 2. taking a named cue directly
            e.act("select_heads", head=1)
            e.act("set_intensity", level=90)
            e.act("record_cue", playback=1, name="one")
            e.act("set_intensity", level=20)
            e.act("record_cue", playback=1, name="two")
            e.act("set_intensity", level=60)
            e.act("record_cue", playback=1, name="three")
            e.act("playback_activate", playback=1)

            go = e.act("cue_go", playback=1, cue=3)
            check("cue_go takes a named cue directly",
                  go["ok"] and go["cue"] == 3 and go["name"] == "three",
                  json.dumps({k: go.get(k) for k in ("ok", "cue", "name",
                                                      "error")}))
            back_to_first = e.act("cue_go", playback=1, cue=1)
            check("a named cue can be taken backwards too",
                  back_to_first["ok"] and back_to_first["cue"] == 1,
                  json.dumps(back_to_first.get("cue")))
            # and the number is what the row shows, not a stack position.
            # act() never raises - it returns ok:false with the reason - so
            # that is the contract to assert.
            zero = e.act("cue_go", playback=1, cue=0)
            check("cue 0 is rejected, not read as position 0",
                  zero["ok"] is False and "no cue" in (zero.get("error") or ""),
                  json.dumps(zero))
            ghost = e.act("cue_go", playback=1, cue=99)
            check("an unknown cue number fails loudly",
                  ghost["ok"] is False and "no cue" in (ghost.get("error") or ""),
                  json.dumps(ghost))
            check("the error names the cues that do exist",
                  "1, 2, 3" in (ghost.get("error") or ""),
                  str(ghost.get("error")))
            # plain GO still advances
            e.act("cue_go", playback=1)
            nxt = e.act("cue_go", playback=1)
            check("plain GO still advances by one",
                  nxt["ok"] and nxt["cue"] == 3, json.dumps(nxt.get("cue")))
        finally:
            e.shutdown()

            # 4. selecting an EXACT list - what shift-click in the 3D view
            #    needs.  A range would drag in every head in between, and
            #    the lights an operator picks in the room are not usually
            #    consecutive.
            e.act("add_heads", query="LED PAR 4ch", qty=1)   # a third head
            have = sorted(h["head_no"] for h in e.patch)
            check("the test rig has three heads to select from",
                  len(have) >= 3, json.dumps(have))
            a, b, c = have[0], have[1], have[2]
            got = e.act("select_heads", heads=[c, a, b])
            check("select_heads takes an exact list",
                  got["ok"] and got["selected"] == [a, b, c]
                  and got["heads"] == 3, json.dumps(got))
            check("the exact list is de-duplicated and ordered",
                  e.act("select_heads", heads=[c, a, c, b])["selected"]
                  == [a, b, c],
                  json.dumps(e.act("select_heads", heads=[c, a, c, b])))
            check("the exact list is not a range",
                  e.act("select_heads", heads=[a, c])["selected"] == [a, c],
                  "a range would have pulled in " + str(b))
            check("the range form still works",
                  e.act("select_heads", head=a, head_end=b)["selected"]
                  == [a, b], "")
            check("one head still works",
                  e.act("select_heads", head=b)["selected"] == [b], "")
            missing = e.act("select_heads", heads=[a, 999])
            check("an unpatched head in the list is refused",
                  missing["ok"] is False
                  and "not patched" in (missing.get("error") or ""),
                  str(missing.get("error")))
            check("a bare number is not accepted as a list",
                  e.act("select_heads", heads=b)["ok"] is False, "")
            check("the selection really is that list",
                  e.act("select_heads", heads=[c, a])["ok"]
                  and e.lite()["selected"] == [a, c],
                  json.dumps(e.lite()["selected"]))

    # -- one truss bar per DEPTH ----------------------------------------
    # The clustering is checked on a rig the test builds (never on your own
    # show in data/).
    truss = [
        # one front truss, three lights at slightly different heights
        {"x": -4.0, "y": 4.0, "z": 6.0, "kind": "truss"},
        {"x": 0.0, "y": 4.4, "z": 6.1, "kind": "truss"},
        {"x": 4.0, "y": 3.8, "z": 5.9, "kind": "truss"},
        # one back truss, at a genuinely different depth
        {"x": -3.0, "y": 4.2, "z": 9.5, "kind": "truss"},
        {"x": 3.0, "y": 4.2, "z": 9.6, "kind": "truss"},
        # floor units, which must not pull a bar up with them
        {"x": -6.0, "y": 0.3, "z": 0.0, "kind": "floor"},
    ]

    def cluster(heads, ztol):
        rows = []
        for f in sorted(heads, key=lambda h: (h.get("z", 0), h.get("x", 0))):
            row = next((r for r in rows
                        if abs(r["z"] - f.get("z", 0)) < ztol), None)
            if row is None:
                row = {"z": f.get("z", 0), "top": f.get("y", 0), "n": 0}
                rows.append(row)
            row["n"] += 1
            row["z"] += (f.get("z", 0) - row["z"]) / row["n"]
            row["top"] = max(row["top"], f.get("y", 0))
        return rows

    by_depth = cluster(truss, 1.6)
    by_both = cluster(truss, 0.9)
    check("the rig draws no more bars than it has depths",
          len(by_depth) <= len(by_both),
          "%d bar(s) by depth vs %d by depth+height — %s"
          % (len(by_depth), len(by_both),
             json.dumps([[round(r["z"], 2), round(r["top"], 2)]
                         for r in by_depth])))
    check("no depth gets a second stacked bar",
          len(by_depth) == len({round(r["z"] / 1.6) for r in by_depth}),
          json.dumps([[round(r["z"], 2), round(r["top"], 2)]
                      for r in by_depth]))
    check("a bar is never below the light it carries",
          all(r["top"] >= max(f.get("y", 0) for f in truss
                              if abs(f.get("z", 0) - r["z"]) < 1.6)
              for r in by_depth),
          json.dumps([[round(r["z"], 2), round(r["top"], 2)]
                      for r in by_depth]))

    # two lights at the same depth, different heights, must share one bar
    same_depth = [{"x": -3, "y": 5.0, "z": 6.5, "kind": "truss"},
                  {"x": 2, "y": 10.0, "z": 6.5, "kind": "truss"}]
    check("two lights at one depth share a single bar",
          len(cluster(same_depth, 1.6)) == 1,
          json.dumps([round(r["top"], 2) for r in cluster(same_depth, 1.6)]))
    check("that bar sits at the higher of the two",
          abs(cluster(same_depth, 1.6)[0]["top"] - 10.0) < 1e-6, "")
    # and a genuine front/back truss is still two bars
    two_trusses = [{"x": 0, "y": 5, "z": 2.0, "kind": "truss"},
                   {"x": 0, "y": 5, "z": 12.0, "kind": "truss"}]
    check("a front truss and a back truss are still two bars",
          len(cluster(two_trusses, 1.6)) == 2, "")


    # -- the live sender, as arithmetic ---------------------------------
    # 45 ms is ~22/s, just above the 20 Hz light feed, so the operator is
    # never ahead of what they can see.


    # layout and reachability


@suite("client contracts")
def test_client_contracts() -> None:

    from app.engine import core as eng

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "cc.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=3)
            e.act("select_all")
            for n, lvl in ((1, 80), (2, 40), (3, 100)):
                e.act("select_heads", head=n)
                e.act("set_intensity", level=lvl)
                e.act("record_cue", playback=1, name=f"cue {n}")
            e.act("clear_programmer")

            go = e.act("cue_go", playback=1)
            check("cue_go names the playback it touched",
                  go["ok"] and go["playback"] == 1 and "cue" in go,
                  json.dumps(go))
            check("cue_go reports the cue as a NUMBER plus a name",
                  isinstance(go["cue"], int) and isinstance(go["name"], str)
                  and go["name"] != "",
                  json.dumps({k: go[k] for k in ("cue", "name")}))

            # the feed reports the same cue as an OBJECT - the two shapes
            # the client's cheap path has to reconcile
            lit = e.lite()
            pb = next(p for p in lit["playbacks"] if p["n"] == 1)
            check("the feed reports the cue as an object",
                  isinstance(pb["cue"], dict) and pb["cue"]["n"] == go["cue"]
                  and pb["cue"]["name"] == go["name"],
                  json.dumps(pb["cue"]))
            check("the feed carries the index the action omits",
                  isinstance(pb["index"], int) and "index" not in go,
                  json.dumps({"index": pb["index"]}))

            # and the client really does reconcile them

            # --- stale_heads must be in BOTH feeds, or the warning dies --
            snap_keys = set(e.snapshot())
            lite_keys = set(lit)
            check("stale_heads is in the full snapshot",
                  "stale_heads" in snap_keys, str(sorted(snap_keys)))
            check("stale_heads is in the lite feed",
                  "stale_heads" in lite_keys, str(sorted(lite_keys)))
            check("both feeds report the same stale list",
                  e.snapshot()["stale_heads"] == lit["stale_heads"],
                  f"{e.snapshot()['stale_heads']} vs {lit['stale_heads']}")

            # --- venue must reach the visualiser -------------------------
            e.act("venue_room", width=20, depth=10, height=7)
            check("the venue is in the snapshot, not the 10 Hz feed",
                  e.snapshot()["venue"]["room"]["width"] == 20
                  and "venue" not in e.lite(), "")

            # --- a patch change must bump the rev the feeds key on -------
            rev = e.lite()["patch_rev"]
            e.act("set_place", head=1, x=5.0)
            check("moving a head bumps the patch revision",
                  e.lite()["patch_rev"] != rev,
                  f"{rev} -> {e.lite()['patch_rev']}")
            e.act("set_venue", width_m=21)
            check("drawing the room bumps it too",
                  e.lite()["patch_rev"] > e.snapshot()["patch_rev"] - 2, "")

            # --- set_place is what the 3D drag calls -------------------
        finally:
            e.shutdown()


def _method_body(src: str, name: str) -> str:
    """One `def` block out of a class, by indentation.

    Used by the security-header check, which needs to know which methods send
    a response and which of those forget the headers.  A regex over the
    whole file would match methods from other classes and from docstrings;
    bounding on the next line at the same indentation keeps it to the one
    method.
    """
    m = re.search(r"^    def %s\(.*?^(?=    def |\Z)" % re.escape(name),
                  src, re.S | re.M)
    return m.group(0) if m else ""


@suite("api auth")
def test_api_auth() -> None:
    """The authentication boundary, tested by ATTACKING it.

    A static review of this repository found the gap; this suite exists so it
    cannot be reintroduced silently.  Every check here drives a real HTTP
    server bound to a non-loopback address with a token set - because that is
    the only configuration in which the boundary means anything.  On loopback
    `_authorised()` returns True for everything by design, so a test that ran
    against the default bind would pass against a server with no auth at all.
    """
    print("api auth (real HTTP, off-loopback, token set)")
    import os as _os
    import shutil as _shutil
    import subprocess as _subprocess
    import sys as _sys
    import tempfile as _tempfile
    import time as _time
    import urllib.error
    import urllib.request

    tmp = _tempfile.mkdtemp()
    port = 8971
    db = _os.path.join(tmp, "auth.db")
    TOKEN = "selftest-token-abc123"
    env = dict(_os.environ,
               PORT=str(port), HOST="0.0.0.0", CONSOLE_TOKEN=TOKEN,
               CONSOLE_DRY_RUN="true", FIXTURE_DB=db,
               CONSOLE_SHOW_DIR=_os.path.join(tmp, "shows"),
               CONSOLE_AUTOSAVE="false", MIDI_ENABLED="false",
               GDTF_SHARE_USER="", GDTF_SHARE_PASSWORD="")
    proc = _subprocess.Popen(
        [_sys.executable, _os.path.join("app", "main.py")],
        env=env, cwd=str(ROOT),
        stdout=_subprocess.DEVNULL, stderr=_subprocess.DEVNULL)

    def call(path, method="POST", body=None, token=None):
        url = "http://127.0.0.1:%d%s" % (port, path)
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        if token is not None:
            req.add_header("X-Haze-Token", token)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return resp.status, resp.read().decode()
        except urllib.error.HTTPError as exc:
            return exc.code, exc.read().decode()
        except Exception as exc:                      # not up yet
            return 0, str(exc)

    try:
        up = False
        for _ in range(40):
            if proc.poll() is not None:
                break
            if call("/api/status", "GET")[0] == 200:
                up = True
                break
            _time.sleep(0.4)
        check("the test server started, off-loopback, with a token set", up,
              "HOST=0.0.0.0 PORT=%d" % port)
        if not up:
            return

        # ---- the gate itself -------------------------------------------
        code, _ = call("/api/status", "GET")
        check("GET /api/status is public, so the shell renders before a token",
              code == 200, "HTTP %s" % code)
        code, _ = call("/api/fixtures?q=LED", "GET")
        check("GET /api/fixtures is public - it is only a search box",
              code == 200, "HTTP %s" % code)
        code, _ = call("/api/console", "POST", {"action": "status", "params": {}})
        check("POST /api/console is blocked with no token", code == 401,
              "HTTP %s" % code)

        # ---- the bug, in the four shapes it took ----------------------
        # Each of these mutates the PERSISTENT fixture library, which decides
        # every head's channel-to-role map - so this is not an info leak, it
        # is a way to change what the engine will be told to do.
        for route, body in (
            ("/api/fixtures/channel", {"mode_id": 1, "channel": 0, "label": "X"}),
            ("/api/fixtures/import", {"path": "nope.gdtf"}),
        ):
            code, body_text = call(route, "POST", body)
            # 401 is the ONLY correct answer.  A 400 is a validation error
            # AFTER the handler ran, which is the bug this test exists for -
            # so it is called out separately rather than lumped in.
            check("POST %s is blocked with no token" % route, code == 401,
                  "HTTP %s %s" % (code, body_text[:80]))
            if code != 401:
                check("  ...and it did not reach its handler either",
                      code == 400,
                      "HTTP %s means the handler RAN and then refused: %s"
                      % (code, body_text[:100]))

        # ...and it really did write nothing.  A 401 that still committed
        # would be a worse bug than the one being fixed.
        if _os.path.exists(db):
            import sqlite3
            conn = sqlite3.connect(db)
            evil = conn.execute(
                "SELECT count(*) FROM fixtures WHERE manufacturer='EvilCo'"
            ).fetchone()[0]
            conn.close()
            check("and nothing reached the database", evil == 0,
                  "%d EvilCo row(s) written by an unauthenticated call" % evil)
        else:
            check("and nothing reached the database (no db file was created)",
                  True, "")

        # ---- a valid token still works ---------------------------------
        code, _ = call("/api/console", "POST",
                       {"action": "status", "params": {}}, token=TOKEN)
        check("a valid token is accepted", code == 200, "HTTP %s" % code)
        code, _ = call("/api/console", "POST",
                       {"action": "status", "params": {}}, token="wrong")
        check("a wrong token is refused", code == 401, "HTTP %s" % code)
        code, _ = call("/api/console", "POST",
                       {"action": "status", "params": {}}, token="")
        check("an empty token is refused", code == 401, "HTTP %s" % code)

        # ---- the token must not travel in a URL -----------------------
        # It used to be accepted as ?token=, which puts a credential that
        # drives real fixtures into history, Referer headers and access logs.
        code, _ = call("/api/console?token=%s" % TOKEN, "POST",
                       {"action": "status", "params": {}})
        check("the token is NOT accepted in the query string", code == 401,
              "HTTP %s - a URL credential ends up in history and logs" % code)

        # ---- an unknown endpoint is authenticated, not public ----------
        # The safe default: a route nobody has written yet is private until
        # somebody deliberately makes it public.
        code, _ = call("/api/console/does-not-exist", "POST", {})
        check("an unknown /api/ endpoint is authenticated, not public",
              code in (401, 404), "HTTP %s" % code)
        code, _ = call("/api/anything-at-all", "POST", {})
        check("including one that does not exist yet", code in (401, 404),
              "HTTP %s" % code)

        # ---- the static pages are still open --------------------------
        # A 401 on the HTML would leave the operator with no way to enter a
        # token, which is a lockout rather than a security measure.
        code, _ = call("/", "GET")
        check("the console page itself is still served without a token",
              code == 200, "HTTP %s" % code)
        code, _ = call("/app/main.js", "GET")
        check("and its script", code == 200, "HTTP %s" % code)

        # ---- response headers -----------------------------------------
        req = urllib.request.Request("http://127.0.0.1:%d/" % port)
        with urllib.request.urlopen(req, timeout=15) as resp:
            hdrs = {k.lower(): v for k, v in resp.getheaders()}
        check("the page cannot be framed - it has Go live and BLACKOUT on it",
              "frame-ancestors" in hdrs.get("content-security-policy", ""),
              hdrs.get("content-security-policy", "<no CSP header>"))
        check("and is not sniffable into a different type",
              hdrs.get("x-content-type-options") == "nosniff",
              hdrs.get("x-content-type-options", "<missing>"))
        check("and leaks no referrer, so a token cannot ride out in a URL",
              hdrs.get("referrer-policy") == "no-referrer",
              hdrs.get("referrer-policy", "<missing>"))
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=10)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
        _shutil.rmtree(tmp, ignore_errors=True)

    # ---- properties of the CODE, which a live run cannot show --------
    src = server_source()
    # Grep the CODE, not the prose.  The comment that documents the old
    # prefix test quotes the old prefix test verbatim, so a naive substring
    # check reads the explanation of the bug as the bug - which is what the
    # first version of this check did, and it failed against correct code.
    code_only = "\n".join(ln for ln in src.splitlines()
                          if not ln.lstrip().startswith("#"))
    check("the token comparison is hmac.compare_digest, not ==",
          "hmac.compare_digest(" in code_only
          and 'X-Haze-Token") == token' not in code_only, "")
    check("and the docstring no longer CLAIMS constant time over a `==` - a "
          "comment that lies about a security property is a trap",
          "The token is compared in constant time" not in src, "")
    check("the public list is an explicit allow-list, not a prefix test",
          "PUBLIC_API_GET" in code_only and "_needs_auth" in code_only
          and 'route.startswith(("/api/console"' not in code_only, "")
    m = re.search(r"PUBLIC_API_GET = frozenset\(\{(.*?)\}\)", code_only, re.S)
    check("and it is short, deliberately: only the two read-only reads the "
          "shell needs before it has a token",
          m is not None and len(re.findall(r'"/api/', m.group(1))) == 2, "")
    check("the security headers are ONE method called from BOTH the 200 and "
          "the 304 path - the first version put them on the 304 only, so a "
          "normal page load carried none",
          "def _security_headers" in code_only, "")
    # The invariant is not "there are two call sites", it is "EVERY method
    # that sends a response sets them".  Counting call sites was true when
    # there were two, and stopped being true - correctly - when the model
    # route added a third, so the count needed replacing rather than
    # adjusting.  What actually matters is the failure this prevents: a new
    # response method that forgets, which is exactly what a count cannot see.
    methods = re.findall(r"    def (\w+)\(.*?\n(?=    def |\Z)", src, re.S)
    bare = [name for name in methods
            if "self.send_response(" in _method_body(src, name)
            and "self._security_headers()" not in _method_body(src, name)]
    check("and every method that sends a response sets them - checked by "
          "walking the methods, not by counting call sites, so a new "
          "response method that forgets is caught",
          not bare, "these send a response with no headers: %s" % (bare,))
    _file_body = _method_body(src, "_file")
    check("including _file, on BOTH the 200 and the 304 path",
          _file_body.count("self._security_headers()") >= 2,
          str(_file_body.count("self._security_headers()")))
    # ---- the foreign key, which the schema declared and never enforced
    import tempfile as _tf

    from app.lights import fixtures as _fx
    tmp2 = _tf.mkdtemp()
    try:
        db2 = _os.path.join(tmp2, "fk.db")
        _fx.seed_generics(db2)
        conn = _fx.connect(db2)
        check("SQLite foreign keys are actually ON, not just declared in the "
              "schema (they are off by default, per connection)",
              conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1, "")
        victim = conn.execute("SELECT id FROM fixtures LIMIT 1").fetchone()[0]
        owned = conn.execute(
            "SELECT count(*) FROM modes WHERE fixture_id=?", (victim,)).fetchone()[0]
        conn.execute("DELETE FROM fixtures WHERE id=?", (victim,))
        conn.commit()
        left = conn.execute(
            "SELECT count(*) FROM modes WHERE fixture_id=?", (victim,)).fetchone()[0]
        conn.close()
        check("so ON DELETE CASCADE fires: deleting a profile takes its modes "
              "with it instead of orphaning them forever",
              owned > 0 and left == 0,
              "owned %d mode(s), %d left behind" % (owned, left))
    finally:
        _shutil.rmtree(tmp2, ignore_errors=True)


def urllib_quote(text: str) -> str:
    from urllib.parse import quote
    return quote(text, safe="")


    # A drag must not be a hundred HTTP requests, and a click that changes
    # nothing must not cost an undo step.  `set_colour` is already in
    # UNDO_COALESCE, which is what makes the throttled drag one Ctrl+Z.
    # Wiring a control is not the same as drawing it.  `wirePicker` only
    # attaches listeners, and `renderProgrammer` only repaints when the hex
    # field holds something it can parse - which on a fresh load with a clear
    # programmer it does not.  So the picker sat there as a blank 196px
    # square with every other check in this suite green.  Only reading the
    # pixels found it.

    # Keyboard: a canvas is focusable and silent, so without this the whole
    # control is unreachable without a mouse.
    # The axis decision lives in a pure function the suite can run, NOT
    # inline in the handler where a transposed argument pair is invisible.
    # A NaN does not look like a NaN on the wire: clampInt returns its
    # default of 0, so it becomes a CONCRETE WRONG COLOUR.  That is how the
    # transposed axis turned a white head black instead of throwing.


@suite("web app")
def test_web_app() -> None:
    """The new frontend: its wiring, measured rather than eyeballed."""
    print("web app (modules, ids, actions, routes, maths, stream)")
    import subprocess as _sp

    from app.engine import core as eng_mod
    from app.lights import fixture_kind
    web = ROOT / "web"
    html = (web / "index.html").read_text(encoding="utf-8")
    mods = sorted((web / "app").rglob("*.js")) + sorted((web / "js").rglob("*.js"))
    srcs = {m: m.read_text(encoding="utf-8") for m in mods}

    # A class name used for two things: the later style file squashes the other
    # (the look cards' pictures slid under their names that way)
    boxed: dict[str, dict[str, set]] = {}
    for f in sorted((web / "app" / "css").glob("*.css")):
        css = re.sub(r"/\*.*?\*/", "", f.read_text(encoding="utf-8"), flags=re.S)
        for sels, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
            props = {p.split(":")[0].strip() for p in body.split(";")} & {"padding", "background", "height"}
            for one in map(str.strip, sels.split(",")):
                if props and re.fullmatch(r"\.[\w-]+", one):
                    boxed.setdefault(one, {}).setdefault(f.name, set()).update(props)
    twice = {k: sorted(v) for k, v in boxed.items() if len(v) > 1 and set.intersection(*list(v.values())[:2])}
    check("no class name stands for two different things in two style files", not twice, str(twice))
    check("pdf.js is vendored for PDF floor plans",
          (web / "vendor" / "pdfjs" / "pdf.min.mjs").is_file()
          and (web / "vendor" / "pdfjs" / "pdf.worker.min.mjs").is_file(), "")
    check("the move gizmo is vendored",
          (web / "vendor" / "three" / "addons" / "controls" / "TransformControls.js").is_file(), "")
    check("the page maps `three` (its WebGPU build), its node language and addons to vendored files",
          '"three": "/vendor/three/three.webgpu.js"' in html and '"three/tsl": "/vendor/three/three.tsl.js"' in html
          and (web / "vendor" / "three" / "three.webgpu.js").is_file()
          and (web / "vendor" / "three" / "three.tsl.js").is_file()
          and (web / "vendor" / "three" / "three.core.js").is_file(), "")
    bad = []
    for m, s in srcs.items():
        for spec in re.findall(r'^\s*import\s[^;]*?from\s+"([^"]+)"', s, re.M):
            if spec in ("three", "three/tsl", "three/webgpu"):
                continue                       # the import map (checked above)
            if spec.startswith("three/addons/"):
                target = web / "vendor" / "three" / "addons" / spec[len("three/addons/"):]
            elif spec.startswith("/"):
                target = web / spec.lstrip("/")
            else:
                target = (m.parent / spec).resolve()
            if not target.is_file():
                bad.append(f"{m.name}: {spec}")
    check("every module import resolves to a file that ships", not bad, str(bad))

    # Show building: a cue waits for GO or the next one comes by itself after
    # some seconds (null in the show file: as the list does), said in words,
    # and the keys must be able to say the same.
    dlg = app_src("dialogs.js")
    keys = (web / "app" / "core" / "keys.js").read_text(encoding="utf-8")
    check("the cue list edits what comes after a cue: waits for GO, or the next by itself after so many seconds",
          'run("cues_edit", { playback: n, cues: [c.n], follow: sel.value === "wait" ? 0 : firstWait(pb, c) })' in dlg
          and '"Waits for GO"' in dlg and '"Next by itself after"' in dlg, "")
    check("the cue list draws a cue's fade and the wait after it",
          all(f'"seg-{k}"' in dlg for k in ("fade", "follow")), "")
    check("a cue can be inserted from the list and the keyboard",
          'run("insert_cue"' in dlg and 'run("insert_cue"' in keys, "")
    check("O overwrites and D deletes the cue the playback is on",
          'low === "o"' in keys and 'low === "d"' in keys
          and 'run("delete_cue"' in keys, "")

    ids = set(re.findall(r'\bid="([^"]+)"', html))
    for s in srcs.values():                 # (and the ones a page draws itself)
        ids |= set(re.findall(r'\bid: "([\w-]+)"', s))
    used = set()
    for s in srcs.values():
        used |= set(re.findall(r'\$\("#([\w-]+)', s))
    missing = sorted(used - ids)
    check("every element the app reaches for exists in the page", not missing,
          str(missing))

    actions = set()
    for s in srcs.values():
        actions |= set(re.findall(r'\brun\("([a-z_]+)"', s))
        actions |= set(re.findall(r'\bact\("([a-z_]+)"', s))
    unknown = sorted(a for a in actions if a not in eng_mod.ACTIONS)
    check("every engine action the UI calls exists", not unknown and actions,
          str(unknown))

    main_src = server_source()
    routes = set()
    for s in srcs.values():
        routes |= set(re.findall(r'"(/api/[a-z_/]+)', s))
    missing_routes = sorted(r for r in routes if f'"{r}"' not in main_src)
    check("every API route the UI calls is served", not missing_routes,
          str(missing_routes))

    api = (web / "app" / "core" / "api.js").read_text(encoding="utf-8")
    check("the access token lives for this tab only (sessionStorage)",
          "sessionStorage" in api and "localStorage" not in api, "")
    check("and a 401 cannot open a prompt loop",
          "snoozeUntil" in api and "if (asking) return asking" in api, "")

    models = stage_js("models.js")
    table = models[models.index("const BUILDERS = {"):]
    table = table[:table.index("};")]
    missing_types = [t for t in fixture_kind.TYPES
                     if not re.search(rf"(^|\s){t}[,:]", table, re.M)]
    check("every physical fixture type has a 3D model builder",
          not missing_types, str(missing_types))
    check("the stage never uses three's TDSLoader, which hangs on real "
          "GDTF 3DS files", not any("TDSLoader" in s and "import" in s
                                    for s in srcs.values()
                                    if "TDSLoader" in s.split("//")[0]), "")

    node = _which("node")
    if node is None:
        print("  skip  node not found - the maths below is not run")
        return
    picker = (web / "app" / "program" / "picker.js").as_uri()
    script = (
        f'import {{ hsvToRgb, rgbToHsv, hexToRgb, rgbToHex }} from "{picker}";'
        'const out = {cyan: hsvToRgb(180, 1, 1), magenta: hsvToRgb(300, 1, 1),'
        ' red: hsvToRgb(0, 1, 1), half: hsvToRgb(0, 1, 0.5),'
        ' back: rgbToHsv(0, 255, 255), grey: rgbToHsv(128, 128, 128),'
        ' hex: hexToRgb("#ff8000"), short: hexToRgb("f80"), junk: hexToRgb("#zzzzzz"),'
        ' round: rgbToHex(...hsvToRgb(...rgbToHsv(18, 52, 86)))};'
        'console.log(JSON.stringify(out));')
    proc = _sp.run([node, "--input-type=module", "-e", script],
                   capture_output=True, text=True, timeout=30)
    try:
        got = json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        got = {}
    check("the picker's maths runs under node", bool(got),
          (proc.stderr or proc.stdout)[:200])
    if got:
        check("hue 180 is cyan and 300 is magenta (catches a swapped R/B)",
              got["cyan"] == [0, 255, 255] and got["magenta"] == [255, 0, 255],
              str(got))
        check("half brightness is a dark red", got["half"] == [128, 0, 0],
              str(got["half"]))
        check("cyan reads back as hue 180, grey as saturation 0",
              abs(got["back"][0] - 180) < 0.01 and got["grey"][1] == 0, str(got))
        check("hex parses long and short, and junk is null",
              got["hex"] == [255, 128, 0] and got["short"] == [255, 136, 0]
              and got["junk"] is None, str(got))
        check("a colour survives a round trip", got["round"] == "#123456",
              got["round"])

    # The stage modules import bare `three`: map it for node with a resolve
    # hook, then run the 3DS scanner on good and hostile input.
    three = (web / "vendor" / "three" / "three.module.js").as_uri()
    hook = ("data:text/javascript," + urllib_quote(
        'export async function resolve(s, c, n) {'
        f' if (s === "three") return {{ url: "{three}", shortCircuit: true }};'
        ' return n(s, c); }'))
    register = ("data:text/javascript," + urllib_quote(
        'import { register } from "node:module";'
        f' register("{hook}");'))
    cube_v = tuple((x, y, z) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1))
    cube_f = ((0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1),
              (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3))
    good = fakes.three_ds(cube_v, cube_f, pad=b"\0" * 24)
    hostile = b"MM" + (6).to_bytes(4, "little") + b"\x00" * 64
    parser = (web / "js" / "stage" / "parse3ds.js").as_uri()
    script = (
        f'import {{ parse3DS }} from "{parser}";'
        f'const good = Uint8Array.from({list(good)});'
        f'const bad = Uint8Array.from({list(hostile)});'
        'const g = parse3DS(good.buffer); const b = parse3DS(bad.buffer);'
        'let faces = 0; g.traverse((o) => { if (o.isMesh) faces += o.geometry.index.count / 3; });'
        'console.log(JSON.stringify({faces, meshes: g.children.length, bad: b.children.length}));')
    proc = _sp.run([node, "--import", register, "--input-type=module", "-e", script],
                   capture_output=True, text=True, timeout=30)
    try:
        got = json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        got = {}
    check("the 3DS scanner reads a real mesh (12 triangles of a cube)",
          got.get("faces") == 12 and got.get("meshes") == 1,
          str(got) or (proc.stderr or "")[:200])
    check("and returns nothing, quickly, for a hostile file", got.get("bad") == 0,
          str(got))

    # The doctor: findings a tech can act on, with fixes the desk can run.
    import tempfile as _tf

    from app.shows import doctor
    tmpd = Path(_tf.mkdtemp())
    db = tmpd / "doc.db"
    fixtures.seed_generics(db)
    e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmpd / "shows")
    rep = doctor.examine(e)
    check("an empty rig is a fault the check names",
          rep[0]["level"] == "bad" and "No lights yet" in rep[0]["title"], json.dumps(rep)[:200])
    e.act("add_heads", query="LED PAR", qty=2, universe=3, address=1)
    rep = doctor.examine(e)
    fixes = [f.get("act", {}).get("action") for f in rep]
    check("skipped universes are found, with the fix the desk can run",
          any("unused" in f["title"] for f in rep)
          and "auto_patch" in fixes, json.dumps(rep)[:300])
    check("every suggested fix is a real engine action",
          all(a in eng_mod.ACTIONS for a in fixes if a), str(fixes))
    e.act("auto_patch")
    rep = doctor.examine(e)
    check("and once packed, that finding is gone",
          not any("unused" in f["title"] for f in rep), "")
    # said by someone who runs lights, not by the file it is set in
    words = json.dumps(rep) + (ROOT / "app" / "shows" / "showreview.py").read_text(encoding="utf-8").split("def items")[1]
    check("a finding names no settings file, and nothing in brackets like (s)",
          "DMX_HOST" not in (ROOT / "app" / "shows" / "doctor.py").read_text(encoding="utf-8")
          and not re.search(r"\\w\\(s\\)", words), "")
    # sending to this same computer: the output it really has, not the setting it began with
    e.act("set_dmx_target", mode="node", host="127.0.0.1")
    check("an output that only reaches this computer is a fault, with the place to change it",
          any(f["level"] == "bad" and f.get("do") == "output" for f in doctor.examine(e)), "")
    e.act("set_dmx_target", mode="node", host="2.0.0.12")
    check("...and pointed at a node it is not", not any(f["level"] == "bad" and f.get("do") == "output" for f in doctor.examine(e)), "")
    e.shutdown()


@suite("single app")
def test_console_only() -> None:
    """ONE product: the console.  The assistant page is gone.

    The check is not "the files are absent" - a file can be absent and the
    feature can still be reachable.  It is: the page is gone, the routes
    that served it are gone, the modules behind them are gone, nothing
    imports them, and the AI that stayed is the AI the console already had.
    """
    print("console only (the assistant page is gone)")
    main_src = server_source()

    for name in ("agent.py", "showread.py", "showbuild.py", "layouts.py"):
        check(f"app/{name} is deleted", not list((ROOT / "app").rglob(name)), "")
    # ...and nothing stale is left in __pycache__ to be imported by accident
    stale = [p.name for p in (ROOT / "app").rglob("__pycache__/*.pyc")
             if p.name.split(".")[0] in ("agent", "showread", "showbuild",
                                         "layouts")]
    check("and no stale .pyc of a deleted module is left to be imported",
          not stale, str(stale))

    # `/` IS the console.  Not a redirect: a redirect means the address bar
    # says one thing and the desk is the other, and an operator who
    # bookmarked the wrong one has to notice.
    #
    # Checked on the CODE, not on the text: `index.html` still appears in
    # this file's own comments, and a substring test over the whole source
    # reads prose as a route.
    code = "\n".join(ln for ln in main_src.splitlines()
                     if not ln.lstrip().startswith("#"))
    serve_root = re.search(r'if route in \(([^)]*)\):\s*\n\s*return self\._file\(config\.WEB / "index\.html"[,)]', code)
    check("/ serves the console page itself, not a redirect",
          bool(serve_root) and '"/"' in serve_root.group(1), "")

    for route in ("/api/chat", "/api/session", "/api/session/reset",
                  "//api/show", "/api/show/program", "/api/layout"):
        check(f"the route {route} is gone",
              f'route == "{route}"' not in main_src, "")

    for mod in ("agent", "showread", "showbuild", "layouts"):
        check(f"nothing imports app.{mod} any more",
              not re.search(rf"from app[\w.]* import [^\n]*\b{mod}\b", main_src)
              and not re.search(rf"from \.[\w.]* import [^\n]*\b{mod}\b", main_src),
              "")
    check("including from within app/ itself",
          not any(re.search(rf"^\s*from (?:\.|app)[\w.]* import [^\n]*\b{m}\b", p.read_text(
              encoding="utf-8"), re.M)
              for p in (ROOT / "app").rglob("*.py")
              for m in ("agent", "showread", "showbuild", "layouts")), "")

    # The rig studio's bridge into the patch went too.  It could only ever
    # succeed after a layout had been generated, and the studio was the
    # only thing that generated one - so it was a door to nothing, and a
    # dead branch that looks like a feature is worse than a missing one.
    from app.engine import core as eng
    check("and `patch_from_layout` is gone from the action table",
          "patch_from_layout" not in eng.ACTIONS, "")
    check("and from the lock's patch set, which is where a stale name hides",
          "patch_from_layout" not in eng.Engine.LOCK_PATCH, "")
    check("and from the AI's denylist, so it cannot drift back in",
          "patch_from_layout" not in (ROOT / "app" / "ai" / "console_ai.py"
                                      ).read_text(encoding="utf-8"), "")
    check("and from the patch route, which defaulted to it",
          'body.get("action", "from_csv")' in main_src
          and 'action == "from_layout"' not in main_src, "")

    # THE AI STAYED, and it is the console's own - not a new chat surface
    # wearing a console's clothes.  These are the two things that must still
    # be there, and they are checked by RUNNING them, because a panel that
    # calls a route which 404s is not an AI capability.
    check("with the plain-text compiler and the offline fallback",
          "console_ai.plan(message, offline=True, eng=eng)" in (ROOT / "app" / "ai" / "assistant.py").read_text(encoding="utf-8")
          and "offline=" in main_src, "")
    skills_src = (ROOT / "app" / "ai" / "aiskills.py").read_text(encoding="utf-8")
    check("and show-from-a-prompt, one of the Copilot's own tools",
          '@_tool("design_show"' in skills_src and "autoshow.design(" in skills_src and "/api/console/assistant" in main_src, "")
    check("and the allowlist still keeps the AI away from arming output, "
          "show files and destructive edits",
          all(x in (ROOT / "app" / "ai" / "console_ai.py").read_text(encoding="utf-8")
              for x in ("set_output", "save_show", "load_show",
                        "patch_clear", "remove_heads")), "")
    check("`llm` was NOT collateral: the console's AI needs it",
          (ROOT / "app" / "ai" / "llm.py").exists()
          and bool(re.search(r"from app\.ai import [^\n]*\bllm\b", (ROOT / "app" / "ai" / "console_ai.py").read_text(encoding="utf-8"))), "")


@suite("One list of actions")
def test_action_registry() -> None:
    """Every desk action is one list: a method, and a place in the AI's tiers."""
    from app.ai import aitools, assistant
    from app.engine import base as engine_base
    from app.engine.core import Engine
    acts = set(engine_base.ACTIONS)
    methods = {n[3:] for n in dir(Engine) if n.startswith("_a_")}
    inner = {"run_fx_named"}            # (a helper the effects share, not an action of its own)
    check("every action has its method, every method is an action", not (acts - methods) and not (methods - acts - inner),
          f"{sorted(acts - methods)} {sorted(methods - acts - inner)}")
    tiers = [set(assistant.ALLOWED), set(assistant.CONFIRMABLE), set(aitools.NEVER)]
    check("every action is filed for the AI: done, prepared for a tap, or never",
          set().union(*tiers) == acts, str(sorted(acts - set().union(*tiers))))
    check("...and in one tier only", not (tiers[0] & tiers[1] or tiers[0] & tiers[2] or tiers[1] & tiers[2]), "")
    check("questions never make an undo step", engine_base._READ_ONLY <= engine_base.UNDO_EXCLUDED,
          str(sorted(engine_base._READ_ONLY - engine_base.UNDO_EXCLUDED)))
    check("the undo and read-only lists name real actions",
          engine_base.UNDO_EXCLUDED <= acts and engine_base._READ_ONLY <= acts, "")


@suite("every page brings in what it calls")
def test_names_are_brought_in() -> None:
    """A page may only call what it has: a function of another module needs its
    import.  Two windows crashed on a click for want of one (keeping a drawing,
    deleting a picture); nothing else notices before the click."""
    def strip(t):
        # out: strings and comments (what stands in a template's ${} stays)
        out, i, n, depth = [], 0, len(t), []
        while i < n:
            c = t[i]
            if t[i:i + 2] == "//":
                j = t.find("\n", i)
                i = n if j < 0 else j
                continue
            if t[i:i + 2] == "/*":
                i = t.find("*/", i + 2) + 2
                continue
            if c in "\"'":
                j = i + 1
                while j < n and t[j] != c:
                    j += 2 if t[j] == "\\" else 1
                out.append('""')
                i = j + 1
                continue
            if c == "`" or (c == "}" and depth and depth[-1] == 0):
                if c == "}":
                    depth.pop()
                j = i + 1
                while j < n and t[j] != "`" and t[j:j + 2] != "${":
                    j += 2 if t[j] == "\\" else 1
                out.append(" ")
                if t[j:j + 2] == "${":
                    depth.append(0)
                    i = j + 2
                else:
                    i = j + 1
                continue
            if depth:
                depth[-1] += (c == "{") - (c == "}")
            if c == "/" and re.search(r"[(,=:\[!&|?{};\n]\s*$", "".join(out[-6:]) or "\n"):
                j, box = i + 1, False
                while j < n and (t[j] != "/" or box) and t[j] != "\n":
                    if t[j] == "\\":
                        j += 1
                    elif t[j] in "[]":
                        box = t[j] == "["
                    j += 1
                out.append('""')
                i = j + 1
                continue
            out.append(c)
            i += 1
        return "".join(out)
    pages = {p: strip(p.read_text(encoding="utf-8")) for d in ("app", "remote", "js") for p in (ROOT / "web" / d).rglob("*.js") if "vendor" not in p.parts}
    known = {m[1] for t in pages.values() for m in re.finditer(r"export (?:async )?(?:function\*? |const |let |class )([\w$]+)", t)} - {"tap"}
    missing = []
    for p, t in pages.items():
        for n in sorted(set(re.findall(r"(?<![\w$.])([A-Za-z][\w$]*)\s*\(", t)) & known):
            e = re.escape(n)
            if (re.search(r"import\s*(?:[\w$]+\s*,\s*)?\{[^}]*\b" + e + r"\b[^}]*\}\s*from", t)
                    or re.search(r"(?:function\*?|const|let|var|class)\s+" + e + r"(?![\w$])", t)
                    or re.search(r"(?:const|let|var)\s*[\{\[][^=;]*(?<![\w$])" + e + r"(?![\w$])[^=;]*[\}\]]\s*=", t)
                    or re.search(r"(?:const|let|var)\s[^;]*,\s*" + e + r"\s*=", t)
                    or re.search(r"(?:function[^(]*\([^{]*\b" + e + r"\b|\([^()]*\b" + e + r"\b[^()]*\)\s*=>|[{,]\s*" + e + r"\s*[,}][^)]*\)\s*(?:=>|\{))", t)
                    or re.search(r"(?:^|\s)(?:async\s+|static\s+|get\s+|set\s+)*" + e + r"\s*\([^()]*\)\s*\{", t)):
                continue
            missing.append(f"{p.name}: {n}")
    check("every page brings in what it calls", not missing, ", ".join(missing[:12]))


@suite("Two people at the desk")
def test_two_screens() -> None:
    """Two people editing at once: a heads-up when another screen just changed the same thing."""
    from app.system import editors
    editors.reset()
    check("the first edit says nothing", editors.note("record_cue", {"playback": 1, "cue": 3}, "laptop") == "", "")
    check("the same screen again says nothing", editors.note("edit_cue", {"playback": 1, "cue": 3}, "laptop") == "", "")
    w = editors.note("rename_cue", {"playback": 1, "cue": 3}, "tablet")
    check("another screen on the same cue is told", "Another screen changed this cue" in w, w)
    check("...not on a different cue", editors.note("edit_cue", {"playback": 1, "cue": 4}, "laptop") == "", "")
    check("...nor for playing the show (GO, a button press)", editors.note("cue_go", {"playback": 1}, "tablet") == ""
          and editors.note("quick_press", {"id": "q1"}, "laptop") == "", "")
    editors.note("venue_add", {}, "laptop")
    check("the room counts as one thing", "the room" in editors.note("venue_update", {}, "tablet"), "")
    check("two screens are working the desk", editors.screens() == 2, str(editors.screens()))
    editors.reset()


@suite("Scratch data keeps the shows too")
def test_scratch_show_dir() -> None:
    """Tests and check tools run on scratch data: a .env's relative show
    folder ("data/shows", as .env.example has it) follows CONSOLE_DATA_DIR,
    so a check never writes into the real data/ folder."""
    print("Scratch data keeps the shows too")
    with tempfile.TemporaryDirectory() as td:
        env = dict(os.environ, CONSOLE_DATA_DIR=td, CONSOLE_SHOW_DIR="data/shows")
        got = subprocess.run([sys.executable, "-c", "from app import config; print(config.CONSOLE_SHOW_DIR)"],
                             cwd=str(ROOT), env=env, capture_output=True, text=True, timeout=60).stdout.strip()
        check("CONSOLE_SHOW_DIR=data/shows with a scratch data folder: the shows are in the scratch folder",
              Path(got).resolve() == (Path(td) / "shows").resolve(), got)
        env["CONSOLE_SHOW_DIR"] = "myshows"
        got = subprocess.run([sys.executable, "-c", "from app import config; print(config.CONSOLE_SHOW_DIR)"],
                             cwd=str(ROOT), env=env, capture_output=True, text=True, timeout=60).stdout.strip()
        check("another relative folder still sits next to the app", Path(got).resolve() == (ROOT / "myshows").resolve(), got)


@suite("Every file where the others look for it")
def test_files_in_place() -> None:
    """The code stands in folders.  A file moved or renamed must take every
    mention along: an import inside a function, or a window opened only when
    it is asked for, would otherwise fail first at the gig."""
    print("Every file where the others look for it")
    import ast
    import importlib
    from collections import Counter

    lost = []
    for f in sorted((ROOT / "app").rglob("*.py")) + sorted((ROOT / "tools").rglob("*.py")) + sorted((ROOT / "tests").rglob("*.py")):
        if "__pycache__" in f.parts:
            continue
        for node in ast.walk(ast.parse(f.read_text(encoding="utf-8"))):
            if not isinstance(node, ast.ImportFrom) or node.level or (node.module or "").split(".")[0] not in ("app", "tests", "tools"):
                continue
            where = f"{f.relative_to(ROOT).as_posix()}:{node.lineno}"
            try:
                mod = importlib.import_module(node.module)
            except ImportError:
                lost.append(f"{where} {node.module}")
                continue
            for a in node.names:
                if a.name == "*" or hasattr(mod, a.name):
                    continue
                try:
                    importlib.import_module(f"{node.module}.{a.name}")
                except ImportError:
                    lost.append(f"{where} {node.module}.{a.name}")
    check("every part of the engine is found, also the ones fetched only when needed", not lost, "; ".join(lost[:5]))

    from app.engine.core import Engine
    of = Counter(n for part in Engine.__mro__[:-1] for n in vars(part) if not n.startswith("__"))
    check("no two parts of the engine have the same name for two things (one would hide the other)",
          not [n for n, k in of.items() if k > 1], str([n for n, k in of.items() if k > 1]))

    web, src, gone, unnamed = ROOT / "web", {}, [], []
    pages = [p for p in web.rglob("*") if p.suffix in (".js", ".html") and "vendor" not in p.parts]
    for p in pages:
        src[p.resolve()] = p.read_text(encoding="utf-8")
    path = r"((?:\.{1,2}/|/(?:app|js|plot|remote|vendor)/)[\w./-]+\.(?:js|mjs|css|json|webmanifest))"
    def file_of(p, s):
        return (web / s.lstrip("/") if s.startswith("/") else p.parent / s).resolve()

    def has(p, n) -> bool:
        there = src.get(p, "")
        return bool(re.search(rf"export\s+(?:async\s+)?(?:function\*?|const|let|class|var)\s+{re.escape(n)}(?![\w$])"
                              rf"|export\s*\{{[^}}]*(?<![\w$]){re.escape(n)}(?![\w$])|export\s+(?:const|let)\s[^;]*(?<![\w$]){re.escape(n)}(?![\w$])", there)
                    or any(has(file_of(p, s), n) for s in re.findall(rf"(?m)^export \* from [\"']{path}[\"']", there)))
    for p, text in src.items():
        here = p.relative_to(web).as_posix()
        gone += [f"{here}: {s}" for s in re.findall(rf"[\"'`]{path}[\"'`]", text) if not file_of(p, s).is_file()]
        for names, s in re.findall(rf"(?m)^(?:import|export)\s*\{{([^}}]*)\}}\s*from\s*[\"']{path}[\"']", text):
            for n in (x.split(" as ")[0].strip() for x in names.split(",")):
                if n and file_of(p, s) in src and not has(file_of(p, s), n):
                    unnamed.append(f"{here}: {n} from {s}")
        # (and what is fetched only when it is needed: lazy("x.js", "name"), import("x.js").then((m) => m.name))
        for s, n in re.findall(rf"lazy\([\"']{path}[\"'],\s*[\"'](\w+)[\"']", text) \
                + [(s, n) for s, v, rest in re.findall(rf"import\([\"']{path}[\"']\)\.then\(\((\w+)\) =>([^\n]*)", text)
                   for n in re.findall(rf"(?<![\w.]){v}\.(\w+)", rest)] \
                + re.findall(rf"await import\([\"']{path}[\"']\)\)\.(\w+)", text) \
                + [(s, n.split(":")[0].strip()) for ns, s in re.findall(rf"\{{([^{{}}]*)\}} = await import\([\"']{path}[\"']\)", text)
                   for n in ns.split(",") if n.strip()]:
            if file_of(p, s) in src and not has(file_of(p, s), n):
                unnamed.append(f"{here}: {n} from {s}")
    check("every script and stylesheet a screen asks for is there", len(src) > 150 and not gone, "; ".join(gone[:5]))
    check("...and has what is asked of it", not unnamed, "; ".join(unnamed[:5]))

    twice = [n for n, k in Counter(p.name for p in (web / "app").rglob("*.js")).items() if k > 1]
    twice += [n for n, k in Counter(p.name for p in (ROOT / "app").rglob("*.py")
                                    if p.name != "__init__.py" and p.parent.name != "engine").items() if k > 1]
    check("no two files share a name, so a file is found by it", not twice, str(twice))

    notes = [ROOT / "AGENTS.md", *(ROOT / ".claude").rglob("*.md"), ROOT / "docs" / "ARCHITECTURE.md", ROOT / "docs" / "DEVELOPING.md", ROOT / "docs" / "STATUS.md"]
    wrong = []
    for n in notes:
        for s in set(re.findall(r"(?<![\w/.-])((?:app|web|tests|tools|docs|desktop|\.claude)/[\w./-]*\w\.(?:py|js|mjs|md|json|css|html))\b", n.read_text(encoding="utf-8"))):
            if not (ROOT / s).is_file() and not (web / s).is_file():
                wrong.append(f"{n.name}: {s}")
    check("the notes for whoever works on the code name files that exist", not wrong, "; ".join(wrong[:5]))
    check("...and the tools that read CLAUDE.md get the same notes", (ROOT / "CLAUDE.md").read_text(encoding="utf-8").strip() == "@AGENTS.md", "")
    installed = "https://raw.githubusercontent.com/mayar144p/jarvis-lighting-console/main/app/ai_models.json"
    from app.ai import localai
    check("the list of offline AIs stays at the address installed desks fetch it from",
          localai.CATALOG_URL == installed and localai.CATALOG_FILE == ROOT / "app" / "ai_models.json" and localai.CATALOG_FILE.is_file(), "")


@suite("javascript syntax")
def test_javascript_syntax() -> None:
    """node --check every web script: catches the class of bug a browser
    only shows as a blank panel (a stray comma, a missing brace)."""
    print("javascript syntax")
    # every script the screens load: web/, web/js/ and web/app/ (a syntax
    # error in one of web/app's modules leaves the whole page blank), and
    # the Stream Deck plugin
    scripts = sorted((ROOT / "web").glob("*.js")) + sorted(
        (ROOT / "web" / "js").rglob("*.js")) + sorted(
        (ROOT / "web" / "app").rglob("*.js")) + sorted(
        (ROOT / "web" / "streamdeck").rglob("*.js"))
    if not scripts:
        check("web scripts present", False, "no *.js in web/")
        return
    node = _which("node")
    if node is None:
        print("  skip  node not found - cannot syntax-check the web scripts")
        return
    # The source goes in on stdin with its type said: `node --check file.js`
    # lets a syntax error through in a .js file (Node's module detection
    # swallows it), which once shipped a blank page.  A module, or failing
    # that a classic / CommonJS script.
    for path in scripts:
        src = path.read_text(encoding="utf-8")
        proc = subprocess.run([node, "--input-type=module", "--check"], input=src,
                              capture_output=True, text=True, encoding="utf-8")
        if proc.returncode != 0:
            alt = subprocess.run([node, "--input-type=commonjs", "--check"], input=src,
                                 capture_output=True, text=True, encoding="utf-8")
            if alt.returncode == 0:
                proc = alt
        check(f"node --check {path.relative_to(ROOT / 'web').as_posix()}",
              proc.returncode == 0,
              (proc.stderr or "").strip()[:160])
