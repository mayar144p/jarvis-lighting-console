"""The words in a PDF, with nothing but Python: a light's manual, a rider.

The desk's window reads a dropped PDF in the browser (pdf.js); the Copilot
and the web reader have no browser, so this reads one here:

    read(data)      {text, pages, read, title}: the pages' text as lines, the
                    cells of a table's row two spaces apart (what the DMX
                    chart reader in app/lights/manual.py splits columns by)
    pictures(data)  the big pictures on the pages, for a scanned manual: an
                    AI that sees can read those

It knows what manuals are made of: packed objects, every usual font table,
and files locked against changes that open without a password.  A page that
is only drawn shapes, or a scan, has no words: the text is then empty and
the caller says so.  Everything is capped (pages, unpacked size, time): a
broken or hostile file ends in a PdfError in plain words, never in a hang.
"""
from __future__ import annotations

import hashlib
import re
import struct
import time
import unicodedata
import zlib
from typing import Any

MAX_PAGES = 60
MAX_S = 20.0                       # reading time, all of it
MAX_UNPACKED = 200_000_000         # all streams together
MAX_STREAM = 40_000_000
MAX_OBJECTS = 400_000


class PdfError(ValueError):
    """This file can't be read; the words say why."""


class Ref(tuple):
    """An object somewhere else in the file: (number, generation)."""
    __slots__ = ()


class Name(str):
    __slots__ = ()


class Op(str):
    """A bare word: an operator in a page, or a keyword."""
    __slots__ = ()


# ------------------------------------------------------------ the file's words
_SPACE = b"\x00\t\n\x0c\r "
_TOKEN = re.compile(rb"[\x00\t\n\x0c\r ]*(?:%[^\r\n]*[\x00\t\n\x0c\r ]*)*"
                    rb"(?:(?P<ref>\d{1,10}[\x00\t\n\x0c\r ]+\d{1,5}[\x00\t\n\x0c\r ]+R(?![A-Za-z0-9]))"
                    rb"|(?P<num>[+-]*(?:\d+\.?\d*|\.\d+)(?:-\d+)?)"
                    rb"|/(?P<name>[^\x00\t\n\x0c\r ()<>\[\]{}/%]*)"
                    rb"|(?P<open><<|\[)|(?P<close>>>|\])|(?P<str>\()|<(?P<hex>[0-9A-Fa-f\x00\t\n\x0c\r ]*)>"
                    rb"|(?P<word>[^\x00\t\n\x0c\r ()<>\[\]{}/%]+)|(?P<junk>.))", re.S)
_ESC = {ord("n"): 10, ord("r"): 13, ord("t"): 9, ord("b"): 8, ord("f"): 12}
_STR_STOP = re.compile(rb"[()\\]")
_CLOSE = Op("close")
_END = Op("")


def _string(b: bytes, i: int) -> tuple[bytes, int]:
    """A (string) from just after its bracket."""
    out, depth = bytearray(), 1
    while True:
        m = _STR_STOP.search(b, i)
        if m is None:
            return bytes(out + b[i:]), len(b)
        out += b[i:m.start()]
        i, c = m.end(), b[m.start()]
        if c == 0x28:
            depth += 1
            out.append(c)
        elif c == 0x29:
            depth -= 1
            if not depth:
                return bytes(out), i
            out.append(c)
        else:
            e = b[i:i + 1]
            if not e:
                return bytes(out), i
            if e in b"01234567":
                n = 1
                while n < 3 and b[i + n:i + n + 1] and b[i + n:i + n + 1] in b"01234567":
                    n += 1
                out.append(int(b[i:i + n], 8) & 255)
                i += n
            elif e in b"\r\n":                          # a line cut in two in the file
                i += 2 if b[i:i + 2] == b"\r\n" else 1
            else:
                out.append(_ESC.get(e[0], e[0]))
                i += 1


def _token(b: bytes, i: int, depth: int = 0) -> tuple[Any, int]:
    """The next thing in the file, and where it ends."""
    m = _TOKEN.match(b, i)
    if m is None:
        return _END, len(b)
    kind, i = m.lastgroup, m.end()
    if kind == "num":
        s = m.group("num").lstrip(b"+-")
        neg = m.group("num").startswith(b"-")
        s = s.split(b"-")[0]
        v: Any = float(s) if b"." in s else int(s[:18])
        return (-v if neg else v), i
    if kind == "name":
        raw = m.group("name")
        if b"#" in raw:
            raw = re.sub(rb"#([0-9A-Fa-f]{2})", lambda h: bytes([int(h.group(1), 16)]), raw)
        return Name(raw.decode("latin-1")), i
    if kind == "word":
        w = m.group("word")
        return ({b"true": True, b"false": False, b"null": None}[w] if w in (b"true", b"false", b"null")
                else Op(w.decode("latin-1"))), i
    if kind == "str":
        return _string(b, i)
    if kind == "hex":
        h = re.sub(rb"[^0-9A-Fa-f]", b"", m.group("hex"))
        return bytes.fromhex((h + b"0" * (len(h) % 2)).decode()), i
    if kind == "ref":
        n, g = m.group("ref").split()[:2]
        return Ref((int(n), int(g))), i
    if kind == "open":
        items: list = []
        if depth > 60:
            raise PdfError("this PDF is broken")
        while True:
            v, i = _token(b, i, depth + 1)
            if v is _CLOSE or v is _END:
                break
            items.append(v)
        if m.group("open") == b"[":
            return items, i
        return {k: v for k, v in zip(items[::2], items[1::2]) if isinstance(k, Name)}, i
    if kind == "close":
        return _CLOSE, i
    return Op(m.group("junk").decode("latin-1")), i


# --------------------------------------------------------------- unpacking
def _lzw(data: bytes, early: int) -> bytes:
    table: list[bytes] = []
    out, bits, have, width, prev, size = [], 0, 0, 9, b"", 0
    for byte in data:
        bits = (bits << 8) | byte
        have += 8
        if have < width:
            continue
        have -= width
        code = bits >> have
        bits &= (1 << have) - 1
        if code == 256 or not table:
            table = [bytes([i]) for i in range(256)] + [b"", b""]
            width, prev = 9, b""
            if code == 256:
                continue
        if code == 257:
            break
        if code < len(table):
            got = table[code]
        elif prev:
            got = prev + prev[:1]
        else:
            break
        out.append(got)
        size += len(got)
        if size > MAX_STREAM:
            break
        if prev and len(table) < 4096:
            table.append(prev + got[:1])
        prev = got
        width = min(12, max(9, (len(table) + early).bit_length()))
    return b"".join(out)


