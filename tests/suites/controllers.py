"""Played from outside: MIDI, OSC, timecode, Stream Deck, controller layouts."""
from __future__ import annotations

import base64
import io
import json
import shutil
import socket
import subprocess
import tempfile
import time
import zipfile
from pathlib import Path
from tests import fakes
from app.lights import fixtures
from tests.common import ROOT, _free_port, _valueerror, _wait_until, check, suite


@suite("midi")
def test_midi(tmp: Path) -> None:
    from app.engine import core as eng_mod
    from app.connect import midi

    print("MIDI input (parse, mapping, devices, engine)")
    ev = midi.parse_short(0x90, 36, 100)
    check("note on", ev and ev["kind"] == "note" and ev["on"]
          and ev["number"] == 36 and ev["value"] == 100
          and ev["channel"] == 1, str(ev))
    check("channel from status nibble",
          midi.parse_short(0x91, 40, 90)["channel"] == 2)
    check("note on velocity 0 = release",
          midi.parse_short(0x90, 40, 0)["on"] is False)
    check("note off", midi.parse_short(0x80, 40, 0)["on"] is False)
    ev = midi.parse_short(0xB0, 1, 64)
    check("control change", ev and ev["kind"] == "cc" and ev["number"] == 1
          and ev["value"] == 64, str(ev))
    check("pitch bend ignored", midi.parse_short(0xE0, 0, 64) is None)
    check("program change ignored", midi.parse_short(0xC0, 5, 0) is None)

    mapper = midi.MidiMapper()
    check("note 36 -> GO PB1",
          mapper.resolve(midi.parse_short(0x90, 36, 100))
          == [("cue_go", {"playback": 1})])
    check("note release ignored for non-momentary maps",
          mapper.resolve(midi.parse_short(0x80, 36, 0)) == [])
    check("note 49 blackout fires on press AND release",
          mapper.resolve(midi.parse_short(0x90, 49, 100))
          == [("blackout", {"state": 1})]
          and mapper.resolve(midi.parse_short(0x80, 49, 0))
          == [("blackout", {"state": 0})])
    check("CC value -> percent parameter",
          mapper.resolve(midi.parse_short(0xB0, 1, 127))
          == [("master", {"level": 100})]
          and mapper.resolve(midi.parse_short(0xB0, 1, 64))
          == [("master", {"level": 50})])
    check("unknown note / cc unmapped",
          mapper.resolve(midi.parse_short(0x90, 70, 100)) == []
          and mapper.resolve(midi.parse_short(0xB0, 9, 10)) == [])

    custom = midi.MidiMapper({"notes": {
        "60": {"steps": [{"action": "select_all"},
                         {"action": "set_attribute",
                          "params": {"attribute": "pan", "value": "$value"}}]},
        "61:2": {"action": "master", "params": {"level": "$pct"}},
        "62": {"action": "no_such_action"},
        "63": "junk"},
        "cc": {"5": {"action": "master", "params": {"level": 10}},
               "6": {"action": "teleport"}}})
    steps = custom.resolve({"kind": "note", "channel": 1, "number": 60,
                            "value": 100, "on": True})
    check("steps chain runs in order",
          [s[0] for s in steps] == ["select_all", "set_attribute"], str(steps))
    check("$value substituted", steps[1][1]["value"] == 100, str(steps))
    check("per-channel key 61:2 fires on channel 2",
          custom.resolve({"kind": "note", "channel": 2, "number": 61,
                          "value": 64, "on": True})
          == [("master", {"level": 50})])
    check("per-channel key ignores other channels",
          custom.resolve({"kind": "note", "channel": 1, "number": 61,
                          "value": 64, "on": True}) == [])
    check("invalid entries skipped, valid ones kept",
          sorted(custom.skipped) == ["cc 6", "note 62", "note 63"]
          and custom.resolve(midi.parse_short(0xB0, 5, 20))
          == [("master", {"level": 10})], str(custom.skipped))
    check("non-object map rejected",
          _valueerror(lambda: midi.MidiMapper([])))
    check("notes must be an object",
          _valueerror(lambda: midi.MidiMapper({"notes": [], "cc": {}})))
    good = tmp / "midi_ok.json"
    good.write_text(json.dumps({"notes": {"70": {"action": "locate"}},
                                "cc": {}}), encoding="utf-8")
    check("map file loads", len(midi.MidiMapper.load(good).notes) == 1)
    check("missing file falls back to default map",
          len(midi.MidiMapper.load(tmp / "nope.json").notes) == 12)
    badf = tmp / "midi_bad.json"
    badf.write_text("{not json", encoding="utf-8")
    check("broken map file raises ValueError",
          _valueerror(lambda: midi.MidiMapper.load(badf)))

    # device selection: pure logic, no hardware opened
    devices = [{"index": 0, "name": "LoopMIDI Port"},
               {"index": 1, "name": "MidiKeys"}]
    pick = midi.MidiManager(None, devices=devices)
    check("pick first by default", pick._pick(devices)["index"] == 0)
    pick.device = "midikeys"
    check("pick by substring", pick._pick(devices)["index"] == 1)
    pick.device = "LoopMIDI Port"
    check("pick by exact name", pick._pick(devices)["index"] == 0)
    pick.device = "1"
    check("pick by index", pick._pick(devices)["index"] == 1)
    pick.device = "missing"
    check("no match -> None", pick._pick(devices) is None)

    # engine integration through the fake source (no hardware in tests)
    db = tmp / "midi.db"
    fixtures.seed_generics(db)
    e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "midi_shows")
    e.act("add_heads", query="LED PAR 4ch", qty=2)   # something to program
    fake = fakes.FakeMidiSource()
    runner = midi.MidiManager(e, mapper=midi.MidiMapper(), source=fake,
                               devices=[])
    try:
        check("manager starts with injected source", runner.start())
        fake.push(0xB0, 1, 64)
        check("CC1 drove the engine master",
              _wait_until(lambda: e.master == 50), str(e.master))
        e.act("select_all")
        e.act("set_attribute", attribute="dimmer", value=10)
        e.act("record_cue", playback=1, name="one", hold=0.0)
        e.act("select_all")
        e.act("set_attribute", attribute="dimmer", value=20)
        res = e.act("record_cue", playback=1, name="two", hold=0.0)
        check("two cues recorded", res["ok"] and
              len(e.playbacks[0]["stack"]) == 2, str(res.get("error")))
        fake.push(0x90, 36, 100)
        check("note 36 GOed playback 1",
              _wait_until(lambda: e.playbacks[0]["active"]),
              str(e.playbacks[0]["active"]))
        check("event counters observed",
              runner.status["events"] >= 2 and runner.status["mapped"] >= 2,
              str(runner.status))
        fake.push_close()
        check("disconnect handled gracefully",
              _wait_until(lambda: runner.status["open"] is False)
              and "disconnected" in str(runner.status["error"]),
              str(runner.status))
    finally:
        runner.stop()
    check("reader thread joined",
          runner._thread is None or not runner._thread.is_alive())

    no_dev = midi.MidiManager(e, devices=[])
    check("no device -> graceful start", no_dev.start() is False)
    check("no device status explains",
          "no MIDI input devices" in str(no_dev.status["error"])
          and no_dev.status["open"] is False, str(no_dev.status))
    no_dev.stop()                          # never raises, no thread exists
    check("no device leaves no thread", no_dev._thread is None)

    class _Cfg:
        MIDI_ENABLED = False
        MIDI_DEVICE = ""
        MIDI_MAP = ""
        DATA = tmp

    check("boot path with MIDI disabled",
          midi.start_from_config(e, _Cfg()).get("enabled") is False
          and midi.status()["enabled"] is False)
    midi.stop()
    e.shutdown()


