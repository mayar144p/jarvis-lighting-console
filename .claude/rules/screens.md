---
paths:
  - "web/**/*.js"
  - "web/**/*.css"
  - "web/**/*.html"
---
# The screens (`web/`)

- Plain JavaScript modules, no build, nothing fetched from the internet.
  Import with the path from your own file (`../core/ui.js`).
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
