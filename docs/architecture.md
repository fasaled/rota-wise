# Architecture

Rota-Wise is a **Vite 6 + React 19 SPA**. There is no SSR, no API, and no
application backend. The scheduler, the file format, IndexedDB, and Word
export all run in the client, in a browser tab.

Entry: `src/main.tsx` → `src/rotawise-page.tsx`. The `dist/` output runs in
any modern browser. It is not a PWA (ADR 7).

Path alias: `@/*` → `src/*`.

---

## Module map

```
src/
├── main.tsx                     Providers (theme, language, file system), error boundary, render
├── rotawise-page.tsx            Orchestrator: wires the hooks below to the UI
├── components/rotawise/         App shell, start screen, command bar, banners, summaries
│   ├── calendar/                Day cell, pickers, coverage dots, drag-and-drop, chip styles
│   ├── form/                    Doctor / unit cards, date pickers, cover editor, field errors
│   └── app-error-boundary.tsx   Last-resort screen; the file keeps what was saved
├── components/ui/               shadcn/ui (do not edit by hand)
├── context/                     Language, theme, File System Access (this tab's file; one file, one tab)
├── hooks/
│   ├── use-schedule-document.ts     Single source of truth + undo / redo
│   ├── use-document-persistence.ts  Debounced save to the bound file
│   ├── use-schedule-worker.ts       Promise API over the scheduling worker
│   ├── use-history.ts               Generic undo / redo stacks
│   ├── use-undo-shortcuts.ts        Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y
│   ├── use-file-drop.ts             Drag a .rw file onto the window
│   └── use-debounced-callback.ts, use-info-bar.ts
├── lib/
│   ├── schedule-generator.ts    Attempts: greedy pass + repair, best-of-N
│   ├── schedule-eligibility.ts  Per-doctor hard rules (generator + calendar picker)
│   ├── schedule-coverage.ts     Post-call, alliances, availability
│   ├── schedule-analyze.ts      Warnings after generation / edits
│   ├── schedule-edits.ts        Pure calendar mutations + roster → schedule sync
│   ├── schedule-interval.ts     Neighbour / min-interval helpers
│   ├── schedule-storage.ts      .rw validate / serialize / deserialize / migrate
│   ├── schedule-warnings.ts     Warning keys → translated strings
│   ├── schedule-form-schema.ts  Zod form schema (messages are i18n keys)
│   ├── holiday-import.ts        On-demand official holidays (Open Data Euskadi; Donostia only)
│   ├── dates.ts                 Calendar-day keys and parsing (`yyyy-MM-dd`)
│   ├── random.ts                Seedable PRNG
│   ├── i18n.ts                  Typed translation keys, `translate`, language detection
│   ├── theme.ts                 Theme storage and resolution
│   ├── legacy-browser-copy.ts   Recover / delete an earlier version's IndexedDB copy
│   ├── export-word.ts           Lazy-loaded .docx
│   └── types.ts                 Domain types + CURRENT_FILE_VERSION
├── workers/schedule.worker.ts   Off-main-thread generateSchedule
├── locales/                     en.json, es.json (flat keys, same set in both)
public/
├── sw.js                        Clean-up worker: removes the old PWA's service worker
└── theme-init.js                Theme + lang before first paint (external because of the CSP)
```

Pure functions live in `src/lib/` so the algorithm and file format can be
tested without the DOM.

### One document, everything else derived

`useScheduleDocument` holds exactly three things: `schedule`, `formValues` and
`currentMinInterval`. Doctors, units, holidays, warnings and the saved file are
**derived** from them with `useMemo`; nothing else is stored. This is what
keeps the calendar, the summaries, the warnings and the `.rw` file from ever
disagreeing with the roster form.

The form is uncontrolled (react-hook-form). It reports every change with a
**snapshot** of its values (react-hook-form mutates its own object in place),
and is re-mounted with a new `key` only when something other than typing
replaces the roster: open, new, undo/redo of a change that touched the roster.

---

## Runtime data flow

0. There is no backend. The only network request beyond the app's own files
   is the optional, user-triggered holiday import (ADR 14).
1. Start screen: nothing is restored. **New schedule** (Chromium: save dialog
   first) or **Open** puts a document in the tab, bound to its file.