@suite("MIDI monitor: every message and what it did")
def test_midi_monitor() -> None:
    """Every MIDI message is remembered with what it did, for the monitor;
    the browser's MIDI shows every message too, not only notes."""
    print("MIDI monitor")
    from app.engine import core as eng
    from app.connect import midi

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            m = midi.MidiManager(e, devices=[])
            e.act("quick_set", page=1, slot=1, button={"kind": "flash", "label": "Hit", "midi": 36})
            m.handle({"kind": "note", "channel": 1, "number": 36, "value": 100, "on": True})
            m.handle({"kind": "cc", "channel": 2, "number": 99, "value": 64})
            rec = list(m.recent)
            check("each message is kept with what it did", len(rec) == 2 and rec[0]["number"] == 36
                  and rec[0]["did"] and rec[1]["kind"] == "cc" and rec[1]["did"] == "", str(rec))
            midi.MANAGER = m
            try:
                check("the status carries them", [r["number"] for r in midi.status()["recent"]] == [36, 99], "")
            finally:
                midi.MANAGER = None
        finally:
            e.shutdown()
    wj = (ROOT / "web" / "app" / "connect" / "webmidi.js").read_text(encoding="utf-8")
    check("browser MIDI hands every message to the monitor", "onAnyMidi" in wj, "")


