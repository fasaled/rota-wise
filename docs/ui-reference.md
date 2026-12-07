# UI reference

Describes the web UI as implemented. Interaction rationale lives in
[usability.md](usability.md).

---

## 1. Global layout

Two-column shell (`app-shell`): a narrow left sidebar and a scrollable main
body. No page footer. The page has one visually hidden `<h1>`; each tab's
sections use `<h2>`.

There is one layout, the desktop one. Phones and tablets get the same screen
zoomed out (`<meta name="viewport" content="width=1280">`); there is no phone
layout.

Each tab starts on the start screen (section 2); nothing is restored from the
browser.

### 1.1 Sidebar (`AppSidebar`)

Fixed-width column. Three bands, top to bottom:

**Logo** — favicon + “Rotawise” wordmark.

**Navigation** — icon + label:

| Tab (label) | Internal id | Disabled when |
|---|---|---|
| Roster | `config` | No document open |
| Calendar | `calendar` | No schedule |
| Weekly summary | `weekly` | No schedule or 0 entries |
| Monthly summary | `monthly` | No schedule or 0 entries |

**Bottom** — language selector (EN / ES), theme toggle (light / dark / system),
and a “Source code” link (AGPL corresponding-source offer).

The active tab carries `aria-current="page"`.

### 1.2 Main body

1. **Command bar** — sticky header, never scrolls with content.
2. **File-system banner** — only when File System Access is missing; session-dismissible.
3. **Warnings banner** — non-Roster tabs, when there are warnings.
4. **Tab content** — one panel at a time.

---

## 2. Session start

The roster lives only in files; the browser keeps nothing between visits. A tab
opens (and every reload goes back) to the **start screen**: a heading and two
buttons, **New schedule** and **Open a file…**, each with one line of help.
Until a document is open, Roster and the other tabs are disabled and Generate
is off.

- **New schedule** — Chromium: the save dialog comes first (suggested name
  `rotawise-yyyy-MM-dd.rw`); the empty document is written there and the tab is
  bound to it. Cancelling the dialog stays where you were. Other browsers: starts
  at once, with no file (see Save below).
- **Open** — File System Access picker when available, otherwise `<input type="file">`. Opening binds the file but does not write to it: auto-save compares the document with what the file actually holds (in normal form) and writes only when they differ, however soon after opening the first change comes. A `.rw` file can also be **dropped** anywhere on the window; in Chromium the dropped file is bound like an opened one.
- A file that is not valid (not JSON, not a Rotawise file, written by a newer version, or with unreadable data) is rejected with a specific message and the current roster is left untouched.
- **A file already open in another tab** of the same browser is refused (“This file is already open in another tab…”): two tabs saving the same file would overwrite each other. Tabs ask each other over a `BroadcastChannel` and compare handles with `isSameEntry`. Different files open in different tabs work independently.
- **Earlier versions' browser copy** — if a version that kept the roster in IndexedDB left one, the start screen offers **Save it to a file** (save dialog; the roster then opens bound to that file) or **Discard it**. Either way the `rotawise` IndexedDB database is deleted.

**File menu** (command bar, left): New schedule, Open, Save as / Save (download).

- **New schedule / Open with a document open** — pending edits are written to the current file first, so nothing is asked. A confirmation (“Discard the unsaved changes?”) appears only when edits would be lost: auto-save is paused, or (browsers without file access) there are changes since the last download.
- **Save as** — Chromium: save picker, bind the new file, later edits auto-save there.
- **Save (download)** — other browsers: downloads the `.rw`. The **Not saved** badge next to the file name shows while there are changes since the last download, and closing the tab asks first.

**Legacy `.json`:** opening `.json` in a supporting picker may prompt Save As `.rw`.

---

## 3. Command bar

Left: file menu (icon + file name or “No file open” + chevron). Amber “Not saved” badge when, without file access, there are changes since the last download.

Right, all `size="sm"`. Busy state (generating or exporting) disables actions.

