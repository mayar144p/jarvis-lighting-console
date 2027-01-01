# Haze — for developers

Tests, the project layout and the visual checks. Getting it running is in the [README](../README.md).

## Tests

```
python tests/run.py
```

About 3,300 checks: GDTF parsing and geometry, the fixture database, the
auto-patcher, the merge core (HTP/LTP, master and blackout order, 16-bit,
curves, quick-button overrides, blackout of dimmer-less lights), the engine
(patch, programmer, fades, cues, undo, batches, show files, autosave), the
venue (templates, rigging, mounting, placement, floor plans), quick buttons,
aim-at-a-spot (each beam recomputed as the 3D view draws it and checked
against the target), the timeline (clock, spans, automation, seek), the
whole-show builder, 40 Hz performance ceilings, Art-Net and sACN packet bytes, discovery
against a real socket, HTTP security (token, origin, content type, host), the
live stream, fixture type and brand recognition, the doctor, the copilot
(allowlist, validation, offline compiler, atomic apply), and the web app (every
module imports, element ids exist, colour picker maths and the 3DS parser
executed under node). Suites run isolated, so one crash cannot hide the rest.

CI (`.github/workflows/ci.yml`) runs it on Linux and Windows, plus a lint pass,
the library rules (`rulecheck.py`: about 2,400 lights against the desk's
promises) and a screen check of the key screens in a real browser.  Every
night (`nightly.yml`) the whole self-test runs three times on Linux and
Windows to catch flaky tests (one that fails once in three is a bug to fix,
not a re-run), the full screen check runs at three widths, and both
installers are built and checked (`desktop.yml`).

Two rules keep the desk from hanging: another program is only ever run
through `app/system/procs.py` (it stops the program and everything it started when
time is up), and every request from the screen has a time limit
(`web/app/core/api.js`: 30 s, 5 minutes for AI, imports and downloads).  The
self-test fails any code that breaks either.

The other checks (all in `tools/`, all on scratch data - `data/` is never
touched):

| Check | What it proves | Time |
|---|---|---|
| `rulecheck.py [--only X \| --rule id]` | every library light against the desk's promises (strobe range and direction, colour effects, never grey when lit, every head of a multi-head light); fails only on a new failure (CI) | ~80 s |
| `gigcheck.py` | a whole gig, then save, reload, compare (CI) | <1 s |
| `oddcheck.py` | odd inputs: empty rig, 15,000 nonsense values (each action from the same small show), 520 lights, corrupt shows and autosaves, a restart, Undo all the way (CI) | ~1 min |
| `libsweep.py [--all-modes]` | every library light (and every mode: 8,093) x Full, Blackout, colour, gobo, move, Locate, effects, SFX - DMX vs 3D | ~3 min |
| `uicheck.mjs [--big]` | every screen and dialog at 1280 / 1440 / 1920: spills, tiny or off-screen controls, page errors - the desk as it opens (no 3D inside it), the 3D's toolbar and venue editor in the 3D's own window, opened from Palettes -> 3D view; `--big` with the 20-light test rig (`BIG_RIG=1` for all 124) | ~20 min |
| `lookcheck.py [name]` | every channel of the test rig's lights stepped through every range its file lists: the 3D shows what the words say (prism facets and turn, gobo shake / turn / scroll, split colours, strobe kinds) (CI) | <1 s |
| `vischeck.mjs` | 20 real lights (one of each model; `BIG_RIG=1` for 124) programmed through the desk, read in the 3D's own window: DMX, the 3D's targets and the drawn models agree for every light (pictures of both windows) | ~5 min |
| `brands.py [--brand X \| --product "words"] --check` | the top 20 brands, 15 products each (effects machines first): libsweep's checks plus "fire / lasers only when armed", even with their channels programmed | ~4 min |
| `vischeck.mjs --brands \| --brand X \| --product "words"` | the same rigs through the screen, one brand at a time, plus the effects: disarmed nothing fires; armed, fire / fog / laser show in the 3D; Kill FX stops them | ~3 min a brand |
| `oddcheck_ui.mjs` | two browsers on one desk; the server dropping out and coming back | ~1 min |
| `frametiming.py` | DMX on a steady 40 Hz with a big rig and three screens (CI) | 5 s |
| `stagecheck.mjs [--only name]` | what the 3D DRAWS, read back pixel by pixel from small fixed scenes: a pool where a light points and none when it's dark, the beam in haze and not without, every gobo pattern breaking the pool up, red / green / blue lighting the floor in that colour, one quality (an older desk's saved Low / Medium changes nothing); the light map's lux against the photometry, skies, projectors, a film drawn frame by frame and played back, VR on an emulated headset (Meta's IWER, tests/checks/vendor/iwer - the checks only) with each eye's picture read back; saves a look book of a club scene (stagecheck/) to judge a change by eye (CI) | ~12 min |
| `webgpucheck.mjs` | the 3D on real WebGPU inside the desktop app: it starts, draws with no errors, and draws the same picture as its WebGL 2 fallback - the rig, the light map, a sky with a projector, a best-quality film from each (`cd desktop && npm install` first) | ~3 min |
| `fpscheck.mjs` | how smooth the 3D runs with the 20-light test rig (`BIG_RIG=1` for 124) all lit and moving, at its one quality (`CHECKS_GPU=1` for your graphics card) | ~2 min |
| `desktopcheck.mjs` | the desktop app: engine hidden on a private port and key, HAZE -> Screens puts each part on its monitor, Ctrl+R / F5 don't reload, closing stops the engine (`cd desktop && npm install` first) | ~1 min |

