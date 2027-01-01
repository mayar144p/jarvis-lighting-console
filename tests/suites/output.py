"""DMX out and in: Art-Net, sACN, USB, RDM, Hue, the network, a backup desk."""
from __future__ import annotations

import json
import os
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from app import config
from app.lights import fixtures
from tests.common import ROOT, _free_port, _free_udp_port, _valueerror, _wait_until, check, dialogs_js, suite


@suite("artnet packets")
def test_artnet() -> None:
    print("Art-Net packets")
    from app.connect import artnet

    pkt = artnet.build_artdmx(1, bytes(512), 1)
    check("packet size = 530", len(pkt) == 530, str(len(pkt)))
    check("header id Art-Net\\0", pkt[0:8] == b"Art-Net\0", repr(pkt[0:8]))
    check("opcode 0x5000 little-endian", pkt[8] == 0x00 and pkt[9] == 0x50,
          str(pkt[8:10]))
    check("protocol version 14", pkt[10] == 0x00 and pkt[11] == 0x0E,
          str(pkt[10:12]))
    check("length 512 big-endian", pkt[16] == 0x02 and pkt[17] == 0x00,
          str(pkt[16:18]))
    check("sequence byte", pkt[12] == 1, str(pkt[12]))
    check("physical byte = 0", pkt[13] == 0, str(pkt[13]))
    check("u1 -> SubUni 0, Net 0", pkt[14] == 0 and pkt[15] == 0,
          f"{pkt[14]},{pkt[15]}")

    p17 = artnet.build_artdmx(17, bytes(512), 1)
    check("u17 -> SubUni 16", p17[14] == 16, str(p17[14]))
    p256 = artnet.build_artdmx(256, bytes(512), 1)
    check("u256 -> SubUni 255, Net 0", p256[14] == 255 and p256[15] == 0,
          f"{p256[14]},{p256[15]}")
    p257 = artnet.build_artdmx(257, bytes(512), 1)
    check("u257 -> SubUni 0, Net 1", p257[14] == 0 and p257[15] == 1,
          f"{p257[14]},{p257[15]}")
    pnet = artnet.build_artdmx(1, bytes(512), 1, net=2)
    check("DMX_NET=2 shifts Net byte", pnet[15] == 2, str(pnet[15]))

    sender = artnet.ArtNetSender("127.0.0.1", 9, dry_run=True)
    seqs = [sender.next_sequence(1) for _ in range(300)]
    check("sequence cycles 1..255",
          seqs[:3] == [1, 2, 3] and seqs[254] == 255 and seqs[255] == 1,
          str(seqs[252:258]))
    check("sequence independent per universe", sender.next_sequence(2) == 1,
          str(sender.next_sequence(2)))

    data = bytes([1, 2, 3] + [0] * 509)
    dec = artnet.decode_artdmx(artnet.build_artdmx(5, data, 7))
    check("decode round trip",
          dec["data"] == data and dec["sequence"] == 7
          and dec["port_address"] == 4, str(dec["port_address"]))

    try:
        artnet.build_artdmx(1, bytes(513), 1)
        big = False
    except ValueError:
        big = True
    check("rejects > 512 slots", big)
    try:
        artnet.build_artdmx(0, bytes(512), 1)
        zero = False
    except ValueError:
        zero = True
    check("rejects universe < 1", zero)

    sent = sender.send(1, bytes(512))
    check("dry run puts nothing on the wire",
          sent is False and sender.frames_sent == 0
          and sender.simulated_frames == 1,
          str(sender.stats()))


@suite("artnet discovery")
def test_artnet_discovery() -> None:
    import socket as _socket
    import struct as _struct
    import threading as _threading
    import time as _time

    from app.connect import artnet

    print("Art-Net discovery (ArtPoll / ArtPollReply / sniff)")

    poll = artnet.build_artpoll()
    check("poll size = 14", len(poll) == 14, str(len(poll)))
    check("poll id Art-Net\\0", poll[0:8] == b"Art-Net\0", repr(poll[0:8]))
    check("poll opcode 0x2000 little-endian", poll[8] == 0x00 and poll[9] == 0x20,
          str(poll[8:10]))
    check("poll ProtVer 14 big-endian", poll[10] == 0x00 and poll[11] == 0x0E,
          str(poll[10:12]))
    check("poll TalkToMe default = reply when polled", poll[12] == 0,
          str(poll[12]))
    check("poll Priority default = 0", poll[13] == 0, str(poll[13]))
    check("poll TalkToMe parameter",
          artnet.build_artpoll(talk_to_me=0x02)[12] == 0x02)
    check("parse rejects ArtPoll as reply",
          artnet.parse_artpollreply(poll) is None)
    check("parse rejects junk", artnet.parse_artpollreply(b"nope" * 4) is None)

    # Synthesize an ArtPollReply: node "NODE-1", port 1 out @291, port 2 in.
    pkt = bytearray(213)
    pkt[0:8] = b"Art-Net\0"
    _struct.pack_into("<H", pkt, 8, artnet.ARTPOLLREPLY_OP)
    pkt[10:14] = bytes((127, 0, 0, 1))            # IP (no ProtVer here!)
    _struct.pack_into("<H", pkt, 14, 6454)        # Port, little-endian
    _struct.pack_into(">H", pkt, 16, 0x0100)      # VersInfo, big-endian
    pkt[18] = 1                                   # NetSwitch
    pkt[19] = 2                                   # SubSwitch
    _struct.pack_into(">H", pkt, 20, 0x1234)      # Oem
    pkt[26:44] = b"NODE-1\0".ljust(18, b"\0")     # ShortName
    pkt[44:108] = b"Test Node\0".ljust(64, b"\0")  # LongName
    _struct.pack_into(">H", pkt, 172, 2)          # NumPorts
    pkt[174], pkt[175] = 0x80, 0x40               # PortTypes: out, in
    pkt[190], pkt[191] = 0x03, 0x09               # SwOut / SwIn
    pkt[200] = 0                                  # Style
    pkt[201:207] = bytes.fromhex("aabbccddeeff")  # MAC

    reply = artnet.parse_artpollreply(bytes(pkt))
    check("reply parsed", reply is not None)
    check("reply ip + port",
          reply and reply["ip"] == "127.0.0.1" and reply["port"] == 6454,
          str(reply))
    check("reply name", reply and reply.get("name") == "NODE-1",
          str(reply and reply.get("name")))
    check("reply version + oem",
          reply and reply.get("version") == 0x0100
          and reply.get("oem") == 0x1234, str(reply))
    check("reply mac",
          reply and reply.get("mac") == "aa:bb:cc:dd:ee:ff",
          str(reply and reply.get("mac")))
    # (1<<8)|(2<<4)|3 = 291; the input port (SwIn, type 0x40) must not count
    check("output ports only: 256+32+3 = 291",
          reply and reply.get("output_ports") == [291],
          str(reply and reply.get("output_ports")))
    cut = artnet.parse_artpollreply(bytes(pkt[:60]))
    check("truncated reply parses what it can",
          cut is not None and cut.get("name") == "NODE-1"
          and cut.get("output_ports") == [], str(cut))

    # Port-Address -> 1-based universe (inverse of the sender mapping).
    check("pa 0 -> universe 1", artnet.universe_from_port_address(0) == 1)
    check("pa 4 -> universe 5", artnet.universe_from_port_address(4) == 5)
    check("pa 291 -> universe 292", artnet.universe_from_port_address(291) == 292)
    check("net 1 inverse: pa 256 -> universe 1",
          artnet.universe_from_port_address(256, 1) == 1)
    check("net 1 inverse: pa 521 -> universe 266",
          artnet.universe_from_port_address(521, 1) == 266)
    check("below configured net falls back raw",
          artnet.universe_from_port_address(3, 1) == 4)

    # Live sniff: a helper "node" unicasts ArtPollReply + ArtDmx at us.
    probe = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()

    def _fake_node() -> None:
        _time.sleep(0.3)                      # let scan() bind and poll
        node = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
        try:
            node.sendto(bytes(pkt), ("127.0.0.1", port))       # announce
            used = bytearray(16)
            used[11] = 200                    # channel 12 is the last lit
            node.sendto(artnet.build_artdmx(1, bytes(used), 1),
                        ("127.0.0.1", port))   # universe 1, depth 12
            deep = bytearray(32)
            deep[31] = 255                    # channel 32 lit
            node.sendto(artnet.build_artdmx(292, bytes(deep), 1),
                        ("127.0.0.1", port))   # pa 291 -> announced + seen
        finally:
            node.close()

    worker = _threading.Thread(target=_fake_node, daemon=True)
    worker.start()
    found = artnet.scan(timeout=1.0, port=port, net=0)
    worker.join(timeout=2)
    if found["error"]:
        # Losing the bind race must degrade gracefully, never raise.
        check("scan bind failure degrades gracefully",
              found["universes"] == [] and found["nodes"] == []
              and found["polls_sent"] == 0, str(found))
        return
    check("scan polled at least twice", found["polls_sent"] >= 2,
          str(found["polls_sent"]))
    check("scan saw the node",
          found["replies"] >= 1 and found["nodes"]
          and found["nodes"][0]["name"] == "NODE-1"
          and found["nodes"][0]["output_ports"] == [291], str(found["nodes"]))
    rows = found["universes"]
    check("rows sorted by port address",
          [r["port_address"] for r in rows]
          == sorted(r["port_address"] for r in rows), str(rows))
    announced = [r for r in rows if r["port_address"] == 291]
    check("announced + sniffed universe: via both, u292, depth 32",
          announced and announced[0]["via"] == "both"
          and announced[0]["universe"] == 292
          and announced[0]["frames"] == 1
          and announced[0]["channels"] == 32
          and announced[0]["node"] == "NODE-1", str(announced))
    sniffed = [r for r in rows if r["port_address"] == 0]
    check("pure ArtDmx universe: via artdmx, u1, depth 12",
          sniffed and sniffed[0]["via"] == "artdmx"
          and sniffed[0]["universe"] == 1
          and sniffed[0]["channels"] == 12
          and sniffed[0]["node"] == "NODE-1", str(sniffed))