| Button | Enabled when | Action |
|---|---|---|
| Generate | At least one named doctor, not busy | Validates the roster form. If something is missing, switches to Roster, scrolls to the first field with an error and shows a toast. Otherwise runs the worker; if pinned entries exist, asks Keep pinned / From scratch. This is the only Generate button. |
| Undo | History non-empty, not busy | Restores the previous snapshot. Also `Ctrl/Cmd+Z`. Roster edits are not in history: free days and pre-assigned dates changed on the Roster tab since that snapshot are applied again to the restored calendar. A step that would change nothing on screen (a later roster edit already reverted it) is skipped, and Undo / Redo are disabled when only such steps are left. |
| Redo | Something was undone, not busy | Re-applies it. Also `Ctrl/Cmd+Shift+Z` or `Ctrl+Y`. |
| Export | A schedule exists | Menu → “Export as Word”: lazy-imports `export-word.ts`, downloads `.docx`. |
| Clear doctors | Doctors exist | Confirmation, then empties the doctor list (undoable). |

The keyboard shortcuts are ignored while the focus is in a text field, so the
browser's own undo keeps working there.

If the bound file can no longer be written (the browser revoked permission),
an **Auto-save paused** button appears next to the file name; pressing it asks
for permission again and saves. The browser copy keeps being saved meanwhile.

If generation fails, the previous schedule stays in place.

Export shows a spinner while `docx` runs. Labels hide on small screens
(`hidden md:inline`).

---

## 4. Warnings banner

Visible when there is at least one warning **and** the active tab is not Roster.

Amber bar: icon, title, count, collapsible bulleted list (starts collapsed;
the toggle exposes `aria-expanded`).

Warnings are always computed from the current roster and schedule, in the
current language. Shifts of doctors who were removed from the roster are
reported here too.

Strings come from algorithm keys (`warnings.*`) translated in the locale files,
plus coverage warnings (`warnings.postCallUncovered`).

---

## 5. Roster tab

`DataInputForm` in a padded container. Always enabled. Sidebar label: “Roster”.

### 5.1 Global parameters

| Field | Control | Default | Validation |
|---|---|---|---|
| Start / end dates | Popover calendar (range, two months) | — | Required; end ≥ start. Each time the picker is opened, the first click starts a new period (it never stretches the old or a half-chosen one); the second click ends it |
| Min interval | number | 1 | 0–30 |
| Monthly shift limit | number | empty | 0–31, optional |
| Strict limit | checkbox | off | When on, the generator never exceeds the monthly limit, even if a day stays unassigned |
| Holidays | Multi-select calendar | none | Units need no minimum staffing on these dates (like a weekend); the on-call shift is still assigned |

Below the holiday picker:

- The selected holidays as chips, each with a remove button.
- **Import official holidays · Donostia / San Sebastián** — downloads the
  official work calendar from Open Data Euskadi for every year of the schedule
  period and adds the days that apply to the city (Basque Country, Gipuzkoa and
  local holidays) and fall inside the period. Disabled until a period is set.
  Nothing is downloaded until the button is pressed. Imported days are merged
  with the ones already there and are ordinary holidays afterwards: they can
  be removed from the chips or edited in the picker, and importing again never
  duplicates them. A status line says how many were added, whether a year is
  not published yet, or that the download failed (the list is left untouched).

### 5.2 Units (optional)

Card list. Each unit: name, `minPostCallCoverage` (0 = untracked), allied-unit
checkboxes. Removing a unit also removes it from other units' alliances and
from the doctors who belonged to it or covered it. “Add unit” appends an empty card. Empty-state copy explains that
units can be skipped.

### 5.3 Doctor cards

Reorderable with `@dnd-kit` from the **drag handle** in the header only (8 px
threshold; keyboard: focus the handle, Space, arrows), so text can be selected
and fields used normally. Each card:

- Header: handle, number, name + delete.
- Name (required) and “Exclude from automatic assignment”.
- Unit select (`No unit` = free agent).
- Free dates / Pre-assigned dates / Excluded dates — buttons opening a
  multi-select calendar limited to `[startDate, endDate]`. Shift+click selects
  a range. The button counts the dates inside the period; dates left from an
  earlier period are shown apart (“N more outside the period”) with a button
  to remove them. While the calendar still shows the earlier period, removing
  them also removes those free days from it, like any roster edit.
- Optional cover-assignment rows: destination unit + date range.

“Add doctor” appends a card. Validation messages appear under the field they
refer to, in the current language.

Editing the roster while a schedule exists is safe: the calendar, summaries
and warnings follow the form immediately. Shifts of a removed doctor stay on
the calendar as “Removed doctor” until they are reassigned or the schedule is
regenerated.

Free days and pre-assigned dates are also entries of the schedule, so editing
them updates the schedule (and the saved file) at once, without generating:

- Free dates: the schedule's free days of each doctor are exactly the
  roster's, inside the period.
- A pre-assigned date added becomes that day's shift (the day keeps its pin);
  a toast names the doctor who loses the day. If the doctor is on call the day
  before or after, it is **not applied** (nobody works two days in a row): the
  roster keeps the date, a warning toast says why, and so does the warnings
  panel.
- A pre-assigned date removed leaves the doctor on that shift as plain Work.
- Pre-assigned dates that did not change are left alone, so a pre-assigned day
  changed by hand in the calendar is not undone by other roster edits.

Changing the period, the interval or the monthly limit still needs Generate:
they change how shifts are chosen, not just a few entries.

After a successful generate: history snapshot, navigate to Calendar, persist
(debounced 500 ms).

---

## 6. Calendar tab

`ScheduleCalendarView`.

### 6.1 Header

Title “Generated schedule”. Controls:

- Filter bar (`CalendarFilterBar`) — additive filters by doctor and/or
  assignment type (Work, Free, Pre-assigned, Excluded). Its menu opens on
  focus, its options are reached with ↓ / ↑ (not Tab; in the Doctor list ↓
  from the search goes to the first doctor), Backspace on an empty search goes
  back a level, Escape closes it, and it closes as soon as the focus leaves the
  field and the menu.
- Previous / next month.
- Fix / Unfix month — pins or unpins all Work and Pre-assigned entries in the
  visible month. Vacations/free days and Off are unchanged.

### 6.2 Grid

Seven columns, locale-abbreviated weekday headers. Weekend and holiday cells
use distinct styling; holidays show a flag marker + tooltip. Days outside the
schedule period are read-only.

Each cell:

- Day number (today = primary badge).
- Unit coverage dots on weekdays that are not holidays (see usability doc).
  Each level has its own shape as well as colour, so it does not rely on
  colour alone.
- Assignment chips. `Off` / `system` entries are not rendered.
- Empty cells are click targets to assign a doctor.
- A cell grows with its entries: a day with a shift, several free days and an
  exclusion shows all of them, never a clipped list.

**Keyboard.** Tab reaches each day's lock, shift and free-days controls in
order. The arrow keys jump to the same control of the day to the left /
right / above / below (days with nothing to focus are skipped). In the doctor
picker the first option is **Remove assignment** (when the day has a shift):
↑ from the first doctor reaches it; it is never the option Enter picks right
after opening.

### 6.3 Chips

| Type | Appearance |
|---|---|
| Work | Blue chip, doctor name |
| Pre-assigned | Orange chip |
| Free | Emerald chip |
| Excluded | Dashed muted chip (marker, not a shift) |

Every shift, Work or Pre-assigned, shows a lock control on the cell; its
accessible name includes the date (“Pin the shift on …”).

Every shift can be changed by hand: Work, Pre-assigned and pinned alike.
Changing a pre-assigned day only changes the schedule; the doctor's
pre-assigned dates in the roster stay as they are (the chip turns blue unless
the new doctor is the one pre-assigned that day). A pinned shift keeps its pin
when its doctor changes. **Remove assignment** works on any shift, pre-assigned
ones included (the roster keeps the pre-assignment and the warnings panel says
the day has no shift).

