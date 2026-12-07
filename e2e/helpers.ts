import { type Page } from '@playwright/test';
import { CURRENT_FILE_VERSION, type AppFileData } from '../src/lib/types';

// First weekday of 2024-01-01 — a Monday. We use it as a stable seed for
// the pre-assigned-work entries in every test scenario so the schedule has
// at least one entry on load (which means the Calendar tab is enabled
// immediately and we don't have to wait for the Web Worker).
export const FIRST_WEEKDAY = '2024-01-01';

// ---------------------------------------------------------------------------
// Test-data builders
// ---------------------------------------------------------------------------

export interface TestUnit {
  id: string;
  name: string;
  minPostCallCoverage: number;
  alliedUnitIds?: string[];
}

export interface TestCoverAssignment {
  id: string;
  targetUnitId: string;
  startDate: string;
  endDate: string;
}

export interface TestDoctor {
  id: string;
  name: string;
  unitId?: string;
  freeDates?: string[];
  excludedDates?: string[];
  preAssignedWorkDates?: string[];
  isExcludedFromAutomaticAssignment?: boolean;
  coverAssignments?: TestCoverAssignment[];
}

export interface TestPreAssigned {
  doctorId: string;
  date: string;
}

export interface CreateTestFileOptions {
  units: TestUnit[];
  doctors: TestDoctor[];
  scheduleRange: { start: string; end: string };
  preAssignedWork?: TestPreAssigned[];
  minIntervalBetweenWorkDays?: number;
  holidays?: string[];
}

/**
 * Build the JSON payload that the File System Access mock will hand back to
 * the app. Calendar days are `yyyy-MM-dd` strings (file version 4), exactly
 * as the app writes them.
 */
export function createTestFileJson(opts: CreateTestFileOptions): string {
  const toIso = (d: string) => d.slice(0, 10);
  const startIso = toIso(opts.scheduleRange.start);
  const endIso = toIso(opts.scheduleRange.end);

    const preAssignedByDoctor = new Map<string, string[]>();
  for (const p of opts.preAssignedWork ?? []) {
    const arr = preAssignedByDoctor.get(p.doctorId) ?? [];
    arr.push(toIso(p.date));
    preAssignedByDoctor.set(p.doctorId, arr);
  }

  const holidays = (opts.holidays ?? []).map((d) => toIso(d));

  const payload: AppFileData = {
    fileVersion: CURRENT_FILE_VERSION,
    versions: [],
    schedule: {
      startDate: startIso,
      endDate: endIso,
      minIntervalBetweenWorkDays: opts.minIntervalBetweenWorkDays ?? 1,
      entries: (opts.preAssignedWork ?? []).map((p) => ({
        date: toIso(p.date),
        doctorId: p.doctorId,
        assignment: 'Pre-assigned',
        dayOfWeek: '',
      })),
    },
    doctorsProfiles: opts.doctors.map((d) => ({
      id: d.id,
      name: d.name,
      freeDates: (d.freeDates ?? []).map(toIso),
      preAssignedWorkDates: preAssignedByDoctor.get(d.id) ?? [],
      excludedDates: (d.excludedDates ?? []).map(toIso),
      isExcludedFromAutomaticAssignment: d.isExcludedFromAutomaticAssignment ?? false,
      unitId: d.unitId,
      coverAssignments: (d.coverAssignments ?? []).map((a) => ({
        id: a.id,
        targetUnitId: a.targetUnitId,
        startDate: toIso(a.startDate),
        endDate: toIso(a.endDate),
      })),
    })),
    formValues: {
      numberOfDoctors: opts.doctors.length,
      startDate: startIso,
      endDate: endIso,
      minIntervalBetweenWorkDays: opts.minIntervalBetweenWorkDays ?? 1,
      doctors: opts.doctors.map((d) => ({
        id: d.id,
        name: d.name,
        freeDates: (d.freeDates ?? []).map(toIso),
        preAssignedWorkDates: preAssignedByDoctor.get(d.id) ?? [],
        excludedDates: (d.excludedDates ?? []).map(toIso),
        isExcludedFromAutomaticAssignment: d.isExcludedFromAutomaticAssignment ?? false,
        unitId: d.unitId ?? '',
        coverAssignments: (d.coverAssignments ?? []).map((a) => ({
          id: a.id,
          targetUnitId: a.targetUnitId,
          startDate: toIso(a.startDate),
          endDate: toIso(a.endDate),
        })),
      })),
      units: opts.units.map((u) => ({
        id: u.id,
        name: u.name,
        minPostCallCoverage: u.minPostCallCoverage,
        alliedUnitIds: u.alliedUnitIds ?? [],
      })),
      holidays,
    },
    scheduleWarnings: [],
    currentMinInterval: opts.minIntervalBetweenWorkDays ?? 1,
  };

  return JSON.stringify(payload);
}

// ---------------------------------------------------------------------------
// File System Access API mock
// ---------------------------------------------------------------------------

