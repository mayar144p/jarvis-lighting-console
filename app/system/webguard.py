"""Fetching from the internet without ever reaching the user's own network.

The AI reads web pages, and a web page (or a search result, or a link
somebody typed) can name any address: the router's settings page, a media
server, another desk, this desk itself.  So every address is checked before
anything is sent, and again on every redirect:

    check_url(url)     the address itself: http / https on 80 / 443, a real
                       internet name, no odd spellings.  Nothing is looked up.
    fetch(url)         check it, look the name up ONCE, refuse it when any
                       answer isn't out on the internet, and connect to that
                       very address (a name that answers differently the
                       second time gets nowhere).  Redirects, size and time
                       are capped.

Only for addresses that come from the web or from what somebody asked.  The
AI service's own address (Settings -> AI) may well be on this computer and
doesn't go through here.
"""
from __future__ import annotations

import base64
import http.client
import ipaddress
import re
import socket
import ssl
import threading
import time
import urllib.parse
import urllib.request
import zlib
from typing import Any

UA = "Mozilla/5.0 (Haze lighting desk; inspiration search)"
TIMEOUT = 8.0                   # one step (connect, or a read with nothing coming)
TOTAL_S = 25.0                  # all of it, redirects included
MAX_BYTES = 1_500_000           # a page
MAX_PDF = 25_000_000            # a PDF
MAX_REDIRECTS = 5
MAX_URL = 2000


class Refused(ValueError):
    """An address Haze doesn't open; the words say why."""


class WebError(OSError):
    """The page didn't come; the words say why."""


OWN_NETWORK = "that address is on your own network or computer - Haze only opens pages on the internet"
ODD = "that isn't an ordinary web address"

# ------------------------------------------------------------- which numbers
# Spelled out, not left to ipaddress.is_global alone: its lists differ from
# one Python version to the next.
_CLOSED = [ipaddress.ip_network(n) for n in (
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
    "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24",
    "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
    "::/96", "64:ff9b:1::/48", "100::/64", "2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20", "5f00::/16",
    "fc00::/7", "fe80::/10", "fec0::/10", "ff00::/8")]
_NAT64 = ipaddress.ip_network("64:ff9b::/96")      # a v4 address inside a v6 one (v6-only networks)
_V6_OUT = ipaddress.ip_network("2000::/3")         # the only part of IPv6 that is the internet


