# Haze - for developers

The tests and checks, the stylesheets, and how new lights and new versions get out.
Getting it running is in the [README](../README.md), the map of the folders in
[AGENTS.md](../AGENTS.md), how it fits together in [ARCHITECTURE.md](ARCHITECTURE.md).

## The self-test

```
python tests/run.py                 # everything, side by side: about a minute
python tests/run.py cues zones      # only the files or suites with these words
python tests/run.py --list          # what there is
```

About 6,000 checks in some 370 suites, a file per subject in `tests/suites/`:

| Subject | Files |
|---|---|
| the engine | `engine`, `output`, `movement`, `colour`, `effects`, `panels`, `selecting`, `safety`, `match_room` |
| making a show | `patch`, `programmer`, `cues`, `buttons`, `button_play`, `music`, `by_itself`, `shows` |
| lights | `light_files`, `light_types`, `light_manuals`, `plots` |
| the room and the 3D | `room`, `rigging`, `stage3d` |
| the AI | `copilot`, `copilot_tools`, `ai_learning`, `offline_ai` |
| round it | `server`, `screens`, `phone`, `controllers`, `help`, `updates_reports`, `desktop` |

A suite is a function with `@suite("What it is about")` over it; the runner finds it.
Each runs by itself on an empty folder, so a broken one hides nothing behind it, and
one that checks nothing fails. The page scripts' own sums (the colour picker, the 3DS
reader, the beam) run under Node, and the old shows in `tests/data/oldshows/` must
open and play the same.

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

## The bigger checks

Programs of their own in `tests/checks/`, all on scratch data (`data/` is never touched):

| Check | What it proves | Time |
|---|---|---|
| `gigcheck.py` | a whole gig, then save, reload, compare (CI) | <1 s |
| `oddcheck.py` | odd inputs: an empty rig, 15,000 nonsense values, 520 lights, broken shows and autosaves, a restart, Undo all the way (CI) | ~1 min |
| `rulecheck.py [--only X \| --rule id]` | every light in the libraries against the desk's promises (strobe range and direction, colours, never grey when lit, every head of a multi-head light); fails on a new failure only (CI) | ~80 s |
| `lookcheck.py [name]` | every channel of the test rig's lights through every range its file lists: the 3D shows what the words say (CI) | <1 s |
| `frametiming.py` | DMX on a steady 40 Hz with a big rig and three screens. Run it alone (CI) | 5 s |
| `typecheck.py` | the types, in the files that state them (CI) | ~10 s |
| `howtofuzz.py` | the how-to answers: each button and window the guide names is found | ~1 min |
| `behave.mjs` | what the screens DO: clicks what an operator clicks, and looks at what the desk did (CI) | ~10 min |
| `uicheck.mjs OUT [--only X] [--big]` | every screen and window at 1280 / 1440 / 1920: spills, tiny or off-screen controls, page errors, and a picture of each; `--big` with the 20-light rig (key screens in CI, all of them every night) | ~20 min a width |
| `bigrig.mjs` | not a check: the big test rig that `vischeck` and `uicheck --big` build | - |
| `safetycheck.mjs` | what could go wrong at a show: a stray Enter, a tap that stops the output, a key that lifts a blackout (CI) | ~1 min |
| `touchcheck.mjs`, `surfacecheck.mjs` | fingers on the desk, and on the full-screen buttons: many at once, as fast as they go, and arranging them (CI) | ~2 min each |
| `groupfaderscheck.mjs` | the group faders: every page, the side, their order by mouse, finger and keys, colours, the phone; and that they cover no button, field or fader on any page, on a touch screen too (`menu`, `pages small`, `pages large`: one part) (CI) | ~1 min |
| `remotecheck.mjs` | the phone and tablet remote at the sizes of ten years of phones (CI) | ~6 min |
| `synccheck.mjs` | the desk, its screen and a phone always show the same thing (CI) | ~2 min |
| `stagecheck.mjs [--only name]` | what the 3D DRAWS, read back pixel by pixel from small scenes: pools, haze, gobos, colours, the light map, skies, films, VR on an emulated headset; saves a look book (`stagecheck/`) to judge by eye (CI) | ~12 min |
| `vischeck.mjs [--brands \| --brand X \| --product "words"]` | 20 real lights (`BIG_RIG=1`: 124) programmed through the desk: the DMX, the 3D's targets and the drawn models agree for every light; with a brand, its products and effects, armed and not | ~5 min, ~3 a brand |
| `brands.py [--brand X] --check` | the top 20 brands, 15 products each, effect machines first: fire and lasers only when armed | ~4 min |
| `libsweep.py [--all-modes]` | every light in the libraries (and every mode: 8,093) through Full, Blackout, colour, gobo, move, Locate and effects: the DMX against the 3D | ~3 min |
| `pixcheck.mjs SRC KEY MODE` | one light's cells: each its own colour on the wire and in the 3D | ~1 min |
| `oddcheck_ui.mjs` | two browsers on one desk; the server dropping out and coming back | ~1 min |
| `desktopcheck.mjs` | the desktop app: a private engine, a screen on each monitor, keys that must do nothing, a clean stop (`cd desktop && npm install` first) | ~1 min |
| `ndicheck.mjs` | video over the network against a stand-in NDI (CI) | ~1 min |
| `webgpucheck.mjs` | the 3D on real WebGPU in the desktop app draws the same picture as on WebGL 2 | ~3 min |
| `fpscheck.mjs` | how smooth the 3D runs, everything lit and moving (`CHECKS_GPU=1`: on your graphics card) | ~2 min |
| `aicheck.py --mode local\|online` | asks the AI you have set up about 50 real sentences and looks at the desk after each | as long as the AI takes |
| `aiexam.py` | the Copilot's exam (`tests/data/aiexam.json`), scored | as long as the AI takes |
| `aifuzz.py` | thousands of requests answered by a stand-in AI, sensibly and not: what the DESK does with them | ~1 min |

