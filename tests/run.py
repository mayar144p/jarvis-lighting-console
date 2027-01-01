"""Haze's self-test - run this after changing anything.

    python tests/run.py                 everything, side by side
    python tests/run.py cues zones      only the files or suites with these words
    python tests/run.py --list          what there is
    python tests/run.py --jobs 1        one at a time, in order

The suites are in tests/suites/, a file per subject.  Each runs by itself with
an empty folder of its own, so a broken one hides nothing behind it.  A suite
that makes no checks has stopped testing anything, and fails too.
"""
from __future__ import annotations

import argparse
import importlib
import os
import re
import subprocess
import sys
import tempfile
import time
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
os.environ.setdefault("HAZE_NO_MODEL_LIST", "1")     # (the offline AI's model list: only when a test asks)
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tests import common  # noqa: E402


def suites(words: list[str] = ()) -> list[common.Suite]:
    """Every suite, file by file, or those whose file or name has one of the words."""
    for f in sorted((ROOT / "tests" / "suites").glob("*.py")):
        importlib.import_module(f"tests.suites.{f.stem}")
    found = [s for s in common.SUITES if not words or any(w.lower() in f"{s.file} {s.title} {s.run.__name__}".lower() for w in words)]
    return sorted(found, key=lambda s: s.file)      # (sorted keeps the order inside a file)


def run(todo: list[common.Suite]) -> int:
    """These suites, here, one after the other; 1 when something failed."""
    started = time.monotonic()
    for s in todo:
        before = common.PASS + common.FAIL
        try:
            if s.run.__code__.co_argcount:          # a suite that wants a folder gets an empty one
                with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
                    s.run(Path(td))
            else:
                s.run()
        except Exception as exc:                    # noqa: BLE001 - one broken suite must not stop the rest
            print("    " + traceback.format_exc().replace("\n", "\n    "))
            common.check(f"{s.file}: {s.title} - ran to its end", False, f"{type(exc).__name__}: {exc}")
            continue
        ran = common.PASS + common.FAIL - before
        common.check(f"{s.file}: {s.title} - {ran} checks", ran > 0, "it checks nothing")
    print(f"\n{common.PASS} passed, {common.FAIL} failed in {time.monotonic() - started:.1f}s")
    for line in common.FAILED:
        print("  FAIL " + line)
    return 1 if common.FAIL else 0


def side_by_side(words: list[str], jobs: int) -> int:
    """The suites dealt over `jobs` programs; those that measure time run last, alone."""
    started, passed, failed, bad = time.monotonic(), 0, [], 0
    def start(part: str):
        out = tempfile.TemporaryFile("w+", encoding="utf-8", errors="replace")
        env = dict(os.environ, PYTHONIOENCODING="utf-8")
        return out, subprocess.Popen([sys.executable, str(Path(__file__).resolve()), *words, "--part", part], stdout=out, stderr=subprocess.STDOUT, env=env, cwd=ROOT)
    for batch in ([f"{i}/{jobs}" for i in range(jobs)], ["alone"]):
        for part, (out, job) in [(p, start(p)) for p in batch]:
            code = job.wait()
            out.seek(0)
            text = out.read()
            out.close()
            sum_up = re.findall(r"^(\d+) passed, (\d+) failed in", text, re.M)
            print(text[:text.rfind("\n\n")] if sum_up else text)
            passed += int(sum_up[-1][0]) if sum_up else 0
            bad += int(sum_up[-1][1]) if sum_up else 1
            failed += re.findall(r"^  FAIL (.*)$", text[text.rfind("\n\n"):], re.M) if sum_up else [f"part {part} stopped (exit {code}): {text.strip()[-300:]}"]
            if sum_up and code and not int(sum_up[-1][1]):
                bad += 1
                failed.append(f"part {part} ended with exit {code}")
    print(f"\n{passed} passed, {bad} failed in {time.monotonic() - started:.1f}s")
    for line in failed:
        print("  FAIL " + line)
    return 1 if bad else 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Haze's self-test")
    ap.add_argument("words", nargs="*", help="only the files or suites with one of these words")
    ap.add_argument("--list", action="store_true", help="what there is")
    ap.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1), help="how many run at once")
    ap.add_argument("--part", help=argparse.SUPPRESS)
    a = ap.parse_args()
    todo = suites(a.words)
    if not todo:
        print("no suite has " + " or ".join(a.words) + " in its name (see --list)")
        return 1
    if a.list:
        for s in todo:
            print(f"{s.file:16} {s.title}")
        return 0
    if a.part == "alone":
        return run([s for s in todo if s.alone])
    if a.part:
        i, n = (int(x) for x in a.part.split("/"))
        return run([s for s in todo if not s.alone][i::n])
    if a.jobs < 2 or len(todo) < 3:
        return run(todo)
    return side_by_side(a.words, a.jobs)


if __name__ == "__main__":
    sys.exit(main())