def public_ip(address: str) -> bool:
    """Is this number out on the internet?  Not this computer, not the
    network it is on, not a VPN's (Tailscale), nothing reserved."""
    try:
        ip = ipaddress.ip_address(str(address).split("%")[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return public_ip(str(ip.ipv4_mapped))
        if ip in _NAT64:
            return public_ip(str(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)))
        if ip not in _V6_OUT:
            return False
    if any(ip.version == net.version and ip in net for net in _CLOSED):
        return False
    return ip.is_global and not (ip.is_multicast or ip.is_reserved or ip.is_unspecified)


def _my_address(address: str) -> str:
    """This computer's own address towards that one (nothing is sent)."""
    fam = socket.AF_INET6 if ":" in address else socket.AF_INET
    with socket.socket(fam, socket.SOCK_DGRAM) as s:
        s.connect((address, 443))
        return str(s.getsockname()[0]).split("%")[0]


def _next_door(address: str) -> bool:
    """A public number that is still this computer or its own network: at
    home every IPv6 device has one, and a venue may hand out real IPv4."""
    try:
        mine = _my_address(address)
        if not public_ip(mine):
            return False
        net = ipaddress.ip_network(f"{mine}/{56 if ':' in mine else 24}", strict=False)
        return ipaddress.ip_address(address) in net
    except (OSError, ValueError):
        return False


# ------------------------------------------------------------- which names
_OWN_NAMES = re.compile(r"(^|\.)(localhost|localdomain|local|internal|intranet|private|corp|home|lan|"
                        r"home\.arpa|in-addr\.arpa|ip6\.arpa|fritz\.box|ts\.net|test|invalid|onion)$")
_NAME = re.compile(r"^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")


def check_url(url: str) -> tuple[str, str, int, str]:
    """(scheme, host, port, path) of an address Haze may open, or Refused.
    The words only: `fetch` also checks where the name leads."""
    raw = str(url or "").strip()
    if not raw or len(raw) > MAX_URL:
        raise Refused("no web address given" if not raw else "that web address is too long")
    if not re.match(r"https?://", raw, re.I):
        raise Refused("only web pages (http or https)")
    # a backslash, a space or a control character is read differently from
    # one program to the next: that is how a checked address becomes another
    if re.search(r"[\\\s\x00-\x1f\x7f]", raw):
        raise Refused(ODD)
    try:
        parts = urllib.parse.urlsplit(raw)
        port = parts.port
    except ValueError as exc:
        raise Refused(ODD) from exc
    if "@" in parts.netloc:                    # http://good.example@192.168.1.1/
        raise Refused(ODD + " (it has a name in front of an @)")
    host = check_host(parts.hostname or "")
    scheme = parts.scheme.lower()
    port = port if port is not None else (443 if scheme == "https" else 80)
    if port not in (80, 443):
        raise Refused("only web pages on the ordinary ports (80 and 443)")
    path = urllib.parse.quote(parts.path or "/", safe="/%:@!$&'()*+,;=~-._")
    if parts.query:
        path += "?" + urllib.parse.quote(parts.query, safe="/%:@!$&'()*+,;=~-._?[]")
    return scheme, host, port, path


def check_host(name: str) -> str:
    """A host as it will be looked up, or Refused."""
    host = str(name or "")
    if ":" in host:                                      # [an IPv6 address]
        try:
            ip = ipaddress.IPv6Address(host)             # (a %zone is refused here too)
        except ValueError as exc:
            raise Refused(ODD) from exc
        if ip.scope_id is not None:
            raise Refused(ODD)
        if not public_ip(str(ip)):
            raise Refused(OWN_NETWORK)
        return str(ip)
    try:
        # full-width digits, "。" for a dot and the like become plain first
        host = host.encode("ascii").decode() if host.isascii() else host.encode("idna").decode("ascii")
    except UnicodeError as exc:
        raise Refused(ODD) from exc
    host = host.lower()
    host = host[:-1] if host.endswith(".") else host
    if re.fullmatch(r"\d{1,3}(\.\d{1,3}){3}", host):
        try:
            ipaddress.IPv4Address(host)                  # (not 0177.0.0.1: that is octal to some)
        except ValueError as exc:
            raise Refused(ODD) from exc
        if not public_ip(host):
            raise Refused(OWN_NETWORK)
        return host
    if re.fullmatch(r"\d+|0x[0-9a-f]*", host.rsplit(".", 1)[-1]):
        raise Refused(ODD + " (a number written in an odd way)")     # 2130706433, 0x7f.1, 127.1
    if "." not in host or _OWN_NAMES.search(host):
        raise Refused(OWN_NETWORK)
    if not _NAME.match(host):
        raise Refused(ODD)
    return host


def site(url: str) -> str:
    """The site's name for a link: "www.adj.com/x" -> "adj.com"."""
    try:
        host = (urllib.parse.urlsplit(str(url)).hostname or "").lower()
    except ValueError:
        return ""
    return host[4:] if host.startswith("www.") else host


# --------------------------------------------------------------- the network
# The two places the network is touched; the self-test puts its own in.
def _resolve(host: str, port: int) -> list[str]:
    return list(dict.fromkeys(str(a[4][0]) for a in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)))


def _connect(address: str, port: int, timeout: float) -> socket.socket:
    return socket.create_connection((address, port), timeout=timeout)


