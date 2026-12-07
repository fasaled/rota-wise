import { test, expect } from './fixtures';
import {
  createTestFileJson,
  mockFileSystemAccess,
  openAppAndLoadFile,
  openFileFromMenu,
  goToTab,
  navButton,
  waitForSavedFileMatching,
} from './helpers';

/** Dr. Ada works on 1 Oct; Dr. Bob and Dr. Cy are free. */
function octoberFile(minIntervalBetweenWorkDays = 1) {
  return createTestFileJson({
    minIntervalBetweenWorkDays,
    units: [],
    doctors: [
      { id: 'd1', name: 'Dr. Ada' },
      { id: 'd2', name: 'Dr. Bob' },
      { id: 'd3', name: 'Dr. Cy' },
    ],
    scheduleRange: { start: '2026-10-01', end: '2026-10-14' },
    preAssignedWork: [{ doctorId: 'd1', date: '2026-10-01' }],
  });
}

function collectPageErrors(page: import('@playwright/test').Page) {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

test.describe('Roster edits with an existing schedule', () => {
  test('removing a doctor who has shifts keeps the app alive and flags the orphan shifts', async ({ page }) => {
    const errors = collectPageErrors(page);
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);

    await navButton(page, 'Roster').click();
    await page.getByRole('button', { name: 'Remove Dr. Ada' }).click();
    await expect(page.getByRole('button', { name: 'Remove Dr. Ada' })).toHaveCount(0);

    await goToTab(page, 'Calendar');
    await expect(page.locator('.grid-cols-7').last()).toBeVisible();
    await expect(page.getByText('Removed doctor').first()).toBeVisible();
    await page.getByRole('button', { name: /Important schedule warnings/ }).click();
    await expect(page.getByText(/no longer on the roster/)).toBeVisible();

    await goToTab(page, 'Weekly Summary');
    await expect(page.getByRole('table').first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('Undo and redo', () => {
  test('redo re-applies an undone assignment, from the button and the keyboard', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);

    const grid = page.locator('.grid-cols-7').last();
    const redo = page.getByRole('button', { name: 'Redo' });
    await expect(redo).toBeDisabled();

    await page.getByText('Select doctor').first().click();
    await page.getByRole('option', { name: 'Dr. Bob' }).click();
    await expect(grid.getByText('Dr. Bob')).toHaveCount(1);

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(grid.getByText('Dr. Bob')).toHaveCount(0);

    await expect(redo).toBeEnabled();
    await redo.click();
    await expect(grid.getByText('Dr. Bob')).toHaveCount(1);

    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+z');
    await expect(grid.getByText('Dr. Bob')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(grid.getByText('Dr. Bob')).toHaveCount(1);
  });
});

test.describe('Doctor picker', () => {
  test('works from the keyboard and closes with Escape', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    const grid = page.locator('.grid-cols-7').last();

    await page.getByText('Select doctor').first().click();
    const search = page.getByRole('combobox', { name: 'Search doctors…' });
    await expect(search).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);

    await page.getByText('Select doctor').first().click();
    await search.fill('cy');
    await expect(page.getByRole('option')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(grid.getByText('Dr. Cy')).toHaveCount(1);
  });

  test('two days in a row cannot be picked; other rules only warn', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile(2)));
    await openAppAndLoadFile(page);
    const grid = page.locator('.grid-cols-7').last();

    // First empty day is 2 Oct, the day after Dr. Ada's shift.
    await page.getByText('Select doctor').first().click();
    const ada = page.getByRole('option', { name: /Dr\. Ada/ });
    await expect(ada).toHaveAttribute('aria-disabled', 'true');
    await expect(ada).toContainText('Consecutive day');
    await page.getByRole('option', { name: /Dr\. Bob/ }).click();
    await expect(grid.getByText('Dr. Bob')).toHaveCount(1);
    await expect(page.getByRole('listbox')).toHaveCount(0);

    // 3 Oct: not consecutive for Dr. Ada, but inside the 2-day interval: a warning only.
    await page.getByText('Select doctor').first().click();
    const adaAgain = page.getByRole('option', { name: /Dr\. Ada/ });
    await expect(adaAgain).toContainText('Adjacent shift');
    await adaAgain.click();
    await expect(grid.getByText('Dr. Ada')).toHaveCount(2);
  });

  test('a pre-assigned day can be changed without touching the roster', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    const grid = page.locator('.grid-cols-7').last();

    await grid.getByRole('button', { name: /Dr\. Ada/ }).click();
    await page.getByRole('option', { name: /Dr\. Bob/ }).click();
    await expect(grid.getByText('Dr. Ada')).toHaveCount(0);
    await expect(grid.getByText('Dr. Bob')).toHaveCount(1);

    await goToTab(page, 'Roster');
    await expect(page.getByRole('group', { name: 'Dr. Ada' }).getByText('1 date(s) selected')).toBeVisible();
  });
});

