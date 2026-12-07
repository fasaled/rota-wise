# Usability decisions

This document records **why** the UI behaves as it does. For widget-level
detail see [ui-reference.md](ui-reference.md).

---

## Privacy is the default

The product is a doctor roster. Names, free days, and unit structure must not
quietly leave the device.

- No accounts, analytics, or application server.
- The roster lives only in the `.rw` file the user owns. The browser keeps
  nothing between visits: no working copy, no remembered file.
- Word export is a local download.

A shared computer therefore keeps no roster once the tab is closed.

See [privacy.md](privacy.md).

---

## One document, one file, one tab

There is never work without a file. A tab opens on a start screen with
**New schedule** and **Open a file…**; reloading or reopening the app goes
back to it. This is what lets several schedules be open at once: each tab
holds its own document and its own file, and nothing shared in the browser
can mix them up.

Two tabs auto-saving the same file would overwrite each other, so a tab
refuses to open a file another tab of the same browser has open (it asks the
other tabs over a `BroadcastChannel`, comparing handles with `isSameEntry`).

---

## Progressive file support

Chromium writes every change to the file. Firefox and Safari cannot write to
a file, so rather than blocking them (an earlier experiment), the app:

1. Starts a new schedule without asking for a location.
2. Opens files with the picker **or** a hidden `<input type="file">`.
3. Saves as a download (**Save (download)…**); a **Not saved** badge shows
   when there are changes since the last download.
4. Warns before the tab closes, and before another file replaces the
   document, while there are such changes.
5. Shows a session-dismissible banner when the File System Access API is missing.

In Chromium the browser warns before closing only while an edit is still
being written, or cannot be written (auto-save paused).

---

## Generate is a suggestion, humans pin the truth

The algorithm is greedy and stochastic (weighted sample). Users expect to:

- Move a shift (drag any shift chip).
- Swap two doctors (drop onto another Work chip).
- Pin a day or a whole month so regeneration keeps it.
- Mark free days from the calendar as well as the form.

Pinned entries (`isFixed`) are the contract with the generator. Regenerating
with pins present asks **Keep pinned** vs **From scratch**.

Manual edits that break the min interval or an excluded date **warn** (info
bar) instead of blocking, because the consultant in front of the calendar
often has information the form does not. Assigning work on a **free day** is
blocked — that is the one edit the UI treats as always wrong.

---

## Coverage must be visible on the calendar

Unit undercoverage is easy to miss in a warning list. Each weekday cell shows
a dot per unit:

| Colour | Meaning |
|---|---|
| Green | Tracked unit at or above its minimum |
| Amber | Some doctors present, below minimum |
| Red | Nobody present |
| Grey | Untracked unit (`minPostCallCoverage === 0`) |

Weekends and holidays hide the dots (no coverage requirement) and use a
holiday marker instead.

Tooltips stay numeric (`Ward A: 2/3`) so colour carries the status. Allied
units are mentioned in the tooltip, not as extra dots.

---

## Warnings are review, not failure

Generation almost always succeeds with a schedule object. Problems become a
banner on Calendar / Weekly / Monthly (not on Roster, where the user is still
editing inputs). The banner starts collapsed so a long list does not hide the
calendar.

Uncovered days are stored as `Off` and omitted from the grid so empty cells
mean “click to assign”, not “system placeholder”.

---

## Regeneration should not feel stuck

Identical inputs + greedy “always pick the max score” produced the same rota
every time. Weighted sampling (every eligible doctor can win, higher scores
more often) lets **Generate** be tried again when the first draw is awkward,
without weakening hard rest/coverage rules.

---

## Roster is an editor, not a wizard

There is no multi-step wizard. One Roster tab holds:

- Period, min interval, optional monthly cap, holidays
- Units (optional)
- Doctor cards (name, unit, free / pre-assigned / excluded dates, cover periods)

Doctors are added with a button and reordered with `@dnd-kit` (pointer +
keyboard). Shift+click on calendars selects a date range — roster entry is
mostly multi-select dates, so range selection is a first-class shortcut.

Units are optional: a user who only needs a fair on-call list never has to
learn coverage. Empty-state copy says so.

---

## Four tabs, disabled until they mean something

| Tab | Enabled |
|---|---|
| Roster | Always |
| Calendar | After a schedule exists |
| Weekly / Monthly summaries | After the schedule has entries |

Summaries can filter by date range so a quarter view is possible without
regenerating. They count Work + Pre-assigned only.

---

## Session undo and redo, not file history

