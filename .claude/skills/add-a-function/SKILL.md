---
name: add-a-function
description: Everything a new function in Haze must be connected to (engine action, undo, AI, lock, screen, guide, tests). Use when adding, renaming or removing something the desk can do.
---
# Add a function to the desk

1. **The action.** `_a_<name>(self, ...)` in the part of `app/engine/` it
   belongs to. It returns `{"ok": True, "summary": "..."}`: the summary is what
   the operator reads.
2. **List it** (a test fails for each place that is forgotten):
   - `ACTIONS` in `app/engine/base.py`;
   - `UNDO_EXCLUDED` there too, if it is played or asked rather than edited;
     otherwise its words for the Undo button in `app/engine/undo.py`;
   - one of `MORE`, `CONFIRM` or `NEVER` in `app/ai/aitools.py`: may the AI do
     it, must it ask, or never;
   - `DENY_ACTIONS` in `app/ai/console_ai.py` if it can be unsafe;
   - the lock lists in `app/engine/locks.py` if it is set-up work;
   - `app/system/editors.py`, which says who changed what.
3. **A way in on the screen**, where the operator would look for it, and in
   the command box (`web/app/shell/cmdbar.js`) if it is a thing to search for.
   Few steps: count the clicks.
4. **The guide** (`docs/GUIDE.md`): what it is for, where it is, one example.
   Button names in **bold**, exactly as on screen. `tests/checks/howtofuzz.py` checks
   that the how-to answers find it.
5. **A test** in the file of its subject in `tests/suites/`: what the lights get, Undo, a locked desk,
   nothing selected, lights that can't do it.
6. Skills `take-pictures` and `run-checks`.

Removing or moving one: the same list backwards, then search the whole project
for its name and for the old place's name.