### 6.4 Drag and drop

Every shift chip is draggable (8 px threshold), pinned and pre-assigned ones
included. Disabled while a doctor filter is active (info-bar hint).

| Drop target | Result |
|---|---|
| Empty cell | Move the doctor |
| Cell with a shift | Swap; each day keeps its own pin |
| Either doctor would work two days in a row | Blocked, error toast |
| Free / excluded day for either doctor | Applied, warning toast |

Screen readers hear the drag in the app's language, with the doctor and the
dates (“Moving Dr. Ada's shift on …”, “… dropped on …”).

### 6.5 Other clicks

- Empty cell / Work chip: day selector (searchable doctor list) or clear
  assignment. The list is a keyboard-operable listbox: type to filter,
  arrows / Home / End to move, Enter to choose, Escape to close. A doctor
  with a shift the day before or after is shown disabled (“Consecutive day”):
  that assignment would put them on call two days in a row. Any other
  assignment that would break a rule (free day, excluded, adjacent shift,
  post-call) can still be made; the picker shows the rule next to the doctor
  as a warning and the warnings panel lists it once the change is made.
- Free chip: not edited here when the toast path is used; free days can also be
  toggled from the calendar via `applyToggleFreeDayOnSchedule`.
- Lock control: toggle `isFixed` on that day’s work assignment. A moved shift
  takes its pin to the new day (the old day is left empty); in a swap the pins
  stay on their days.
- Warnings panel: besides broken rules (two days in a row, short rest, work on
  a free or excluded day, monthly limit, uncovered days and units) it lists
  every roster pre-assignment the calendar does not honour, and why: given to
  someone else by hand (it comes back at the next Generate unless the day is
  pinned), blocked by two days in a row, or the day left without a shift.

### 6.6 Legend

Work, Free, Pre-assigned, Excluded, plus coverage colours (OK / partial / none).

### 6.7 Empty state

If the tab is active with no schedule: icon, copy, button to Roster.

---

## 7. Weekly summary

`ScheduleSummaryTable`. Rows = doctors, columns = Mon–Sun + total.
Counts Work + Pre-assigned. Optional date-range filter; Reset restores the
full schedule span.

---

## 8. Monthly summary

`MonthlyWorkloadSummaryTable`. Rows = doctors, columns = months + total, plus a
totals row. Same date-range filter as weekly.

---

## 9. Notifications (`InfoBarList`)

Fixed bottom-right stack. Errors are
announced as alerts, everything else as polite status messages. Severities: success (emerald), warning (amber),
error (red), info (blue). Optional auto-dismiss.

Toast texts are translation keys resolved when drawn, so a toast on screen
follows a language switch.

Used for generate/load/save, drag results, interval warnings on manual edits,
and blocked actions.

---

## 10. Confirmation dialogs

| Dialog | Trigger |
|---|---|
| New schedule | File menu |
| Replace current schedule | Open while a non-empty copy exists |
| Clear doctor details | Command bar |
| Regenerate | Generate while pinned entries exist (Keep pinned / From scratch) |

---

## 11. Word export

Lazy `import('@/lib/export-word')`. Filename matches the bound `.rw` base name,
or `rotawise-schedule_<yyyy-MM-dd>.docx`. Content: title from the file name
(or a translated default when no file is bound),
then monthly calendar tables, two months per page, localized weekday headers,
Inter-like sizing defined in `export-word.ts`. Not round-tripped back into the app.

---

## 12. Persistence (user-visible)

| Event | Storage |
|---|---|
| Any change, with a bound file (Chromium) | Write the `.rw` file (debounced 500 ms; flushed when the tab is hidden or closed, or before another document replaces it) |
| Any change, without file access | Nothing until **Save (download)**; “Not saved” badge and a warning before closing |
| Anything | Nothing is stored in the browser (no IndexedDB, no remembered file) |

Undo / redo history is **not** persisted.

If the app hits an unexpected error it shows a recovery screen with a reload
button; what was already written to the file is not affected.
