"""Files the screens send to keep: floor plans, models of the room, music, and clips for
the LED screens.  Each is checked by what is in it, never by its name, and kept
under a name made from its content."""
from __future__ import annotations

import base64
import binascii
import hashlib
import os
import time as _time
from pathlib import Path

from app import config


# GDTF archives arrive as base64 in a JSON body; a big profile is a few MB.
MAX_BODY = 30 * 1024 * 1024


# Floor plans (an image, or a PDF page the browser rendered to PNG) are
# stored content-addressed beside the show data; the venue keeps only the id.
_UNDERLAY_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp"}


_UNDERLAY_MAX = 15 * 1024 * 1024


def _underlay_dir() -> Path:
    return config.DATA / "underlays"


def save_underlay(body: dict) -> dict:
    raw = str(body.get("data") or "")
    if raw.startswith("data:"):
        raw = raw.split(",", 1)[-1]
    try:
        data = base64.b64decode(raw, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError(f"floor plan is not valid base64: {exc}") from exc
    if not data or len(data) > _UNDERLAY_MAX:
        raise ValueError("floor plan must be an image under 15 MB")
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        ext = ".png"
    elif data[:3] == b"\xff\xd8\xff":
        ext = ".jpg"
    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        ext = ".webp"
    else:
        raise ValueError("floor plan must be PNG, JPEG or WebP "
                         "(a PDF is rendered to an image in the browser)")
    ident = hashlib.sha256(data).hexdigest()[:32]
    folder = _underlay_dir()
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (ident + ext)).write_bytes(data)
    return {"id": ident, "bytes": len(data), "type": ext[1:]}


# A 3D model of the room (Arrange -> Draw -> 3D model of the room), kept by
# its hash like a floor plan.  glTF must have its data inside (a .glb, or a
# .gltf with embedded buffers): a separate .bin could not come with it.
_SHELL_TYPES = {".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".obj": "text/plain",
                ".stl": "model/stl", ".dae": "model/vnd.collada+xml"}


_SHELL_MAX = 20 * 1024 * 1024


def _shell_dir() -> Path:
    return config.DATA / "room_models"


def save_shell(body: dict) -> dict:
    raw = str(body.get("data") or "")
    if raw.startswith("data:"):
        raw = raw.split(",", 1)[-1]
    try:
        data = base64.b64decode(raw, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError(f"the model is not valid base64: {exc}") from exc
    if not data or len(data) > _SHELL_MAX:
        raise ValueError("a room model must be under 20 MB (export it with fewer details, or as a .glb)")
    head = data[:2048].lstrip(b"\xef\xbb\xbf \t\r\n")
    if data[:4] == b"glTF":
        ext = ".glb"
    elif head[:1] == b"{" and b'"asset"' in data[:200000]:
        if b'"uri"' in data and b'"uri":"data:' not in data.replace(b" ", b"") and b".bin" in data:
            raise ValueError("this .gltf keeps its data in a separate .bin file: export a .glb (one file) instead")
        ext = ".gltf"
    elif b"<COLLADA" in head or (head[:5] == b"<?xml" and b"COLLADA" in data[:4096]):
        ext = ".dae"
    elif head[:5].lower() == b"solid" or (len(data) > 84 and len(data) == 84 + 50 * int.from_bytes(data[80:84], "little")):
        ext = ".stl"
    elif any(line.startswith((b"v ", b"f ", b"o ", b"g ", b"mtllib")) for line in head.splitlines()):
        ext = ".obj"
    else:
        raise ValueError("a room model is a .glb / .gltf, .obj, .stl or .dae (SketchUp: File -> Export -> 3D Model -> COLLADA)")
    ident = hashlib.sha256(data).hexdigest()[:32]
    folder = _shell_dir()
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (ident + ext)).write_bytes(data)
    return {"id": ident, "bytes": len(data), "type": ext[1:]}


def shell_path(ident: str) -> Path | None:
    ident = "".join(ch for ch in ident if ch.isalnum())[:64]
    if not ident:
        return None
    for ext in _SHELL_TYPES:
        p = _shell_dir() / (ident + ext)
        if p.is_file():
            return p
    return None


# Show audio for the timeline, stored the same way.
_AUDIO_TYPES = {".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
                ".m4a": "audio/mp4", ".flac": "audio/flac"}