def _look_up(host: str, port: int, wait: float) -> list[str]:
    """The name's addresses.  In a thread: a look-up can't be given a time
    limit, and a dead DNS server would hold the desk for half a minute."""
    got: list[Any] = []

    def ask() -> None:
        try:
            got.append(_resolve(host, port))
        except (OSError, UnicodeError) as exc:
            got.append(exc)
    t = threading.Thread(target=ask, name="web-look-up", daemon=True)
    t.start()
    t.join(max(0.1, wait))
    if not got:
        raise WebError("looking up its name took too long")
    if isinstance(got[0], Exception):
        raise WebError("there is no site by that name, or no internet")
    return got[0]


def checked_addresses(host: str, port: int, wait: float = TIMEOUT) -> list[str]:
    """Where the name leads; Refused when ANY of it is on the own network."""
    found = [host] if ":" in host or re.fullmatch(r"[\d.]+", host) else _look_up(host, port, wait)
    if not found:
        raise WebError("there is no site by that name")
    for a in found:
        if not public_ip(a) or _next_door(a):
            raise Refused(OWN_NETWORK)
    return found[:4]


def _tls() -> ssl.SSLContext:
    return ssl.create_default_context()


class _Pinned(http.client.HTTPConnection):
    """A connection to the address that was checked; the site's name is only
    what it is asked for (and what its certificate must say)."""

    def __init__(self, host: str, port: int, addresses: list[str], tls: bool, timeout: float) -> None:
        super().__init__(host, port, timeout=timeout)
        self._addresses, self._secure = addresses, tls

    def connect(self) -> None:
        last: OSError | None = None
        for a in self._addresses:
            try:
                sock = _connect(a, self.port, float(self.timeout or TIMEOUT))
                break
            except OSError as exc:
                last = exc
        else:
            raise last or WebError("it doesn't answer")
        self.sock = sock                                 # (kept first: the clock in fetch can cut it off)
        if self._secure:
            self.sock = _tls().wrap_socket(sock, server_hostname=self.host)


def _proxy_for(scheme: str, host: str) -> urllib.parse.SplitResult | None:
    """The computer's web proxy for this site, when it has one set."""
    set_ = urllib.request.getproxies().get(scheme)
    if not set_ or urllib.request.proxy_bypass(host):
        return None
    p = urllib.parse.urlsplit(set_ if "://" in set_ else "http://" + set_)
    return p if p.hostname else None


def _open(scheme: str, host: str, port: int, path: str, left: float) -> tuple[http.client.HTTPConnection, str, dict]:
    """(connection, what to ask it for, extra headers), checked."""
    step = min(TIMEOUT, left)
    proxy = _proxy_for(scheme, host)
    if proxy is None:
        return _Pinned(host, port, checked_addresses(host, port, step), scheme == "https", step), path, {}
    # Through a proxy the PROXY looks the name up and connects, so the
    # address can't be pinned from here.  What can be done is: the name's own
    # spelling was checked above, and when this computer can look it up too,
    # the answer must be out on the internet.  When it can't (many such
    # networks have no DNS of their own) the proxy's word is taken.
    try:
        checked_addresses(host, port, step)
    except WebError:
        pass
    login = {}
    if proxy.username:
        pair = f"{urllib.parse.unquote(proxy.username)}:{urllib.parse.unquote(proxy.password or '')}"
        login = {"Proxy-Authorization": "Basic " + base64.b64encode(pair.encode()).decode()}
    at = (str(proxy.hostname), proxy.port or 80)
    if scheme == "https":
        conn: http.client.HTTPConnection = http.client.HTTPSConnection(*at, timeout=step, context=_tls())
        conn.set_tunnel(host, port, headers=login)
        return conn, path, {}
    return http.client.HTTPConnection(*at, timeout=step), f"http://{_netloc(host, port, 80)}{path}", login


def _netloc(host: str, port: int, usual: int) -> str:
    h = f"[{host}]" if ":" in host else host
    return h if port == usual else f"{h}:{port}"


def _unzip(data: bytes, how: str, limit: int) -> bytes:
    """A page sent packed although nobody asked (some servers do)."""
    if how not in ("gzip", "x-gzip", "deflate"):
        return data
    for wbits in ((31,) if "gzip" in how else (15, -15)):
        try:
            return zlib.decompressobj(wbits).decompress(data, limit)
        except zlib.error:
            continue
    raise WebError("it came packed in a way Haze can't open")