@suite("rig discovery")
def test_discovery() -> None:
    """Unicast discovery against a real Art-Net node on a real socket.

    The sweep is the one piece of this that has to work on a network
    where broadcast is filtered, so it is tested against a node that
    behaves like hardware: a real UDP socket on udp/6454 answering an
    ArtPoll with a real ArtPollReply and emitting real ArtDmx frames.

    Two bugs this caught, both of which would have made discovery report
    "nothing found" on a rig that was answering perfectly well:
      * the sweep polled from udp/6454, and on Windows SO_REUSEADDR lets
        that bind succeed alongside another socket already holding the
        port - the reply was then delivered to the *other* socket and the
        sweep heard nothing.  Nodes reply to the poll's SOURCE port, so
        an ephemeral port is both correct and collision-free.
      * scan()'s reply count only included the sweep's polls when the
        sweep had *succeeded*, so a genuine negative reported "3
        unicast address(es)" after polling 254.
    """
    print("rig discovery (unicast sweep + ArtDmx depth)")

    from app.connect import artnet

    # --- the reply we answer with must survive our own parser ------------
    reply = artnet.build_artpollreply("127.0.0.50", ports=(0, 1, 2))
    parsed = artnet.parse_artpollreply(reply)
    check("a built ArtPollReply parses back",
          parsed is not None and parsed["ip"] == "127.0.0.50"
          and parsed["output_ports"] == [0, 1, 2]
          and parsed["name"] == "Test Node", json.dumps(parsed))
    check("a truncated reply is still readable",
          artnet.parse_artpollreply(reply[:40]) is not None, "")
    check("a non-Art-Net packet is rejected",
          artnet.parse_artpollreply(b"hello world padding here") is None, "")

    # --- local subnet discovery -----------------------------------------
    subs = artnet.local_subnets()
    check("a local /24 is discovered without any dependency",
          all(s.count(".") == 3 and s.endswith(".") for s in subs), str(subs))

    # --- a real node on a real socket ------------------------------------
    port = _free_udp_port()
    stop = threading.Event()
    seen = {"polls": 0, "replies": 0, "frames": 0}

    def node() -> None:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            return
        s.settimeout(0.15)
        slots = bytearray(512)
        for i in range(40):                       # 40 channels in use
            slots[i] = 200
        addr = None
        while not stop.is_set():
            try:
                data, addr = s.recvfrom(2048)
            except (socket.timeout, TimeoutError):
                # keep emitting: that is how a live rig behaves, and it is
                # the only way channel depth can be observed.  Universe 1,
                # not 0 - the builder is 1-based and says so.
                if addr is None:
                    continue              # nobody has polled us yet
                try:
                    s.sendto(artnet.build_artdmx(1, bytes(slots),
                                                 sequence=seen["frames"] + 1),
                             addr)
                    seen["frames"] += 1
                except (OSError, ValueError):
                    pass
                continue
            except OSError:
                break
            if len(data) < 10 or data[0:8] != b"Art-Net\0":
                continue
            op = int.from_bytes(data[8:10], "little")
            if op == artnet.ARTPOLL_OP:
                seen["polls"] += 1
                try:
                    s.sendto(artnet.build_artpollreply("127.0.0.1", port=port,
                                                       ports=(0,)), addr)
                    seen["replies"] += 1
                except OSError:
                    pass

    thread = threading.Thread(target=node, daemon=True)
    thread.start()
    try:
        # the node must be up before we poll
        deadline = time.monotonic() + 2.0
        while seen["polls"] == 0 and time.monotonic() < deadline:
            try:
                probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                probe.settimeout(0.3)
                probe.sendto(artnet.build_artpoll(), ("127.0.0.1", port))
                probe.recvfrom(2048)
                probe.close()
            except OSError:
                time.sleep(0.05)

        found = artnet.sweep(subnets=["127.0.0."], timeout=1.6, port=port)
        check("the sweep finds a node that answers unicast",
              len(found["nodes"]) == 1
              and found["nodes"][0]["ip"] == "127.0.0.1",
              json.dumps(found["nodes"]))
        check("the sweep reports the node's output port as a universe",
              [u["universe"] for u in found["universes"]] == [1],
              json.dumps(found["universes"]))
        check("the sweep counts every address it polled",
              found["swept"] == 254 and found["polls_sent"] == 254,
              json.dumps({k: found[k] for k in ("swept", "polls_sent")}))
        check("the sweep observed the node's live DMX depth",
              any(u["channels"] == 40 for u in found["universes"]),
              json.dumps(found["universes"]))
        check("the sweep binds an ephemeral port, not 6454",
              found["bound_port"] not in (0, artnet.ART_NET_PORT)
              and found["bound_port"] > 0, str(found["bound_port"]))

        # --- scan() falls through to the sweep and merges the results ----
        got = artnet.scan(timeout=0.6, port=port, sweep_timeout=1.2)
        check("scan finds the node too",
              len(got["nodes"]) == 1, json.dumps(got.get("nodes")))
        # scan only sweeps when the broadcast pass finds nothing, so a
        # positive result is legitimately just the 2-3 broadcast polls
        check("scan skips the sweep once it has found the node",
              "unicast sweep" not in got["tried"]
              and got["polls_sent"] <= 4,
              json.dumps({k: got[k] for k in ("polls_sent", "tried")}))
        check("scan says a negative was a real negative",
              "no Art-Net node answered" in got["message"]
              or f"{len(got['nodes'])} node(s)" in got["message"],
              got["message"])
    finally:
        stop.set()
        thread.join(timeout=2.0)

    # --- a genuinely empty network must SAY what it tried ----------------
    empty = artnet.scan(timeout=0.4, port=_free_udp_port(), sweep_timeout=0.4)
    check("an empty network reports no nodes",
          empty["nodes"] == [] and empty["universes"] == [], json.dumps(empty)[:160])
    # every address of the /24 is either polled or reported as skipped (a
    # busy computer - a shared CI machine - can't send them all in time)
    check("an empty network reports how hard it looked",
          empty["polls_sent"] + empty.get("skipped", 0) >= 254 and "unicast" in " ".join(empty["tried"])
          and (not empty.get("skipped") or "not polled" in empty["message"]),
          json.dumps({k: empty.get(k) for k in ("polls_sent", "skipped", "tried")}))
    check("an empty network message names the subnets swept",
          "broadcast" in empty["message"] and "unicast" in empty["message"],
          empty["message"])


class _LoopNode:
    """Loopback Art-Net node for scan tests.

    It answers ArtPoll with a byte-identical ArtPollReply, and emits one
    ArtDmx frame per poll.  Replies travel by BROADCAST because Windows
    hands a unicast datagram to only ONE of the sockets sharing a UDP
    port; broadcast reaches every socket, so scan() sees them no matter
    how the OS orders its binds.  The packet bytes are exactly what a
    real node would send.
    """

    def __init__(self, port: int, name: str, long_name: str,
                 swout: list[int], net: int = 0, sub: int = 0,
                 dmx_data: bytes | None = None, universe: int = 1):
        self.port = port
        self.name = name
        self.long_name = long_name
        self.swout = swout
        self.net = net
        self.sub = sub
        self.dmx_data = dmx_data
        self.universe = universe
        self.replied = 0
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def _reply(self) -> bytes:
        pkt = bytearray(213)
        pkt[0:8] = b"Art-Net\0"
        struct.pack_into("<H", pkt, 8, 0x2100)         # ArtPollReply
        pkt[10:14] = bytes((127, 0, 0, 1))             # IP
        struct.pack_into("<H", pkt, 14, 6454)           # port (LE)
        struct.pack_into(">H", pkt, 16, 0x010E)         # version
        pkt[18] = self.net                              # NetSwitch
        pkt[19] = self.sub                              # SubSwitch
        struct.pack_into(">H", pkt, 20, 0x1234)         # OEM
        pkt[26:44] = self.name.encode()[:17].ljust(18, b"\0")
        pkt[44:108] = self.long_name.encode()[:63].ljust(64, b"\0")
        struct.pack_into(">H", pkt, 172, len(self.swout))
        for i, sw in enumerate(self.swout[:4]):
            pkt[174 + i] = 0x80                        # output-capable port
            pkt[190 + i] = sw & 0x0F                    # SwOut
        pkt[200] = 0                                   # style: node
        return bytes(pkt)

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="loop-node",
                                        daemon=True)
        self._thread.start()

    def _run(self) -> None:
        import socket as _socket

        from app.connect import artnet
        s = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
        s.setsockopt(_socket.SOL_SOCKET, _socket.SO_REUSEADDR, 1)
        try:
            s.setsockopt(_socket.SOL_SOCKET, _socket.SO_BROADCAST, 1)
        except OSError:
            pass
        s.bind(("", self.port))
        s.settimeout(0.1)
        reply = self._reply()
        artdmx = (artnet.build_artdmx(self.universe, self.dmx_data, 1)
                  if self.dmx_data is not None else None)
        while not self._stop.is_set():
            try:
                data, _addr = s.recvfrom(2048)
            except (TimeoutError, _socket.timeout):
                continue
            except OSError:
                break
            if len(data) < 10 or data[0:8] != b"Art-Net\0":
                continue
            if struct.unpack_from("<H", data, 8)[0] != artnet.ARTPOLL_OP:
                continue                                # replies/junk: ignore
            try:
                s.sendto(reply, ("255.255.255.255", self.port))
                if artdmx is not None:
                    s.sendto(artdmx, ("255.255.255.255", self.port))
                self.replied += 1
            except OSError:
                pass
        s.close()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)