2. Roster tab edits flow through react-hook-form + Zod into
   `useScheduleDocument.setFormValues` (not recorded in history). Free days and
   pre-assigned dates are also schedule entries; `applyRosterToSchedule`
   (`schedule-edits.ts`) applies those edits to the schedule in the same
   update, so nothing waits for the next generation. It never puts a doctor
   on call two days in a row, and reports what it replaced or refused so the
   page can say it. Each history snapshot records the roster it was taken
   with, and undo / redo replay the roster edits made since.
3. **Generate** validates the form, then posts
   `{ formValues, existingFixedEntries, options: { attempts: 24 } }` to the worker.
4. The worker returns `{ schedule, warnings?, seed?, error? }`. On error the
   previous schedule is kept and the error is shown.
5. The page commits the schedule (one undo step) and navigates to Calendar.
6. Calendar edits go through `src/lib/schedule-edits.ts` and are committed the
   same way. Warnings are recomputed from the document by
   `buildScheduleWarnings`; they are never stored.
7. `useDocumentPersistence` saves the derived `AppFileData` 500 ms after the
   last change to the bound file (only when it differs from what the file
   holds), and flushes immediately when the tab is hidden or closed.

---

## Architectural decisions

### ADR 1 — Fully client-side

**Context.** The app schedules named clinicians. Roster files are sensitive
enough that a server copy is a liability, and many users work on hospital
networks or offline.

**Decision.** Ship a static SPA. Persistence is a local `.rw` file and nothing
else. Export is generated in the browser (`docx`).

**Consequences.** No accounts, no sync, no multi-device collaboration. A
refresh on a new browser is an empty roster unless the user opens a file.
Hosting is any static CDN (Vercel, Netlify, GitHub Pages). The project is
licensed under the GNU AGPL v3 (or later): a hosted modified copy must offer
Corresponding Source to its users (section 13). The sidebar “Source code”
link (`SOURCE_CODE_URL` in `src/lib/source.ts`) is that offer for this
repository; forks that change the program must point it at *their* source.

### ADR 2 — Scheduler in a Web Worker

**Context.** A year-long roster with 20 doctors and unit look-ahead is enough
work to jank the UI if it runs on the main thread.

**Decision.** `generateSchedule` is only called from
`src/workers/schedule.worker.ts`, wrapped by `useScheduleWorker`.

**Consequences.** Dates crossing the worker boundary must survive structured
clone (they do: `Date` is cloneable). Unit tests may still import
`generateSchedule` directly. Requests carry an id, so overlapping calls
resolve independently. If the worker crashes, every pending request is settled
with an error and a fresh worker is created on the next request; there is no
synchronous fallback — worker availability is required.

### ADR 3 — The file is the only persistence; tabs are independent

**Context.** Earlier versions kept a working copy in IndexedDB and remembered
the bound file handle, so a reload came back to the last roster. That copy is
one per browser profile, so two tabs shared (and overwrote) it, and it kept
roster data on shared computers. Users want several schedules open at once,
one per tab.

**Decision.**

- No data in the browser: no IndexedDB working copy, no persisted handle. Each
  tab starts on a start screen and holds its own document and file in memory.
- **New schedule** asks for the save location first (Chromium), writes the
  empty document and binds it; there is never work without a file. Edits
  auto-save to the bound file (500 ms debounce), only when the document differs
  from what the file holds.
- Firefox and Safari cannot write to a file: **Save** downloads a `.rw` blob and
  **Open** uses `<input type="file">`. The page tracks changes since the last
  open or download (“Not saved”) and warns with `beforeunload`.
- A tab refuses to bind a file another tab has open: before binding, it asks
  over the `rotawise-open-files` `BroadcastChannel`, sending the handle; a tab
  whose handle `isSameEntry` answers within 300 ms (`FileOpenElsewhereError`).
- Opening, dropping or starting a new roster flushes pending edits to the old
  file, then **suspends** persistence until the new document and its file
  binding are both in place, so the old roster is never written into the new
  file.
- If the browser revokes write permission, auto-save pauses
  (`FilePermissionError`), the command bar offers to re-enable it, and leaving
  or replacing the document asks first.
