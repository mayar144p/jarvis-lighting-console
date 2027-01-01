"""The type check: the desk's modules that are fully typed, checked by mypy.

    pip install mypy
    python tests/checks/typecheck.py

The engine's parts (engine/*.py) are mixins that only make sense together,
so they aren't on the list yet; a module joins it once it checks clean, and
CI keeps it that way.
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CLEAN = {
    "": "config",
    "ai": "aichats aiexamples aipreview aiprompt aiwindows llm websearch",
    "connect": "artnet dmxin link netif osc rdm sacn streamdeck",
    "effects": "autopilot fx motion tempo",
    "engine": "support",
    "lights": "beamlook fixture_kind gdtfshare pdftext profiles searchmatch",
    "room": "djplace roomsense",
    "shows": "doctor showpack showreview showtemplates",
    "system": "djrequests procs webguard",
}


def run() -> int:
    files = [str(ROOT / "app" / folder / f"{m}.py") for folder, names in CLEAN.items() for m in names.split()]
    r = subprocess.run([sys.executable, "-m", "mypy", "--ignore-missing-imports", "--follow-imports=silent",
                        "--no-error-summary", "--disable-error-code", "annotation-unchecked", *files], cwd=ROOT, capture_output=True, text=True)
    out = (r.stdout + r.stderr).strip()
    if out:
        print(out)
    print("type check:", "clean" if r.returncode == 0 else "problems above", f"({len(files)} modules)")
    return r.returncode


if __name__ == "__main__":
    raise SystemExit(run())