@suite("simulated scan")
def test_scan_simulated() -> None:
    import socket as _socket
    import time as _time

    from app.connect import artnet

    print("Art-Net scan (simulated nodes over loopback)")
    port = _free_udp_port()
    node_a = _LoopNode(port, "ScanNode A", "Loopback node A", swout=[0],
                       dmx_data=bytes([0] * 23 + [200] + [0] * 488),
                       universe=1)
    node_b = _LoopNode(port, "ScanNode B", "Loopback node B", swout=[2])
    node_a.start()
    node_b.start()
    _time.sleep(0.2)                                  # let both bind
    started = _time.monotonic()
    result = artnet.scan(timeout=0.9, port=port, net=0)
    elapsed = _time.monotonic() - started
    node_a.stop()
    node_b.stop()

    check("scan completes without hanging", elapsed < 3.0, f"{elapsed:.2f}s")
    check("no error on a loopback scan", not result.get("error"),
          str(result.get("error")))
    check("polls sent (initial pair + repoll)",
          result["polls_sent"] in (2, 3), str(result["polls_sent"]))
    check("replies received from both nodes", result["replies"] >= 2,
          str(result["replies"]))
    names = sorted(n["name"] for n in result["nodes"])
    check("both nodes discovered", names == ["ScanNode A", "ScanNode B"],
          str(names))
    row_a = next((n for n in result["nodes"] if n["name"] == "ScanNode A"), {})
    check("clean node info",
          row_a.get("ip") == "127.0.0.1" and row_a.get("port") == 6454
          and row_a.get("long_name") == "Loopback node A"
          and row_a.get("output_ports") == [0]
          and row_a.get("oem") == 0x1234, str(row_a))
    rows = result["universes"]
    pas = [r["port_address"] for r in rows]
    check("rows sorted by port address", pas == sorted(pas), str(pas))
    check("two universe rows", len(rows) == 2, str(rows))
    if len(rows) == 2:
        check("universe 1: ArtDmx + announcement (via=both)",
              rows[0]["universe"] == 1 and rows[0]["channels"] == 24
              and rows[0]["via"] == "both"
              and rows[0]["node"] == "ScanNode A", str(rows[0]))
        check("universe 3: announced while idle (via=artpoll)",
              rows[1]["universe"] == 3 and rows[1]["via"] == "artpoll"
              and rows[1]["frames"] == 0
              and rows[1]["node"] == "ScanNode B", str(rows[1]))
    check("node answered the polls", node_a.replied >= 1, str(node_a.replied))

    # junk / malformed traffic must never invent a device or universe
    port2 = _free_udp_port()
    tx = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
    tx.setsockopt(_socket.SOL_SOCKET, _socket.SO_BROADCAST, 1)
    stop_junk = threading.Event()

    def _junk() -> None:
        while not stop_junk.is_set():
            try:
                tx.sendto(b"HELLO-JUNK", ("255.255.255.255", port2))
                tx.sendto(b"Art-Net\0" + struct.pack("<H", artnet.ARTPOLL_OP)
                          + b"\x00",
                          ("255.255.255.255", port2))          # a poll
                tx.sendto(b"Art-Net\0" + b"\x00\x50\x0e",
                          ("255.255.255.255", port2))          # truncated Dmx
                tx.sendto(b"Art-Net\0" + struct.pack("<H", 0x2100) + b"\x01",
                          ("255.255.255.255", port2))          # short reply
            except OSError:
                return
            _time.sleep(0.05)

    junk_thread = threading.Thread(target=_junk, daemon=True)
    junk_thread.start()
    result2 = artnet.scan(timeout=0.5, port=port2, net=0)
    stop_junk.set()
    junk_thread.join(timeout=2.0)
    tx.close()
    check("junk traffic: no false devices", result2["nodes"] == [],
          str(result2["nodes"]))
    check("junk traffic: no fake universes", result2["universes"] == [],
          str(result2["universes"]))
    check("junk traffic: replies/frames not counted",
          result2["replies"] == 0 and result2["frames"] == 0,
          str({k: result2[k] for k in ("replies", "frames")}))

    # silent wire (no hardware): returns promptly, empty, no error
    port3 = _free_udp_port()
    started = _time.monotonic()
    result3 = artnet.scan(timeout=0.4, port=port3, net=0)
    elapsed3 = _time.monotonic() - started
    # listening (0.4 s) + the unicast sweep (1.5 s) + listing this computer's
    # adapters (up to two commands, each capped; on GitHub's Ubuntu runners
    # both run into the cap): within those bounds it is prompt, not hanging
    from app.connect import netif
    check("silent wire returns promptly", elapsed3 < 0.4 + 1.5 + 2 * netif.RUN_TIMEOUT_S + 1.0,
          f"{elapsed3:.2f}s {result3.get('took')} subnets {result3.get('subnets')}")
    check("silent wire: empty result, no error, polls still sent",
          result3["nodes"] == [] and result3["universes"] == []
          and not result3.get("error") and result3["polls_sent"] >= 2,
          str(result3))


@suite("network address")
def test_network_address(tmp: Path) -> None:
    """The default Art-Net destination: this machine's own LAN address.

    WHY THIS IS NOT A COSMETIC DEFAULT.  Art-Net is not addressed by
    broadcast alone.  A node answers a SUBNET-DIRECTED poll from the
    machine that actually holds an IP on that subnet, which is why "send
    to 255.255.255.255" finds a node on the desk's own network and not one
    on a laptop that has been moved to a different Wi-Fi - and why a rig
    that scanned yesterday scans blank today after a DHCP lease change.

    The two addresses people confuse:
      127.0.0.1          reaches nothing but this machine
      the LAN address    what a node answers a poll from
    """
    print("network address (the default Art-Net destination)")

    # ---- the classifier, which is the part that can be reasoned about --
    check("a private address is recognised as private",
          all(config._is_private(x) for x in
              ("10.0.0.1", "192.168.1.1", "172.16.0.1", "172.31.255.1",
               "169.254.1.1", "100.64.0.1")),
          "10/8, 192.168/16, 172.16-31, link-local, CGNAT")
    check("a public address is not",
          not any(config._is_private(x) for x in
                  ("8.8.8.8", "1.1.1.1", "26.169.25.197", "172.32.0.1",
                   "172.15.0.1", "11.0.0.1")),
          "and 172.32 is outside RFC1918, which is the usual off-by-one")
    check("garbage is not private rather than raising",
          not config._is_private("") and not config._is_private("nonsense")
          and not config._is_private(None), "")
    check("127.0.0.1 is not treated as the LAN address",
          not config._is_private("127.0.0.1"), "")

    # ---- what this machine actually detected -----------------------------
    print("  detected LAN address: %r" % config.LOCAL_IP)
    check("an address was detected", bool(config.LOCAL_IP), repr(
        config.LOCAL_IP))
    if config.LOCAL_IP:
        check("and it is not loopback or 0.0.0.0",
              config.LOCAL_IP not in ("0.0.0.0", "127.0.0.1")
              and not config.LOCAL_IP.startswith("127."),
              config.LOCAL_IP)
        check("and it is not the broadcast address",
              config.LOCAL_IP != "255.255.255.255", config.LOCAL_IP)
    # On a machine with a VPN or a container adapter up, a public address
    # can be detected first.  The chooser is tested on its own, so the
    # result does not depend on which network the test machine is on.
    check("when several are visible, a private one is chosen",
          config._pick_lan(["26.1.2.3", "192.168.1.20"]) == "192.168.1.20"
          and config._pick_lan(["8.8.4.4"]) == "8.8.4.4"
          and config._pick_lan([]) == "", "")

    # ---- what the console will actually use ------------------------------
    check("the default destination is never this machine's own address",
          not config.DMX_HOST_IS_DEFAULT
          or config.DMX_HOST != config.LOCAL_IP, config.DMX_HOST)
    check("and not loopback, which reaches nothing",
          config.DMX_HOST != "127.0.0.1", config.DMX_HOST)
    check("Art-Net defaults to the directed broadcast of the lighting subnet",
          config.directed_broadcast("192.168.1.20") == "192.168.1.255"
          and config.directed_broadcast("2.0.0.9") == "2.255.255.255"
          and config.directed_broadcast("") == "255.255.255.255", "")
    from app.connect import sacn as _sacn
    check("sACN multicast goes to each universe's own E1.31 group",
          _sacn.multicast_group(1) == "239.255.0.1"
          and _sacn.multicast_group(256) == "239.255.1.0"
          and _sacn.SacnSender("multicast").destination(3) == "239.255.0.3",
          "")
    check("status says whether the value is a default or an override",
          "local_ip" in config.status()["console"]
          and "host_is_default" in config.status()["console"], "")
    st = config.status()["console"]
    check("and it can tell the UI whether the destination is a broadcast",
          isinstance(st["broadcast"], bool) and "multicast" in st, str(st))

    # ---- .env must not pin it --------------------------------------------
    env = (ROOT / ".env")
    if env.is_file():
        for line in env.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if s.startswith("DMX_HOST=") and s.split("=", 1)[1].strip():
                check(".env does not pin DMX_HOST to a value that will be "
                      "wrong on another network", False,
                      "pinned to %r" % s.split("=", 1)[1])
                break
        else:
            check(".env leaves DMX_HOST unset so the detection applies",
                  True, "")



