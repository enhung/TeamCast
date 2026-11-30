import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const ME = 'wang.xiaoming@contoso.com';

function weekBounds(iso) {
  const date = new Date(`${iso}T00:00:00`);
  const mondayOffset = (date.getDay() + 6) % 7;
  const monday = new Date(date);
  monday.setDate(date.getDate() - mondayOffset);
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  const key = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: key(monday), to: key(friday) };
}

async function openDemo(page) {
  await page.goto('/');
  await expect(page.locator('#main')).toBeVisible();
  await expect(page.locator('#demo-badge')).toBeVisible();
}

test('demo mode loads with 4 weeks and a full grid', async ({ page }) => {
  await openDemo(page);
  await expect(page.locator('.member-row')).toHaveCount(6);
  await expect(page.locator('.cell')).toHaveCount(120);
  await expect(page.locator('#range-label')).toHaveText(/–/);
  await expect(page.locator('.week-head')).toHaveCount(4);
  await expect(page.locator('#signin')).toBeHidden();
  await expect(page.locator('#btn-login')).toBeHidden();
});

test('editing my own cell persists across reloads', async ({ page }) => {
  await openDemo(page);
  const blank = page.locator(`.cell[data-upn="${ME}"].is-blank`).first();
  const date = await blank.getAttribute('data-date');
  await blank.click();

  const editor = page.locator('#cell-editor');
  await expect(editor).toBeVisible();
  await editor.locator('.chip.code-H').click();
  await editor.locator('.sheet-foot button[value="save"]').click();
  await expect(page.locator(`.cell[data-upn="${ME}"][data-date="${date}"]`)).toHaveClass(/code-H/);

  await page.reload();
  await expect(page.locator(`.cell[data-upn="${ME}"][data-date="${date}"]`)).toHaveClass(/code-H/);
});

test('business trip with location is displayed as B@Location', async ({ page }) => {
  await openDemo(page);
  const cell = page.locator(`.cell[data-upn="${ME}"][data-date]`).first();
  const date = await cell.getAttribute('data-date');
  await cell.click();
  await page.locator('#cell-editor .chip.code-B').click();
  await page.locator('#cell-location').fill('Tokyo');
  await page.locator('#cell-editor .sheet-foot button[value="save"]').click();

  const updated = page.locator(`.cell[data-upn="${ME}"][data-date="${date}"]`);
  await expect(updated).toHaveClass(/code-B/);
  await expect(updated).toContainText('@Tokyo');
});

test('members cannot edit another row', async ({ page }) => {
  await openDemo(page);
  await page.locator('.cell[data-upn="chen.yating@contoso.com"][data-date]').first().click();
  await expect(page.locator('#cell-editor')).toBeHidden();
  await expect(page.locator('.toast').last()).toContainText('沒有權限');
});

test('manager view shows daily and weekly totals that match the grid', async ({ page }) => {
  await openDemo(page);
  await page.locator('#role-switch button[data-role="manager"]').click();
  await expect(page.locator('.summary-row')).toHaveCount(6);
  await expect(page.locator('#weekly-card')).toBeVisible();

  const date = await page.locator('.day-head').nth(2).evaluate(() => {
    const cells = document.querySelectorAll('.cell');
    return cells[2]?.dataset.date;
  });
  const index = 2;
  const oCount = await page.locator(`.cell[data-date="${date}"].code-O`).count();
  await expect(page.locator('.summary-row').nth(0).locator('.summary-cell').nth(index)).toHaveText(
    String(oCount),
  );
});

test('holiday action sets N for the whole team with overwrite', async ({ page }) => {
  await openDemo(page);
  await page.locator('#role-switch button[data-role="manager"]').click();
  const date = await page.locator('.cell').nth(20).getAttribute('data-date');

  await page.locator('#btn-holidays').click();
  await page.locator('#holiday-date').fill(date);
  await page.locator('#holiday-name').fill('測試假日');
  await page.locator('#holiday-overwrite').check();
  await page.locator('#holiday-set').click();

  await expect(page.locator(`.cell[data-date="${date}"].code-N`)).toHaveCount(6);
  await expect(page.locator('.day-head.is-holiday')).toContainText('測試假日');
});

