import { test, expect } from '@playwright/test';

test('the app boots and lands on the student sign-in route', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/student\/login$/);
  await expect(page).toHaveTitle('Student Sign In · Exam Portal');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('the exam runner is behind sign-in and sends a signed-out visitor to the student login', async ({
  page,
}) => {
  await page.goto('/exam/1');
  await expect(page).toHaveURL(/\/student\/login/);
});

// Each portal stands alone: no tab, link or mention of another role's entrance.
for (const [path, others] of [
  ['/student/login', [/staff/i, /admin/i]],
  ['/staff/login', [/student/i, /admin/i]],
  ['/admin/login', [/student/i, /staff/i]],
] as const) {
  test(`${path} shows no other portal`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    const text = (await page.locator('main').innerText()) ?? '';
    for (const re of others) expect(text).not.toMatch(re);
    await expect(page.locator('a[href$="/login"]')).toHaveCount(0);
    await expect(page.getByRole('tab')).toHaveCount(0);
  });
}