@suite("sacn transport")
def test_sacn(tmp: Path) -> None:
    import socket as _socket
    import struct as _struct

    from app.connect import artnet, sacn

    print("sACN (E1.31) transport")
    data = bytes((i * 7) % 256 for i in range(512))
    pkt = sacn.build_sacn(1, data, sequence=9)
    check("packet = 126-byte header + 512 slots", len(pkt) == 638, str(len(pkt)))
    check("preamble + postamble", pkt[0:4] == b"\x00\x10\x00\x00", pkt[0:4].hex())
    check("ACN packet identifier", pkt[4:16] == b"ASC-E1.17\0\0\0", repr(pkt[4:16]))
    check("root vector = DATA (4)", _struct.unpack_from(">I", pkt, 18)[0] == 4)
    check("framing vector = DATA (2)", _struct.unpack_from(">I", pkt, 40)[0] == 2)
    check("DMP vector/type 0x02/0xA1", pkt[117] == 0x02 and pkt[118] == 0xA1)
    check("first property / increment 0 / 1",
          _struct.unpack_from(">H", pkt, 119)[0] == 0
          and _struct.unpack_from(">H", pkt, 121)[0] == 1)
    check("property count = start code + 512",
          _struct.unpack_from(">H", pkt, 123)[0] == 513)
    check("DMX start code 0", pkt[125] == 0, str(pkt[125]))
    for off in (16, 38, 115):
        flags = _struct.unpack_from(">H", pkt, off)[0]
        check(f"layer PDU length @{off} (flags 7 | {len(pkt) - off})",
              flags == 0x7000 | (len(pkt) - off), f"{flags:#06x}")
    check("source name HAZE", pkt[44:52].split(b"\0")[0] == b"HAZE")
    check("priority default 100", pkt[108] == 100, str(pkt[108]))
    check("sequence 9", pkt[111] == 9, str(pkt[111]))
    check("options 0 (live stream)", pkt[112] == 0)
    check("destination universe big-endian 1",
          _struct.unpack_from(">H", pkt, 113)[0] == 1)
    check("payload byte-identical", bytes(pkt[126:]) == data)

    # one universe config drives BOTH transports (wire = port address + 1)
    check("universe 1 -> wire 1", sacn.sacn_universe(1, 0) == 1)
    check("net shifts by 256 like Art-Net", sacn.sacn_universe(1, 1) == 257)
    admx = artnet.build_artdmx(7, data, sequence=3, net=2)
    pa = (admx[15] << 8) | admx[14]
    check("same config as the Art-Net port address",
          sacn.sacn_universe(7, 2) == pa + 1, f"pa={pa}")
    check("universe boundary 63999 accepted",
          sacn.sacn_universe(63999, 0) == 63999)
    check("net overflow past 63999 rejected",
          _valueerror(lambda: sacn.sacn_universe(63999, 1)))
    check("net 1 + universe 63743 = 63999 accepted",
          sacn.sacn_universe(63743, 1) == 63999)
    check("net 1 + universe 63744 = 64000 rejected",
          _valueerror(lambda: sacn.sacn_universe(63744, 1)))
    for bad in (0, -1, 64000, "x"):
        check(f"universe {bad!r} rejected",
              _valueerror(lambda b=bad: sacn.build_sacn(b, data)))
    check("net 128 rejected",
          _valueerror(lambda: sacn.build_sacn(1, data, net=128)))
    check("sequence 0 accepted", sacn.build_sacn(1, data, sequence=0)[111] == 0)
    check("sequence 255 accepted",
          sacn.build_sacn(1, data, sequence=255)[111] == 255)
    check("sequence 256 rejected",
          _valueerror(lambda: sacn.build_sacn(1, data, sequence=256)))
    check("sequence -1 rejected",
          _valueerror(lambda: sacn.build_sacn(1, data, sequence=-1)))
    check("priority 0 accepted", sacn.build_sacn(1, data, priority=0)[108] == 0)
    check("priority 200 accepted",
          sacn.build_sacn(1, data, priority=200)[108] == 200)
    check("priority 201 rejected",
          _valueerror(lambda: sacn.build_sacn(1, data, priority=201)))
    check("priority -1 rejected",
          _valueerror(lambda: sacn.build_sacn(1, data, priority=-1)))
    check("empty frame rejected", _valueerror(lambda: sacn.build_sacn(1, b"")))
    check("513 slots rejected",
          _valueerror(lambda: sacn.build_sacn(1, bytes(513))))
    check("1 slot accepted", len(sacn.build_sacn(1, b"\x01")) == 127)
    check("bad CID rejected",
          _valueerror(lambda: sacn.build_sacn(1, data, cid="not-hex")))

    dec = sacn.decode_sacn(pkt)
    check("decode: universe/sequence/priority round-trip",
          dec["universe"] == 1 and dec["sequence"] == 9
          and dec["priority"] == 100,
          str({k: dec[k] for k in ("universe", "sequence", "priority")}))
    check("decode: payload round-trip", bytes(dec["data"]) == data)
    check("decode: source name + stable CID",
          dec["source_name"] == "HAZE" and len(dec["cid"]) == 32
          and sacn.default_cid() == sacn.default_cid(), dec["cid"])
    broken = {
        "too short": pkt[:100],
        "bad preamble": b"\x00\x11" + pkt[2:],
        "not ACN": pkt[:4] + bytes(12) + pkt[16:],
        "not DATA root": pkt[:18] + bytes(4) + pkt[22:],
        "start code 1": pkt[:125] + b"\x01" + pkt[126:],
    }
    for label, bad in broken.items():
        check(f"decode rejects {label}",
              _valueerror(lambda b=bad: sacn.decode_sacn(b)))

    # sender: per-universe sequences, wrap, dry-run, real socket delivery
    snd = sacn.SacnSender("127.0.0.1", 5568, 0, dry_run=True)
    seqs = [snd.next_sequence(1) for _ in range(258)]
    check("sequence starts 0, wraps after 255",
          seqs[0] == 0 and seqs[255] == 255 and seqs[256] == 0
          and seqs[257] == 1, str(seqs[254:258]))
    check("sequence counters are per-universe",
          snd.next_sequence(2) == 0 and snd.next_sequence(1) == 2)
    check("dry run: no wire, counts simulated",
          snd.send(1, data) is False
          and snd.stats()["simulated_frames"] == 1
          and snd.stats()["frames_sent"] == 0, str(snd.stats()))
    check("stats exposes transport + priority",
          snd.stats()["transport"] == "sacn"
          and snd.stats()["priority"] == 100, str(snd.stats()))
    check("sender priority out of range rejected",
          _valueerror(lambda: sacn.SacnSender("127.0.0.1", 5568, 0,
                                              dry_run=True, priority=201)))

    rx = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
    rx.setsockopt(_socket.SOL_SOCKET, _socket.SO_REUSEADDR, 1)
    rx.bind(("127.0.0.1", 0))
    rx.settimeout(3.0)
    port = rx.getsockname()[1]
    wire = sacn.SacnSender("127.0.0.1", port, 0, dry_run=False, priority=77)
    try:
        ok5, ok6 = wire.send(5, data), wire.send(6, data)
        got = [rx.recvfrom(2048)[0] for _ in range(2)]
        decs = [sacn.decode_sacn(g) for g in got]
        check("UDP loopback delivered both frames",
              ok5 is True and ok6 is True
              and wire.stats()["frames_sent"] == 2, str(wire.stats()))
        check("multi-universe round-trip with priority",
              {d["universe"] for d in decs} == {5, 6}
              and all(bytes(d["data"]) == data for d in decs)
              and all(d["priority"] == 77 for d in decs),
              str([(d["universe"], d["priority"]) for d in decs]))
    finally:
        wire.close()
        rx.close()


@suite("16-bit dmx")
def test_dmx16(tmp: Path) -> None:
    from app.engine import core as eng_mod
    from app.lights import profiles

    print("16-bit DMX assembly (coarse + fine pairing)")
    # -- pure helpers: 0 / 1 / byte edges / midpoint / max / round-trip ---
    cases = {0: (0, 0), 1: (0, 1), 255: (0, 255), 256: (1, 0), 257: (1, 1),
             32767: (127, 255), 32768: (128, 0), 65534: (255, 254),
             65535: (255, 255)}
    ok, detail = True, ""
    for value, want in cases.items():
        got = eng_mod.split_16bit(value)
        if got != want or eng_mod.join_16bit(*got) != value:
            ok, detail = False, f"{value}: {got} != {want}"
    check("split/join: 0, 1, byte edges, midpoint, max, round-trip", ok, detail)
    check("clamps below range", eng_mod.split_16bit(-5) == (0, 0))
    check("clamps above range", eng_mod.split_16bit(99999) == (255, 255))
    check("fine-first ordering swaps halves",
          eng_mod.split_16bit(256, fine_first=True) == (0, 1)
          and eng_mod.join_16bit(0, 1, fine_first=True) == 256
          and eng_mod.split_16bit(65535, fine_first=True) == (255, 255))
    check("8-bit values keep their coarse byte (x257, no stepping)",
          all(eng_mod.split_16bit(eng_mod._logical16(v))[0] == v
              for v in (0, 1, 127, 128, 200, 254, 255)))
    check("_logical16 passes 16-bit values through",
          eng_mod._logical16(256) == 256 and eng_mod._logical16(60000) == 60000
          and eng_mod._logical16(65535) == 65535)
    check("fine role detection",
          eng_mod.is_fine_role("pan_fine")
          and eng_mod.is_fine_role("dimmer_fine")
          and not eng_mod.is_fine_role("pan")
          and not eng_mod.is_fine_role("wheel"))
    check("labels map to roles",
          eng_mod.channel_role("Pan (16-bit)") == "pan"
          and eng_mod.channel_role("Pan fine") == "pan_fine"
          and eng_mod.channel_role("Dimmer fine") == "dimmer_fine")

    db = tmp / "dmx16.db"
    fixtures.seed_generics(db)
    profiles.install(db)
    e = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "dmx16_shows")
    res = e.act("add_heads", query="intimidator spot 260", mode="14ch",
                qty=1, universe=1, address=1)
    check("Spot 260 14ch patched", res["ok"] and e.patch[0]["channels"] == 14,
          str(res.get("error")))
    e.act("select_all")
    e.act("set_position", pan=0, tilt=0)
    buf = e.build_frames()[1]
    check("pan/tilt 0 -> every byte 0", list(buf[0:4]) == [0, 0, 0, 0],
          str(list(buf[0:4])))
    e.act("set_position", pan=65535, tilt=32768)
    buf = e.build_frames()[1]
    check("pan max -> (255,255), tilt midpoint -> (128,0)",
          buf[0] == 255 and buf[1] == 255 and buf[2] == 128 and buf[3] == 0,
          str(list(buf[0:4])))
    e.act("set_position", pan=256, tilt=257)
    buf = e.build_frames()[1]
    check("byte-boundary values 256 -> (1,0), 257 -> (1,1)",
          buf[0] == 1 and buf[1] == 0 and buf[2] == 1 and buf[3] == 1,
          str(list(buf[0:4])))
    e.act("set_attribute", attribute="pan_fine", value=7)
    buf = e.build_frames()[1]
    check("explicit fine value wins over the derived half",
          buf[0] == 1 and buf[1] == 7, str(list(buf[0:2])))
    e.act("clear_programmer")
    e.act("set_attribute", attribute="pan", value=70000)
    buf = e.build_frames()[1]
    check("programmer clamps at 65535", list(buf[0:2]) == [255, 255],
          str(list(buf[0:2])))
    e.act("clear_programmer")

    # 16-bit dimmer fixtures written straight into the DB prove the
    # pairing is generic: works in EITHER physical channel order with
    # no fixture-specific controller code.
    modes = [("Dimmer16", ["Dimmer (16-bit)", "Dimmer fine"], 100),
             ("Dimmer16R", ["Dimmer fine", "Dimmer (16-bit)"], 200)]
    with fixtures.db(db) as conn:
        for model, labels, _addr in modes:
            conn.execute(
                "INSERT OR IGNORE INTO fixtures"
                " (manufacturer, model, source) VALUES (?,?,?)",
                ("TestCo", model, "test"))
            fid = conn.execute(
                "SELECT id FROM fixtures WHERE model=?", (model,)
            ).fetchone()["id"]
            conn.execute(
                "INSERT INTO modes (fixture_id, name, channel_count, channels)"
                " VALUES (?,?,?,?)",
                (fid, "2ch", len(labels), json.dumps(labels)))
    for model, _labels, address in modes:
        res = e.act("add_heads", query=model, qty=1, universe=1,
                    address=address)
        check(f"{model} patches at universe 1 address {address}",
              res["ok"] and e.patch[-1]["channels"] == 2,
              str(res.get("error")))
    res = e.act("add_heads", query="LED PAR 4ch", qty=1, universe=2,
                address=1)
    check("8-bit fixture patches", res["ok"], str(res.get("error")))
    e.act("select_all")
    e.act("set_attribute", attribute="dimmer", value=50)
    buf = e.build_frames()[1]
    check("16-bit HTP dimmer 50% -> coarse 127 / fine 255",
          buf[99] == 127 and buf[100] == 255, str(list(buf[99:101])))
    check("fine-first fixture emits the same logical value",
          buf[199] == 255 and buf[200] == 127, str(list(buf[199:201])))
    check("8-bit HTP dimmer unchanged (50% -> 127)", buf[10] == 127,
          str(buf[10]))
    check("8-bit universe unchanged (50% -> 127)",
          e.build_frames()[2][0] == 127, str(e.build_frames()[2][0]))
    e.act("set_attribute", attribute="dimmer", value=100)
    buf = e.build_frames()[1]
    check("16-bit HTP dimmer 100% -> (255,255) both orders",
          buf[99] == 255 and buf[100] == 255
          and buf[199] == 255 and buf[200] == 255, str(list(buf[99:101])))
    check("8-bit dimmer 100% -> 255",
          buf[10] == 255 and e.build_frames()[2][0] == 255)
    e.act("set_attribute", attribute="dimmer", value=0)
    buf = e.build_frames()[1]
    check("0 -> every dimmer byte 0",
          buf[99] == 0 and buf[100] == 0 and buf[199] == 0 and buf[200] == 0)
    e.act("set_attribute", attribute="red", value=300)
    check("8-bit role clamps on the wire (300 -> 255)",
          e.build_frames()[2][1] == 255, str(e.build_frames()[2][1]))
    e.act("clear_programmer")
    e.shutdown()

    # 16-bit programmer values must survive an engine restart (autosave)
    auto = tmp / "d16_autosave.json"
    e2 = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "d16_shows",
                        autosave_path=auto, restore=False)
    e2.act("add_heads", query="intimidator spot 260", mode="14ch",
           qty=1, universe=3, address=1)
    e2.act("select_all")
    e2.act("set_attribute", attribute="pan", value=60000)
    e2.shutdown()
    e3 = eng_mod.Engine(db_path=db, dry_run=True, show_dir=tmp / "d16_shows",
                        autosave_path=auto, restore=True)
    value = next((row["pan"] for row in e3.programmer.values()
                  if "pan" in row), None)
    check("16-bit programmer survives autosave", value == 60000,
          str(e3.programmer))
    buf = e3.build_frames()[3]
    check("restored pan on the wire -> (234, 96)",
          buf[0] == 234 and buf[1] == 96, str(list(buf[0:2])))
    e3.shutdown()


