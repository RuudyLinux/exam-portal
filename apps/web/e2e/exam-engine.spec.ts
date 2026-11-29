import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * Phase 4 gate, in a real browser against the real built API and database.
 *
 * Needs the API on :4000 (the dev server proxies to it) and DATABASE_URL in the
 * environment for the fixture script. Run with:
 *   RUN_E2E_ENGINE=1 pnpm --filter @exam/web test:e2e e2e/exam-engine.spec.ts
 */
test.skip(!process.env.RUN_E2E_ENGINE, 'set RUN_E2E_ENGINE=1 with the API running');
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

const API_DIR = fileURLToPath(new URL('../../api', import.meta.url));

function fixture(...args: string[]) {
  const out = execFileSync('npx', ['tsx', 'scripts/e2e-fixture.ts', ...args], {
    cwd: API_DIR,
    encoding: 'utf8',
    shell: true,
  });
  return JSON.parse(out.trim().split('\n').pop()!);
}

interface Inspect {
  sessionCount: number;
  paperCount: number;
  sessions: {
    id: string;
    status: string;
    scored: boolean;
    marks: number | null;
    paper: { pq: string; position: number; optionOrder: string[] }[];
    responses: { pq: string; selected: string[]; state: string; revision: number }[];
  }[];
  saveEventsPerQuestion: Record<string, number>;
}
const inspect = (examId: string, user: string): Inspect => fixture('inspect', examId, user);

let examId = '';
let users: string[] = [];
let password = '';

test.beforeAll(() => {
  ({ examId, usernames: users, password } = fixture('create'));
});

async function login(page: Page, username: string) {
  await page.goto('/student/login');
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/student$/);
}

async function openInstructions(page: Page) {
  await page.goto(`/student/exams/${examId}`);
  await page.getByLabel(/I have read the instructions/).check();
}

async function startFromInstructions(page: Page) {
  await page.getByRole('button', { name: /^(Start|Resume) exam$/ }).click();
  await expect(page).toHaveURL(/\/exam\/\d+$/);
}

const status = (page: Page) => page.getByRole('status');
const palette = (page: Page, n: number) =>
  page.getByRole('complementary', { name: 'Question palette' }).getByRole('button', {
    name: new RegExp(`^Question ${n}:`),
  });