- Files are validated before they replace anything (`RotawiseFileError`).
- A copy left in IndexedDB by an earlier version is offered once for saving to
  a file, then the database is deleted (`legacy-browser-copy.ts`).

**Consequences.** A reload loses nothing that was saved but always goes back to
the start screen; the user reopens the file. Undo history ends with the tab.
See [file-format.md](file-format.md) and [usability.md](usability.md).

### ADR 4 — Greedy score + weighted sample, not a solver

**Context.** Hospital rotas have hard rest rules and soft fairness. A MIP
solver would need WASM weight, a modelling layer, and still a review UI.

**Decision.** One chronological pass, hard filters, then weighted random
sampling over a fairness score (see [algorithm.md](algorithm.md)).

**Consequences.** The same inputs can yield different valid rotas — useful when
the first draw feels unfair. There is no completeness guarantee; uncovered days
become `Off` plus a warning. Users pin days and regenerate around them.

### ADR 5 — Hard filters vs soft warnings

**Context.** Blocking every fairness preference would leave holes. Ignoring rest
rules would produce illegal rotas.

**Decision.** Eligibility is only: free/excluded/auto-exclude, min interval,
post-call, and unit coverage look-ahead. Monthly caps, weekday balance, and
idle time only change the score and/or post-hoc warnings. Manual edits may
violate soft (and some hard) rules; the UI warns instead of refusing, except
for free-day work which is blocked.

**Consequences.** A generated roster can still show amber warnings. That is
intentional: the human remains the authority.

### ADR 6 — Units, alliances, and post-call coverage

**Context.** After an on-call shift the doctor is typically not on the ward the
next working day. Departments need a minimum headcount, and neighbouring wards
sometimes cover each other.

**Decision.** Model `Unit` with `minPostCallCoverage` and `alliedUnitIds`.
Post-call is next calendar day, except Saturday → Monday. Coverage is required
on weekdays that are not holidays. Alliances are an undirected connected
component; each unit keeps its own minimum. Temporary `coverAssignments` move a
doctor’s effective unit for a date range.

**Consequences.** The calendar shows per-unit dots (green / amber / red / grey).
The generator look-ahead refuses an assignment that would uncover an alliance
tomorrow. Outpatient-style units use minimum `0` and are not tracked.

### ADR 7 — Not a PWA (superseded the Workbox PWA)

**Context.** The app shipped as an installable PWA (`vite-plugin-pwa`,
Workbox precache, manifest file handlers with `launchQueue`). A cached shell
kept users on old builds, and the app is used on a computer, with the
desktop layout only.

**Decision.** No manifest, no service worker, no `launchQueue`. Browsers that
installed the old worker fetch `public/sw.js` on their next visit: a clean-up
worker that deletes its caches, unregisters itself and reloads the open tabs.
Keep it (and its `no-cache` header in `vercel.json`) for as long as old
installs may be around.

A tab still running an old bundle after a deploy can ask for a chunk that no
longer exists; `main.tsx` listens for `vite:preloadError` and reloads once.

**Consequences.** Every visit loads the current build. The app needs the
network to load (roster data is still local). `.rw` files are opened from
the File menu or by dropping them on the window, not from the OS.

### ADR 8 — English / Spanish in a React context

**Context.** The original users are bilingual (ES/EN). A full i18n framework is
heavier than two JSON files.

**Decision.** `language-context.tsx` plus `src/locales/{en,es}.json`, with the
framework-free parts in `src/lib/i18n.ts`. The initial language is `?lang=` in
the URL, then the stored preference, then the browser language. Algorithm
`dayOfWeek` stays English; the UI translates. The provider keeps
`<html lang>`, the title, the description and the canonical link in step with
the active language.

**Consequences.** Every new string needs both files. Keys are flat and typed
(`TranslationKey = keyof en.json`), so a missing or misspelt key is a compile
error, and a unit test checks both files have the same keys and placeholders.
Warning and validation keys are stable ids, not display text.

### ADR 9 — shadcn/ui primitives are generated

**Context.** Consistent Radix + Tailwind controls without a design-system repo.

**Decision.** `src/components/ui/` is owned by the shadcn CLI (`components.json`).
App-specific UI lives in `src/components/rotawise/`.

**Consequences.** Hand-edits to `ui/` are overwritten on regenerate. Theming is
CSS variables in `src/styles/globals.css`.