The browser checks need Node and Playwright.  `docs/REAL_LIGHT_CHECKLIST.md`
is the 15-minute check with real lights.

## Project layout

The folders, and what goes where, are in [AGENTS.md](../AGENTS.md).  The files
that matter most in each:

| Folder | Look first at |
|---|---|
| `app/engine/` | `core.py` (the desk's state, `act()`, undo, the frames), `base.py` (the list of actions, what the parts share), `support.py` (DMX words, 16-bit sums, curves) |
| `app/connect/` | `merge.py` (the 40 Hz core: resolve and build frames), `artnet.py` and `sacn.py` (out), `dmxin.py` and `midi.py` (in) |
| `app/effects/` | `fx.py` (the waves), `fxlib.py` (the named effects) |
| `app/lights/` | `fixtures.py` (the library's database, GDTF in), `fixlib.py` with `fixlib/` (Open Fixture Library and QLC+, bundled), `fixture_kind.py` (type, brand, where it hangs), `gdtf_geom.py` (the makers' 3D) |
| `app/room/` | `venue.py` (templates, rigging, zones), `match.py` (how a real light hangs, from its beam on a few marks) |
| `app/shows/` | `autoshow.py` (rig -> design -> cues and timeline), `timeline.py`, `doctor.py` (what would bite) |
| `app/ai/` | `assistant.py` (a request), `aiskills.py` (its tools), `aiprompt.py` (what it is told), `aitools.py` (what it may do), `llm.py` (the client) |
| `web/app/core/` | `store.js` (the state), `api.js` (requests), `actions.js` (`run`), `ui.js` (buttons, menus, windows) |
| `web/js/stage/` | `stage.js` (the 3D), `models.js`, `materials.js`, `venue.js`, `gdtf.js` |
| `tools/` | `selftest.py` (runs `selftests/`), `uicheck.mjs`, `build_fixture_libraries.py` (the bundled libraries, fresh), `import_gdtf.py`, `update.py` (run by the launchers) |

## Stylesheets

`web/index.html` links the files of `web/app/css/` in this order, each the
look of one part of the desk:

| File | What it styles |
|---|---|
| `tokens.css` | the named values: every colour, the type scale, sizes, the typeface. The only file with a colour written out |
| `base.css` | the page itself, and the few rules that must win everywhere (`hidden`, reduced motion, the pointer modes) - the only file with `!important` |
| `parts.css` | the shared parts: buttons, fields, the segmented switch, tabs, chips, faders, menus, the window frame, toasts, icons |
| `shell.css` | the frame: title bar, side panel / work area / master rail, the three modes, the status bar |
| `buttons.css` | the button pages and the button editor |
| `program.css` | the programmer: its tabs, the Level bar, the value bar |
| `side.css` | the side panel: the lights, the groups, the selection |
| `palettes.css` | the Saved tab: the looks and the colour, position and beam pools |
| `dock.css` | the dock: Cues (the playbacks, the cue list), Play's cue lists and the Timeline |
| `setup.css`, `settings.css` | the Set up pages; Settings |
| `dialogs.css` | the windows (adding lights, cues, the DMX map, the room...) |
| `windows.css` | the windows and Connect pages drawn since: one light's windows, shows, the small windows with cards to choose by (`winparts.js`) |
| `match.css` | Match the real room: the window and the phone's page |
| `copilot.css`, `help.css` | the Copilot drawer; Help, the tour and the coach |
| `stage.css` | the 3D view and its window's toolbar |

Rules: a colour is named in `tokens.css` and used by name everywhere else
(`var(--lit)`, `color-mix(in srgb, var(--live) 40%, transparent)`);
`!important` only in `base.css`; a rule goes in the file of the part it
styles, scoped to it (a bare one-word class such as `.empty` can reach
another screen). `test_stylesheet_rules` in the self-test holds these.
The phone remote (`web/remote/remote.css`), the DJ request page and the
paperwork load `tokens.css` too, so they share the desk's colours and
typeface. Canvas drawings read the named colours with `cssVar()`
(`web/app/core/ui.js`).

## Running the visual checks on your own PC (graphics card)

The screen and 3D checks are much faster - and closer to a real show - on
a computer with a graphics card.  Once, in the project folder (PowerShell):

```
npm install playwright
npx playwright install chromium
```

Then, each time (PowerShell; `CHECKS_GPU=1` opens a visible window on the
graphics card - you can watch it work):

```
$env:CHECKS_GPU = "1"
node tests/checks/uicheck.mjs uicheck-out --big          # every screen, 20-light rig
node tests/checks/vischeck.mjs vischeck-out              # 20 lights: DMX, 3D, drawing
node tests/checks/vischeck.mjs --brand Chauvet out-chauvet
node tests/checks/pixcheck.mjs ofl chauvet-dj/colorband-pix.json 36-channel
```

Each writes a `report.md` (and screenshots) in its folder: paste the report
back into the Claude session, or run Claude Code on this PC and it runs and
reads them itself.  Run one check at a time.