_SAID = {401: "it wants you to sign in", 403: "the site doesn't let programs read it", 404: "there is no such page",
         410: "the page is gone", 429: "the site says too many asked", 451: "the site may not show it here"}


def fetch(url: str, data: bytes | None = None, headers: dict | None = None) -> dict:
    """{url (where it ended), type, charset, data, cut} of a page out on the
    internet.  Raises Refused (an address Haze doesn't open) or WebError."""
    until = time.monotonic() + TOTAL_S
    for _hop in range(MAX_REDIRECTS + 1):
        scheme, host, port, path = check_url(url)
        left = until - time.monotonic()
        if left <= 0:
            raise WebError("it took too long")
        conn, target, extra = _open(scheme, host, port, path, left)
        late = threading.Event()

        def stop(c: http.client.HTTPConnection = conn, flag: threading.Event = late) -> None:
            # a server that sends a byte now and then never times out by itself
            flag.set()
            try:
                if c.sock is not None:
                    c.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        clock = threading.Timer(max(0.1, until - time.monotonic()), stop)
        clock.daemon = True
        clock.start()
        try:
            conn.request("POST" if data is not None else "GET", target, body=data, headers={
                "Host": _netloc(host, port, 443 if scheme == "https" else 80), "User-Agent": UA, "Accept-Language": "en",
                "Accept-Encoding": "identity", "Connection": "close",
                **({"Content-Type": "application/x-www-form-urlencoded"} if data is not None else {}),
                **(headers or {}), **extra})
            resp = conn.getresponse()
            if resp.status in (301, 302, 303, 307, 308) and resp.getheader("Location"):
                url = urllib.parse.urljoin(url, str(resp.getheader("Location")).strip())
                data = None                            # (a search form isn't sent on to somewhere else)
                continue                               # checked again from the top
            if resp.status >= 400:
                raise WebError(_SAID.get(resp.status) or f"the site answered with an error ({resp.status})")
            return {"url": url, "status": resp.status, **_body(resp, until, late)}
        except ssl.SSLCertVerificationError as exc:
            raise WebError("the site's security certificate isn't right") from exc
        except (http.client.HTTPException, OSError, ValueError) as exc:
            if late.is_set():
                raise WebError("it took too long") from exc
            if isinstance(exc, (Refused, WebError)):
                raise
            raise WebError("it took too long to answer" if isinstance(exc, TimeoutError)
                           else f"the site can't be reached ({str(exc)[:60] or type(exc).__name__})") from exc
        finally:
            clock.cancel()
            conn.close()
    raise WebError("it keeps sending on to another address")


def _body(resp: http.client.HTTPResponse, until: float, late: threading.Event) -> dict:
    """The page itself, up to the size a page (or a PDF) may have."""
    buf, limit, cut = bytearray(), MAX_BYTES, False
    while True:
        if late.is_set() or time.monotonic() > until:
            raise WebError("it took too long")
        chunk = resp.read1(65536) if not resp.isclosed() else b""
        if not chunk:
            break
        head = len(buf) < 1024
        buf += chunk
        if head and b"%PDF-" in buf[:1024]:
            limit = MAX_PDF
        if len(buf) > limit:
            if limit == MAX_PDF:
                raise WebError(f"that PDF is too big (over {MAX_PDF // 1_000_000} MB)")
            cut = True
            del buf[limit:]
            break
    if late.is_set():
        raise WebError("it took too long")
    raw = _unzip(bytes(buf), str(resp.getheader("Content-Encoding") or "").strip().lower(), MAX_PDF)
    if len(raw) > MAX_BYTES and b"%PDF-" not in raw[:1024]:
        raw, cut = raw[:MAX_BYTES], True
    return {"type": resp.headers.get_content_type(), "charset": resp.headers.get_content_charset() or "",
            "data": raw, "cut": cut}