async function fresh(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

test('kill the browser mid-exam and reopen: same paper, same order, every answer, a smaller timer', async ({
  browser,
}) => {
  const user = users[0]!;

  // First browser: start, answer two questions, wait until the server has them.
  const one = await fresh(browser);
  await login(one.page, user);
  await openInstructions(one.page);
  await startFromInstructions(one.page);
  const sessionUrl = one.page.url();

  const q1 = (await one.page.getByRole('region', { name: 'Question 1' }).textContent()) ?? '';
  const optionNames = await one.page.getByRole('radio').allTextContents();
  await one.page.getByRole('radio', { name: /choice 1/ }).click();
  await one.page.getByRole('button', { name: 'Save & Next' }).click();
  await expect(one.page.getByRole('region', { name: 'Question 2' })).toBeVisible();
  await one.page.getByRole('radio', { name: /choice 2/ }).click();
  await expect(status(one.page)).toHaveText(/All answers saved/);
  const before = await one.page.getByRole('timer').getAttribute('aria-label');

  await one.context.close(); // the browser is killed; its cookies and tabs are gone
  await new Promise((r) => setTimeout(r, 3000));

  // A different browser, as if the student moved to another PC.
  const two = await fresh(browser);
  await login(two.page, user);
  await openInstructions(two.page);
  await expect(two.page.getByRole('button', { name: 'Resume exam' })).toBeVisible();
  await startFromInstructions(two.page);

  expect(two.page.url()).toBe(sessionUrl);
  expect((await two.page.getByRole('region', { name: 'Question 1' }).textContent()) ?? '').toBe(q1);
  expect(await two.page.getByRole('radio').allTextContents()).toEqual(optionNames);
  await expect(palette(two.page, 1)).toHaveAccessibleName(/Question 1: Answered$/);
  await expect(palette(two.page, 2)).toHaveAccessibleName(/Question 2: Answered$/);
  await expect(palette(two.page, 3)).toHaveAccessibleName(/Not Visited/);

  const remaining = (label: string | null) =>
    label!
      .match(/(\d\d):(\d\d):(\d\d)/)!
      .slice(1)
      .reduce((s, v) => s * 60 + Number(v), 0);
  const after = await two.page.getByRole('timer').getAttribute('aria-label');
  expect(remaining(after)).toBeLessThan(remaining(before));

  const db = inspect(examId, user);
  expect(db.sessionCount).toBe(1);
  expect(db.paperCount).toBe(1);
  await two.context.close();
});

test('lose the network, answer three questions offline, reconnect: all of them land', async ({
  browser,
}) => {
  const user = users[1]!;
  const { context, page } = await fresh(browser);
  await login(page, user);
  await openInstructions(page);
  await startFromInstructions(page);
  await expect(status(page)).toHaveText(/All answers saved/);

  await context.setOffline(true);
  for (const n of [1, 2, 3]) {
    await page.getByRole('radio', { name: /choice 3/ }).click();
    await page.getByRole('button', { name: n === 3 ? 'Save' : 'Save & Next' }).click();
    if (n < 3) await expect(page.getByRole('region', { name: `Question ${n + 1}` })).toBeVisible();
  }

  // The student sees nothing change in the palette, and is told the truth about saving.
  await expect(status(page)).toHaveText(/Offline/, { timeout: 15_000 });
  for (const n of [1, 2, 3]) await expect(palette(page, n)).toHaveAccessibleName(/Answered$/);
  expect(
    inspect(examId, user).sessions[0]!.responses.filter((r) => r.state === 'ANSWERED'),
  ).toHaveLength(0);

  await context.setOffline(false);
  await expect(status(page)).toHaveText(/All answers saved/, { timeout: 30_000 });

  const db = inspect(examId, user);
  const answered = db.sessions[0]!.responses.filter((r) => r.state === 'ANSWERED');
  expect(answered).toHaveLength(3);
  // No write was applied twice: a question's saved events never exceed its revisions.
  for (const r of answered) {
    expect(db.saveEventsPerQuestion[r.pq] ?? 0).toBeLessThanOrEqual(r.revision);
  }
  await context.close();
});

test('double-click Start in two tabs at once: one session, one paper', async ({ browser }) => {
  const user = users[2]!;
  const { context, page } = await fresh(browser);
  await login(page, user);
  const other = await context.newPage();

  await openInstructions(page);
  await openInstructions(other);
  const click = (p: Page) => p.getByRole('button', { name: 'Start exam' }).dblclick();
  await Promise.all([click(page), click(other)]);

  await expect(page).toHaveURL(/\/exam\/\d+$/);
  await expect(other).toHaveURL(/\/exam\/\d+$/);
  expect(other.url()).toBe(page.url());

  const db = inspect(examId, user);
  expect(db.sessionCount).toBe(1);
  expect(db.paperCount).toBe(1);
  await context.close();
});

test('let the clock run out with the tab closed: auto-submitted and scored by the server', async ({
  browser,
}) => {
  const user = users[3]!;
  const { context, page } = await fresh(browser);
  await login(page, user);
  await openInstructions(page);
  await startFromInstructions(page);

  await page.getByRole('radio', { name: /choice 1/ }).click(); // choice 1 is the correct key
  await expect(status(page)).toHaveText(/All answers saved/);
  await context.close(); // nobody is connected from here on

  const sessionId = inspect(examId, user).sessions[0]!.id;
  fixture('expire', sessionId);

  // The real sweeper runs every 15 seconds; allow for one full cycle plus work.
  await expect
    .poll(() => inspect(examId, user).sessions[0]!.status, { timeout: 45_000, intervals: [2000] })
    .toBe('AUTO_SUBMITTED');

  const done = inspect(examId, user).sessions[0]!;
  expect(done.scored).toBe(true);
  expect(done.marks).toBe(4);
});
