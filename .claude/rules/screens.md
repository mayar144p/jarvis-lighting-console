---
paths:
  - "web/**/*.js"
  - "web/**/*.css"
  - "web/**/*.html"
---
# The screens (`web/`)

- Plain JavaScript modules, no build, nothing fetched from the internet.
  Import with the path from your own file (`../core/ui.js`).
- Files may import each other in a ring, but then only inside functions: what
  a file needs while it loads comes from a file that doesn't lead back to it
  (`remote/base.js` imports nothing, for that reason).
- The 3D's stage is one class in parts (`js/stage/stage.js`, `camera.js`,
  `plan.js`, `pointer.js`, `lightwork.js`, `frames.js`), put together by `mix.js`.
- The addresses `/remote.html`, `/plot.html` and `/requests.html` are in QR codes and
  bookmarks: they stay (`PAGES` in `app/server/handler.py`).
- Use what is there: `h()` builds elements, `menu()`, `modal()`,
  `confirmBox()`, `promptBox()`, `toast()` (all in `app/core/ui.js`), and
  `run(action, params)` in `app/core/actions.js` for everything the desk
  does. Never the browser's own alert, confirm or prompt.
- Colours only by their names in `app/css/tokens.css`; sizes as
  `calc(Npx * var(--ctl))`, so they follow the operator's size setting. One
  class name never means two things in two stylesheets.
- `replaceChildren(null)` writes the word "null": leave empty parts out.
- It must work from 1280 pixels wide, and with fingers (`body.gig`, the big
  buttons).
- Draw only while something changes and the picture is on screen: a show
  laptop has no time to spare.
- Words on screen: plain English, short, the same word for the same thing
  everywhere, and the same as in `docs/GUIDE.md`.
