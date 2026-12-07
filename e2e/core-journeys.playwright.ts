import { test, expect } from './fixtures';
import {
  createTestFileJson,
  mockFileSystemAccess,
  openAppAndLoadFile,
  openAppOnRoster,
  openFileFromMenu,
  fileMenuButton,
  goToTab,
  navButton,
  waitForSavedFileMatching,
  browserDatabases,
  startNewSchedule,
  useOpfsPickers,
  putOpfsFile,
  readOpfsFile,
} from './helpers';

function twoDoctorJanuaryFile(opts?: { withPreAssigned?: boolean; end?: string }) {
  return createTestFileJson({
    units: [],
    doctors: [
      { id: 'd1', name: 'Dr. Ada' },
      { id: 'd2', name: 'Dr. Bob' },
    ],
    scheduleRange: { start: '2026-10-01', end: opts?.end ?? '2026-10-14' },
    preAssignedWork: opts?.withPreAssigned === false
      ? []
      : [{ doctorId: 'd1', date: '2026-10-01' }],
  });
}

test.describe('Startup', () => {
  test('opens on the start screen: nothing comes back from the browser', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('rotawise-language', 'en');
    });
    await page.goto('/');
    await page.locator('aside.app-sidebar').waitFor({ state: 'visible', timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Open a schedule or start a new one' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^New schedule/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Open a file/ })).toBeVisible();
    await expect(page.getByText('No file open')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add doctor' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Generate schedule' })).toBeDisabled();
    await expect(navButton(page, 'Roster')).toBeDisabled();
    await expect(navButton(page, 'Calendar')).toBeDisabled();
    await expect(navButton(page, 'Weekly Summary')).toBeDisabled();
    await expect(navButton(page, 'Monthly Summary')).toBeDisabled();
    expect(await browserDatabases(page)).toEqual([]);
  });

  test('opening a file from the start screen loads it without asking', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await page.goto('/');
    await page.getByRole('button', { name: /^Open a file/ }).click();

    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByLabel('Name').first()).toHaveValue('Dr. Ada');
    await expect(page.getByLabel('Name').nth(1)).toHaveValue('Dr. Bob');
    await expect(page.getByText('test.rw')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Open a schedule or start a new one' })).toHaveCount(0);
  });

  test('New schedule asks where to save first, works in that file, and a reload starts empty', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await page.goto('/');
    await startNewSchedule(page);
    await expect(page.getByText('test.rw')).toBeVisible();
    // The empty document is in the file at once.
    await waitForSavedFileMatching(page, (file) => file.formValues.doctors.length === 0);

    await page.getByRole('button', { name: 'Add doctor' }).click();
    await page.getByLabel('Name').fill('Dr. Zoe');
    await waitForSavedFileMatching(page, (file) => file.formValues.doctors.some((d) => d.name === 'Dr. Zoe'));

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Open a schedule or start a new one' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Dr. Zoe')).toHaveCount(0);
    expect(await browserDatabases(page)).toEqual([]);
  });

  test('cancelling the save dialog of New schedule stays on the start screen', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await page.addInitScript(() => {
      (window as unknown as { showSaveFilePicker: () => Promise<never> }).showSaveFilePicker = async () => {
        throw new DOMException('The user aborted a request.', 'AbortError');
      };
    });
    await page.goto('/');
    await page.getByRole('button', { name: /^New schedule/ }).click();
    await page.waitForTimeout(500);
    await expect(page.getByRole('heading', { name: 'Open a schedule or start a new one' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add doctor' })).toHaveCount(0);
  });

  test('New schedule from the File menu starts an empty document in a new file', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await openAppOnRoster(page);
    await expect(page.getByLabel('Name').first()).toHaveValue('Dr. Ada');

    await fileMenuButton(page).click();
    await page.getByRole('menuitem', { name: 'New schedule' }).click();
    // Everything was already in the file: nothing to confirm.
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByText('No doctors on the roster yet')).toBeVisible({ timeout: 15_000 });
    await expect(navButton(page, 'Calendar')).toBeDisabled();
    await waitForSavedFileMatching(page, (file) => file.formValues.doctors.length === 0);
  });

  test('a roster an earlier version left in the browser can be saved to a file, and is then gone', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Open a schedule or start a new one' })).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => browserDatabases(page)).toEqual([]);
    const legacy = JSON.parse(twoDoctorJanuaryFile());
    await page.evaluate(
      (data) =>
        new Promise<void>((resolve) => {
          const req = indexedDB.open('rotawise', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('kv');
          req.onsuccess = () => {
            const tx = req.result.transaction('kv', 'readwrite');
            tx.objectStore('kv').put({ data, savedAt: 1 }, 'workingCopy');
            tx.oncomplete = () => {
              req.result.close();
              resolve();
            };
          };
        }),
      legacy,
    );
    await page.reload();
    await expect(page.getByText('A schedule was left in this browser')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Save it to a file' }).click();

    await expect(page.getByLabel('Name').first()).toHaveValue('Dr. Ada');
    await expect(page.getByText('test.rw')).toBeVisible();
    await waitForSavedFileMatching(page, (file) => file.formValues.doctors.some((d) => d.name === 'Dr. Ada'));
    await expect.poll(() => browserDatabases(page)).toEqual([]);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Open a schedule or start a new one' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('A schedule was left in this browser')).toHaveCount(0);
  });
});