test.describe('Roster edits with a schedule', () => {
  test('a free day added on the Roster tab shows in the calendar and the file at once', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);

    await goToTab(page, 'Roster');
    await page.getByRole('group', { name: 'Dr. Bob' }).getByLabel('Free dates').click();
    await page.getByRole('gridcell', { name: '5', exact: true }).click();
    await page.keyboard.press('Escape');

    await waitForSavedFileMatching(page, (file) =>
      file.schedule.entries.some((e) => e.doctorId === 'd2' && e.assignment === 'Free' && e.date === '2026-10-05'),
    );
    await goToTab(page, 'Calendar');
    await expect(page.locator('.grid-cols-7').last().locator('.chip-free', { hasText: 'Dr. Bob' })).toHaveCount(1);
  });
});

/** Dr. Ada works on 6 Oct (pinned) and 10 Oct; Dr. Bob on 20 Oct. */
function pinnedOctoberFile() {
  const file = JSON.parse(
    createTestFileJson({
      units: [],
      doctors: [
        { id: 'd1', name: 'Dr. Ada' },
        { id: 'd2', name: 'Dr. Bob' },
      ],
      scheduleRange: { start: '2026-10-01', end: '2026-10-31' },
    }),
  );
  file.schedule.entries = [
    { date: '2026-10-06', doctorId: 'd1', assignment: 'Work', dayOfWeek: 'Tuesday', isFixed: true },
    { date: '2026-10-10', doctorId: 'd1', assignment: 'Work', dayOfWeek: 'Saturday' },
    { date: '2026-10-20', doctorId: 'd2', assignment: 'Work', dayOfWeek: 'Tuesday' },
  ];
  return file;
}