@suite("dmx input")
def test_dmx_input(tmp: Path) -> None:
    import socket as _socket

    from app.connect import artnet, dmxin, sacn

    print("DMX input (receive, observe, degrade)")
    check("empty map is identity", dmxin.parse_map("") == {})
    check("map parses", dmxin.parse_map("1=3, 2=3") == {1: 3, 2: 3})
    for bad in ("1", "a=b", "0=1", "1=64000", "70000=1", "1=0"):
        check(f"map rejects {bad!r}",
              _valueerror(lambda b=bad: dmxin.parse_map(b)))

    data = bytes(((i * 37) % 255) + 1 for i in range(512))
    st = dmxin.DmxInputState(timeout=1.0)
    landed = st.ingest(1, data, "artnet", sequence=5, peer="127.0.0.1:6454")
    check("frame stored under its universe",
          landed == 1 and st.universes() == [1], str(st.universes()))
    check("channels 1 and 512 readable",
          st.get(1, 1) == data[0] and st.get(1, 512) == data[511],
          f"{st.get(1, 1)} / {st.get(1, 512)}")
    check("full 512-slot copy", st.channels(1) == data)
    check("channel 0 rejected", _valueerror(lambda: st.get(1, 0)))
    check("channel 513 rejected", _valueerror(lambda: st.get(1, 513)))
    check("universe 0 rejected", _valueerror(lambda: st.ingest(0, data)))
    check("universe 64000 rejected",
          _valueerror(lambda: st.ingest(64000, data)))
    check("universe 63999 accepted", st.ingest(63999, data) == 63999)
    st.clear()
    check("empty frame rejected", _valueerror(lambda: st.ingest(1, b"")))
    check("513-slot frame rejected",
          _valueerror(lambda: st.ingest(1, bytes(513))))
    data2 = bytes(255 - v for v in data)
    st.ingest(1, data, "artnet", sequence=5, now=100.0)
    st.ingest(1, data2, "artnet", sequence=6, now=101.0)
    snap = st.snapshot(now=101.5)
    row = snap["universes"][0]
    check("update replaces the frame",
          st.channels(1) == data2 and st.get(1, 1) == data2[0])
    check("snapshot observable: source/sequence/age",
          row["source"] == "artnet" and row["sequence"] == 6
          and row["age_ms"] == 500 and not row["stale"], str(row))
    check("packet counter observed", snap["stats"]["packets"] >= 3,
          str(snap["stats"]))
    check("fresh under timeout",
          st.age(1, 101.5) == 0.5 and not st.stale(1, 101.5))
    check("stale after timeout",
          st.age(1, 103.0) == 2.0 and st.stale(1, 103.0))
    check("never-seen universe reads 0 / is stale",
          st.get(9, 1) == 0 and st.age(9, 101.5) is None
          and st.stale(9, 101.5))
    st.mark_terminated(1)
    check("sACN terminate drops freshness, keeps data observable",
          st.age(1, 102.0) is None and st.stale(1, 102.0)
          and st.snapshot(now=102.0)["universes"][0]["terminated"]
          and st.channels(1) == data2)
    st2 = dmxin.DmxInputState(mapping={1: 5})
    check("map redirects the landing universe",
          st2.ingest(1, data) == 5 and st2.universes() == [5]
          and st2.get(5, 1) == data[0])
    check("map exposed in snapshot",
          st2.snapshot()["mapping"] == {"1": 5})

    # -- real sockets on private ports (loopback, no hardware) -----------
    port_a, port_s = _free_udp_port(), _free_udp_port()
    while port_s == port_a:
        port_s = _free_udp_port()
    lst_state = dmxin.DmxInputState(timeout=1.0)
    lis = dmxin.DmxInputListener(lst_state, artnet_port=port_a,
                                 sacn_port=port_s, net=0)
    check("listener starts on free ports", lis.start() and lis.running)
    tx = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
    try:
        tx.sendto(artnet.build_artdmx(1, data, sequence=5),
                  ("127.0.0.1", port_a))
        tx.sendto(sacn.build_sacn(7, data, sequence=2),
                  ("127.0.0.1", port_s))
        got = _wait_until(lambda: 1 in lst_state.universes()
                          and 7 in lst_state.universes())
        check("Art-Net frame received over UDP",
              got and lst_state.get(1, 512) == data[511],
              str(lst_state.universes()))
        check("sACN frame received over UDP",
              got and lst_state.get(7, 1) == data[0])
        rows = {r["universe"]: r for r in lst_state.snapshot()["universes"]}
        check("source tagged per transport",
              rows.get(1, {}).get("source") == "artnet"
              and rows.get(7, {}).get("source") == "sacn", str(rows))
        base_mal, base_ign = lst_state.malformed, lst_state.ignored
        tx.sendto(b"Art-Net\0\x00\x50\x00\x0e", ("127.0.0.1", port_a))
        tx.sendto(b"hello junk", ("127.0.0.1", port_a))
        tx.sendto(b"junk", ("127.0.0.1", port_s))
        check("malformed ArtDmx counted, not raised",
              _wait_until(lambda: lst_state.malformed > base_mal),
              f"{base_mal} -> {lst_state.malformed}")
        check("foreign traffic ignored (not malformed)",
              _wait_until(lambda: lst_state.ignored > base_ign),
              f"{base_ign} -> {lst_state.ignored}")
        tx.sendto(sacn.build_sacn(7, data, sequence=3, options=0x40),
                  ("127.0.0.1", port_s))
        check("sACN stream-terminated observed",
              _wait_until(lambda: any(r["terminated"] for r in
                                      lst_state.snapshot()["universes"])))
    finally:
        tx.close()
        lis.stop()
    check("stop joins every listener thread",
          not lis.running and all(not t.is_alive() for t in lis._threads),
          str([t.is_alive() for t in lis._threads]))

    # -- boot path never raises (invalid config degrades to a status) ----
    class _BadPort:
        DMX_INPUT = True
        DMX_INPUT_MAP = ""
        DMX_INPUT_TIMEOUT = 1.0
        DMX_INPUT_ARTNET_PORT = 70000
        DMX_INPUT_SACN_PORT = port_s
        DMX_NET = 0

    status, error = None, None
    try:
        status = dmxin.start_from_config(_BadPort)
    except Exception as exc:                 # noqa: BLE001
        error = exc
    check("bad input port degrades instead of crashing boot",
          error is None and status is not None
          and "1..65535" in str(status.get("error")),
          f"{error!r} {status}")
    dmxin.stop()

    class _BadMap:
        DMX_INPUT = True
        DMX_INPUT_MAP = "junk"
        DMX_INPUT_TIMEOUT = 1.0
        DMX_INPUT_ARTNET_PORT = port_a
        DMX_INPUT_SACN_PORT = port_s
        DMX_NET = 0

    status = dmxin.start_from_config(_BadMap)
    check("bad map reported, listener still runs",
          "bad DMX input map" in str(status.get("map_error"))
          and status.get("running") and status.get("mapping") == {},
          str(status))
    dmxin.stop()
    check("module stop leaves input disabled",
          dmxin.snapshot().get("enabled") is False)