/**
 * Install a `window.showOpenFilePicker` shim and a writable shim that
 * capture the last saved payload into `window.__lastSavedData`. The shim is
 * installed via `addInitScript` so it runs before the app's own JS, which
 * is exactly the timing the production code assumes.
 */
export async function mockFileSystemAccess(page: Page, fileData: AppFileData | AppFileData[]) {
  const payloads = (Array.isArray(fileData) ? fileData : [fileData]).map((d) => JSON.stringify(d));

  await page.addInitScript((payloadList: string[]) => {
    localStorage.setItem('rotawise-language', 'en');
    (window as unknown as { __lastSavedData: string | null }).__lastSavedData = null;
    (window as unknown as { __testFileData: string }).__testFileData = payloadList[0];

    let openCount = 0;

    // Each handle keeps what was last written to it, like a file on disk.
    const handleFor = (payload: string, name: string) => {
      let content = payload;
      const handle = {
        name,
        kind: 'file' as const,
        getFile: async () => new File([content], name, { type: 'application/json' }),
        queryPermission: async () => 'granted' as const,
        requestPermission: async () => 'granted' as const,
        isSameEntry: async (other: unknown): Promise<boolean> => other === handle,
        createWritable: async () => ({
          write: async (data: string | Blob | ArrayBuffer) => {
            const text =
              typeof data === 'string'
                ? data
                : data instanceof Blob
                  ? await data.text()
                  : new TextDecoder().decode(data);
            content = text;
            (window as unknown as { __lastSavedData: string }).__lastSavedData = text;
          },
          close: async () => {},
          abort: async () => {},
        }),
      };
      return handle;
    };

    (window as unknown as { showOpenFilePicker: () => Promise<ReturnType<typeof handleFor>[]> }).showOpenFilePicker =
      async () => {
        const payload = payloadList[Math.min(openCount, payloadList.length - 1)];
        const name = payloadList.length > 1 && openCount > 0 ? 'other.rw' : 'test.rw';
        openCount += 1;
        return [handleFor(payload, name)];
      };
    // "Save as" / "New schedule": a new, empty file the app then writes.
    (window as unknown as { showSaveFilePicker: () => Promise<ReturnType<typeof handleFor>> }).showSaveFilePicker =
      async () => handleFor('', 'test.rw');
  }, payloads);
}

// ---------------------------------------------------------------------------
// App interactions
// ---------------------------------------------------------------------------

/**
 * Open the app, load the mocked file, and switch to the Calendar tab.
 *
 * The test scenarios seed the schedule with a pre-assigned entry so the
 * Calendar tab is enabled immediately after hydration. This avoids having
 * to wait for the Web Worker to generate the schedule, which is flaky in
 * the headless Chromium test environment.
 */
export function fileMenuButton(page: Page) {
  return page.getByRole('button', { name: 'File', exact: true });
}

export async function openFileFromMenu(page: Page) {
  await fileMenuButton(page).click();
  await page.getByRole('menuitem', { name: 'Open…' }).click();
}

export async function openAppAndLoadFile(page: Page) {
  // Capture browser console + page errors for easier debugging.
  const messages: string[] = [];
  page.on('console', (msg) => messages.push(`[${msg.type()}] ${msg.text()}`));
  page.on('pageerror', (err) => messages.push(`[pageerror] ${err.message}`));
  (page as unknown as { __e2eMessages: string[] }).__e2eMessages = messages;

  await page.goto('/');
  await page.locator('aside.app-sidebar').waitFor({ state: 'visible', timeout: 15_000 });
  await openFileFromMenu(page);

  // The nav items are <button> elements with a translated `title`
  // attribute ("Calendar" in en, "Calendario" in es).
  const calendarNav = page.locator('button[title="Calendar"], button[title="Calendario"]').first();
  await calendarNav.waitFor({ state: 'visible' });
  await page.waitForFunction(
    () => {
      const btn = document.querySelector(
        'button[title="Calendar"], button[title="Calendario"]',
      ) as HTMLButtonElement | null;
      return !!btn && !btn.disabled;
    },
    { timeout: 5_000 },
  );
  await calendarNav.click();
  await page.locator('.grid-cols-7').last().waitFor({ state: 'visible', timeout: 10_000 });
}

