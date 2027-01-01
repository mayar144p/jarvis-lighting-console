"""The phone remote's way in and another computer as a desk."""
from __future__ import annotations

from app import config
from tests.common import ROOT, check, suite


@suite("The phone remote's address: the Wi-Fi one, not a VPN's")
def test_remote_address_first() -> None:
    """The phone remote's address: the Wi-Fi / network one first.  A VPN on the desk computer
    (Radmin VPN 26.x, Hamachi 25.x) has its own address a phone on the Wi-Fi can't reach - it
    loaded forever - so it goes last and is said to be a VPN's, in the desk and the desktop app."""
    from app.system import remote
    from unittest import mock
    check("192.168 / 10 / 172.16-31 are the network; 26.x (Radmin) and 25.x (Hamachi) a VPN's; 100.64/10 Tailscale",
          [remote.kind(a) for a in ("192.168.1.20", "10.0.0.7", "172.20.1.1", "26.169.25.197", "25.3.4.5", "100.101.5.6")]
          == ["lan", "lan", "lan", "vpn", "vpn", "tailscale"], "")
    fake = [(2, 1, 6, "", ("26.169.25.197", 0)), (2, 1, 6, "", ("100.101.5.6", 0)), (2, 1, 6, "", ("192.168.1.20", 0))]
    with mock.patch("socket.getaddrinfo", return_value=fake), mock.patch("socket.socket", side_effect=OSError):
        got = remote.lan_addresses()
    check("...the Wi-Fi one first, the VPN's last", got == ["192.168.1.20", "100.101.5.6", "26.169.25.197"], got)
    js = (ROOT / "web" / "app" / "connect" / "remotepanel.js").read_text(encoding="utf-8")
    main = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    check("...the QR codes leave a VPN's address out (said why), and so does the desktop app's list",
          "a.vpn" in js and "Not for phones" in js and "isVpn(a)" in main and "VIRTUAL.test(name)" in main, "")


@suite("One phone icon for every venue: the desk's name on the network")
def test_desk_name_on_network() -> None:
    """One home-screen icon for every venue: the desk answers to haze.local (multicast DNS, app/connect/mdns.py) -
    a question for the name gets this computer's address on the asker's network, a second desk takes
    haze-2; the icon is named after the venue (a template's stock name doesn't count)."""
    from app.connect import mdns
    from app.system import remote
    import struct as _struct
    q = mdns.query("haze.local")
    check("a question for haze.local reads back as one (A record)", mdns.questions(q) == [("haze.local", 1, False)], mdns.questions(q))
    r = mdns.response("haze.local", "192.168.1.20", 7)
    check("...the answer: haze.local is at the computer's address, the only one (cache-flush)",
          mdns.answers(r) == [("haze.local", "192.168.1.20")] and _struct.unpack_from("!H", r, 0)[0] == 7
          and b"\x80\x01" in r, mdns.answers(r))
    check("...an answer isn't taken for a question", mdns.questions(r) == [], "")
    # a name compressed against an earlier one (as phones send several questions)
    two = _struct.pack("!6H", 0, 0, 2, 0, 0, 0) + mdns._encode_name("haze.local") + _struct.pack("!HH", 1, 0x8001) \
        + b"\x04haze" + bytes([0xC0, 12 + 5]) + _struct.pack("!HH", 28, 1)
    got = mdns.questions(two)
    check("...two questions, the second's name pointing back into the first; 'answer me directly' read",
          got == [("haze.local", 1, True), ("haze.local", 28, False)], got)
    mine = ["26.169.25.197", "192.168.1.20", "10.0.0.5"]
    check("the address answered is the one on the asker's network (not the VPN's)",
          mdns.pick_address("192.168.1.77", mine) == "192.168.1.20" and mdns.pick_address("10.0.0.9", mine) == "10.0.0.5", "")

    class E:
        venue = {"name": "Club"}
        show_file = "shows/Zyped.json"
    check("the icon's name: the show's when the venue is a template's stock one", remote.home_name(E) == "Zyped", remote.home_name(E))
    E.venue = {"name": "Zyped Club"}
    check("...the venue's own name when it has one", remote.home_name(E) == "Zyped Club", "")
    check("...Haze with neither", remote.home_name(None) == "Haze", "")


@suite("Another computer: the whole desk, and Windows Firewall")
def test_remote_desk() -> None:
    """Another computer uses the whole desk (patch, program) over the
    network or Tailscale.  The page never loaded on the other computer when
    Windows Firewall kept the port shut: the desktop app now offers one
    rule for the port (this network and Tailscale only)."""
    print("Another computer: the whole desk, and Windows Firewall")
    mj = (ROOT / "desktop" / "main.js").read_text(encoding="utf-8")
    rp = (ROOT / "web" / "app" / "connect" / "remotepanel.js").read_text(encoding="utf-8")
    check("the window offers to let the port through Windows Firewall (an admin prompt)",
          "Let Haze through…" in rp and "-Verb RunAs" in mj and "advfirewall firewall add rule" in mj)
    check("...from this network and Tailscale only, never the open internet", "remoteip=LocalSubnet,100.64.0.0/10" in mj)
    check("...and says a computer gets the whole desk, with a Tailscale address marked",
          "The whole desk, working on the same show" in rp and "a.tailscale" in rp and "isTailscale" in mj)
    ex = (ROOT / ".env.example").read_text(encoding="utf-8")
    check(".env: HOST=0.0.0.0 and a CONSOLE_TOKEN let other computers in (documented)", "HOST=0.0.0.0" in ex)
    check("a desk that answers the network always needs its code", config.HOST in ("127.0.0.1", "localhost", "::1")
          or config.requires_token())