@suite("RDM: the lights say what they are (fake node)")
def test_rdm() -> None:
    """RDM over Art-Net against a fake node: the Table of Devices, each
    light's model / address / footprint / mode, a readdress, and the
    comparison with the patch."""
    print("RDM discovery")

    from app.engine import core as eng
    from app.connect import rdm

    lights = {
        bytes.fromhex("02A012345678"): {"man": b"Chauvet", "model": b"Intimidator Spot 360", "addr": 1, "fp": 14,
                                         "pers": 2, "mode": b"14-Channel"},
        bytes.fromhex("02A0DEADBEEF"): {"man": b"Eurolite", "model": b"LED PARty RGBW", "addr": 40, "fp": 6,
                                         "pers": 1, "mode": b"6 Channel"},
    }
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.settimeout(0.2)
    stop = threading.Event()
    reqs: list[tuple[int, int]] = []

    def node():
        while not stop.is_set():
            try:
                pkt, peer = sock.recvfrom(2048)
            except (socket.timeout, OSError):
                continue
            if pkt[8:10] == struct.pack("<H", rdm.TODREQUEST_OP):
                reqs.append((pkt[21], pkt[23]))          # Net, AdCount
                sock.sendto(rdm.build_tod_data(0, pkt[24], list(lights)), peer)
                continue
            got = rdm.parse_artrdm(pkt)
            msg = rdm.parse_rdm(got[1]) if got else None
            if not msg or msg["dest"] not in lights:
                continue
            L = lights[msg["dest"]]
            if msg["cc"] == rdm.SET and msg["pid"] == rdm.PID_DMX_START_ADDRESS:
                L["addr"] = struct.unpack(">H", msg["data"])[0]
                reply = rdm.build_rdm(msg["src"], rdm.SET_RESPONSE, msg["pid"], b"", tn=msg["tn"],
                                      src=msg["dest"], response_type=rdm.ACK)
            else:
                data = {rdm.PID_DEVICE_INFO: struct.pack(">HHHIHBBHHB", 0x0100, 7, 0x0101, 1, L["fp"], L["pers"],
                                                         3, L["addr"], 0, 0),
                        rdm.PID_MANUFACTURER_LABEL: L["man"], rdm.PID_DEVICE_MODEL_DESCRIPTION: L["model"],
                        rdm.PID_DEVICE_LABEL: b"",
                        rdm.PID_DMX_PERSONALITY_DESCRIPTION: bytes([L["pers"]]) + struct.pack(">H", L["fp"]) + L["mode"],
                        }.get(msg["pid"])
                if data is None:
                    continue
                reply = rdm.build_rdm(msg["src"], rdm.GET_RESPONSE, msg["pid"], data, tn=msg["tn"],
                                      src=msg["dest"], response_type=rdm.ACK)
            sock.sendto(rdm.build_artrdm(reply, got[0]), peer)

    t = threading.Thread(target=node, daemon=True)
    t.start()
    try:
        msg = rdm.build_rdm(bytes(6), rdm.GET, rdm.PID_DEVICE_INFO, b"\x01\x02", tn=9)
        back = rdm.parse_rdm(msg)
        check("an RDM message round-trips (checksum incl. the start code)", back and back["tn"] == 9
              and back["data"] == b"\x01\x02", str(back))
        check("a broken checksum is refused", rdm.parse_rdm(msg[:-1] + bytes([msg[-1] ^ 1])) is None, "")
        found = rdm.discover([1], host="127.0.0.1", port=port, timeout=0.6, per_request=0.3)
        devs = found["devices"]
        check("both lights answer", len(devs) == 2, str(found))
        spot = next((d for d in devs if d["uid"] == "02A0:12345678"), {})
        check("model, address, footprint and mode come back",
              spot.get("manufacturer") == "Chauvet" and spot.get("model") == "Intimidator Spot 360"
              and spot.get("address") == 1 and spot.get("footprint") == 14 and spot.get("mode") == "14-Channel", str(spot))
        reqs.clear()
        rdm.discover(list(range(1, 41)), host="127.0.0.1", port=port, timeout=0.6, per_request=0.1)
        check("more than 32 universes: one ToD request per 32", sorted(c for _, c in reqs) == [8, 32], str(reqs))
        reqs.clear()
        rdm.discover([250, 260], host="127.0.0.1", port=port, timeout=0.6, per_request=0.1)
        check("universes on two Art-Net Nets: one request per Net, never an error",
              sorted(reqs) == [(0, 1), (1, 1)], str(reqs))
        reqs.clear()
        rdm.discover([1], host="127.0.0.1", port=port, net=3, timeout=0.4, per_request=0.1)
        check("the configured DMX Net is asked", reqs and reqs[0][0] == 3, str(reqs))
        mj = (ROOT / "app" / "main.py").read_text(encoding="utf-8")
        check("the RDM route passes the DMX Net", mj.count("net=config.DMX_NET") >= 2, "")
        r = rdm.set_address("02A0:DEADBEEF", 1, 101, host="127.0.0.1", port=port)
        check("a light can be readdressed from the desk", r.get("ok") and lights[bytes.fromhex("02A0DEADBEEF")]["addr"] == 101, str(r))
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            db = tmp / "f.db"
            fixtures.seed_generics(db)
            e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
            try:
                e.act("add_heads", query="LED PAR 4ch", qty=1, universe=1, address=1)
                e.act("add_heads", query="LED PAR 4ch", qty=1, universe=1, address=200)
                devs = rdm.discover([1], host="127.0.0.1", port=port, timeout=0.6, per_request=0.3)["devices"]
                r = e.act("rdm_compare", devices=devs, universes=[1])
                st = {d["uid"]: d["status"] for d in r.get("devices") or []}
                check("a patched light the RDM light disagrees with is flagged", st.get("02A0:12345678") == "different", str(r))
                check("an unpatched RDM light is new", st.get("02A0:DEADBEEF") == "new", str(st))
                check("a patched light nobody answered for is silent",
                      [x["head"] for x in r.get("silent") or []] == [2], str(r.get("silent")))
            finally:
                e.shutdown()
    finally:
        stop.set()
        t.join(1)
        sock.close()
    (ROOT / "web" / "app" / "lights" / "fixtures.js").read_text(encoding="utf-8")
    check("the Lights page asks the lights", "openCheckin" in (ROOT / "web/app/lights/setupscreen.js").read_text(encoding="utf-8") and "/api/console/rdm" in (ROOT / "web/app/lights/checkin.js").read_text(encoding="utf-8"), "")


@suite("virtual node: the whole output and RDM with no hardware")
def test_virtual_node() -> None:
    """The desk's own virtual Art-Net node: the output goes to it when it
    is on, it keeps exactly what the desk sent, every patched light
    answers RDM like a real one (and can be readdressed without touching
    the patch), and turning it off puts the output back."""
    print("virtual node")
    from app.engine import core as eng
    from app.connect import rdm

    saved_port = config.DMX_PORT
    config.DMX_PORT = _free_port()
    try:
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            db = tmp / "f.db"
            fixtures.seed_generics(db)
            e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
            try:
                e.act("add_heads", query="LED PAR 4ch", qty=3, universe=1, address=1)
                e.act("add_heads", query="LED PAR 4ch", qty=1, universe=2, address=10)
                before = dict(e.dmx_target)
                r = e.act("virtual_node", state=True)
                check("the virtual node turns on and takes the output",
                      r.get("ok") and e.dmx_target["host"] == "127.0.0.1"
                      and e._output_public()["virtual_node"], str(r))
                check("...without an undo step", not e._undo or e._undo[-1].get("action") != "virtual_node", "")
                e.act("select_all")
                e.act("set_intensity", level=100)
                e.act("set_colour", hex="#ff0000")
                e.act("set_dry_run", state=False, confirm=True)
                e.act("set_output", state=1, confirm=True)
                deadline = time.monotonic() + 3
                st = {}
                while time.monotonic() < deadline:
                    st = e.vnode_status(1)
                    with e.lock:                       # (going live fades up: wait for the frame it settles on)
                        settled = list(e.build_frames()[1])
                    if st.get("frame") == settled and any(settled) and len(st.get("universes") or []) == 2 \
                            and st["universes"][0]["fps"] > 0:
                        break
                    time.sleep(0.05)
                with e.lock:
                    want = e.build_frames()
                check("it receives every universe the desk sends", [u["universe"] for u in st.get("universes") or []] == [1, 2],
                      str(st.get("universes")))
                check("...byte for byte", st.get("frame") == list(want[1]), str((st.get("frame") or [])[:12]))
                check("...at the output rate", (st["universes"][0]["fps"] if st.get("universes") else 0) >= 20,
                      str(st.get("universes")))
                e.act("set_output", state=0)
                found = rdm.discover([1, 2], host="127.0.0.1", port=config.DMX_PORT, timeout=0.5, per_request=0.2)
                check("every patched light answers RDM", len(found["devices"]) == 4, str(found)[:200])
                r = e.act("rdm_compare", devices=found["devices"], universes=[1, 2])
                check("...and matches the patch", r.get("ok") and all(d["status"] == "ok" for d in r["devices"])
                      and not r["silent"], r.get("summary"))
                uid = next(d["uid"] for d in found["devices"] if d["universe"] == 2)
                r = rdm.set_address(uid, 2, 100, host="127.0.0.1", port=config.DMX_PORT)
                light = next(x for x in e.vnode_status()["lights"] if x["uid"] == uid)
                check("a light can be readdressed; the patch stays as it was",
                      r.get("ok") and light["address"] == 100 and e.patch[3]["address"] == 10, str((r, light)))
                r = e.act("virtual_node", state=False)
                check("off puts the output back where it was", r.get("ok") and e.dmx_target == before
                      and not e._output_public()["virtual_node"], str(e.dmx_target))
            finally:
                e.shutdown()
    finally:
        config.DMX_PORT = saved_port
    mj = (ROOT / "web" / "app" / "connect" / "monitors.js").read_text(encoding="utf-8")
    dj = dialogs_js()
    check("Settings opens the node monitor, which draws the 512 channels",
          "openNodeMonitor" in dj and "/api/console/vnode" in mj and "512" in mj, "")


@suite("USB DMX interface (Enttec USB Pro protocol)")
def test_usb_dmx() -> None:
    """DMX out of a USB interface (Enttec DMX USB Pro and compatible): the
    exact message bytes, the engine's output choosing it and sending the
    light's channels through it (a pseudo-terminal stands in for the box),
    a bad port refused, unplugged retried without stopping the desk."""
    print("USB DMX interface (Enttec USB Pro protocol)")
    import time as _time

    from app.engine import core as eng
    from app.connect import usbdmx

    f = usbdmx.build_frame(bytes([255, 128] + [0] * 510))
    check("a frame is 7E 06 len(513) 00 + 512 channels + E7",
          f[:4] == bytes([0x7E, 6, 0x01, 0x02]) and f[4] == 0 and f[5:7] == bytes([255, 128])
          and f[-1] == 0xE7 and len(f) == 518, f[:8].hex())
    check("ports look like COM3 or /dev/ttyUSB0", usbdmx.valid_port("COM3") and usbdmx.valid_port("/dev/ttyUSB0")
          and not usbdmx.valid_port("2.0.0.10") and not usbdmx.valid_port("COM3; rm -rf"), "")
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            check("a bad port is refused", not e.act("set_dmx_target", mode="usb", host="nowhere").get("ok"), "")
            if not hasattr(os, "openpty"):
                return                                   # Windows: no pseudo-terminal to stand in
            master, slave = os.openpty()
            name = os.ttyname(slave)
            r = e.act("set_dmx_target", mode="usb", host=name)
            check("the output can be a USB interface", r.get("ok") and r["target"] == {"mode": "usb", "host": name, "transport": "usbpro"}, str(r))
            heads = e.act("add_heads", query="Dimmer", qty=1)["heads"] or e.act("add_heads", query="PAR", qty=1)["heads"]
            e.act("select_heads", heads=heads)
            e.act("set_intensity", level=100)
            sender = e._get_sender()
            check("the engine sends through the USB sender", type(sender).__name__ == "UsbProSender", type(sender).__name__)
            sender.dry_run = False
            frames = e.build_frames()
            e._dispatch(frames)
            os.set_blocking(master, False)
            _time.sleep(0.1)
            got = b""
            try:
                while True:
                    got += os.read(master, 4096)
            except (BlockingIOError, OSError):
                pass
            want = usbdmx.build_frame(frames[1])
            check("the box gets the frame byte for byte (the light's channels at full)",
                  got == want and max(frames[1]) == 255, f"{len(got)} bytes")
            os.close(slave)
            os.close(master)
            sender.close()
            e.dmx_target["host"] = "/dev/does-not-exist"
            e._sender = None
            s2 = e._get_sender()
            s2.dry_run = False
            e._dispatch(e.build_frames())
            check("unplugged: an error to show, the desk goes on, it tries again later",
                  s2.errors == 1 and s2.last_error and e.output["errors"] >= 1, str(s2.stats()))
            info = e.network_info()
            check("Connect -> Output lists the USB ports and says this one isn't there",
                  "usb_ports" in info and info["check"] and not info["check"]["ok"], str(info.get("check")))
        finally:
            e.shutdown()