def save_audio(body: dict) -> dict:
    raw = str(body.get("data") or "")
    if raw.startswith("data:"):
        raw = raw.split(",", 1)[-1]
    try:
        data = base64.b64decode(raw, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError(f"audio is not valid base64: {exc}") from exc
    if not data or len(data) > MAX_BODY:
        raise ValueError("audio must be under 22 MB")
    if data[:3] == b"ID3" or data[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        ext = ".mp3"
    elif data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        ext = ".wav"
    elif data[:4] == b"OggS":
        ext = ".ogg"
    elif data[:4] == b"fLaC":
        ext = ".flac"
    elif data[4:8] == b"ftyp":
        ext = ".m4a"
    else:
        raise ValueError("audio must be MP3, WAV, OGG, FLAC or M4A")
    ident = hashlib.sha256(data).hexdigest()[:32]
    folder = config.DATA / "audio"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (ident + ext)).write_bytes(data)
    return {"id": ident, "bytes": len(data), "type": ext[1:]}


def audio_path(ident: str) -> Path | None:
    ident = "".join(ch for ch in ident if ch.isalnum())[:64]
    if not ident:
        return None
    for ext in _AUDIO_TYPES:
        p = config.DATA / "audio" / (ident + ext)
        if p.is_file():
            return p
    return None


# Clips and pictures for the LED screens of the 3D room: sent raw (not as
# JSON - a clip is often hundreds of MB), streamed to disk, kept by content.
SCREEN_TYPES = {".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
                ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp"}


SCREEN_MAX = 500 * 1024 * 1024


UPLOAD_TYPE = "application/x-haze-upload"


RAW_UPLOAD_ROUTES = frozenset({"/api/console/screen_media", "/api/mvr/import", "/api/console/unpack"})


def read_upload(stream, length: int, limit: int) -> bytes:
    """A raw upload's bytes, at most `limit`."""
    if length <= 0:
        raise ValueError("no file sent")
    if length > limit:
        raise ValueError(f"at most {limit // (1024 * 1024)} MB")
    buf, left = bytearray(), length
    while left > 0:
        chunk = stream.read(min(1 << 20, left))
        if not chunk:
            raise ValueError("the upload stopped half-way")
        buf += chunk
        left -= len(chunk)
    return bytes(buf)


def _screen_dir() -> Path:
    return config.DATA / "screens"


def screen_kind(head: bytes) -> str | None:
    """The file type from its first bytes (never trust a name or a header)."""
    if head[4:8] == b"ftyp":
        return ".mov" if head[8:10] == b"qt" else ".mp4"
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return ".webm"
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if head[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ".webp"
    return None


def save_screen_media(stream, length: int) -> dict:
    """Write `length` bytes from `stream` to the screens folder."""
    if length <= 0:
        raise ValueError("no file sent")
    if length > SCREEN_MAX:
        raise ValueError(f"a screen clip or picture is at most {SCREEN_MAX // (1024 * 1024)} MB")
    folder = _screen_dir()
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / f".upload-{os.urandom(6).hex()}"
    digest = hashlib.sha256()
    head = b""
    left = length
    try:
        with tmp.open("wb") as fh:
            while left > 0:
                chunk = stream.read(min(1 << 20, left))
                if not chunk:
                    raise ValueError("the upload stopped half-way")
                if len(head) < 16:
                    head += chunk[:16 - len(head)]
                digest.update(chunk)
                fh.write(chunk)
                left -= len(chunk)
        ext = screen_kind(head)
        if ext is None:
            raise ValueError("a screen shows MP4, WebM or MOV clips and PNG, JPEG or WebP pictures")
        ident = digest.hexdigest()[:32]
        dest = folder / (ident + ext)
        if not dest.exists():
            # (named by its content: one already there is this very clip - kept
            # as it is, never written over, which Windows refuses while the 3D
            # plays it or a virus scanner reads it)
            for attempt in range(6):
                try:
                    tmp.replace(dest)
                    break
                except PermissionError:
                    if dest.exists():
                        break                       # (the same clip, sent twice at once: it's there)
                    if attempt == 5:
                        raise
                    _time.sleep(0.1 * (attempt + 1))  # (Windows: a scanner holding the new file a moment)
    finally:
        if tmp.exists():
            tmp.unlink()
    kind = "clip" if ext in (".mp4", ".webm", ".mov") else "image"
    return {"id": ident, "kind": kind, "type": ext[1:], "bytes": length}


def screen_media_path(ident: str) -> Path | None:
    ident = "".join(ch for ch in ident if ch.isalnum())[:64]
    if not ident:
        return None
    for ext in SCREEN_TYPES:
        p = _screen_dir() / (ident + ext)
        if p.is_file():
            return p
    return None


def underlay_path(ident: str) -> Path | None:
    ident = "".join(ch for ch in ident if ch.isalnum())[:64]
    if not ident:
        return None
    for ext in _UNDERLAY_TYPES:
        p = _underlay_dir() / (ident + ext)
        if p.is_file():
            return p
    return None