@suite("OSC in: TouchOSC / Companion play the show")
def test_osc() -> None:
    """OSC in: TouchOSC / Companion play the show - GO, masters, buttons,
    macros, command lines, tempo - and every message is answered."""
    print("OSC")
    from app.engine import core as eng
    from app.connect import osc

    m = osc.build("/haze/cue", 1, 3)
    check("a message round-trips", osc.parse(m) == [("/haze/cue", [1, 3])], str(osc.parse(m)))
    b = fakes.bundle(osc.build("/haze/master", 0.5), osc.build("/haze/cmd", "1-4 red"))
    check("a bundle holds several", [a for a, _ in osc.parse(b)] == ["/haze/master", "/haze/cmd"], "")
    check("junk is nothing", osc.parse(b"hello") == [] and osc.parse(b"") == [], "")

    port = _free_port()
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=4)
            e.act("select_all")
            e.act("set_intensity", level=100)
            e.act("record_cue", playback=1, name="A")
            e.act("clear_programmer")
            r = e.act("osc", state=True, port=port)
            check("OSC listens", r.get("ok") and e.osc_public()["on"], str(r))
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.settimeout(2)
            s.sendto(osc.build("/haze/master", 0.5), ("127.0.0.1", port))
            reply = osc.parse(s.recvfrom(1024)[0])
            check("master 0.5 -> 50%, and it answers", e.master == 50 and reply[0][0] == "/haze/ok", str(reply))
            s.sendto(osc.build("/haze/go", 1), ("127.0.0.1", port))
            s.recvfrom(1024)
            check("GO", e.playbacks[0]["active"] and e.playbacks[0]["index"] == 0, "")
            s.sendto(osc.build("/haze/cmd", "1-2 red"), ("127.0.0.1", port))
            s.recvfrom(1024)
            check("a command line", e.programmer.get(1, {}).get("red") == 255, str(e.programmer))
            s.sendto(osc.build("/haze/patch_clear"), ("127.0.0.1", port))
            reply = osc.parse(s.recvfrom(1024)[0])
            check("anything else is refused, with a reason", reply[0][0] == "/haze/error" and len(e.patch) == 4, str(reply))
            s.close()
            e.act("osc", state=False)
            check("OSC off", not e.osc_public()["on"], "")
        finally:
            e.shutdown()


