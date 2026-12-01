import { test, expect } from '@playwright/test';

const ME = 'wang.xiaoming@contoso.com';

async function openDemo(page) {
  await page.goto('/');
  await expect(page.locator('#main')).toBeVisible();
}

test('two tabs editing the same cell: the stale tab cannot overwrite', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'zh-TW' });
  const tabA = await context.newPage();
  const tabB = await context.newPage();
  await openDemo(tabA);
  await openDemo(tabB);

  const cell = tabA.locator(`.cell[data-upn="${ME}"]`).first();
  const date = await cell.getAttribute('data-date');
  const selector = `.cell[data-upn="${ME}"][data-date="${date}"]`;
  const initialClass = await tabA.locator(selector).getAttribute('class');
  const initialCode = initialClass.match(/code-([OHBNP])/)?.[1] ?? null;
  const codeA = initialCode === 'H' ? 'O' : 'H';
  const codeB = initialCode === 'B' ? 'P' : 'B';

  // Both editors capture the same pre-edit snapshot.
  await tabA.locator(selector).click();
  await tabB.locator(selector).click();
  await tabA.locator(`#cell-editor .chip.code-${codeA}`).click();
  await tabA.locator('#cell-editor .sheet-foot button[value="save"]').click();
  await expect(tabA.locator(selector)).toHaveClass(new RegExp(`code-${codeA}`));

  await tabB.locator(`#cell-editor .chip.code-${codeB}`).click();
  if (codeB === 'B') await tabB.locator('#cell-location').fill('Mars');
  await tabB.locator('#cell-editor .sheet-foot button[value="save"]').click();

  await expect(tabB.locator('.toast').last()).toContainText('已被其他人修改');
  await expect(tabB.locator(selector)).toHaveClass(new RegExp(`code-${codeA}`));

  await tabA.reload();
  await expect(tabA.locator(selector)).toHaveClass(new RegExp(`code-${codeA}`));
  const stored = await tabA.evaluate(
    ({ upn, day }) => {
      const data = JSON.parse(localStorage.getItem('teamcast.demo.v1'));
      return data.entries.find((entry) => entry.memberUpn === upn && entry.date === day);
    },
    { upn: ME, day: date },
  );
  expect(stored.code).toBe(codeA);
  await context.close();
});

test('bulk fill keeps successful cells and lists failed ones with reasons', async ({ page }) => {
  await openDemo(page);
  await page.locator('#role-switch button[data-role="manager"]').click();
  const date = await page.locator('.cell').first().getAttribute('data-date');

  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    let remaining = 2;
    Storage.prototype.setItem = function patchedSetItem(key, value) {
      if (key === 'teamcast.demo.v1') {
        if (remaining <= 0) {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        }
        remaining -= 1;
      }
      return original.call(this, key, value);
    };
  });

  await page.locator('#btn-bulk').click();
  await page.locator('#bulk-team').check();
  await page.locator('#bulk-from').fill(date);
  await page.locator('#bulk-to').fill(date);
  await page.locator('#bulk-codes .chip.code-N').click();
  await page.locator('#bulk-skip-filled').uncheck();
  await page.locator('#bulk-dialog .sheet-foot button[value="apply"]').click();

  await expect(page.locator('.toast').last()).toContainText('已儲存 2 格，4 格失敗');
  await expect(page.locator(`.cell[data-date="${date}"].code-N`)).toHaveCount(2);
  await expect(page.locator('.cell.is-save-error')).toHaveCount(4);
  await expect(page.locator('#save-errors')).toBeVisible();
  await expect(page.locator('#save-errors .save-errors-list li')).toHaveCount(4);
  await expect(page.locator('#save-errors')).toContainText('QuotaExceededError');

  await page.reload();
  await expect(page.locator('#main')).toBeVisible();
  await expect(page.locator(`.cell[data-date="${date}"].code-N`)).toHaveCount(2);
  await expect(page.locator('#save-errors')).toBeHidden();
});

test('Enter in the cell editor saves instead of discarding input', async ({ page }) => {
  await openDemo(page);
  const cell = page.locator(`.cell[data-upn="${ME}"]`).first();
  const date = await cell.getAttribute('data-date');
  const selector = `.cell[data-upn="${ME}"][data-date="${date}"]`;

  await page.locator(selector).click();
  await page.locator('#cell-editor .chip.code-P').click();
  await page.locator('#cell-leave').selectOption('sick');
  await page.locator('#cell-note').fill('enter-save');
  await page.locator('#cell-note').press('Enter');

  await expect(page.locator(selector)).toHaveClass(/code-P/);
  await expect(page.locator(selector)).toContainText('病假');

  await page.reload();
  await page.locator(selector).click();
  await expect(page.locator('#cell-note')).toHaveValue('enter-save');
  await page.locator('#cell-editor [data-close]').first().click();
});

test('manager switch recalculates the bulk member selector', async ({ page }) => {
  await openDemo(page);
  await page.locator('#btn-bulk').click();
  await expect(page.locator('#bulk-member')).toBeDisabled();
  await expect(page.locator('#bulk-member option')).toHaveCount(1);
  await page.locator('#bulk-dialog .sheet-foot button').first().click();

  await page.locator('#role-switch button[data-role="manager"]').click();
  await page.locator('#btn-bulk').click();
  await expect(page.locator('#bulk-member')).toBeEnabled();
  await expect(page.locator('#bulk-member option')).toHaveCount(6);
  await page.locator('#bulk-dialog .sheet-foot button').first().click();

  await page.locator('#role-switch button[data-role="member"]').click();
  await page.locator('#btn-bulk').click();
  await expect(page.locator('#bulk-member')).toBeDisabled();
  await expect(page.locator('#bulk-member option')).toHaveCount(1);
});