test.describe('Schedule generation', () => {
  test('generate fills the calendar and enables summary tabs', async ({ page }) => {
    test.setTimeout(45_000);
    await mockFileSystemAccess(
      page,
      JSON.parse(twoDoctorJanuaryFile({ withPreAssigned: false })),
    );
    await openAppOnRoster(page);

    const generate = page.getByRole('button', { name: 'Generate schedule' });
    await expect(generate).toBeEnabled();
    await generate.click();

    await expect(page.getByText('Schedule generated')).toBeVisible({ timeout: 20_000 });
    await expect(navButton(page, 'Calendar')).toBeEnabled();
    await expect(navButton(page, 'Weekly Summary')).toBeEnabled();
    await expect(navButton(page, 'Monthly Summary')).toBeEnabled();

    await goToTab(page, 'Calendar');
    const grid = page.locator('.grid-cols-7').last();
    await expect(grid.getByText('Dr. Ada').first()).toBeVisible();
    await expect(grid.getByText('Dr. Bob').first()).toBeVisible();
  });
});

test.describe('Calendar', () => {
  test('shows seeded assignments and can change month', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await openAppAndLoadFile(page);

    const grid = page.locator('.grid-cols-7').last();
    await expect(grid.getByText('Dr. Ada').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Previous month' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next month' })).toBeVisible();

    const monthLabel = page.locator('span.w-44.tabular-nums');
    await expect(monthLabel).toContainText(/October|octubre/i);

    await page.getByRole('button', { name: 'Next month' }).click();
    await expect(monthLabel).toContainText(/November|noviembre/i);
  });

  test('assigning a doctor on an empty day can be undone', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await openAppAndLoadFile(page);

    const grid = page.locator('.grid-cols-7').last();
    await expect(grid.getByText('Dr. Ada')).toHaveCount(1);

    await page.getByText('Select doctor').first().click();
    await page.getByRole('option', { name: 'Dr. Bob' }).click();
    await expect(grid.getByText('Dr. Bob')).toHaveCount(1);

    const undo = page.getByRole('button', { name: 'Undo' });
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(page.getByText('Change undone')).toBeVisible();
    await expect(grid.getByText('Dr. Bob')).toHaveCount(0);
  });
});

test.describe('Summaries', () => {
  test('weekly and monthly tables list the doctors', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await openAppAndLoadFile(page);

    await goToTab(page, 'Weekly Summary');
    await expect(page.getByText('Workdays summary (by day of week)')).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Dr. Ada' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Dr. Bob' })).toBeVisible();

    await goToTab(page, 'Monthly Summary');
    await expect(page.getByText('Monthly workload summary')).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Dr. Ada' })).toBeVisible();
  });
});

