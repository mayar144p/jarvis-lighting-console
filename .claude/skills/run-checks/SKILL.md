---
name: run-checks
description: Which of Haze's tests and checks to run for a change, and how to run them without waiting longer than needed. Use before committing, or when asked to test.
---
# Run the checks

Always, for any change:

```
python3 tests/run.py                     # everything, about a minute
python3 tests/run.py cues zones          # only the files or suites with these words
ruff check --select F app tests tools
python3 tests/checks/typecheck.py
```

Then what fits the change (each on scratch data; each browser check has its
own port variable, so they can run side by side, two or three at a time):

| You changed | Run |
|---|---|
| a screen, a window, a menu | `node tests/checks/uicheck.mjs OUTDIR --widths 1440`, `node tests/checks/behave.mjs` |
| buttons, faders, the show surface | `node tests/checks/touchcheck.mjs`, `node tests/checks/surfacecheck.mjs`, `node tests/checks/groupfaderscheck.mjs` |
| keys, blackout, locks, strobe, lasers | `node tests/checks/safetycheck.mjs` |
| the phone | `node tests/checks/remotecheck.mjs` |
| the state the screens get | `node tests/checks/synccheck.mjs` |
| the engine's actions | `python3 tests/checks/oddcheck.py`, `python3 tests/checks/gigcheck.py` |
| how a light is read or driven | `python3 tests/checks/rulecheck.py`, `python3 tests/checks/lookcheck.py` |
| the 3D | `node tests/checks/stagecheck.mjs`, `node tests/checks/vischeck.mjs` |
| the output's timing | `python3 tests/checks/frametiming.py` |
| the guide, or any button's name | `python3 tests/checks/howtofuzz.py` |
| `desktop/` | `node tests/checks/desktopcheck.mjs` |

- Long checks: run them on a copy of the project, so editing meanwhile
  doesn't disturb them.
- `uicheck.mjs --only REGEX` takes only the steps whose names match; split the
  steps over several ports to finish sooner.
- Read the failures themselves, not only the last line. If a check fails
  that you didn't expect, find out why before changing the check.
- Say plainly what ran, what failed and what could not be tried here (real
  lights, a real phone, a graphics card).
