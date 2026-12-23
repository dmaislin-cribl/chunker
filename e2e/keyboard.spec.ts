// 1.3.152: the goal tiles and the time picker's calendar work with the keyboard alone.
import { axeFindings } from './axe';
import { expect, test } from './fixtures';

test('goal tiles: arrow keys move between goals and Space picks one', async ({ page }) => {
  await page.goto('/runs/new');
  const group = page.getByRole('group', { name: 'Start from a goal' });
  await expect(group).toBeVisible();
  const radios = group.getByRole('radio');
  await radios.first().focus();
  await page.keyboard.press('ArrowRight');
  const second = radios.nth(1);
  await expect(second).toBeFocused();
  await page.keyboard.press('Space');
  await expect(second).toBeChecked();
  // Picked from the keyboard, the tiles stay until focus leaves them, then fold to one line.
  await expect(group).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(group).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Change' }).first()).toBeVisible();
});

test('calendar: open it, move by day with arrows, pick with Enter, all from the keyboard', async ({ page }) => {
  await page.goto('/runs/new');
  const trigger = page.getByRole('button', { name: /^Time range .*Choose a range$/ });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  const from = dialog.getByRole('textbox', { name: 'Earliest' });
  await expect(from).toBeVisible();
  const before = await from.inputValue();
  await dialog.getByRole('button', { name: 'Earliest: choose a day on a calendar' }).focus();
  await page.keyboard.press('Enter');
  const cal = page.getByRole('application', { name: /Earliest: choose a day/ });
  await expect(cal).toBeVisible();
  const focused = cal.locator('[data-focused]');
  await expect(focused).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(from).not.toHaveValue(before);
  // Every control in the open calendar passes axe (it is a popover, so the page check never sees it).
  await dialog.getByRole('button', { name: 'Earliest: choose a day on a calendar' }).focus();
  await page.keyboard.press('Enter');
  await expect(cal).toBeVisible();
  expect(await axeFindings(page, '.trp-cal')).toEqual([]);
  // The year buttons show where the focus is.
  const prevYear = cal.getByRole('button', { name: 'Previous year' });
  await prevYear.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(prevYear).toBeFocused();
  const ring = await prevYear.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(ring).not.toBe('rgba(0, 0, 0, 0)');
});