Undo and redo in the command bar (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`) walk an
in-memory stack of up to 50 steps (generate, drag, pin, manual assign, clear
doctor details). Typing in the roster form is not a step — text fields keep
the browser's own undo. History does not survive reload and is not written to
`.rw`.

That matches “I misplaced a shift” rather than “I want named versions”. The
file format still has a `versions` array for a future manager; the current UI
does not expose it.

---

## Language and theme are chrome, not content

EN/ES and light/dark/system live in the sidebar footer so they are reachable from every tab and never mixed
with roster fields. Language preference and theme are the only `localStorage`
keys; roster data is not stored there. A link can force a language with
`?lang=en` or `?lang=es`.

Theme and language are applied by `public/theme-init.js` before paint to avoid
a flash. It is an external file because the Content-Security-Policy forbids
inline scripts.

---

## One roster, one truth

The calendar, the summaries, the warnings and the saved file are all computed
from the roster form and the schedule. Renaming a doctor, changing a unit or
removing someone is reflected everywhere at once, with no "regenerate to
refresh" step. The same goes for free days and pre-assigned dates: they are
written into the schedule as soon as they change on the Roster tab, so the
calendar and the saved file never wait for the next generation. Removing a doctor does not silently delete their shifts: they
stay visible as “Removed doctor” and a warning asks for them to be reassigned.

---

## Official holidays are a shortcut, not a rule

Typing a year of holidays by hand is tedious and error-prone, so the roster
form can import them from the official source — for now only for Donostia /
San Sebastián (Open Data Euskadi). It is deliberately **on demand**: one
button, no background refresh, no automatic updates. What it brings is merged
into the normal holiday list, so the planner can still remove a day the
department works, or add one the calendar does not know about. The import
never removes anything.

---

## Manual edits overrule the rules, except two days in a row

Once a roster is published, people swap shifts. The calendar lets the planner
change any day — pre-assigned, pinned, or against a free day, an excluded
date, the interval or the monthly limit — and only warns: the picker shows the
reason next to the doctor and the warnings panel lists what the change breaks.
Changing a pre-assigned day never edits the roster's pre-assigned dates.

The one hard rule is that nobody is on call two calendar days in a row: those
doctors are disabled in the picker and such drops are refused.

---

## One screen: the desktop one

The rota is built and checked on a computer. Phones and tablets show the same
full desktop screen, zoomed out (the viewport is fixed at 1280 px wide), so a
colleague sees exactly what the person who made the rota sees. There is no
separate phone layout to keep in step.

## The keyboard reaches everything

Every control of the calendar is a button in the Tab order; the arrow keys
move between days so a month is not ninety Tab presses. Menus (filter, doctor
picker) are walked with the arrows and close when the focus leaves them.
Toasts are rendered from translation keys, so a toast on screen follows a
language switch.

---

## Online to load, local to work

The app is a web page, not an installed app: each visit loads the current
version, so nobody keeps working on an old build. Once loaded, generating and
editing a roster happen in the browser and the data never leaves the
device.

---

## Export is for sharing, `.rw` is for working

Word calendars are what departments print or email. They are not round-tripped.
The working artefact is `.rw` (JSON). Export is lazy-loaded so the `docx`
library is not on the critical path.

---

## Empty and busy states

- First launch: Roster, empty list, no splash screen (a short hydration
  spinner only).
- Calendar with no schedule: empty state + button back to Roster.
- Generate / export: command-bar actions disable under `isBusy`; the generate
  button shows a spinner.
- Generate with something missing: the app goes to Roster, scrolls to the
  first field with an error and says what to fix, instead of failing silently.
- A failed generation or a rejected file never discards the roster on screen.
- Lost write permission to the bound file: auto-save pauses visibly and one
  click re-enables it; nothing is lost because the browser copy keeps saving.

---

## Accessibility notes (current bar, not a claim of WCAG)

- Icon+label nav with `aria-current`; disabled tabs use `disabled` + reduced
  opacity. One `<h1>`, section `<h2>`s, `<html lang>` follows the language.
- Pinch-zoom is allowed; a visible focus ring on every interactive element;
  animations respect `prefers-reduced-motion`.
- Doctor cards expose a keyboard drag handle via dnd-kit sensors.
- Calendar pickers are Radix popovers with a searchable listbox (arrows,
  Enter, Escape, focus returned to the trigger).
- Coverage dots differ in shape as well as colour and have `title` and
  `aria-label`.
- Icon-only buttons have accessible names; lock toggles expose `aria-pressed`.
- Info-bar errors are alerts, other messages polite status; all can be
  dismissed, some auto-dismiss.
- File menu uses a native-accessible dropdown (`File` / `Archivo`).

Known gaps (not hidden): moving a shift by drag and drop is pointer-only (the
picker is the keyboard path); coverage dots are small (hit target padded with
a pseudo-element). Improvements welcome.