test.describe('Persistence', () => {
  test('edits go to the file and nothing is kept in the browser', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await openAppOnRoster(page);
    await page.getByLabel('Name').first().fill('Dr. Ada Lovelace');
    await waitForSavedFileMatching(page, (file) => file.formValues.doctors.some((d) => d.name === 'Dr. Ada Lovelace'));
    expect(await browserDatabases(page)).toEqual([]);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Open a schedule or start a new one' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByLabel('Name')).toHaveCount(0);
  });

  test('opening another file while everything is saved switches without asking', async ({ page }) => {
    const first = JSON.parse(twoDoctorJanuaryFile());
    const second = JSON.parse(
      createTestFileJson({
        units: [],
        doctors: [
          { id: 'c1', name: 'Dr. Carol' },
          { id: 'c2', name: 'Dr. Dan' },
        ],
        scheduleRange: { start: '2026-10-01', end: '2026-10-14' },
        preAssignedWork: [{ doctorId: 'c1', date: '2026-10-01' }],
      }),
    );
    await mockFileSystemAccess(page, [first, second]);
    await openAppOnRoster(page);
    await page.getByLabel('Name').first().fill('Dr. Ada L.');
    await waitForSavedFileMatching(page, (file) => file.formValues.doctors.some((d) => d.name === 'Dr. Ada L.'));

    await openFileFromMenu(page);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByLabel('Name').first()).toHaveValue('Dr. Carol');
    await expect(page.getByLabel('Name').nth(1)).toHaveValue('Dr. Dan');
    await expect(page.getByText('other.rw')).toBeVisible();
  });

  test('an edit made just before opening another file is written to the first file', async ({ page }) => {
    const first = JSON.parse(twoDoctorJanuaryFile());
    const second = JSON.parse(
      createTestFileJson({
        units: [],
        doctors: [{ id: 'c1', name: 'Dr. Carol' }],
        scheduleRange: { start: '2026-10-01', end: '2026-10-14' },
      }),
    );
    await mockFileSystemAccess(page, [first, second]);
    await openAppOnRoster(page);
    await page.getByLabel('Name').first().fill('Dr. Ada Quick');
    // No wait for the auto-save: open the next file at once.
    await openFileFromMenu(page);
    await expect(page.getByLabel('Name').first()).toHaveValue('Dr. Carol');
    await waitForSavedFileMatching(page, (file) => file.formValues.doctors.some((d) => d.name === 'Dr. Ada Quick'));
  });

  test('Save as binds the new file and keeps saving there', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await openAppOnRoster(page);
    await fileMenuButton(page).click();
    await page.getByRole('menuitem', { name: 'Save as…' }).click();
    await expect(page.getByText('File saved')).toBeVisible();
    await page.getByLabel('Name').first().fill('Dr. Ada Copy');
    await waitForSavedFileMatching(page, (file) => file.formValues.doctors.some((d) => d.name === 'Dr. Ada Copy'));
  });
});

test.describe('Tabs are independent', () => {
  test('two tabs work on two files at the same time', async ({ context }) => {
    const a = await context.newPage();
    await useOpfsPickers(a);
    await a.goto('/');
    await putOpfsFile(a, 'a.rw', twoDoctorJanuaryFile());
    await putOpfsFile(
      a,
      'b.rw',
      createTestFileJson({
        units: [],
        doctors: [{ id: 'c1', name: 'Dr. Carol' }],
        scheduleRange: { start: '2026-11-01', end: '2026-11-14' },
      }),
    );
    const b = await context.newPage();
    await useOpfsPickers(b);
    await b.goto('/');

    await a.evaluate(() => ((window as unknown as { __pick: string }).__pick = 'a.rw'));
    await a.getByRole('button', { name: /^Open a file/ }).click();
    await expect(a.getByLabel('Name').first()).toHaveValue('Dr. Ada');
    await navButton(a, 'Roster').click();
    await b.evaluate(() => ((window as unknown as { __pick: string }).__pick = 'b.rw'));
    await b.getByRole('button', { name: /^Open a file/ }).click();
    await expect(b.getByLabel('Name').first()).toHaveValue('Dr. Carol');

    await a.getByLabel('Name').first().fill('Dr. Ada A');
    await b.getByLabel('Name').first().fill('Dr. Carol B');
    await expect.poll(() => readOpfsFile(a, 'a.rw')).toContain('Dr. Ada A');
    await expect.poll(() => readOpfsFile(a, 'b.rw')).toContain('Dr. Carol B');
    expect(await readOpfsFile(a, 'a.rw')).not.toContain('Carol');
    expect(await readOpfsFile(a, 'b.rw')).not.toContain('Ada');
    // Each tab still shows its own document.
    await expect(a.getByLabel('Name').first()).toHaveValue('Dr. Ada A');
    await expect(b.getByLabel('Name').first()).toHaveValue('Dr. Carol B');
  });

  test('a file open in one tab is not opened in another', async ({ context }) => {
    const a = await context.newPage();
    await useOpfsPickers(a);
    await a.goto('/');
    await putOpfsFile(a, 'a.rw', twoDoctorJanuaryFile());
    await a.evaluate(() => ((window as unknown as { __pick: string }).__pick = 'a.rw'));
    await a.getByRole('button', { name: /^Open a file/ }).click();
    await expect(a.getByLabel('Name').first()).toHaveValue('Dr. Ada');

    const b = await context.newPage();
    await useOpfsPickers(b);
    await b.goto('/');
    await b.evaluate(() => ((window as unknown as { __pick: string }).__pick = 'a.rw'));
    await b.getByRole('button', { name: /^Open a file/ }).click();
    await expect(b.getByText('This file is already open in another tab.', { exact: false })).toBeVisible();
    await expect(b.getByRole('heading', { name: 'Open a schedule or start a new one' })).toBeVisible();

    // Once the first tab is closed, the file opens in the second one.
    await a.close();
    await b.getByRole('button', { name: /^Open a file/ }).click();
    await expect(b.getByLabel('Name').first()).toHaveValue('Dr. Ada');
  });
});