test('bulk fill writes a whole week for my row', async ({ page }) => {
  await openDemo(page);
  const blank = page.locator(`.cell[data-upn="${ME}"].is-blank`).first();
  const { from, to } = weekBounds(await blank.getAttribute('data-date'));

  await page.locator('#btn-bulk').click();
  await expect(page.locator('#bulk-member')).toBeDisabled();
  await page.locator('#bulk-from').fill(from);
  await page.locator('#bulk-to').fill(to);
  await page.locator('#bulk-codes .chip.code-H').click();
  await page.locator('#bulk-skip-filled').uncheck();
  await page.locator('#bulk-dialog .sheet-foot button[value="apply"]').click();

  for (const date of [from, to]) {
    await expect(page.locator(`.cell[data-upn="${ME}"][data-date="${date}"]`)).toHaveClass(/code-H/);
  }
  const week = weekBounds(from);
  let cursor = new Date(`${week.from}T00:00:00`);
  const end = new Date(`${week.to}T00:00:00`);
  let hCells = 0;
  while (cursor <= end) {
    const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
    if (await page.locator(`.cell[data-upn="${ME}"][data-date="${iso}"].code-H`).count()) hCells += 1;
    cursor.setDate(cursor.getDate() + 1);
  }
  expect(hCells).toBe(5);
});

test('CSV export downloads a UTF-8 BOM file with the expected columns', async ({ page }) => {
  await openDemo(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.locator('#btn-export').click();
      await page.locator('#export-long').click();
    })(),
  ]);
  const path = await download.path();
  const buffer = readFileSync(path);
  expect(buffer[0]).toBe(0xef);
  expect(buffer[1]).toBe(0xbb);
  expect(buffer[2]).toBe(0xbf);
  const text = buffer.toString('utf8').slice(1);
  expect(text.split('\r\n')[0]).toBe('Member,UPN,Date,Weekday,Code,Location,LeaveType,Note');
  expect(text).toContain('王小明');
});

test('language toggle switches to English and back', async ({ page }) => {
  await openDemo(page);
  await page.locator('#btn-lang').click();
  await expect(page.locator('#btn-print')).toHaveText('Print');
  await expect(page.locator('#btn-prev')).toHaveText('Previous week');
  await expect(page.locator('.legend')).toContainText('In office');
  await page.locator('#btn-lang').click();
  await expect(page.locator('#btn-print')).toHaveText('列印');
});

test('applying the 2027 preset sets the adjusted holidays to N', async ({ page }) => {
  await openDemo(page);
  await page.locator('#role-switch button[data-role="manager"]').click();
  await page.locator('#week-count').selectOption('8');
  await page.waitForTimeout(300);

  await page.locator('#btn-holidays').click();
  await page.locator('#holiday-year').selectOption('2027');
  await page.locator('#holiday-scope').uncheck();
  await page.locator('#holiday-apply-preset').click();
  await expect(page.locator('.toast').last()).toContainText('已套用 17 天');

  for (let i = 0; i < 6; i += 1) {
    if (await page.locator('.cell[data-date="2027-02-10"]').count()) break;
    await page.locator('#btn-next').click();
    await page.waitForTimeout(250);
  }

  await expect(page.locator('.cell[data-date="2027-02-04"].code-N')).toHaveCount(6);
  await expect(page.locator('.cell[data-date="2027-02-10"].code-N')).toHaveCount(6);
});

test('a localStorage quota failure leaves no phantom holiday cells', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    let failWrites = false;
    Storage.prototype.setItem = function patchedSetItem(key, value) {
      if (failWrites && key === 'teamcast.demo.v1') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
    window.__teamcastFailWrites = () => {
      failWrites = true;
    };
  });

  await openDemo(page);
  await page.locator('#role-switch button[data-role="manager"]').click();
  const date = await page.locator('.cell').nth(25).getAttribute('data-date');
  await page.evaluate(() => window.__teamcastFailWrites());

  await page.locator('#btn-holidays').click();
  await page.locator('#holiday-date').fill(date);
  await page.locator('#holiday-set').click();

  await expect(page.locator('.toast').last()).toContainText('儲存失敗');
  await expect(page.locator(`.cell[data-date="${date}"].code-N`)).toHaveCount(0);

  await page.reload();
  await expect(page.locator('#main')).toBeVisible();
  await expect(page.locator(`.cell[data-date="${date}"].code-N`)).toHaveCount(0);

  const stored = await page.evaluate((day) => {
    const state = JSON.parse(localStorage.getItem('teamcast.demo.v1'));
    return state.entries.filter((entry) => entry.date === day && entry.code === 'N').length;
  }, date);
  expect(stored).toBe(0);
});

test('print stylesheet hides the toolbar and keeps the grid', async ({ page }) => {
  await openDemo(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.toolbar')).toBeHidden();
  await expect(page.locator('.filters')).toBeHidden();
  await expect(page.locator('.grid')).toBeVisible();
});

test('mobile viewport defaults to two weeks with no page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDemo(page);
  await expect(page.locator('#week-count')).toHaveValue('2');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  const cell = page.locator(`.cell[data-upn="${ME}"][data-date]`).first();
  await cell.click();
  await expect(page.locator('#cell-editor')).toBeVisible();
});
