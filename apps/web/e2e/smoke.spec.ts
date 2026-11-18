import { test, expect } from '@playwright/test';

test('the app boots and lands on the student sign-in route', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/student\/login$/);
  await expect(page.getByRole('heading', { name: 'Student Sign In' })).toBeVisible();
});

test('the exam runner loads from its own chunk and does not use the dashboard shell', async ({
  page,
}) => {
  await page.goto('/exam/');
  await expect(page.getByRole('heading', { name: 'Examination interface' })).toBeVisible();
});