@suite("Open DMX boxes (the computer makes the DMX)")
def test_open_dmx() -> None:
    """The cheap "Open DMX" USB boxes (an FTDI chip, no processor): the
    computer sends break + start code + 512 channels itself, ~30 times a
    second, and keeps sending (the lights drop out otherwise)."""
    print("Open DMX boxes (the computer makes the DMX)")
    import time as _time
    from app.engine import core as eng
    from app.connect import usbdmx
    calls = []

    class Box:
        def __init__(self, name): calls.append(("open", name))
        def send_break(self): calls.append(("break",))
        def write(self, d): calls.append(("write", bytes(d)))
        def close(self): calls.append(("close",))

    s = usbdmx.OpenDmxSender("COM9", dry_run=False, opener=Box)
    s.send(1, bytes([255, 10]))
    s.send(2, bytes([1]))                                 # one box, one universe
    _time.sleep(0.25)
    s.close()
    writes = [c[1] for c in calls if c[0] == "write"]
    seq = [c[0] for c in calls if c[0] in ("break", "write")]
    check("every frame is a break, then start code 0 + all 512 channels",
          writes and all(len(w) == 513 and w[0] == 0 for w in writes) and writes[0][1:3] == bytes([255, 10])
          and seq[:4] == ["break", "write", "break", "write"], str(seq[:6]))
    check("...sent over and over on its own (~30 a second), not only when the desk changes",
          4 <= len(writes) <= 12, str(len(writes)))
    check("...universe 2 is left out, not an error", s.skipped_universes == 1)

    class Broken(Box):
        def write(self, d): raise OSError("unplugged")
    t = usbdmx.OpenDmxSender("COM9", dry_run=False, opener=Broken)
    t.send(1, b"\xff")
    _time.sleep(0.1)
    alive = t._thread.is_alive()
    t.close()
    check("an unplugged box is reported and tried again (the sender doesn't die)", alive and t.errors >= 1
          and "unplugged" in (t.last_error or ""), str(t.stats()))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("set_dmx_target", mode="usb", host="COM7", transport="opendmx")
            check("Connect -> Output: a USB box of the Open DMX kind", r.get("ok")
                  and r["target"] == {"mode": "usb", "host": "COM7", "transport": "opendmx"}
                  and "Open DMX" in r.get("summary", ""), str(r))
            check("...and the engine drives it with the Open DMX sender", type(e._get_sender()).__name__ == "OpenDmxSender")
            r2 = e.act("set_dmx_target", mode="usb", host="COM7", transport="nonsense")
            check("an unknown kind of box is the Pro kind", r2["target"]["transport"] == "usbpro", str(r2.get("target")))
            if hasattr(os, "openpty"):
                master, slave = os.openpty()
                e.act("set_dmx_target", mode="usb", host=os.ttyname(slave), transport="opendmx")
                heads = e.act("add_heads", query="Dimmer", qty=1)["heads"] or e.act("add_heads", query="PAR", qty=1)["heads"]
                e.act("select_heads", heads=heads)
                e.act("set_intensity", level=100)
                snd = e._get_sender()
                snd.dry_run = False
                e._dispatch(e.build_frames())
                _time.sleep(0.3)
                os.set_blocking(master, False)
                got = b""
                try:
                    while True:
                        got += os.read(master, 65536)
                except (BlockingIOError, OSError):
                    pass
                snd.close()
                check("through a real serial port: whole frames, the light at full", len(got) >= 513 * 3
                      and got[0] == 0 and max(got[1:513]) == 255, f"{len(got)} bytes")
        finally:
            e.shutdown()
    st = (ROOT / "web" / "app" / "shell" / "settings.js").read_text(encoding="utf-8")
    check("Settings offers the two kinds of box, with the Windows VCP hint",
          'value: "opendmx"' in st and "Load VCP" in st)


@suite("Output: a node per universe, sACN priority; the wheels")
def test_output_routes_and_wheels() -> None:
    """More universes (A10 item 5): a universe can go to a node of its own
    (one node per truss), Art-Net and sACN; sACN's priority per show.  And
    the on-screen wheels (item 9): any attribute moves by a share of its
    travel, coarse or fine."""
    print("Output: a node per universe, sACN priority; the wheels")
    import socket as _socket

    from app.engine import core as eng
    from app.connect.artnet import ArtNetSender
    from app.connect.sacn import SacnSender
    a = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
    a.bind(("127.0.0.1", 0))
    port = a.getsockname()[1]
    b = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
    try:
        b.bind(("127.0.0.2", port))
        two = True
    except OSError:
        two = False                       # (no 127.0.0.2 on this computer: macOS)
    for s_ in (a, b):
        s_.settimeout(1.0)
    try:
        snd = ArtNetSender("127.0.0.1", port, 0, dry_run=False)
        snd.routes = {2: "127.0.0.2"} if two else {}
        snd.send(1, bytes(512))
        snd.send(2, bytes(512))
        got_main = a.recv(2000)
        got_routed = b.recv(2000) if two else b"skip"
        check("Art-Net: universe 1 to the target, universe 2 to its own node", bool(got_main) and bool(got_routed))
    finally:
        a.close()
        b.close()
    sc = SacnSender("multicast", 5568, 0, True)
    sc.routes = {3: "2.0.0.13"}
    check("sACN: a routed universe goes to its node, the rest to their multicast group",
          sc.destination(3) == "2.0.0.13" and sc.destination(1).startswith("239.255."))
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        e = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "s")
        try:
            r = e.act("set_dmx_target", mode="node", host="2.0.0.10", routes={"2": "2.0.0.12", "3": "2.0.0.13"}, priority=150)
            check("routes and priority set", r.get("ok") and r["target"]["routes"] == {"2": "2.0.0.12", "3": "2.0.0.13"}
                  and r["target"]["priority"] == 150, str(r.get("target")))
            check("the output uses them", e._get_sender().routes == {2: "2.0.0.12", 3: "2.0.0.13"})
            e.act("set_dmx_target", transport="sacn")
            check("sACN gets the show's priority", e._get_sender().priority == 150)
            check("refused: a route that isn't an IP", not e.act("set_dmx_target", routes={"2": "the truss"}).get("ok"))
            check("refused: priority 300", not e.act("set_dmx_target", priority=300).get("ok"))
            e.act("save_show", name="routes")
            e.act("set_dmx_target", routes={}, priority="")
            check("cleared", "routes" not in e.dmx_target and "priority" not in e.dmx_target, str(e.dmx_target))
            e.act("load_show", name="routes")
            check("saved with the show (each venue keeps its nodes)", e.dmx_target.get("routes", {}).get("3") == "2.0.0.13"
                  and e.dmx_target.get("priority") == 150, str(e.dmx_target))
            # the wheels
            e.act("add_heads", query="Moving Head Spot 16ch", qty=2)
            e.act("select_all")
            r = e.act("nudge", attribute="dimmer", step=0.1)
            first = e.programmer[1].get("dimmer")
            e.act("nudge", attribute="dimmer", step=0.001)
            check("a wheel turns any attribute: coarse, then fine", r.get("ok") and first and e.programmer[1]["dimmer"] >= first, str(e.programmer[1]))
            check("pan and tilt as before", e.act("nudge", axis="pan", step=0.02).get("ok"))
            check("an attribute no selected light has: said", "none of the selected" in str(e.act("nudge", attribute="zoom", step=0.1).get("error")))
        finally:
            e.shutdown()


class _FakeHue:
    """A Hue bridge on 127.0.0.1: its pairing button, its lamps, and every
    lamp change Haze sent."""

    def __init__(self) -> None:
        import http.server
        fake = self
        self.button = False
        self.puts: list[tuple[str, dict, float]] = []
        self.user = "k3yThatStaysOnThisComputer"

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _reply(self, obj):
                body = json.dumps(obj).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _body(self):
                return json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"null")

            def do_POST(self):
                self._body()
                if not fake.button:
                    return self._reply([{"error": {"type": 101, "address": "", "description": "link button not pressed"}}])
                self._reply([{"success": {"username": fake.user}}])

            def do_GET(self):
                if self.path != f"/api/{fake.user}/lights":
                    return self._reply([{"error": {"type": 1, "description": "unauthorized user"}}])
                lamps = {str(i): {"name": f"Lamp {i}", "modelid": "LCA001",
                                  "state": {"on": False, "bri": 1, "xy": [0.3, 0.3], "reachable": True}}
                         for i in range(1, 25)}
                lamps["25"] = {"name": "Plug", "state": {"on": False, "reachable": True}}
                self._reply(lamps)

            def do_PUT(self):
                body = self._body()
                lamp = self.path.split("/")[-2]
                fake.puts.append((lamp, body, time.monotonic()))
                self._reply([{"success": {f"/lights/{lamp}/state/on": body.get("on")}}])

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.host = f"127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def last(self, lamp: str) -> dict | None:
        got = [b for lp, b, _ in self.puts if lp == lamp]
        return got[-1] if got else None

    def close(self) -> None:
        self.srv.shutdown()
        self.srv.server_close()