async function dragOnto(page: import('@playwright/test').Page, from: string | RegExp, to: string | RegExp) {
  await page.getByRole('button', { name: to }).scrollIntoViewIfNeeded();
  const a = (await page.getByRole('button', { name: from }).boundingBox())!;
  const b = (await page.getByRole('button', { name: to }).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
  await page.mouse.up();
}

test.describe('Pins and pre-assignments', () => {
  test.use({ viewport: { width: 1280, height: 1000 } });

  test('swapping a pinned shift by drag leaves the pin on its day', async ({ page }) => {
    await mockFileSystemAccess(page, pinnedOctoberFile());
    await openAppAndLoadFile(page);
    // The warnings banner appears after load and shifts the grid: let it settle.
    await page.getByText('Important schedule warnings').waitFor();

    await dragOnto(page, /^Dr\. Ada, shift on .*October 6/, /^Dr\. Bob, shift on .*October 20/);
    await expect(page.getByRole('button', { name: /^Dr\. Bob, shift on .*October 6/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Unpin the shift on .*October 6/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pin the shift on .*October 20/ })).toBeAttached();
    // A screen reader hears the move in the app's language, with names and dates.
    await expect(page.getByText(/^Dr\. Ada's shift on .*October 6.* dropped on .*October 20/)).toHaveCount(1);

    await waitForSavedFileMatching(page, (file) => {
      const on = (day: string) => file.schedule.entries.find((e) => e.date === day && e.assignment === 'Work');
      return on('2026-10-06')?.doctorId === 'd2' && on('2026-10-06')?.isFixed === true && !on('2026-10-20')?.isFixed;
    });
  });

  test('a roster pre-assignment next to a shift is not applied, and the user is told', async ({ page }) => {
    await mockFileSystemAccess(page, pinnedOctoberFile());
    await openAppAndLoadFile(page);

    await goToTab(page, 'Roster');
    await page.getByRole('group', { name: 'Dr. Ada' }).getByLabel('Pre-assigned work dates').click();
    await page.getByRole('gridcell', { name: '11', exact: true }).click();
    await page.keyboard.press('Escape');

    await expect(page.getByText('Pre-assignment not applied')).toBeVisible();
    await goToTab(page, 'Calendar');
    await expect(page.getByRole('button', { name: /^Dr\. Ada, shift on .*October 11/ })).toHaveCount(0);
    const saved = await waitForSavedFileMatching(page, (file) =>
      file.formValues.doctors.some((d) => d.id === 'd1' && d.preAssignedWorkDates.includes('2026-10-11')),
    );
    expect(saved.schedule.entries.some((e) => e.date === '2026-10-11' && e.doctorId === 'd1')).toBe(false);
  });
});

test.describe('Phones and tablets', () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });

  test('show the whole desktop screen, zoomed out', async ({ page }) => {
    const errors = collectPageErrors(page);
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    expect(await page.evaluate(() => window.innerWidth)).toBe(1280);
    await expect(page.locator('.grid-cols-7').last().getByText('Dr. Ada')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('Functional review 2026-12-07', () => {
  test('Generate clicked before the roster form has loaded still generates', async ({ page }) => {
    test.setTimeout(45_000);
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    await page.waitForTimeout(1000);
    // Next visit: the form's code arrives late, as on a slow connection.
    await page.route('**/data-input-form.tsx*', async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await page.reload();
    const generate = page.getByRole('button', { name: 'Generate schedule' });
    await expect(generate).toBeEnabled({ timeout: 15_000 });
    await generate.click();
    const keep = page.getByRole('button', { name: /Keep pinned/i });
    if (await keep.isVisible().catch(() => false)) await keep.click();
    await expect(page.getByText('Schedule generated')).toBeVisible({ timeout: 20_000 });
  });

  test('a new period replaces the old one, and dates left outside it can be removed', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    await navButton(page, 'Roster').click();

    await expect(page.locator('#schedule-period')).toHaveText(/Oct 1, 2026 → Oct 14, 2026/);
    await page.locator('#schedule-period').click();
    await expect(page.getByRole('button', { name: 'Next month' })).toBeVisible();
    // Two months are shown (October, November): pick 9 → 20 November.
    await page.getByRole('gridcell', { name: '9', exact: true }).last().click();
    // The old period is no longer drawn as selected.
    await expect(page.locator('#schedule-period')).toHaveText(/Nov 9, 2026 → …/);
    await expect(page.locator('[aria-selected="true"]')).toHaveCount(1);
    // The picker now starts at November.
    await page.getByRole('gridcell', { name: '20', exact: true }).first().click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#schedule-period')).toHaveText(/Nov 9, 2026 → Nov 20, 2026/);

    // A half-chosen period left behind: reopening and picking start and end, in order, gives that period.
    await page.locator('#schedule-period').click();
    await page.getByRole('gridcell', { name: '16', exact: true }).first().click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#schedule-period')).toHaveText(/Nov 16, 2026 → …/);
    await page.locator('#schedule-period').click();
    await page.getByRole('gridcell', { name: '10', exact: true }).first().click();
    await page.getByRole('gridcell', { name: '25', exact: true }).first().click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#schedule-period')).toHaveText(/Nov 10, 2026 → Nov 25, 2026/);
    // Back to the November period for the rest of the test.
    await page.locator('#schedule-period').click();
    await page.getByRole('gridcell', { name: '9', exact: true }).first().click();
    await page.getByRole('gridcell', { name: '20', exact: true }).first().click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#schedule-period')).toHaveText(/Nov 9, 2026 → Nov 20, 2026/);

    // Dr. Ada's pre-assignment on 1 Oct is now outside the period.
    await expect(page.getByText('1 more outside the period')).toBeVisible();
    await page.getByRole('button', { name: 'Remove them' }).click();
    await expect(page.getByText(/outside the period/)).toHaveCount(0);
    await waitForSavedFileMatching(page, (file) =>
      file.formValues.doctors.every((d) => (d.preAssignedWorkDates ?? []).length === 0),
    );
  });

  test('opening a file does not write to it until something changes', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as { __lastSavedData: string | null }).__lastSavedData)).toBeNull();

    await page.getByText('Select doctor').first().click();
    await page.getByRole('option', { name: 'Dr. Bob' }).click();
    await waitForSavedFileMatching(page, (file) => file.schedule!.entries.some((e) => e.doctorId === 'd2'));
  });

  test('a toast on screen follows a language switch; month arrows are translated', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    await page.waitForTimeout(1000);
    await page.reload();
    await expect(page.getByText('Session restored')).toBeVisible();
    await page.getByRole('button', { name: 'English' }).click();
    await page.getByRole('menuitem', { name: 'Español' }).click();
    await expect(page.getByText('Sesión restaurada')).toBeVisible();

    await navButton(page, 'Planilla').click();
    await page.locator('#schedule-period').click();
    await expect(page.getByRole('button', { name: 'Mes anterior' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mes siguiente' })).toBeVisible();
  });

  test('a day with many entries shows all of them', async ({ page }) => {
    const file = JSON.parse(
      createTestFileJson({
        units: [],
        doctors: [
          { id: 'd1', name: 'Dr. Ada' },
          { id: 'd2', name: 'Dr. Bob', freeDates: ['2026-10-01'] },
          { id: 'd3', name: 'Dr. Cy', freeDates: ['2026-10-01'] },
          { id: 'd4', name: 'Dr. Dee', freeDates: ['2026-10-01'] },
          { id: 'd5', name: 'Dr. Eve', excludedDates: ['2026-10-01'] },
        ],
        scheduleRange: { start: '2026-10-01', end: '2026-10-14' },
        preAssignedWork: [{ doctorId: 'd1', date: '2026-10-01' }],
      }),
    );
    // As the app saves it: the roster's free days are also in the schedule.
    for (const doctorId of ['d2', 'd3', 'd4']) {
      file.schedule.entries.push({ date: '2026-10-01', doctorId, assignment: 'Free', dayOfWeek: '' });
    }
    await mockFileSystemAccess(page, file);
    await openAppAndLoadFile(page);
    const day = page.locator('[data-day="2026-10-01"]');
    for (const name of ['Dr. Ada', 'Dr. Bob', 'Dr. Cy', 'Dr. Dee', 'Dr. Eve']) {
      await expect(day.getByText(name)).toBeInViewport();
    }
    const clipped = await day.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
    expect(clipped).toBe(false);
  });

  test('Undo skips a step a roster edit already reverted', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    const undo = page.getByRole('button', { name: 'Undo' });
    const oct5 = page.locator('[data-day="2026-10-05"]');

    // 1. A calendar edit: Dr. Cy on the 5th.
    await page.getByRole('button', { name: /^Assign a doctor on Monday, October 5th/ }).click();
    await page.getByRole('option', { name: 'Dr. Cy' }).click();
    await expect(oct5.getByText('Dr. Cy')).toHaveCount(1);
    await expect(page.getByRole('listbox')).toHaveCount(0);

    // 2. A free day marked on the calendar...
    await page.getByRole('button', { name: /^Free days on Friday, October 2nd/ }).click();
    await page.getByRole('option', { name: 'Dr. Bob' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);

    // ...and taken back on the Roster tab.
    await navButton(page, 'Roster').click();
    await page.getByRole('group', { name: 'Dr. Bob' }).getByRole('button', { name: 'Free dates' }).click();
    await page.getByRole('gridcell', { name: '2', exact: true }).first().click();
    await page.keyboard.press('Escape');
    await goToTab(page, 'Calendar');
    await expect(page.locator('[data-day="2026-10-02"]').getByText('Dr. Bob')).toHaveCount(0);

    // Undoing step 2 would change nothing: one press undoes step 1.
    await undo.click();
    await expect(page.getByText('Change undone')).toBeVisible();
    await expect(oct5.getByText('Dr. Cy')).toHaveCount(0);
  });
});

test.describe('Keyboard', () => {
  test('the filter menu closes when Tab leaves it; its options are reached with the arrows', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    const filter = page.getByRole('combobox', { name: 'Add filter' });
    await filter.focus();
    const doctorOption = page.getByRole('button', { name: 'Doctor', exact: true });
    await expect(doctorOption).toBeVisible();

    await page.keyboard.press('ArrowDown');
    await expect(doctorOption).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    await expect(filter).toBeFocused();
    await expect(doctorOption).toHaveCount(0);

    // Doctor sub-menu: ↓ from its search goes to the first doctor (not "Back"),
    // and the options hold no nested buttons.
    await page.keyboard.press('ArrowDown');
    await expect(doctorOption).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Search doctors' })).toBeFocused();
    await expect(page.locator('button button')).toHaveCount(0);
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'Dr. Ada', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: /^Remove filter|Dr\. Ada/ }).first()).toBeVisible();
    await page.keyboard.press('Escape');

    await filter.blur();
    await filter.focus();
    await expect(doctorOption).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(doctorOption).toHaveCount(0);
    await expect(filter).not.toBeFocused();
  });

  test('arrow keys move between days, and Remove assignment is an option of the picker', async ({ page }) => {
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);

    const ada = page.getByRole('button', { name: /^Dr\. Ada, shift on Thursday, October 1st/ });
    await ada.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('button', { name: /^Assign a doctor on Friday, October 2nd/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: /^Assign a doctor on Friday, October 9th/ })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowLeft');
    await expect(ada).toBeFocused();

    // Up from the first doctor reaches "Remove assignment", not the last doctor.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('combobox', { name: 'Search doctors…' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-day="2026-10-01"]').getByText('Dr. Ada')).toHaveCount(0);
    await expect(page.locator('[data-day="2026-10-01"]').getByText(/Dr\. (Bob|Cy)/)).toHaveCount(0);
  });
});