@suite("MIDI timecode: the timeline follows it")
def test_timecode() -> None:
    """MIDI timecode: the timeline jumps to it, plays along, re-seeks when
    it drifts and pauses when the timecode stops."""
    print("MIDI timecode")
    from app.engine import core as eng
    from app.effects import tempo

    tc = tempo.Timecode()
    got = [tc.quarter_frame(b, 0.0) for b in fakes.build_mtc(3723.4)]
    check("eight quarter frames make one time (+2 frames)", got[:7] == [None] * 7 and abs(got[7] - 3723.48) < 0.01, str(got))
    check("the time reads h:mm:ss:ff", tc.text().startswith("01:02:03"), tc.text())
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            e.act("timeline_set", length=120)
            for b in fakes.build_mtc(10.0):
                e.tempo_mtc(b)
            check("not following: the timeline stays", not e.tl["playing"], "")
            r = e.act("timecode", state=True, offset=5)
            check("follow timecode", r.get("ok") and e.timecode_public()["follow"], str(r))
            for b in fakes.build_mtc(10.0):
                e.tempo_mtc(b)
            check("it plays from the timecode less the offset", e.tl["playing"] and abs(e._tl_now() - 5.08) < 0.1, str(e._tl_now()))
            for b in fakes.build_mtc(40.0):
                e.tempo_mtc(b)
            check("a jump re-seeks", abs(e._tl_now() - 35.08) < 0.1, str(e._tl_now()))
            check("the transport shows it", e.timecode_public()["running"] and "timecode" in e._tl_transport(), "")
            deadline = time.monotonic() + 2
            while e.tl["playing"] and time.monotonic() < deadline:
                time.sleep(0.05)
            check("the timecode stops: the timeline pauses", not e.tl["playing"], "")
            for b in fakes.build_mtc(2.0):
                e.tempo_mtc(b)
            check("before the offset: nothing plays", not e.tl["playing"], str(e._tl_now()))
            e.act("timecode", state=False)
            check("timecode off", not e.timecode_public()["follow"], "")
        finally:
            e.shutdown()


def _ws_frame(text: str) -> bytes:
    """A server -> client WebSocket text frame (servers don't mask)."""
    data = text.encode("utf-8")
    n = len(data)
    head = bytes([0x81, n]) if n < 126 else bytes([0x81, 126]) + n.to_bytes(2, "big") if n < 65536 \
        else bytes([0x81, 127]) + n.to_bytes(8, "big")
    return head + data


def _ws_read(conn) -> dict | None:
    """One client -> server frame (masked), as JSON; None when closed."""
    def exact(k):
        buf = b""
        while len(buf) < k:
            got = conn.recv(k - len(buf))
            if not got:
                return None
            buf += got
        return buf
    head = exact(2)
    if head is None:
        return None
    n = head[1] & 0x7F
    if n == 126:
        n = int.from_bytes(exact(2), "big")
    elif n == 127:
        n = int.from_bytes(exact(8), "big")
    mask = exact(4) if head[1] & 0x80 else b"\0\0\0\0"
    data = bytes(b ^ mask[i % 4] for i, b in enumerate(exact(n) or b""))
    return json.loads(data) if head[0] & 0x0F == 1 else {}


