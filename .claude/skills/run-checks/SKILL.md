---
name: run-checks
description: Which of Haze's tests and checks to run for a change, and how to run them without waiting longer than needed. Use before committing, or when asked to test.
---
# Run the checks

Always, for any change:

```
python3 tools/selftest.py
ruff check --select F app tools
python3 tools/typecheck.py
```

Then what fits the change (each on scratch data; each browser check has its
own port variable, so they can run side by side, two or three at a time):

| You changed | Run |
|---|---|
| a screen, a window, a menu | `node tools/uicheck.mjs OUTDIR --widths 1440`, `node tools/behave.mjs` |
| buttons, faders, the show surface | `node tools/touchcheck.mjs`, `node tools/surfacecheck.mjs` |
| keys, blackout, locks, strobe, lasers | `node tools/safetycheck.mjs` |
| the phone | `node tools/remotecheck.mjs` |
| the state the screens get | `node tools/synccheck.mjs` |
| the engine's actions | `python3 tools/oddcheck.py`, `python3 tools/gigcheck.py` |
| how a light is read or driven | `python3 tools/rulecheck.py`, `python3 tools/lookcheck.py` |
| the 3D | `node tools/stagecheck.mjs`, `node tools/vischeck.mjs` |
| the output's timing | `python3 tools/frametiming.py` |
| the guide, or any button's name | `python3 tools/howtofuzz.py` |
| `desktop/` | `node tools/desktopcheck.mjs` |

- Long checks: run them on a copy of the project, so editing meanwhile
  doesn't disturb them.
- `uicheck.mjs --only REGEX` takes only the steps whose names match; split the
  steps over several ports to finish sooner.
- Read the failures themselves, not only the last line. If a check fails
  that you didn't expect, find out why before changing the check.
- Say plainly what ran, what failed and what could not be tried here (real
  lights, a real phone, a graphics card).