### ADR 10 — Tests: bun unit + Playwright journeys

**Context.** The cost of a wrong interval or coverage rule is a bad clinical
rota. The cost of snapshot-testing every shadcn button is noise.

**Decision.** `bun test` + happy-dom for algorithm, storage, warnings, hooks,
theme, language. Playwright in `e2e/` for journeys. No Jest. File pattern
`*.playwright.ts` so bun test does not load Playwright files.

**Consequences.** UI regressions that are not in a journey can slip through.
Prefer extending `e2e/core-journeys.playwright.ts`,
`e2e/coverage-derivation.playwright.ts` or `e2e/regressions.playwright.ts`
(one test per fixed bug: roster edits with a schedule, redo, keyboard picker,
desktop screen on phones, the functional-review findings) over adding enzyme-style tests.

### ADR 11 — Word export, not spreadsheets

**Context.** Earlier versions opened/exported Excel. Cell-level spreadsheet
edits fought the constraint model and inflated the bundle.

**Decision.** The only document export is a lazily imported `.docx` calendar
(`src/lib/export-word.ts`). The source of truth remains `.rw` JSON.

**Consequences.** Round-tripping through Word is not supported. Print/share
workflows use the Word file; further generation uses `.rw`.

### ADR 12 — Lazy-load heavy surfaces

**Context.** The calendar, two summary tables, and `docx` are large relative to
the config form.

**Decision.** Those components (and the export module) load via `React.lazy` /
dynamic `import()`. Rollup also splits `react` / `react-dom` into a manual
chunk.

**Consequences.** First paint of Roster is smaller.

### ADR 13 — Undo and redo are in-memory only

**Context.** Users need to revert a bad drag or regenerate. Persisting a full
history stack into `.rw` would grow files and complicate merge semantics.

**Decision.** `useHistory` keeps up to 50 snapshots in RAM, with a redo stack
that is cleared by any new change. A snapshot holds the schedule and, only for
changes that also touched the roster (for example "clear doctor details"), the
form values. Typing in the roster form is not an undo step. History is empty
after reload. Persistence always stores the *current* roster.

**Consequences.** Document this in the UI mental model: undo is a session tool,
not a version control system. The `.rw` `versions[]` field exists for named
snapshots but the current UI does not expose a version manager
(`fileVersions` stays `[]`).

---

### ADR 14 — Strict Content-Security-Policy

**Context.** The app handles staff rosters and has no reason to run any script
it did not ship, or to talk to other origins beyond the one public dataset the
user can ask for.

**Decision.** `vercel.json` sends
`default-src 'self'; script-src 'self'; connect-src 'self' https://opendata.euskadi.eus; frame-ancestors 'none'; object-src 'none'; …`
plus `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS and
`X-Frame-Options: DENY`.

**Consequences.** No inline scripts: the pre-paint theme script is
`public/theme-init.js`. `style-src` keeps `'unsafe-inline'` because Radix and
`style` attributes need it. Adding a third-party script, font or API means
changing the policy on purpose. Other hosts must send equivalent headers
themselves.

The single allowed external origin serves the official holiday calendar
(`src/lib/holiday-import.ts`). The request is made only when the user presses
**Import official holidays**, with `credentials: 'omit'` and
`referrerPolicy: 'no-referrer'`. Cities are entries in `HOLIDAY_CITIES`; a
city published elsewhere needs its own fetcher and its origin added to
`connect-src`. The service worker does not cache this request, so the import
needs a connection; everything else keeps working offline.

---

## Hosting

Static `dist/` after `bun run build`. `vercel.json` sets the security headers
above, `Cache-Control: public, max-age=0, must-revalidate` for `sw.js`,
`registerSW.js`, `theme-init.js` and `manifest.json` so clients pick up
updates, and a one-year `immutable` cache for the hashed files in `/assets/`.

SEO is static: `index.html` carries the title, description, Open Graph /
Twitter tags, `hreflang` links for `/?lang=en` and `/?lang=es`, JSON-LD
(`WebApplication`) and a no-JavaScript message; `public/robots.txt` points at
`public/sitemap.xml`.

The same `dist/` is the installable PWA — point `PWABuilder` (or any static
host) at `dist/`; no second build target.