def _a85(data: bytes) -> bytes:
    out = bytearray()
    group: list[int] = []
    for c in data:
        if c == 0x7E:
            break
        if c == 0x7A and not group:
            out += b"\0\0\0\0"
        elif 33 <= c <= 117:
            group.append(c - 33)
            if len(group) == 5:
                n = 0
                for g in group:
                    n = n * 85 + g
                out += (n & 0xFFFFFFFF).to_bytes(4, "big")
                group = []
    if len(group) > 1:
        k = len(group)
        n = 0
        for g in group + [84] * (5 - k):
            n = n * 85 + g
        out += (n & 0xFFFFFFFF).to_bytes(4, "big")[:k - 1]
    return bytes(out)


def _runs(data: bytes) -> bytes:
    out, i = bytearray(), 0
    while i < len(data) and data[i] != 128 and len(out) < MAX_STREAM:
        n = data[i]
        if n < 128:
            out += data[i + 1:i + 2 + n]
            i += n + 2
        else:
            out += data[i + 1:i + 2] * (257 - n)
            i += 2
    return bytes(out)


def _inflate(data: bytes) -> bytes:
    for wbits, skip in ((15, 0), (-15, 2), (-15, 0)):
        d = zlib.decompressobj(wbits)
        out = bytearray()
        try:                                             # in steps: a damaged end still gives what came before
            for i in range(skip, len(data), 65536):
                piece = data[i:i + 65536]
                while piece and len(out) < MAX_STREAM:
                    out += d.decompress(piece, 1 << 20)
                    piece = d.unconsumed_tail
        except zlib.error:
            pass
        if out:
            return bytes(out)
    return b""


