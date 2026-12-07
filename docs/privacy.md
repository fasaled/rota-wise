# Privacy

Rota-Wise is designed so that **staff rosters never need to leave the device**.

This is not a legal privacy policy for a hosted deployment. If you deploy the
app on your own domain, you are responsible for that site’s policy. The notes
below describe what the **application code** does.

---

## No application backend

The repo is a static SPA. There are no API routes, no user accounts, and no
first-party analytics in the source.

A host (Vercel, Netlify, GitHub Pages, …) will still see ordinary HTTPS
requests for static assets (HTML, JS, CSS, fonts, icons). That is hosting
telemetry, not roster data.

The app is loaded from the host on every visit (it is not installable and has
no offline cache). Roster data lives only in the `.rw` file the user chose; the
browser keeps no copy of it.

---

## What is stored locally

| Location | Contents |
|---|---|
| The `.rw` file (Chromium) | The roster; the open tab writes every change to it. The handle is held in memory only, for as long as the tab is open |
| `localStorage` | UI chrome only: language (`rotawise` language key) and theme (`rotawise-theme` / legacy `theme`) |
| `sessionStorage` | Dismissal of the “no disk auto-save” banner; a one-shot flag used to reload once after an app update |
| Downloads | `.rw` JSON and `.docx` Word calendars the user explicitly exports |

Nothing about the roster survives closing the tab except the file. Versions
before 2026-12 kept a working copy in IndexedDB (`rotawise`); the app offers to
save that copy to a file once and then deletes the database.

Open tabs tell each other which file they have open (over a `BroadcastChannel`,
which never leaves the browser), so that two tabs do not save the same file.

---

## The one optional download

**Import official holidays** (Roster tab) fetches the public work calendar
published by Open Data Euskadi (`opendata.euskadi.eus`, Basque Government).

- It happens **only when the button is pressed**, never on load or in the
  background.
- It is a plain `GET` of a public JSON file, one per year of the schedule
  period. No roster data, cookies or referrer are sent; as with any web
  request, the publisher sees the IP address and the year requested.
- The result is filtered and stored locally like any other holiday.

This is the only request the app makes to another origin.

---

## What is not collected

The application code does not send doctor names, dates, or schedules to a
server. Word export and schedule generation run in the tab (generation inside
a Web Worker).

Third-party scripts are the npm dependencies bundled at build time (React,
date-fns, Radix, `docx`, …), not runtime calls to those vendors.

---

## Service worker

There is none. `public/sw.js` only exists to remove the service worker that
earlier versions installed: it deletes its caches, unregisters itself and
reloads the open tabs. No push, no background sync, no uploads.

---

## Enforced by the browser, not only by intent

The hosted app is served with a Content-Security-Policy
(`default-src 'self'; script-src 'self'; connect-src 'self' https://opendata.euskadi.eus; …`,
see `vercel.json`). The browser therefore refuses to load scripts from any
other origin, and to send requests anywhere except the app itself and the
holiday source above, even if a dependency tried to. The page cannot
be framed by other sites (`frame-ancestors 'none'`), and the `Referrer-Policy`
keeps the address out of outgoing links.

---

## Medical / operational disclaimer

Rota-Wise is a planning aid. It is **not** a certified medical device and does
not replace departmental rules or human review. Generated rotas can leave days
uncovered or violate soft fairness targets; warnings exist so a person can
fix them.

Do not commit real rosters to the repository. Use synthetic names in tests
and screenshots.