/** Open the mocked file and wait until the app shell (sidebar) is visible. */
export async function openAppOnRoster(page: Page) {
  page.on('console', (msg) => {
    const bag = (page as unknown as { __e2eMessages?: string[] }).__e2eMessages;
    bag?.push(`[${msg.type()}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => {
    const bag = (page as unknown as { __e2eMessages?: string[] }).__e2eMessages;
    bag?.push(`[pageerror] ${err.message}`);
  });
  (page as unknown as { __e2eMessages: string[] }).__e2eMessages = [];

  await page.goto('/');
  await page.locator('aside.app-sidebar').waitFor({ state: 'visible', timeout: 15_000 });
  await openFileFromMenu(page);
  await navButton(page, 'Roster').click();
  await page.getByText('Schedule parameters').waitFor({ state: 'visible', timeout: 15_000 });
}

export function navButton(page: Page, title: string) {
  return page.locator(`aside.app-sidebar button[title="${title}"]`).first();
}

export async function goToTab(page: Page, title: string) {
  const btn = navButton(page, title);
  await btn.waitFor({ state: 'visible' });
  await page.waitForFunction(
    (tabTitle) => {
      const btn = document.querySelector(
        `aside.app-sidebar button[title="${tabTitle}"]`,
      ) as HTMLButtonElement | null;
      return !!btn && !btn.disabled;
    },
    title,
    { timeout: 20_000 },
  );
  await btn.click();
}

// ---------------------------------------------------------------------------
// Coverage assertions
// ---------------------------------------------------------------------------

export interface CoverageCounts {
  red: number;
  green: number;
  grey: number;
  warnings: number;
}

/**
 * Read the coverage state from the rendered calendar and the warnings
 * banner. Uses stable selectors (`bg-emerald-500`, `bg-rose-500`,
 * `bg-zinc-300`) that match the `DayCell` dot rendering. The legend at
 * the bottom of the calendar also uses these classes, so we scope the
 * counts to the calendar grid via a stable ancestor.
 */
export async function readCoverageState(page: Page): Promise<CoverageCounts> {
  const bannerToggle = page.getByRole('button', { name: /important schedule warnings/i });
  if (await bannerToggle.isVisible().catch(() => false)) {
    const expanded = await bannerToggle.getAttribute('aria-expanded').catch(() => null);
    if (expanded !== 'true') {
      await bannerToggle.click();
    }
  }

  // Scope the dot counts to the month grid. The grid is the LAST
  // `.grid-cols-7` on the page (the first one is the weekday-headers
  // row "Sun / Mon / ..."). This excludes the legend (which uses the
  // same bg-* classes) and any other incidental uses.
  const grid = page.locator('.grid-cols-7').last();
  await grid.waitFor({ state: 'visible', timeout: 10_000 });

  const [red, green, grey, warnings] = await Promise.all([
    grid.locator('.bg-rose-500').count(),
    grid.locator('.bg-emerald-500').count(),
    grid.locator('.bg-zinc-300').count(),
    page.getByText(/is undercovered on/i).count(),
  ]);

  return { red, green, grey, warnings };
}

/**
 * Wait until the last persisted file payload (captured by the writable
 * shim) contains a `formValues.doctors[*].unitId` matching the predicate.
 * Useful for tests that want to assert the auto-save flushed a specific
 * value.
 */
export async function waitForSavedFileMatching(
  page: Page,
  predicate: (parsed: AppFileData) => boolean,
  timeoutMs = 5000,
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const raw = await page.evaluate(() => (window as unknown as { __lastSavedData: string | null }).__lastSavedData);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as AppFileData;
        if (predicate(parsed)) return parsed;
      } catch {
        // ignore parse errors (partial writes)
      }
    }
    await page.waitForTimeout(100);
  }
  throw new Error(`Saved file did not match predicate within ${timeoutMs}ms`);
}

/** Names of the IndexedDB databases this origin has: the app should keep none. */
export async function browserDatabases(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? ''));
}

/** Click «New schedule» on the start screen (the mocked save dialog picks test.rw). */
export async function startNewSchedule(page: Page) {
  await page.getByRole('button', { name: /^New schedule/ }).click();
  await page.getByText('No doctors on the roster yet').waitFor({ state: 'visible', timeout: 15_000 });
}

/**
 * Pickers backed by the origin's private file system (OPFS): real handles,
 * shared by every tab of the browser context, so two tabs can be compared.
 * `window.__pick` names the file the next Open returns; Save creates
 * `suggestedName` (or `window.__saveAs`).
 */
export async function useOpfsPickers(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('rotawise-language', 'en');
    const w = window as unknown as Record<string, unknown>;
    const dir = () => navigator.storage.getDirectory();
    w.showOpenFilePicker = async () => [await (await dir()).getFileHandle(String(w.__pick))];
    w.showSaveFilePicker = async (opts?: { suggestedName?: string }) =>
      (await dir()).getFileHandle(String(w.__saveAs ?? opts?.suggestedName ?? 'new.rw'), { create: true });
  });
}

/** Put a file in the OPFS folder that `useOpfsPickers` reads from. */
export async function putOpfsFile(page: Page, name: string, content: string) {
  await page.evaluate(
    async ([n, c]) => {
      const h = await (await navigator.storage.getDirectory()).getFileHandle(n, { create: true });
      const w = await h.createWritable();
      await w.write(c);
      await w.close();
    },
    [name, content] as const,
  );
}

/** What an OPFS file holds now. */
export async function readOpfsFile(page: Page, name: string): Promise<string> {
  return page.evaluate(
    async (n) => (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).text(),
    name,
  );
}