def _unpredict(data: bytes, parms: dict) -> bytes:
    """Undo the "difference from the row above" step (tables, pictures)."""
    kind = _int(parms.get("Predictor"), 1)
    if kind < 2:
        return data
    bpp = max(1, _int(parms.get("Colors"), 1) * _int(parms.get("BitsPerComponent"), 8) // 8)
    row = (_int(parms.get("Columns"), 1) * _int(parms.get("Colors"), 1) * _int(parms.get("BitsPerComponent"), 8) + 7) // 8
    if row <= 0:
        return data
    out = bytearray()
    if kind == 2:
        for r in range(0, len(data), row):
            line = bytearray(data[r:r + row])
            for i in range(bpp, len(line)):
                line[i] = (line[i] + line[i - bpp]) & 255
            out += line
        return bytes(out)
    above = bytearray(row)
    for r in range(0, len(data), row + 1):
        how, line = data[r], bytearray(data[r + 1:r + 1 + row])
        line += bytes(row - len(line))
        if how == 1:
            for i in range(bpp, row):
                line[i] = (line[i] + line[i - bpp]) & 255
        elif how == 2:
            line = bytearray((a + b) & 255 for a, b in zip(line, above))
        elif how == 3:
            for i in range(row):
                line[i] = (line[i] + (((line[i - bpp] if i >= bpp else 0) + above[i]) >> 1)) & 255
        elif how == 4:
            for i in range(row):
                a, b, c = line[i - bpp] if i >= bpp else 0, above[i], above[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[i] = (line[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        out += line
        above = line
    return bytes(out)


def _int(v: Any, default: int = 0) -> int:
    return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else default


# --------------------------------------------- files locked against changes
# Many makers lock a manual against changes but not against reading: it opens
# with an empty password, as in every PDF reader.  One that asks for a
# password stays shut.
def _rc4(key: bytes, data: bytes) -> bytes:
    s, j = list(range(256)), 0
    for i in range(256):
        j = (j + s[i] + key[i % len(key)]) & 255
        s[i], s[j] = s[j], s[i]
    out, i, j = bytearray(len(data)), 0, 0
    for n, c in enumerate(data):
        i = (i + 1) & 255
        a = s[i]
        j = (j + a) & 255
        b = s[i] = s[j]
        s[j] = a
        out[n] = c ^ s[(a + b) & 255]
    return bytes(out)


def _aes_tables() -> tuple[list[int], list[int], list[list[int]], list[list[int]]]:
    box, inv = [0] * 256, [0] * 256
    p = q = 1
    while True:                                          # (the usual walk through the field)
        p = p ^ ((p << 1) & 255) ^ (0x1B if p & 128 else 0)
        q ^= (q << 1) & 255
        q ^= (q << 2) & 255
        q ^= (q << 4) & 255
        q ^= 0x09 if q & 128 else 0
        x = q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4)
        box[p] = (x ^ 0x63) & 255
        if p == 1:
            break
    box[0] = 0x63
    for i, v in enumerate(box):
        inv[v] = i

    def mul(a: int, b: int) -> int:
        r = 0
        while b:
            if b & 1:
                r ^= a
            a = (a << 1) ^ (0x11B if a & 128 else 0)
            b >>= 1
        return r
    enc: list[list[int]] = []
    dec: list[list[int]] = []
    e0 = [mul(s, 2) << 24 | s << 16 | s << 8 | mul(s, 3) for s in box]
    d0 = [mul(s, 14) << 24 | mul(s, 9) << 16 | mul(s, 13) << 8 | mul(s, 11) for s in inv]
    for t0, to in ((e0, enc), (d0, dec)):
        for r in range(4):
            to.append([(v >> 8 * r | v << (32 - 8 * r)) & 0xFFFFFFFF for v in t0])
    return box, inv, enc, dec


_aes: Any = None


class _Aes:
    """AES in CBC mode, for the two things a locked PDF needs."""

    def __init__(self, key: bytes) -> None:
        global _aes
        _aes = _aes or _aes_tables()
        self.box, self.inv, self.enc, self.dec = _aes
        n = len(key) // 4
        self.rounds = n + 6
        w = list(struct.unpack(f">{n}I", key))
        rc = 1
        for i in range(n, 4 * (self.rounds + 1)):
            t = w[-1]
            if i % n == 0:
                t = self._sub((t << 8 | t >> 24) & 0xFFFFFFFF) ^ rc << 24
                rc = (rc << 1) ^ (0x11B if rc & 128 else 0)
            elif n > 6 and i % n == 4:
                t = self._sub(t)
            w.append(w[i - n] ^ t)
        self.w = w
        self.dw: list[int] | None = None

    def _sub(self, t: int) -> int:
        b = self.box
        return b[t >> 24] << 24 | b[t >> 16 & 255] << 16 | b[t >> 8 & 255] << 8 | b[t & 255]

    def encrypt(self, iv: bytes, data: bytes) -> bytes:
        t0, t1, t2, t3 = self.enc
        w, box, out = self.w, self.box, []
        a, b, c, d = struct.unpack(">4I", iv)
        words = struct.unpack(f">{len(data) // 4}I", data)
        for i in range(0, len(words) - 3, 4):
            a, b, c, d = a ^ words[i] ^ w[0], b ^ words[i + 1] ^ w[1], c ^ words[i + 2] ^ w[2], d ^ words[i + 3] ^ w[3]
            k = 4
            for _ in range(self.rounds - 1):
                a, b, c, d = (t0[a >> 24] ^ t1[b >> 16 & 255] ^ t2[c >> 8 & 255] ^ t3[d & 255] ^ w[k],
                              t0[b >> 24] ^ t1[c >> 16 & 255] ^ t2[d >> 8 & 255] ^ t3[a & 255] ^ w[k + 1],
                              t0[c >> 24] ^ t1[d >> 16 & 255] ^ t2[a >> 8 & 255] ^ t3[b & 255] ^ w[k + 2],
                              t0[d >> 24] ^ t1[a >> 16 & 255] ^ t2[b >> 8 & 255] ^ t3[c & 255] ^ w[k + 3])
                k += 4
            a, b, c, d = ((box[a >> 24] << 24 | box[b >> 16 & 255] << 16 | box[c >> 8 & 255] << 8 | box[d & 255]) ^ w[k],
                          (box[b >> 24] << 24 | box[c >> 16 & 255] << 16 | box[d >> 8 & 255] << 8 | box[a & 255]) ^ w[k + 1],
                          (box[c >> 24] << 24 | box[d >> 16 & 255] << 16 | box[a >> 8 & 255] << 8 | box[b & 255]) ^ w[k + 2],
                          (box[d >> 24] << 24 | box[a >> 16 & 255] << 16 | box[b >> 8 & 255] << 8 | box[c & 255]) ^ w[k + 3])
            out.append(struct.pack(">4I", a, b, c, d))
        return b"".join(out)

    def decrypt(self, iv: bytes, data: bytes) -> bytes:
        t0, t1, t2, t3 = self.dec
        box, inv = self.box, self.inv
        if self.dw is None:                              # the keys the other way round, mixed once
            dw = list(self.w)
            for i in range(4, len(dw) - 4):
                v = dw[i]
                dw[i] = t0[box[v >> 24]] ^ t1[box[v >> 16 & 255]] ^ t2[box[v >> 8 & 255]] ^ t3[box[v & 255]]
            self.dw = dw
        w, top, out = self.dw, 4 * self.rounds, []
        pa, pb, pc, pd = struct.unpack(">4I", iv)
        n = len(data) // 16 * 4
        words = struct.unpack(f">{n}I", data[:n * 4])
        for i in range(0, n, 4):
            a, b, c, d = words[i] ^ w[top], words[i + 1] ^ w[top + 1], words[i + 2] ^ w[top + 2], words[i + 3] ^ w[top + 3]
            k = top - 4
            while k:
                a, b, c, d = (t0[a >> 24] ^ t1[d >> 16 & 255] ^ t2[c >> 8 & 255] ^ t3[b & 255] ^ w[k],
                              t0[b >> 24] ^ t1[a >> 16 & 255] ^ t2[d >> 8 & 255] ^ t3[c & 255] ^ w[k + 1],
                              t0[c >> 24] ^ t1[b >> 16 & 255] ^ t2[a >> 8 & 255] ^ t3[d & 255] ^ w[k + 2],
                              t0[d >> 24] ^ t1[c >> 16 & 255] ^ t2[b >> 8 & 255] ^ t3[a & 255] ^ w[k + 3])
                k -= 4
            out.append(struct.pack(
                ">4I",
                (inv[a >> 24] << 24 | inv[d >> 16 & 255] << 16 | inv[c >> 8 & 255] << 8 | inv[b & 255]) ^ w[0] ^ pa,
                (inv[b >> 24] << 24 | inv[a >> 16 & 255] << 16 | inv[d >> 8 & 255] << 8 | inv[c & 255]) ^ w[1] ^ pb,
                (inv[c >> 24] << 24 | inv[b >> 16 & 255] << 16 | inv[a >> 8 & 255] << 8 | inv[d & 255]) ^ w[2] ^ pc,
                (inv[d >> 24] << 24 | inv[c >> 16 & 255] << 16 | inv[b >> 8 & 255] << 8 | inv[a & 255]) ^ w[3] ^ pd))
            pa, pb, pc, pd = words[i], words[i + 1], words[i + 2], words[i + 3]
        return b"".join(out)


_PAD = bytes.fromhex("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A")
_ASKS = "this PDF asks for a password - open it, save it without one, and give that"


def _hash_r6(word: bytes, salt: bytes, extra: bytes = b"") -> bytes:
    k = hashlib.sha256(word + salt + extra).digest()
    n = 0
    while True:
        e = _Aes(k[:16]).encrypt(k[16:32], (word + k + extra) * 64)
        k = (hashlib.sha256, hashlib.sha384, hashlib.sha512)[sum(e[:16]) % 3](e).digest()
        n += 1
        if n >= 64 and e[-1] <= n - 32:
            return k[:32]


class _Lock:
    """The file's lock, opened with the empty password (or a PdfError)."""

    def __init__(self, enc: dict, ident: bytes) -> None:
        v, r = _int(enc.get("V")), _int(enc.get("R"))
        if enc.get("Filter") not in ("Standard", None) or v not in (1, 2, 4, 5):
            raise PdfError("this PDF is locked in a way Haze can't open")
        own, user = enc.get("O") or b"", enc.get("U") or b""
        self.how = "rc4"
        size = max(5, min(16, _int(enc.get("Length"), 40) // 8)) if v > 1 else 5
        if v >= 4:
            cf = (enc.get("CF") or {}).get(enc.get("StmF") or "Identity")
            method = cf.get("CFM") if isinstance(cf, dict) else None
            self.how = {"V2": "rc4", "AESV2": "aes", "AESV3": "aes256"}.get(str(method), "none")
            size = 16
        if v == 5:
            if r >= 6:
                ok, mid = _hash_r6(b"", user[32:40]) == user[:32], _hash_r6(b"", user[40:48])
            else:
                ok, mid = hashlib.sha256(user[32:40]).digest() == user[:32], hashlib.sha256(user[40:48]).digest()
            if not ok:
                raise PdfError(_ASKS)
            self.key = _Aes(mid).decrypt(bytes(16), (enc.get("UE") or b"")[:32])
            return
        h = hashlib.md5(_PAD + own[:32] + struct.pack("<I", _int(enc.get("P")) & 0xFFFFFFFF) + ident)
        if r >= 4 and enc.get("EncryptMetadata") is False:
            h.update(b"\xff\xff\xff\xff")
        key = h.digest()
        for _ in range(50 if r >= 3 else 0):
            key = hashlib.md5(key[:size]).digest()
        self.key = key[:size]
        if r >= 3:
            want = _rc4(self.key, hashlib.md5(_PAD + ident).digest())
            for i in range(1, 20):
                want = _rc4(bytes(b ^ i for b in self.key), want)
            ok = want == user[:16]
        else:
            ok = _rc4(self.key, _PAD) == user[:32]
        if not ok:
            raise PdfError(_ASKS)

    def open(self, data: bytes, num: int, gen: int) -> bytes:
        if self.how == "none":
            return data
        key = self.key
        if self.how != "aes256":
            key = hashlib.md5(key + struct.pack("<I", num)[:3] + struct.pack("<I", gen)[:2]
                              + (b"sAlT" if self.how == "aes" else b"")).digest()[:min(16, len(key) + 5)]
        if self.how == "rc4":
            return _rc4(key, data)
        if len(data) < 32:
            return b""
        out = _Aes(key).decrypt(data[:16], data[16:])
        return out[:-out[-1]] if out and 1 <= out[-1] <= 16 else out


# --------------------------------------------------------------- the file
class Pdf:
    """The file's objects, found by walking through it: a broken index (many
    manuals have one) then doesn't matter."""

    def __init__(self, data: bytes) -> None:
        if b"%PDF-" not in data[:1024]:
            raise PdfError("that isn't a PDF")
        self.data = data
        self.until = time.monotonic() + MAX_S
        self.unpacked = 0
        self.lock: _Lock | None = None
        self.where: dict[int, tuple[int, int, int]] = {}     # number -> (start, gen, container or -1)
        self.cache: dict[int, Any] = {}
        self.packs: dict[int, dict[int, Any]] = {}
        self.trailer: dict = {}
        self._walk()
        enc = self.get(self.trailer.get("Encrypt"))
        if isinstance(enc, dict):
            ident = self.get(self.trailer.get("ID"))
            enc = {k: self.get(v) for k, v in enc.items()}
            self.lock = _Lock(enc, ident[0] if isinstance(ident, list) and ident and isinstance(ident[0], bytes) else b"")
            self.cache.clear()
        self._open_packs()

    def _walk(self) -> None:
        d, i = self.data, 0
        find = re.compile(rb"(?<![0-9])(\d{1,10})[\x00\t\n\x0c\r ]+(\d{1,5})[\x00\t\n\x0c\r ]+obj\b|\btrailer\b")
        self.holders: list[int] = []
        while True:
            m = find.search(d, i)
            if m is None or len(self.where) > MAX_OBJECTS:
                break
            i = m.end()
            if self.late():
                raise PdfError("this PDF is broken")
            if m.group(1) is None:
                got, _ = _token(d, i)
                if isinstance(got, dict):
                    self._trailer(got)
                continue
            num = int(m.group(1))
            self.where[num] = (i, int(m.group(2)), -1)
            head = d[i:i + 4000].split(b"stream", 1)
            if len(head) == 2 and b"endobj" not in head[0]:
                if b"ObjStm" in head[0]:
                    self.holders.append(num)
                info, end = _token(d, i)
                if isinstance(info, dict):
                    if info.get("Type") == "XRef":
                        self._trailer(info)
                    size = info.get("Length")
                    # (nothing inside a stream is an object of the file)
                    if isinstance(size, int) and d[end + size:end + size + 40].find(b"endstream") >= 0:
                        i = end + size
                    else:
                        i = max(i, d.find(b"endstream", end))

    def _trailer(self, t: dict) -> None:
        for k in ("Root", "Encrypt", "ID", "Info"):
            if t.get(k) is not None:
                self.trailer[k] = t[k]

    def _open_packs(self) -> None:
        for num in self.holders:
            start = self.where.get(num, (0, 0, -1))[0]
            info, raw = self.stream(Ref((num, 0)))
            n, first = _int(self.get(info.get("N"))), _int(self.get(info.get("First")))
            if not raw or not first:
                continue
            heads = re.findall(rb"\d+", raw[:first])[:2 * min(n, MAX_OBJECTS)]
            box: dict[int, Any] = {}
            for a, b in zip(heads[::2], heads[1::2]):
                onum = int(a)
                old = self.where.get(onum)
                if old is None or old[0] < start:        # the later one in the file is the one that counts
                    box[onum] = first + int(b)
                    self.where[onum] = (start, 0, num)
            self.packs[num] = {"raw": raw, **box}        # type: ignore[dict-item]
        self.cache = {k: v for k, v in self.cache.items() if self.where.get(k, (0, 0, -1))[2] == -1}

    def get(self, v: Any, depth: int = 0) -> Any:
        """The thing itself, for a pointer to it."""
        while isinstance(v, Ref):
            num = v[0]
            if num in self.cache:
                v = self.cache[num]
                break
            at = self.where.get(num)
            if at is None or depth > 20:
                return None
            if at[2] >= 0:
                box = self.packs.get(at[2]) or {}
                v = _token(box["raw"], box[num])[0] if num in box else None   # type: ignore[index]
            else:
                v = _token(self.data, at[0])[0]
            self.cache[num] = v
            depth += 1
        return v

    def stream(self, ref: Any, picture: bool = False) -> tuple[dict, bytes]:
        """(its description, its bytes unpacked).  picture: stop before a
        picture's own packing (JPEG...); `_left` in the description names it."""
        if not isinstance(ref, Ref):
            return {}, b""
        at = self.where.get(ref[0])
        if at is None or at[2] >= 0:
            return {}, b""
        info, end = _token(self.data, at[0])
        m = re.compile(rb"[\x00\t\n\x0c\r ]*stream(\r\n|\n|\r)?").match(self.data, end)
        if not isinstance(info, dict) or m is None:
            return info if isinstance(info, dict) else {}, b""
        size = _int(self.get(info.get("Length")), -1)
        start = m.end()
        if size < 0 or self.data[start + size:start + size + 40].find(b"endstream") < 0:
            stop = self.data.find(b"endstream", start)
            size = (stop if stop >= 0 else len(self.data)) - start
        raw = self.data[start:start + size]
        if self.lock is not None and info.get("Type") != "XRef":
            raw = self.lock.open(raw, ref[0], at[1])
        filters = self.get(info.get("Filter", info.get("F")))
        parms = self.get(info.get("DecodeParms", info.get("DP")))
        filters = filters if isinstance(filters, list) else [filters] if filters else []
        parms = parms if isinstance(parms, list) else [parms]
        info = dict(info)
        for k, f in enumerate(filters):
            f = str(self.get(f))
            p = self.get(parms[k]) if k < len(parms) else None
            p = {a: self.get(b) for a, b in p.items()} if isinstance(p, dict) else {}
            if f in ("FlateDecode", "Fl"):
                raw = _unpredict(_inflate(raw), p)
            elif f in ("LZWDecode", "LZW"):
                raw = _unpredict(_lzw(raw, _int(p.get("EarlyChange"), 1)), p)
            elif f in ("ASCII85Decode", "A85"):
                raw = _a85(raw)
            elif f in ("ASCIIHexDecode", "AHx"):
                h = re.sub(rb"[^0-9A-Fa-f]", b"", raw.split(b">")[0])
                raw = bytes.fromhex((h + b"0" * (len(h) % 2)).decode())
            elif f in ("RunLengthDecode", "RL"):
                raw = _runs(raw)
            elif f != "Crypt":
                info["_left"] = f
                if not picture:
                    raw = b""
                break
            self._count(len(raw))
        return info, raw

    def _count(self, n: int) -> None:
        self.unpacked += n
        if self.unpacked > MAX_UNPACKED:
            raise PdfError("this PDF unpacks to far too much")

    def late(self) -> bool:
        return time.monotonic() > self.until

    def pages(self) -> list[dict]:
        """The pages in order, each with what it inherits."""
        out: list[dict] = []
        seen: set = set()
        root = self.get(self.trailer.get("Root"))
        if not isinstance(root, dict):
            root = next((o for o in (self.get(Ref((n, 0))) for n in list(self.where))
                         if isinstance(o, dict) and o.get("Type") == "Catalog"), {})

        def down(ref: Any, kept: dict, depth: int) -> None:
            if depth > 40 or (isinstance(ref, Ref) and ref in seen) or len(out) > 5000:
                return
            if isinstance(ref, Ref):
                seen.add(ref)
            node = self.get(ref)
            if not isinstance(node, dict):
                return
            kept = {**kept, **{k: node[k] for k in ("Resources", "MediaBox", "Rotate") if k in node}}
            kids = self.get(node.get("Kids"))
            if isinstance(kids, list):
                for kid in kids:
                    down(kid, kept, depth + 1)
            else:
                out.append({**node, **kept})
        down(root.get("Pages"), {}, 0)
        if not out:                                      # no index of pages left: take them as they come
            for n in sorted(self.where):
                o = self.get(Ref((n, 0)))
                if isinstance(o, dict) and o.get("Type") == "Page":
                    out.append(o)
        return out


# --------------------------------------------------------------- the letters
_GLYPHS = {
    "space": " ", "exclam": "!", "quotedbl": '"', "numbersign": "#", "dollar": "$", "percent": "%", "ampersand": "&",
    "quotesingle": "'", "quoteright": "’", "quoteleft": "‘", "parenleft": "(", "parenright": ")", "asterisk": "*",
    "plus": "+", "comma": ",", "hyphen": "-", "minus": "-", "period": ".", "slash": "/", "zero": "0", "one": "1",
    "two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9",
    "colon": ":", "semicolon": ";", "less": "<", "equal": "=", "greater": ">", "question": "?", "at": "@",
    "bracketleft": "[", "backslash": "\\", "bracketright": "]", "asciicircum": "^", "underscore": "_", "grave": "`",
    "braceleft": "{", "bar": "|", "braceright": "}", "asciitilde": "~", "endash": "–", "emdash": "—", "bullet": "•",
    "quotedblleft": "“", "quotedblright": "”", "ellipsis": "…", "degree": "°", "fi": "fi", "fl": "fl", "ff": "ff",
    "ffi": "ffi", "ffl": "ffl", "germandbls": "ß", "ae": "æ", "AE": "Æ", "oslash": "ø", "Oslash": "Ø", "oe": "œ", "OE": "Œ",
    "copyright": "©", "registered": "®", "trademark": "™", "plusminus": "±", "multiply": "×", "divide": "÷",
    "onehalf": "½", "onequarter": "¼", "threequarters": "¾", "mu": "µ", "Omega": "Ω", "section": "§", "euro": "€", "Euro": "€",
    "nbspace": " ", "nonbreakingspace": " ", "sfthyphen": "-", "guillemotleft": "«", "guillemotright": "»",
    "exclamdown": "¡", "questiondown": "¿", "periodcentered": "·", "dotlessi": "ı", "arrowright": "→", "arrowleft": "←",
    "arrowboth": "↔", "lessequal": "≤", "greaterequal": "≥", "quotesinglbase": "‚", "quotedblbase": "„", "fraction": "/",
    "ordfeminine": "ª", "ordmasculine": "º", "sterling": "£", "yen": "¥", "cent": "¢", "currency": "¤", "brokenbar": "¦",
    "onesuperior": "¹", "twosuperior": "²", "threesuperior": "³", "macron": "¯", "acute": "´", "cedilla": "¸",
    "dieresis": "¨", "paragraph": "¶", "logicalnot": "¬", "dagger": "†", "daggerdbl": "‡", "eth": "ð", "Eth": "Ð",
    "thorn": "þ", "Thorn": "Þ", "lslash": "ł", "Lslash": "Ł"}
_ACCENTS = {"acute": "\u0301", "grave": "\u0300", "circumflex": "\u0302", "dieresis": "\u0308", "tilde": "\u0303",
            "ring": "\u030a", "cedilla": "\u0327", "caron": "\u030c", "ogonek": "\u0328", "macron": "\u0304",
            "breve": "\u0306", "dotaccent": "\u0307", "hungarumlaut": "\u030b"}


def _glyph(name: str) -> str:
    """A letter by its name in the font: "eacute" -> "é", "uni00B0" -> "°"."""
    if name in _GLYPHS:
        return _GLYPHS[name]
    if len(name) == 1:
        return name
    m = re.fullmatch(r"([A-Za-z])([a-z]{4,12})", name)
    if m and m.group(2) in _ACCENTS:
        return unicodedata.normalize("NFC", m.group(1) + _ACCENTS[m.group(2)])
    m = re.match(r"(?:uni([0-9A-Fa-f]{4})|u([0-9A-Fa-f]{4,6})(?![0-9A-Za-z]))", name)
    if m:
        n = int(m.group(1) or m.group(2), 16)
        return chr(n) if n < 0x110000 and not 0xD800 <= n < 0xE000 else ""
    return _glyph(name.split(".")[0]) if "." in name[1:] else ""


def _utf16(b: bytes) -> str:
    return b.decode("utf-16-be", "ignore").replace("\x00", "")


def _words(s: bytes) -> str:
    """A text in the file itself (its title, what a shape says)."""
    return _utf16(s[2:]) if s[:2] == b"\xfe\xff" else s.decode("cp1252", "ignore")


class Font:
    """One font of a page: its codes into letters, and how wide they are."""

    def __init__(self, pdf: Pdf, spec: dict) -> None:
        g = pdf.get
        self.map: dict[bytes, str] = {}
        self.lens: set[int] = set()
        self.wide = spec.get("Subtype") == "Type0"
        self.names: dict[int, str] = {}
        self.widths: dict[int, float] = {}
        self.usual = 0.5
        self.scale = 0.001
        self.codec = "cp1252"
        self.ucs2 = False
        enc = g(spec.get("Encoding"))
        if spec.get("ToUnicode") is not None:
            self._cmap(pdf.stream(spec["ToUnicode"])[1])
        if self.wide:
            kids = g(spec.get("DescendantFonts"))
            kid = g(kids[0]) if isinstance(kids, list) and kids else None
            kid = kid if isinstance(kid, dict) else {}
            self.usual = _num(g(kid.get("DW")), 1000.0) / 1000
            self._cid_widths(g, g(kid.get("W")))
            self.ucs2 = isinstance(enc, str) and ("UCS2" in enc or "UTF16" in enc)
            self.lens = self.lens or {2}
            return
        base = enc.get("BaseEncoding") if isinstance(enc, dict) else enc
        self.codec = "mac_roman" if g(base) == "MacRomanEncoding" else "cp1252"
        if isinstance(enc, dict):
            code = 0
            for x in g(enc.get("Differences")) or []:
                x = g(x)
                if isinstance(x, (int, float)):
                    code = int(x)
                elif isinstance(x, Name):
                    self.names[code] = _glyph(x)
                    code += 1
        first = _int(g(spec.get("FirstChar")))
        if spec.get("Subtype") == "Type3":
            fm = g(spec.get("FontMatrix"))
            self.scale = abs(_num(g(fm[0]), 0.001)) if isinstance(fm, list) and fm else 0.001
        ws = g(spec.get("Widths"))
        for k, w in enumerate(ws if isinstance(ws, list) else []):
            self.widths[first + k] = _num(g(w), 500.0) * self.scale
        self.lens = {1}

    def _cid_widths(self, g: Any, w: Any) -> None:
        w = [g(x) for x in w] if isinstance(w, list) else []
        i = 0
        while i < len(w) - 1 and len(self.widths) < 70000:
            if isinstance(w[i + 1], list):
                for k, v in enumerate(w[i + 1]):
                    self.widths[_int(w[i]) + k] = _num(g(v), 1000.0) / 1000
                i += 2
            elif i + 2 < len(w):
                for c in range(_int(w[i]), min(_int(w[i + 1]), 65535) + 1):
                    self.widths[c] = _num(w[i + 2], 1000.0) / 1000
                i += 3
            else:
                break

    def _cmap(self, raw: bytes) -> None:
        """The table that says which letter a code is ("ToUnicode")."""
        hx = rb"<([0-9A-Fa-f\s]*)>"

        def by(h: bytes) -> bytes:
            h = re.sub(rb"\s", b"", h)
            return bytes.fromhex((h + b"0" * (len(h) % 2)).decode())
        for part in re.findall(rb"begincodespacerange(.*?)endcodespacerange", raw, re.S):
            self.lens |= {len(by(a)) for a in re.findall(hx, part)}
        for part in re.findall(rb"beginbfchar(.*?)endbfchar", raw, re.S):
            for a, b in re.findall(hx + rb"\s*" + hx, part):
                self.map[by(a)] = _utf16(by(b))
        for part in re.findall(rb"beginbfrange(.*?)endbfrange", raw, re.S):
            for a, b, c, many in re.findall(hx + rb"\s*" + hx + rb"\s*(?:" + hx + rb"|\[(.*?)\])", part, re.S):
                lo, hi, size = int.from_bytes(by(a), "big"), int.from_bytes(by(b), "big"), len(by(a))
                if many:
                    for k, x in enumerate(re.findall(hx, many)[:65536]):
                        self.map[(lo + k).to_bytes(size + 1, "big")[-size:]] = _utf16(by(x))
                    continue
                to = by(c)
                if not to or not size:
                    continue
                last = int.from_bytes(to[-2:], "big")
                for k in range(min(hi - lo, 65535) + 1):
                    self.map[(lo + k).to_bytes(size + 1, "big")[-size:]] = _utf16(
                        to[:-2] + ((last + k) & 0xFFFF).to_bytes(2, "big"))
        self.lens.discard(0)

    def letters(self, s: bytes) -> list[tuple[str, float, bool]]:
        """[(letter, width in ems, is it the one-byte space)]"""
        out = []
        i, n = 0, len(s)
        sizes = sorted(self.lens, reverse=True)
        while i < n:
            if not self.wide:
                code, size = s[i], 1
                key = s[i:i + 1]
                t = self.map.get(key)
                if t is None:
                    t = self.names.get(code)
                if t is None:
                    t = key.decode(self.codec, "ignore") if code >= 32 else ""
            else:
                size = next((z for z in sizes if s[i:i + z] in self.map), min(sizes[-1], n - i) or 1)
                key = s[i:i + size]
                code = int.from_bytes(key, "big")
                t = self.map.get(key)
                if t is None:
                    t = _utf16(key) if self.ucs2 else ""
            out.append((t, self.widths.get(code, self.usual), size == 1 and code == 32))
            i += size
        return out


def _num(v: Any, default: float = 0.0) -> float:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else default


# --------------------------------------------------------------- a page
def _mul(a: tuple, b: tuple) -> tuple:
    return (a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
            a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5])


_ONE = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
_TURN = {90: (0.0, -1.0, 1.0, 0.0, 0.0, 0.0), 180: (-1.0, 0.0, 0.0, -1.0, 0.0, 0.0), 270: (0.0, 1.0, -1.0, 0.0, 0.0, 0.0)}


class _Page:
    """Runs a page's drawing orders and keeps where each piece of text went."""

    def __init__(self, pdf: Pdf, fonts: dict) -> None:
        self.pdf, self.fonts = pdf, fonts
        self.bits: list[tuple[float, float, float, float, str]] = []   # x, y, x end, size, text
        self.side: list[tuple[float, float, float, float, str]] = []   # text that runs up the page

    def font(self, res: dict, name: Any) -> Font | None:
        table = self.pdf.get(res.get("Font"))
        ref = table.get(name) if isinstance(table, dict) else None
        key = ref if isinstance(ref, Ref) else id(ref)
        if key not in self.fonts:
            spec = self.pdf.get(ref)
            self.fonts[key] = Font(self.pdf, spec) if isinstance(spec, dict) else None
        return self.fonts[key]

    def run(self, raw: bytes, res: dict, ctm: tuple, depth: int = 0) -> None:
        if b"BT" not in raw and b"Do" not in raw:
            return
        args: list = []
        saved: list = []
        font: Font | None = None
        size = lead = gap = word = rise = 0.0
        squash = 1.0
        tm = line = _ONE
        # letters drawn as one shape ("fi", a raised colon) say what they are:
        # [the words, were they written yet], or None for an ordinary mark
        marks: list[list | None] = []
        i, steps, end = 0, 0, len(raw)

        def show(s: Any) -> None:
            nonlocal tm
            if not isinstance(s, bytes) or font is None:
                return
            text, x = [], 0.0
            for t, w, blank in font.letters(s):
                text.append(t)
                x += (w * size + gap + (word if blank else 0.0)) * squash
            m = _mul((1.0, 0.0, 0.0, 1.0, 0.0, rise), _mul(tm, ctm))
            tm = _mul((1.0, 0.0, 0.0, 1.0, x, 0.0), tm)
            words = "".join(text)
            said = next((k for k in marks if k), None)
            if said:
                words, said[0] = said[0], ""
                if not words and self.bits and said[1]:    # (more of the same shape: it only gets wider)
                    b = self.bits[-1]
                    self.bits[-1] = (b[0], b[1], max(b[2], m[4] + x * m[0]), b[3], b[4])
                said[1] = said[1] or bool(words)
            if words:
                ex, ey = m[4] + x * m[0], m[5] + x * m[1]
                tall = (m[2] ** 2 + m[3] ** 2) ** 0.5 * abs(size)
                if abs(ex - m[4]) >= abs(ey - m[5]):
                    self.bits.append((min(m[4], ex), m[5], max(m[4], ex), tall, words))
                else:
                    self.side.append((m[5], -m[4], ey, tall, words))

        while i < end:
            v, i = _token(raw, i)
            if type(v) is not Op:
                args.append(v)
                if len(args) > 200:
                    del args[:100]
                continue
            steps += 1
            if steps % 2000 == 0 and self.pdf.late():
                return
            n = [_num(a) for a in args[-6:]]
            if v == "Tj" and args:
                show(args[-1])
            elif v == "TJ" and args and isinstance(args[-1], list):
                for a in args[-1]:
                    if isinstance(a, bytes):
                        show(a)
                    else:
                        tm = _mul((1.0, 0.0, 0.0, 1.0, -_num(a) / 1000 * size * squash, 0.0), tm)
            elif v == "Tf" and len(args) >= 2:
                font, size = self.font(res, args[-2]), n[-1]
            elif v in ("Td", "TD") and len(n) >= 2:
                line = tm = _mul((1.0, 0.0, 0.0, 1.0, n[-2], n[-1]), line)
                lead = -n[-1] if v == "TD" else lead
            elif v == "Tm" and len(n) == 6:
                line = tm = (n[0], n[1], n[2], n[3], n[4], n[5])
            elif v == "T*":
                line = tm = _mul((1.0, 0.0, 0.0, 1.0, 0.0, -lead), line)
            elif v in ("'", '"') and args:
                if v == '"' and len(n) >= 3:
                    word, gap = n[-3], n[-2]
                line = tm = _mul((1.0, 0.0, 0.0, 1.0, 0.0, -lead), line)
                show(args[-1])
            elif v in ("BDC", "BMC"):
                what = args[-1].get("ActualText") if args and isinstance(args[-1], dict) else None
                marks.append([_words(what), False] if isinstance(what, bytes) and len(marks) < 100 else None)
            elif v == "EMC" and marks:
                marks.pop()
            elif v == "BT":
                line = tm = _ONE
            elif v == "Tc" and n:
                gap = n[-1]
            elif v == "Tw" and n:
                word = n[-1]
            elif v == "TL" and n:
                lead = n[-1]
            elif v == "Tz" and n:
                squash = n[-1] / 100
            elif v == "Ts" and n:
                rise = n[-1]
            elif v == "q":
                if len(saved) < 500:
                    saved.append((ctm, font, size, lead, gap, word, rise, squash))
            elif v == "Q" and saved:
                ctm, font, size, lead, gap, word, rise, squash = saved.pop()
            elif v == "cm" and len(n) == 6:
                ctm = _mul(tuple(n), ctm)
            elif v == "Do" and args and depth < 6:
                things = self.pdf.get(res.get("XObject"))
                ref = things.get(args[-1]) if isinstance(things, dict) else None
                info = self.pdf.get(ref)
                if isinstance(info, dict) and info.get("Subtype") == "Form" and not self.pdf.late():
                    info, body = self.pdf.stream(ref)
                    mx = self.pdf.get(info.get("Matrix"))
                    own = self.pdf.get(info.get("Resources"))
                    self.run(body, own if isinstance(own, dict) else res,
                             _mul(tuple(_num(self.pdf.get(a)) for a in mx), ctm) if isinstance(mx, list) and len(mx) == 6 else ctm,
                             depth + 1)
            elif v == "ID":                              # a small picture in the page itself: skip it
                stop = re.compile(rb"[\x00\t\n\x0c\r ]EI(?=[\x00\t\n\x0c\r ]|$)").search(raw, i)
                i = stop.end() if stop else end
            args.clear()

    def lines(self) -> list[str]:
        return _lines(self.bits) + _lines(self.side)


def _lines(bits: list) -> list[str]:
    """Pieces of text -> the page's lines, read across; a wide gap (the next
    cell of a table) becomes two spaces."""
    rows: list[list] = []
    for b in sorted(bits, key=lambda b: -b[1]):
        # (the last few rows: a small raised letter lies between two)
        near = next((r for r in reversed(rows[-3:]) if abs(r[0][1] - b[1]) <= 0.35 * max(2.0, min(r[0][3], b[3]))), None)
        if near is None:
            rows.append([b])
        else:
            near.append(b)
    out = []
    for r in rows:
        r.sort(key=lambda b: b[0])
        text, at, tall = "", None, 0.0
        drawn: list = []
        for x, y, xe, size, s in r:
            # bold faked by printing the same words twice, a hair apart
            if any(s == s2 and abs(x - x2) < 0.12 * max(size, 1.0) for x2, s2 in drawn[-4:]):
                continue
            drawn.append((x, s))
            if at is not None:
                space = (x - at) / max(1.0, min(size, tall) or size)
                if space > 0.9:
                    text = text.rstrip(" ") + "  "
                elif space > 0.17 and not text.endswith(" ") and not s.startswith(" "):
                    text += " "
            text += s
            at, tall = max(xe, at or xe), size
        text = re.sub(r"[\x00-\x08\x0b-\x1f\u00ad\ufeff\u200b-\u200f]", "", text.replace("\u00a0", " ").replace("\t", "  "))
        text = re.sub(r" {3,}", "  ", text).strip()
        if text:
            out.append(text)
    return out


def _content(pdf: Pdf, page: dict) -> bytes:
    c = page.get("Contents")
    c = c if isinstance(pdf.get(c), dict) else pdf.get(c)
    return b"\n".join(pdf.stream(r)[1] for r in (c if isinstance(c, list) else [c]))


def read(data: bytes, max_pages: int = MAX_PAGES) -> dict:
    """{text, pages, read, title} of a PDF; the text is empty for a scan."""
    try:
        pdf = Pdf(data)
        pages = pdf.pages()
        if not pages:
            raise PdfError("this PDF has no pages Haze can read")
        fonts: dict = {}
        out, done = [], 0
        for page in pages[:max_pages]:
            if pdf.late():
                break
            p = _Page(pdf, fonts)
            res = pdf.get(page.get("Resources"))
            turn = _TURN.get(_int(pdf.get(page.get("Rotate"))) % 360, _ONE)
            p.run(_content(pdf, page), res if isinstance(res, dict) else {}, turn)
            out.append("\n".join(p.lines()))
            done += 1
        info = pdf.get(pdf.trailer.get("Info"))
        title = pdf.get(info.get("Title")) if isinstance(info, dict) else None
        if isinstance(title, bytes) and pdf.lock is None:
            words = _words(title)
        else:
            words = ""
        return {"text": "\n\n".join(t for t in out if t).strip(), "pages": len(pages), "read": done,
                "title": re.sub(r"\s+", " ", words).strip()[:160]}
    except PdfError:
        raise
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, RecursionError,
            struct.error, MemoryError) as exc:
        raise PdfError("this PDF is broken - Haze can't read it") from exc


# --------------------------------------------------------------- its pictures
def _png(width: int, height: int, channels: int, bits: int, rows: bytes) -> bytes:
    def part(kind: bytes, body: bytes) -> bytes:
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    row = (width * channels * bits + 7) // 8
    packed = zlib.compress(b"".join(b"\0" + rows[i * row:(i + 1) * row] for i in range(height)), 6)
    return (b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", width, height, bits, 2 if channels == 3 else 0, 0, 0, 0))
            + part(b"IDAT", packed) + part(b"IEND", b""))


def pictures(data: bytes, limit: int = 12, max_bytes: int = 6_000_000) -> list[dict]:
    """[{page, mime, data}] of the big pictures on the pages, in order: a
    scanned page is one.  Only kinds an AI takes (JPEG, or made into PNG)."""
    out: list[dict] = []
    try:
        pdf = Pdf(data)
        seen: set = set()
        for k, page in enumerate(pdf.pages()[:MAX_PAGES], start=1):
            res = pdf.get(page.get("Resources"))
            things = pdf.get(res.get("XObject")) if isinstance(res, dict) else None
            for ref in (things.values() if isinstance(things, dict) else []):
                if len(out) >= limit or pdf.late():
                    return out
                info = pdf.get(ref)
                if not isinstance(info, dict) or info.get("Subtype") != "Image" or ref in seen:
                    continue
                seen.add(ref)
                w, h = _int(pdf.get(info.get("Width"))), _int(pdf.get(info.get("Height")))
                if w < 500 or h < 200 or w * h > 60_000_000:
                    continue                             # a logo, a line
                info, raw = pdf.stream(ref, picture=True)
                left = info.get("_left")
                if left in ("DCTDecode", "DCT"):
                    mime = "image/jpeg"
                elif left is None:
                    space = pdf.get(info.get("ColorSpace"))
                    if isinstance(space, list) and space and space[0] == "ICCBased":
                        n = _int(pdf.get((pdf.get(space[1]) or {}).get("N")))
                    else:
                        n = {"DeviceRGB": 3, "CalRGB": 3, "DeviceGray": 1, "CalGray": 1}.get(
                            str(space[0] if isinstance(space, list) and space else space), 0)
                    bits = _int(pdf.get(info.get("BitsPerComponent")), 8)
                    if n not in (1, 3) or bits not in (1, 2, 4, 8) or (n == 3 and bits != 8):
                        continue
                    mime, raw = "image/png", _png(w, h, n, bits, raw)
                else:
                    continue                             # (fax and JPEG 2000 scans: no AI takes them)
                if len(raw) <= max_bytes:
                    out.append({"page": k, "mime": mime, "data": raw})
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, RecursionError,
            struct.error, MemoryError):
        pass
    return out