test.describe('Command bar', () => {

  test('export Word downloads a .docx file', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await openAppAndLoadFile(page);

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export' }).click();
    await page.getByRole('menuitem', { name: 'Export as Word' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.docx$/i);
  });
});

test.describe('Theme', () => {
  test('dark mode persists across reload and system follows the OS', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await openAppOnRoster(page);

    const htmlHasDark = () =>
      page.locator('html').evaluate((el) => el.classList.contains('dark'));

    const toggle = page.getByRole('button', { name: 'Toggle theme' });
    await expect(toggle).toBeVisible();

    await toggle.click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();
    await expect.poll(htmlHasDark).toBe(true);
    await expect
      .poll(async () => page.evaluate(() => localStorage.getItem('rotawise-theme')))
      .toBe('dark');

    await page.reload();
    await expect.poll(htmlHasDark).toBe(true);

    await page.locator('aside.app-sidebar').waitFor({ state: 'visible', timeout: 15_000 });

    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await page.getByRole('menuitem', { name: 'Light' }).click();
    await expect.poll(htmlHasDark).toBe(false);

    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await page.getByRole('menuitem', { name: 'System' }).click();

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(htmlHasDark).toBe(true);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(htmlHasDark).toBe(false);
  });
});

test.describe('Language', () => {
  test('switching to Spanish updates navigation labels', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(twoDoctorJanuaryFile()));
    await openAppOnRoster(page);

    await page.getByRole('button', { name: 'English' }).click();
    await page.getByRole('menuitem', { name: 'Español' }).click();

    await expect(navButton(page, 'Planilla')).toBeVisible();
    await expect(navButton(page, 'Calendario')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Generar horario' })).toBeVisible();
  });
});

test.describe('Browser without file access', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('rotawise-language', 'en');
      delete (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker;
      delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    });
  });

  test('New starts at once; Save downloads the file; unsaved changes are flagged and warned about', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('This browser cannot save to the file.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Download the .rw file when you finish')).toBeVisible();
    await page.getByRole('button', { name: /^New schedule/ }).click();
    await expect(page.getByText('No doctors on the roster yet')).toBeVisible();
    await expect(page.getByText('Not saved')).toHaveCount(0);

    await page.getByRole('button', { name: 'Add doctor' }).click();
    await page.getByLabel('Name').fill('Dr. Ada');
    await expect(page.getByText('Not saved')).toBeVisible();

    // Leaving now asks first.
    let warned = false;
    page.once('dialog', async (dialog) => {
      warned = dialog.type() === 'beforeunload';
      await dialog.dismiss();
    });
    await page.close({ runBeforeUnload: true }).catch(() => {});
    await expect.poll(() => warned).toBe(true);
  });

  test('saving downloads the .rw and clears the unsaved flag; opening another file then does not ask', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /^New schedule/ }).click();
    await page.getByRole('button', { name: 'Add doctor' }).click();
    await page.getByLabel('Name').fill('Dr. Ada');

    // With unsaved changes, opening another file asks first.
    await fileMenuButton(page).click();
    await page.getByRole('menuitem', { name: 'Open…' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByRole('heading', { name: 'Discard the unsaved changes?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByLabel('Name')).toHaveValue('Dr. Ada');

    const downloadPromise = page.waitForEvent('download');
    await fileMenuButton(page).click();
    await page.getByRole('menuitem', { name: 'Save (download)…' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.rw$/);
    await expect(page.getByText('Not saved')).toHaveCount(0);

    const chooser = page.waitForEvent('filechooser');
    await fileMenuButton(page).click();
    await page.getByRole('menuitem', { name: 'Open…' }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await (await chooser).setFiles({
      name: 'other.rw',
      mimeType: 'application/json',
      buffer: Buffer.from(twoDoctorJanuaryFile()),
    });
    await expect(page.getByLabel('Name').nth(1)).toHaveValue('Dr. Bob');
    await expect(page.getByText('other.rw')).toBeVisible();
  });
});