@suite("Stream Deck plugin")
def test_streamdeck_plugin() -> None:
    """The Stream Deck plugin: the download is a whole plugin, and under
    Node it turns key presses and dial turns into OSC the desk acts on."""
    print("Stream Deck plugin")
    import hashlib
    from app.engine import core as eng
    from app.connect import streamdeck

    z = zipfile.ZipFile(io.BytesIO(streamdeck.plugin_zip()))
    names = set(z.namelist())
    root = "com.haze.desk.sdPlugin/"
    man = json.loads(z.read(root + "manifest.json"))
    check("the download is the plugin folder, manifest at its root", streamdeck.FILE_NAME.endswith(".streamDeckPlugin")
          and all(n.startswith(root) for n in names), sorted(names)[:3])
    want = {man["CodePath"], man["Icon"] + ".png", man["CategoryIcon"] + ".png"}
    for a in man["Actions"]:
        want |= {a["Icon"] + ".png", a["Icon"] + "@2x.png", a["PropertyInspectorPath"]}
        want |= {s["Image"] + ".png" for s in a["States"]} | {s["Image"] + "@2x.png" for s in a["States"]}
    missing = sorted(w for w in want if root + w not in names)
    check("every file the manifest names is in it (pictures at 1x and 2x, settings pages)", not missing, missing)
    check("every action is one of ours", all(a["UUID"].startswith("com.haze.desk.") for a in man["Actions"]), "")
    bo = next(a for a in man["Actions"] if a["UUID"].endswith(".blackout"))
    check("blackout has two states, and the plugin flips them (not the app)",
          len(bo["States"]) == 2 and bo.get("DisableAutomaticStates") is True, bo)
    check("a page links its script", b'src="pi.js"' in z.read(root + "pi/button.html"), "")

    node = shutil.which("node")
    if not node:
        print("   (no Node.js here: the plugin itself is not run)")
        return
    plugin = Path(streamdeck.FOLDER) / "bin" / "plugin.js"
    from app.connect import osc
    probe = (f"const p=require({json.dumps(str(plugin))});"
             "const m=(a,e,s,st)=>p.messagesFor(a,e,s,st).map(b=>b.toString('hex'));"
             "console.log(JSON.stringify({go:m('com.haze.desk.go','keyDown',{playback:'2'}),"
             "goSel:m('com.haze.desk.go','keyDown',{}),up:m('com.haze.desk.go','keyUp',{}),"
             "btn:m('com.haze.desk.button','keyDown',{page:'2',slot:'5'}),"
             "rel:m('com.haze.desk.button','keyUp',{slot:'5'}),"
             "bad:m('com.haze.desk.button','keyDown',{button:'../x'}),"
             "mac:m('com.haze.desk.macro','keyDown',{macro:'Walk-in'}),"
             "one:m('com.haze.desk.master','dial',{},{level:1}),"
             "fad:m('com.haze.desk.fader','dial',{playback:'3'},{level:50})}))")
    out = json.loads(subprocess.run([node, "-e", probe], capture_output=True, text=True, timeout=30).stdout)
    dec = {k: [osc.parse(bytes.fromhex(x))[0] for x in v] for k, v in out.items()}
    check("GO on playback 2 is /haze/go 2, as the desk reads it", dec["go"] == [("/haze/go", [2])], dec["go"])
    check("GO with no playback: the selected one; a key's release sends nothing",
          dec["goSel"] == [("/haze/go", [])] and dec["up"] == [], dec)
    check("a desk button by page and number: down 1, up 0",
          dec["btn"] == [("/haze/button/q2-5", [1])] and dec["rel"] == [("/haze/button/q1-5", [0])], dec)
    check("a made-up button id sends nothing", dec["bad"] == [], dec["bad"])
    check("a button by its name", dec["mac"] == [("/haze/macro", ["Walk-in"])], dec["mac"])
    lv = dec["one"][0][1][0]
    check("a dial at 1% sends 0.01 (never '1', which the desk reads as full)", abs(lv - 0.01) < 1e-6, dec["one"])
    check("a fader dial sends its playback's level", dec["fad"][0][0] == "/haze/playback/3/level"
          and abs(dec["fad"][0][1][0] - 0.5) < 1e-6, dec["fad"])

    # The whole way: a fake Stream Deck app starts the plugin, presses keys
    # and turns dials; the desk's OSC in does what they say.
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        srv = socket.socket()
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        srv.settimeout(15)
        proc = None
        conn = None
        try:
            oport = _free_port()
            check("OSC in on", e.act("osc", state=True, port=oport).get("ok"), "")
            proc = subprocess.Popen([node, str(plugin), "-port", str(srv.getsockname()[1]),
                                     "-pluginUUID", "U1", "-registerEvent", "registerPlugin", "-info", "{}"],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            conn, _ = srv.accept()
            conn.settimeout(10)
            req = b""
            while b"\r\n\r\n" not in req:
                req += conn.recv(4096)
            key = next(ln.split(b":", 1)[1].strip() for ln in req.split(b"\r\n")
                       if ln.lower().startswith(b"sec-websocket-key"))
            accept = base64.b64encode(hashlib.sha1(key + b"258EAFA5-E914-47DA-95CA-C5AB0DC11B85").digest())
            conn.sendall(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                         b"Sec-WebSocket-Accept: " + accept + b"\r\n\r\n")
            first = [_ws_read(conn), _ws_read(conn)]
            check("it registers with the Stream Deck app, then asks for its settings",
                  first[0] == {"event": "registerPlugin", "uuid": "U1"}
                  and first[1].get("event") == "getGlobalSettings", first)
            send = lambda obj: conn.sendall(_ws_frame(json.dumps(obj)))
            send({"event": "didReceiveGlobalSettings", "payload": {"settings": {"host": "127.0.0.1", "port": oport}}})

            def wait(cond, s=5.0):
                end = time.monotonic() + s
                while time.monotonic() < end and not cond():
                    time.sleep(0.02)
                return cond()

            send({"event": "willAppear", "action": "com.haze.desk.blackout", "context": "K1",
                  "payload": {"settings": {}, "state": 0}})
            send({"event": "keyDown", "action": "com.haze.desk.blackout", "context": "K1", "payload": {"settings": {}}})
            check("the Blackout key blacks the desk out", wait(lambda: e.blackout is True), e.blackout)
            st = _ws_read(conn)
            check("... and lights its key (state 1)", st == {"event": "setState", "context": "K1", "payload": {"state": 1}}, st)
            send({"event": "keyDown", "action": "com.haze.desk.blackout", "context": "K1", "payload": {"settings": {}}})
            check("a second press brings the lights back", wait(lambda: e.blackout is False), e.blackout)
            _ws_read(conn)
            send({"event": "willAppear", "action": "com.haze.desk.master", "context": "D1",
                  "payload": {"settings": {}, "controller": "Encoder"}})
            fb = _ws_read(conn)
            check("the master dial shows its name and level", fb.get("event") == "setFeedback"
                  and fb["payload"]["value"] == "100%", fb)
            send({"event": "dialRotate", "action": "com.haze.desk.master", "context": "D1",
                  "payload": {"settings": {}, "ticks": -10}})
            check("ten clicks left: the grand master at 70%", wait(lambda: e.master == 70), e.master)
            fb = _ws_read(conn)
            check("... and the dial says so", fb["payload"]["value"] == "70%", fb)
            send({"event": "dialRotate", "action": "com.haze.desk.master", "context": "D1",
                  "payload": {"settings": {}, "ticks": -23}})
            check("a dial at 1% puts the master at 1%, not full", wait(lambda: e.master == 1), e.master)
            _ws_read(conn)
            send({"event": "dialDown", "action": "com.haze.desk.master", "context": "D1", "payload": {"settings": {}}})
            check("pressing the dial: out", wait(lambda: e.master == 0), e.master)
            _ws_read(conn)
            send({"event": "dialDown", "action": "com.haze.desk.master", "context": "D1", "payload": {"settings": {}}})
            check("pressing again: full", wait(lambda: e.master == 100), e.master)
            conn.close()
            conn = None
            try:
                proc.wait(timeout=5)
                gone = True
            except subprocess.TimeoutExpired:
                gone = False
            check("it stops when the Stream Deck app goes away", gone, "")
        finally:
            if conn:
                conn.close()
            if proc and proc.poll() is None:
                proc.kill()
                proc.wait()
            if proc and proc.stderr:
                proc.stderr.close()
            srv.close()
            e.act("osc", state=False)
            e.shutdown()


@suite("Controllers: APC mini, Launchpad, Mackie Control")
def test_controller_layouts() -> None:
    """Ready layouts for hardware controllers (A10 item 1): each one's
    pads, faders and buttons decoded, and the exact bytes that light a pad
    in a button's colour, blink a button and move a motor fader."""
    print("Controllers: APC mini / mk2, Launchpad Mini MK3 / X, Mackie Control")
    node = shutil.which("node")
    if not node:
        check("(node not installed: controller layouts not checked)", True, "")
        return
    js = """
const P = await import(process.argv[1]);
const { PROFILES: L, profileFor, hexRgb } = P;
const out = {};
out.names = ["APC MINI", "APC mini mk2", "Launchpad Mini MK3 LPMiniMK3 MIDI", "LPX MIDI", "Launchpad X", "X-Touch", "X-TOUCH COMPACT", "X-Touch Mini", "nanoKONTROL2"].map(profileFor);
const a = L.apcmini, a2 = L.apcmini2, lp = L.launchpadmini3, lx = L.launchpadx, m = L.mackie;
out.apc = [a.decode([0x90, 56, 127]), a.decode([0x80, 7, 0]), a.decode([0xb0, 48, 127]), a.decode([0xb0, 56, 0]),
           a.decode([0x90, 64, 127]), a.decode([0x90, 89, 127]), a.decode([0x90, 99, 127])];
out.apcLed = [a.padLed(0, [255, 0, 0], false), a.padLed(0, [255, 0, 0], true), a.padLed(63, null, false), a.buttonLed("page", 2, true)];
out.apc2 = [a2.decode([0x90, 0, 100]), a2.decode([0x90, 100, 127]), a2.decode([0x90, 115, 127])];
out.apc2Led = [a2.padLed(0, [0, 0, 255], false), a2.padLed(0, [0, 0, 255], true)];
out.lp = [lp.decode([0x90, 81, 100]), lp.decode([0x90, 18, 0]), lp.decode([0xb0, 91, 127]), lp.decode([0xb0, 89, 127]), lp.decode([0xb0, 19, 127]), lp.decode([0x90, 9, 1])];
out.lpHello = [lp.hello(), lp.bye(), lx.hello()];
out.lpLed = [lp.padLed(0, [255, 0, 0], true), lp.padLed(63, [255, 0, 0], false)];
out.mk = [m.decode([0xe0, 0x7f, 0x7f]), m.decode([0xe8, 0, 0]), m.decode([0x90, 24, 127]), m.decode([0x90, 17, 127]), m.decode([0x90, 3, 127]), m.decode([0x90, 9, 127]), m.decode([0x90, 104, 127])];
out.mkOut = [m.faderOut(0, 1), m.faderOut(8, 0), m.faderOut(2, 0.5), m.buttonLed("go", 1, true), m.padLed(3, [1, 2, 3], true)];
out.hex = [hexRgb("#ff8800"), hexRgb("nope")];
const q = L.apc40, q2 = L.apc40mk2;
out.apc40names = ["Akai APC40", "APC40", "APC40 mkII", "APC40 MK2 MIDI"].map(profileFor);
out.apc40 = [q.hello(), q.bye(), q.decode([0x90, 53, 127]), q.decode([0x97, 57, 0]), q.decode([0xb3, 7, 127]), q.decode([0xb0, 14, 0]),
             q.decode([0x92, 51, 127]), q.decode([0x95, 52, 127]), q.decode([0x90, 84, 127]), q.decode([0x90, 99, 127])];
out.apc40Led = [q.padLed(0, [255, 0, 0], false), q.padLed(9, [255, 0, 0], true), q.padLed(39, null, false), q.buttonLed("go", 2, true), q.buttonLed("page", 4, true), q.buttonLed("page", 5, true)];
out.apc40mk2 = [q2.hello(), q2.decode([0x90, 32, 127]), q2.decode([0x90, 7, 0]), q2.decode([0x91, 0, 127])];
out.apc40mk2Led = [q2.padLed(0, [0, 0, 255], false), q2.padLed(0, [0, 0, 255], true), q2.padLed(39, null, false)];
console.log(JSON.stringify(out));
"""
    url = (ROOT / "web" / "app" / "connect" / "ctrlprofiles.js").as_uri()
    r = subprocess.run([node, "--input-type=module", "-e", js, url], capture_output=True, text=True, timeout=30)
    got = json.loads(r.stdout or "{}") if r.returncode == 0 else {}
    check("the layout file loads in node", r.returncode == 0, r.stderr[-300:])
    if not got:
        return
    check("recognised by the port's name (and nothing else is)", got["names"] == ["apcmini", "apcmini2", "launchpadmini3", "launchpadx",
                                                                               "launchpadx", "mackie", "mackie", None, None], str(got["names"]))
    check("APC mini: the top-left pad is note 56, the faders are playbacks, 56 the master, the round buttons GO and the pages",
          got["apc"] == [{"pad": 0, "down": True}, {"pad": 63, "down": False}, {"fader": 0, "value": 1}, {"master": 0},
                         {"go": 0, "down": True}, {"page": 7, "down": True}, None], str(got["apc"]))
    check("APC mini pads: red, blinking red when on, off when empty; a page button lit",
          got["apcLed"] == [[[0x90, 56, 3]], [[0x90, 56, 4]], [[0x90, 7, 0]], [[0x90, 84, 1]]], str(got["apcLed"]))
    check("APC mini mk2: buttons under the pads 100-107, the side 112-119",
          got["apc2"] == [{"pad": 56, "down": True}, {"go": 0, "down": True}, {"page": 3, "down": True}], str(got["apc2"]))
    check("APC mini mk2: a blue button at 25 % when off, 100 % when on",
          got["apc2Led"] == [[[0x91, 56, 45]], [[0x96, 56, 45]]], str(got["apc2Led"]))
    check("Launchpad: pad 81 is top-left, 18 bottom-right; the top row GO, the right side pages",
          got["lp"] == [{"pad": 0, "down": True}, {"pad": 63, "down": False}, {"go": 0, "down": True},
                        {"page": 0, "down": True}, {"page": 7, "down": True}, None], str(got["lp"]))
    check("Launchpad: programmer mode on and off by SysEx (Mini MK3 is device 13, X is 12)",
          got["lpHello"] == [[[240, 0, 32, 41, 2, 13, 14, 1, 247]], [[240, 0, 32, 41, 2, 13, 14, 0, 247]], [[240, 0, 32, 41, 2, 12, 14, 1, 247]]],
          str(got["lpHello"]))
    check("Launchpad: a pad in the button's own colour - full when on, dim when off",
          got["lpLed"] == [[[240, 0, 32, 41, 2, 13, 3, 3, 81, 127, 0, 0, 247]], [[240, 0, 32, 41, 2, 13, 3, 3, 18, 18, 0, 0, 247]]],
          str(got["lpLed"]))
    check("Mackie: fader 1 top, the master fader, SELECT = GO, MUTE = release, REC = buttons, SOLO = pages, touch",
          got["mk"] == [{"fader": 0, "value": 1}, {"master": 0}, {"go": 0, "down": True}, {"release": 1, "down": True},
                        {"pad": 3, "down": True}, {"page": 1, "down": True}, {"touch": 0, "down": True}], str(got["mk"]))
    check("Mackie: the motor faders move to the playback (14-bit), the LEDs light",
          got["mkOut"] == [[[0xe0, 127, 127]], [[0xe8, 0, 0]], [[0xe2, 0, 64]], [[0x90, 25, 127]], [[0x90, 3, 127]]], str(got["mkOut"]))
    check("tile colours to RGB", got["hex"] == [[255, 136, 0], None])
    check("APC40 and APC40 mkII recognised by name", got["apc40names"] == ["apc40", "apc40", "apc40mk2", "apc40mk2"], str(got["apc40names"]))
    check("APC40: Ableton mode by SysEx (and back); the grid's top-left is note 53 on channel 1; faders CC 7 per channel, "
          "master CC 14; TRACK SELECT = GO, CLIP STOP = release, SCENE LAUNCH = pages",
          got["apc40"] == [[[0xf0, 0x47, 0x7f, 0x73, 0x60, 0, 4, 0x41, 8, 2, 1, 0xf7]], [[0xf0, 0x47, 0x7f, 0x73, 0x60, 0, 4, 0x40, 8, 2, 1, 0xf7]],
                           {"pad": 0, "down": True}, {"pad": 39, "down": False}, {"fader": 3, "value": 1}, {"master": 0},
                           {"go": 2, "down": True}, {"release": 5, "down": True}, {"page": 2, "down": True}, None], str(got["apc40"]))
    check("APC40 pads: red, blinking when on, off when empty; GO and page LEDs",
          got["apc40Led"] == [[[0x90, 53, 3]], [[0x91, 54, 4]], [[0x97, 57, 0]], [[0x92, 51, 1]], [[0x90, 86, 1]], []], str(got["apc40Led"]))
    check("APC40 mkII: its own SysEx; the grid from the bottom-left (note 32 = top-left)",
          got["apc40mk2"] == [[[0xf0, 0x47, 0x7f, 0x29, 0x60, 0, 4, 0x41, 9, 7, 1, 0xf7]], {"pad": 0, "down": True},
                              {"pad": 39, "down": False}, None], str(got["apc40mk2"]))
    check("APC40 mkII pads: the palette colour, pulsing when on",
          got["apc40mk2Led"] == [[[0x90, 32, 45]], [[0x98, 32, 45]], [[0x90, 7, 0]]], str(got["apc40mk2Led"]))