test.describe('Document metadata', () => {
  test('?lang=es renders Spanish and is self-canonical', async ({ page }) => {
    await page.goto('/?lang=es');
    await page.locator('aside.app-sidebar').waitFor({ state: 'visible', timeout: 15_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\?lang=es$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });
});

test.describe('Starting from scratch', () => {
  test('typing a roster enables Generate, which points at the missing period and then works', async ({ page }) => {
    test.setTimeout(45_000);
    const errors = collectPageErrors(page);
    await page.goto('/?lang=en');
    await page.locator('aside.app-sidebar').waitFor({ state: 'visible', timeout: 15_000 });

    const generate = page.getByRole('button', { name: 'Generate schedule' });
    await expect(generate).toBeDisabled();

    for (const name of ['Dr. Ada', 'Dr. Bob', 'Dr. Cy']) {
      await page.getByRole('button', { name: 'Add doctor' }).click();
      await page.getByLabel('Name').last().fill(name);
    }
    await expect(generate).toBeEnabled();

    // No period yet: the form explains what is missing instead of generating.
    await generate.click();
    await expect(page.getByText('Fix the highlighted fields before generating.')).toBeVisible();
    const period = page.locator('[aria-invalid="true"]').first();
    await expect(period).toBeInViewport();

    await period.click();
    await page.getByRole('gridcell', { name: '3', exact: true }).first().click();
    await page.getByRole('gridcell', { name: '24', exact: true }).last().click();
    await page.keyboard.press('Escape');

    await generate.click();
    await expect(page.getByText('Schedule generated')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Fix the highlighted fields before generating.')).toHaveCount(0);
    await expect(page.locator('.grid-cols-7').last().getByText(/Dr\. (Ada|Bob|Cy)/).first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('Official holidays', () => {
  const officialCalendar = [
    { date: '2026/10/12', descripcionEs: 'Fiesta Nacional', municipalityEs: 'CAE', territory: 'Todos/denak', municipalitycode: null },
    { date: '2026/10/05', descripcionEs: 'Fiesta local', municipalityEs: 'Donostia-San Sebastian  ', territory: 'Gipuzkoa', municipalitycode: 69 },
    { date: '2026/10/07', descripcionEs: 'Otra', municipalityEs: 'Zarautz', territory: 'Gipuzkoa', municipalitycode: 79 },
    { date: '2026/12/25', descripcionEs: 'Navidad', municipalityEs: 'CAE', territory: 'Todos/denak', municipalitycode: null },
  ];

  test('are imported only on demand and stay editable', async ({ page }) => {
    const requests: string[] = [];
    await page.route('https://opendata.euskadi.eus/**', async (route) => {
      requests.push(route.request().url());
      await route.fulfill({ json: officialCalendar, headers: { 'access-control-allow-origin': '*' } });
    });
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    await navButton(page, 'Roster').click();

    const list = page.getByRole('list', { name: 'Selected holidays' });
    await expect(list).toHaveCount(0);
    expect(requests).toEqual([]);

    await page.getByRole('button', { name: /Import official holidays/ }).click();
    await expect(page.getByText('2 holiday(s) added, 0 already on the list.')).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain('calendario_laboral_2026');
    // Only the days of the city inside the period (1–14 Oct).
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list).toContainText('5 Oct 2026');
    await expect(list).toContainText('12 Oct 2026');

    // Imported days are ordinary holidays: remove one, add another by hand.
    await list.getByRole('button', { name: /Remove .*5 Oct 2026/ }).click();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(page.locator('#form-holidays')).toHaveText('1 holiday(s) selected');
    await page.locator('#form-holidays').click();
    await page.getByRole('gridcell', { name: '8', exact: true }).first().click();
    await page.keyboard.press('Escape');
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list).toContainText('8 Oct 2026');

    // Importing again restores the removed day without duplicating the rest.
    await page.getByRole('button', { name: /Import official holidays/ }).click();
    await expect(page.getByText('1 holiday(s) added, 1 already on the list.')).toBeVisible();
    await expect(list.getByRole('listitem')).toHaveCount(3);

    await goToTab(page, 'Calendar');
    await expect(page.locator('.grid-cols-7').last()).toBeVisible();
  });

  test('a failed download leaves the holidays untouched', async ({ page }) => {
    await page.route('https://opendata.euskadi.eus/**', (route) => route.abort());
    await mockFileSystemAccess(page, JSON.parse(octoberFile()));
    await openAppAndLoadFile(page);
    await navButton(page, 'Roster').click();

    await page.getByRole('button', { name: /Import official holidays/ }).click();
    await expect(page.getByText('Could not download the official calendar.', { exact: false })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Selected holidays' })).toHaveCount(0);
  });
});