The browser checks need Node and Playwright.  `docs/REAL_LIGHT_CHECKLIST.md`
is the 15-minute check with real lights.

## Stylesheets

`web/index.html` links the files of `web/app/css/` in this order, each the
look of one part of the desk:

| File | What it styles |
|---|---|
| `tokens.css` | the named values: every colour, the type scale, sizes, the typeface. The only file with a colour written out |
| `base.css` | the page itself, and the few rules that must win everywhere (`hidden`, reduced motion, the pointer modes) - the only file with `!important` |
| `parts.css` | the shared parts: buttons, fields, the segmented switch, tabs, chips, faders, menus, the window frame, toasts, icons |
| `shell.css` | the frame: title bar, the pages' column, the output column, the status bar |
| `buttons.css` | the button pages and the button editor |
| `program.css` | the programmer: its tabs, the Level bar, the value bar |
| `rig.css` | the live picture of the rig, and the small ones on cues, looks and buttons |
| `side.css` | the side panel: the lights, the groups, the selection |
| `palettes.css` | the Saved tab: the looks and the colour, position and beam pools |
| `dock.css` | the dock: Cues (the playbacks, the cue list), Play's cue lists and the Timeline |
| `surface.css` | the full-screen show surface, and adding a button |
| `setup.css`, `runsby.css`, `settings.css` | the Set up pages; Runs by itself; Settings |
| `dialogs.css` | the windows (adding lights, cues, the DMX map, the room...) |
| `windows.css` | one light's windows, shows, the Connect pages, the small windows with cards to choose by (`winparts.js`) |
| `match.css` | Match the real room: the window and the phone's page |
| `copilot.css`, `help.css` | the Copilot; Help, the tour and the coach |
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

Each writes a `report.md` (and screenshots) in its folder: paste it to
whoever is working on the code.  Run one check at a time.

## New lights, new AI models, new versions

* **The light libraries** (Open Fixture Library and QLC+) are zips in
  `app/lights/fixlib/`; `NOTICE.md` there has the licences and the exact upstream
  commits. `python tools/build_fixture_libraries.py` fetches them fresh. Once a week
  `library-update.yml` does it on GitHub, runs the library rules and the self-test, and
  opens a pull request that lists what is new.
* **The offline AI's models** are listed in `app/ai_models.json`. Installed desks fetch the copy
  on `main` once a day, so the file never moves. To offer one: add it, set `updated` to
  today, and get it to `main`.
* **Installers:** `desktop.yml` builds them, by hand (Actions → Run workflow), every night, and
  for a tag `v1.2.3`, which also publishes them as a release. Desks then say a newer Haze
  is out. What goes in the package is listed in `desktop/stage.mjs`.
* **Pictures of rooms, furniture and floors** in `web/img/rooms` are photographs of the real 3D:
  `node tools/roompics.mjs` takes them again after one changes. `tools/streamdeck_icons.py` draws the
  Stream Deck's.
* **The report relay** (Send report without a GitHub account) and **training an AI of
  Haze's own** have their own notes: `tools/report-relay/README.md`, `tools/finetune/README.md`.
