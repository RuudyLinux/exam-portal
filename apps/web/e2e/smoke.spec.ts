import { test, expect } from '@playwright/test';

test('the app boots and lands on the student sign-in route', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/student\/login$/);
  await expect(page.getByRole('heading', { name: 'Student Sign In' })).toBeVisible();
});

test('the exam runner is behind sign-in and sends a signed-out visitor to the student login', async ({
  page,
}) => {
  await page.goto('/exam/1');
  await expect(page).toHaveURL(/\/student\/login/);
});