@suite("Philips Hue lamps follow the desk")
def test_hue() -> None:
    """Philips Hue lamps follow the desk: pairing with the bridge's button,
    linking a desk light to a lamp, its colour and brightness sent (only
    changes, never faster than the bridge takes), the key kept off shows."""
    print("Philips Hue lamps follow the desk")
    from app.engine import core as eng
    from app.connect import hue

    x, y = hue.rgb_to_xy(255, 0, 0)
    check("red is red on a Hue lamp (xy about 0.70, 0.30)", abs(x - 0.7006) < 0.002 and abs(y - 0.2993) < 0.002, (x, y))
    x, y = hue.rgb_to_xy(255, 255, 255)
    check("white is near the D65 white point", abs(x - 0.3227) < 0.003 and abs(y - 0.329) < 0.003, (x, y))
    check("dark is off; 50% is half brightness", hue.lamp_state("#ff0000", 0) == {"on": False}
          and hue.lamp_state("#ff0000", 0.5)["bri"] == 127, hue.lamp_state("#ff0000", 0.5))
    check("1% is still on (bri 3), never 0", hue.lamp_state("#ffffff", 0.01)["bri"] >= 1, "")

    fake = _FakeHue()
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        shows = tmp / "data" / "shows"
        e = eng.Engine(db_path=db, dry_run=True, show_dir=shows)
        try:
            e.act("add_heads", query="LED PAR 4ch", qty=20)
            check("nothing paired at first", e.act("hue")["hue"]["paired"] is False, "")
            r = e.act("hue_pair", host=fake.host)
            check("Pair before the button is pressed: told to press it",
                  not r.get("ok") and "round button" in (r.get("error") or ""), r)
            fake.button = True
            r = e.act("hue_pair", host=fake.host)
            check("press the button, Pair: paired", r.get("ok") and r["hue"]["paired"], r)
            check("a bad address is refused", not e.act("hue_pair", host="http://x/; rm").get("ok"), "")
            lamps = e.act("hue_lights")["lamps"]
            check("the bridge's lamps are listed, which take colour and which don't",
                  len(lamps) == 25 and lamps[0]["colour"] and not lamps[-1]["colour"], lamps[-1])
            check("a light that isn't on the desk can't be linked", not e.act("hue_link", head=99, lamp="1").get("ok"), "")
            check("a lamp is a number", not e.act("hue_link", head=1, lamp="../1").get("ok"), "")
            r = e.act("hue_link", head=1, lamp="3")
            check("light 1 drives lamp 3", r.get("ok") and r["hue"]["map"] == {"1": "3"}, r)

            def wait(cond, s=4.0):
                end = time.monotonic() + s
                while time.monotonic() < end and not cond():
                    time.sleep(0.03)
                return cond()

            check("a dark light: its lamp is turned off", wait(lambda: fake.last("3") == {"on": False, "transitiontime": 1}),
                  fake.last("3"))
            e.act("select_heads", heads=[1])
            e.act("set_intensity", level=50)
            e.act("set_colour", hex="#ff0000")
            got = lambda: fake.last("3") or {}
            check("red at 50%: the lamp goes red at half", wait(lambda: got().get("on") is True and got().get("bri") == 127
                                                                and abs(got()["xy"][0] - 0.7006) < 0.003), got())
            n = len(fake.puts)
            time.sleep(0.5)
            check("nothing changes: nothing is sent", len(fake.puts) == n, len(fake.puts) - n)
            e.act("blackout", state=1)
            check("blackout: the lamp goes off", wait(lambda: got().get("on") is False), got())
            e.act("blackout", state=0)
            wait(lambda: got().get("on") is True)
            check("a second link moves a lamp, never two lights on one lamp",
                  e.act("hue_link", head=2, lamp="3")["hue"]["map"] == {"2": "3"}, e.hue_public()["map"])
            for i in range(1, 21):
                e.act("hue_link", head=i, lamp=str(i))
            e.act("select_heads", heads=list(range(1, 21)))
            e.act("set_intensity", level=100)
            e.act("set_colour", hex="#0000ff")
            t0 = time.monotonic()
            wait(lambda: all((fake.last(str(i)) or {}).get("on") for i in range(1, 21)), 6.0)
            took = time.monotonic() - t0
            stamps = [t for _, b, t in fake.puts if t >= t0]
            worst = max(sum(1 for u in stamps if s <= u < s + 1.0) for s in stamps) if stamps else 0
            check("twenty lamps change: at most about ten a second (the bridge's limit), all arrive",
                  worst <= hue.RATE + 2 and all((fake.last(str(i)) or {}).get("on") for i in range(1, 21)),
                  f"worst {worst}/s, {took:.1f}s")
            snap = json.dumps(e.snapshot(), default=str)
            check("the bridge's key is never on screen", fake.user not in snap, "")
            e.act("save_show", name="party")
            text = (shows / "party.json").read_text(encoding="utf-8")
            check("the links are saved with the show, the key is not",
                  '"hue"' in text and fake.user not in text and '"20": "20"' in text, "")
            check("the key stays on this computer (DATA/hue.json)", fake.user in (shows.parent / "hue.json").read_text(), "")
            e.act("hue_link", head=1, lamp="")
            e.act("load_show", name="party")
            check("loading the show brings the links back", e.hue_public()["map"].get("1") == "1", e.hue_public()["map"])
            fake.close()
            e.act("set_colour", hex="#00ff00")
            check("the bridge goes away: said, the desk carries on",
                  wait(lambda: "no Hue bridge" in (e.hue_public().get("error") or "")), e.hue_public())
            check("... and its thread is still there for when it comes back", e.hue_public()["running"], "")
            r = e.act("hue", forget=True)
            check("forget: unpaired, and the key is gone from the computer",
                  not r["hue"]["paired"] and fake.user not in (shows.parent / "hue.json").read_text(), r)
        finally:
            e.shutdown()
            try:
                fake.close()
            except Exception:
                pass


@suite("A backup desk follows and takes over")
def test_backup_desk() -> None:
    """A backup desk: a second desk follows a real main desk (its own
    process, locked with a pairing code) - the show and what is live - with
    its output off, and takes over the lights when the main one dies."""
    print("A backup desk follows the main desk and takes over")
    import urllib.error
    import urllib.request
    from app.engine import core as eng

    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    code = "BKUP234567"                 # the desk's key; the operator types it as BKUP2-34567
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        db = tmp / "f.db"
        fixtures.seed_generics(db)
        env = dict(os.environ, PORT=str(port), HOST="0.0.0.0", CONSOLE_TOKEN=code, CONSOLE_DRY_RUN="true", DMX_HOST="127.0.0.1",
                   FIXTURE_DB=str(db), CONSOLE_DATA_DIR=str(tmp / "main"), CONSOLE_SHOW_DIR=str(tmp / "main" / "shows"),
                   CONSOLE_AUTOSAVE="false", MIDI_ENABLED="false", GDTF_SHARE_USER="", GDTF_SHARE_PASSWORD="")
        proc = subprocess.Popen([sys.executable, os.path.join("app", "main.py")], env=env, cwd=str(ROOT),
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        def main(action, **params):
            req = urllib.request.Request(f"http://127.0.0.1:{port}/api/console", method="POST",
                                         data=json.dumps({"action": action, "params": params}).encode(),
                                         headers={"Content-Type": "application/json", "X-Haze-Token": code})
            with urllib.request.urlopen(req, timeout=15) as r:
                return json.loads(r.read().decode()).get("result") or {}

        b = None
        try:
            up = False
            for _ in range(60):
                try:
                    urllib.request.urlopen(f"http://127.0.0.1:{port}/api/status", timeout=2)
                    up = True
                    break
                except Exception:
                    if proc.poll() is not None:
                        break
                    time.sleep(0.3)
            check("the main desk is up, locked with its pairing code", up, "")
            if not up:
                return
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/api/console/standby_feed", timeout=5)
                refused = False
            except urllib.error.HTTPError as exc:
                refused = exc.code in (401, 403)
            check("the main desk's feed needs its pairing code", refused, "")
            main("add_heads", query="LED PAR 4ch", qty=4)
            main("select_all")
            main("set_intensity", level=100)
            main("record_cue", playback=1, name="Full")
            main("set_intensity", level=30)
            main("record_cue", playback=1, name="Low")
            main("clear_programmer")
            main("cue_go", playback=1, cue=1)
            main("save_show", name="gig")

            b = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "backup" / "shows")
            b.act("set_output", state=True)
            r = b.act("standby", host=f"127.0.0.1:{port}", code="WRONG-00000")
            check("a wrong pairing code is refused", not r.get("ok") and "pairing code" in (r.get("error") or ""), r)
            r = b.act("standby", host=f"127.0.0.1:{port}", code="BKUP2-34567", after=1.5)
            check("the backup follows the main desk", r.get("ok") and b.standby_public()["following"], r)
            check("... with its own output off (one desk sends at a time)", not b.live, b.live)
            check("... and has the main desk's show: its lights and cues",
                  len(b.patch) == 4 and [c["name"] for c in b.playbacks[0]["stack"]] == ["Full", "Low"], len(b.patch))
            check("... and its live state: playback 1 on cue 1",
                  b.playbacks[0]["active"] and b.playbacks[0]["index"] == 0, b.playbacks[0]["index"])

            def wait(cond, s=6.0):
                end = time.monotonic() + s
                while time.monotonic() < end and not cond():
                    time.sleep(0.05)
                return cond()

            main("cue_go", playback=1, cue=2)
            main("master", level=60)
            check("GO on the main desk: the backup is on cue 2 within a second",
                  wait(lambda: b.playbacks[0]["index"] == 1 and b.master == 60), (b.playbacks[0]["index"], b.master))
            main("add_heads", query="LED PAR 4ch", qty=2)
            check("a light added on the main desk appears on the backup", wait(lambda: len(b.patch) == 6), len(b.patch))
            main("select_heads", heads=[5])
            main("set_intensity", level=77)
            check("the main desk's programmer too (it is live on the lights)",
                  wait(lambda: any(v == 196 or v == 77 for v in (b.programmer.get(5) or {}).values())), b.programmer.get(5))
            # taken over by hand while the main desk still sends: out of blind, and both sending is said
            main("set_dry_run", state=False, confirm=True)
            main("set_output", state=True, confirm=True)
            c = eng.Engine(db_path=db, dry_run=True, show_dir=tmp / "third" / "shows")
            try:
                c.dmx_target = {**c.dmx_target, "host": "127.0.0.1"}
                c.act("standby", host=f"127.0.0.1:{port}", code=code, auto=False)
                c.act("standby_take")
                check("taken over by hand: out of blind and sending, or nobody would drive the lights", c.live and not c.dry_run, (c.live, c.dry_run))
                check("... and it says that the main desk sends too", wait(lambda: c.standby_public()["main_back"], 8.0), c.standby_public())
                main("set_output", state=False)
                check("... until that one's output is off", wait(lambda: not c.standby_public()["main_back"], 8.0), c.standby_public())
                c.act("standby_stop")
                check("this is the main desk now: the mark goes, the lights stay on", not c.standby_public()["took_over"] and c.live, c.standby_public())
            finally:
                c.shutdown()
            main("set_output", state=True, confirm=True)
            check("the backup knows that the main desk is sending", wait(lambda: (b._standby().get("live") or {}).get("output") and b._standby().get("real")), "")
            check("the pairing code is never on the backup's screens",
                  code not in json.dumps(b.snapshot(), default=str), "")
            check("... nor in its saved show", code not in b._autosave_payload(), "")
            proc.kill()
            proc.wait(timeout=10)
            t0 = time.monotonic()
            check("the main desk dies: the backup takes over by itself",
                  wait(lambda: bool(b.standby_public()["took_over"]), 8.0), b.standby_public())
            check("... after about the 1.5 s it was given", 1.0 <= time.monotonic() - t0 <= 4.0, round(time.monotonic() - t0, 2))
            check("... its output is on now, for real as the main desk's was", b.live and not b.dry_run, (b.live, b.dry_run))
            check("... with no fade up from black", b.__dict__.get("_ramp_t0") is None, "")
            check("... carrying on from the main desk's last state: cue 2, master 60%",
                  b.playbacks[0]["active"] and b.playbacks[0]["index"] == 1 and b.master == 60, "")
            check("... and every screen is told", (b.snapshot().get("notice") or {}).get("id") == "standby_took_over", "")
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=10)
            if b:
                b.shutdown()
