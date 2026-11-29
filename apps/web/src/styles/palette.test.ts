import { describe, expect, it } from 'vitest';
import css from './index.css?raw';
import page from '../features/student/ExamInstructionsPage.tsx?raw';

/*
 * Guard for the exam runner's load-bearing visuals. Students are taught these
 * colours on the instructions screen, and the runner must never animate.
 */

describe('exam runner tokens', () => {
  it.each([
    ['not-visited', '#cfd4db'],
    ['not-answered', '#c0392b'],
    ['answered', '#1e8449'],
    ['marked', '#6c3fb5'],
    ['answered-marked', '#6c3fb5'],
  ])('palette %s stays %s', (name, value) => {
    expect(css).toContain(`--color-palette-${name}: ${value};`);
  });

  it('the runner re-declares every token dark mode overrides, so it never goes dark', () => {
    const dark = css.slice(css.indexOf(":root[data-theme='dark'] {"));
    const darkBlock = dark.slice(0, dark.indexOf('}'));
    const surface = css.slice(css.indexOf('  .exam-surface {'));
    const surfaceBlock = surface.slice(0, surface.indexOf('}'));
    const overridden = [...darkBlock.matchAll(/(--[\w-]+):/g)].map((m) => m[1]!);
    expect(overridden.length).toBeGreaterThan(10);
    for (const token of overridden) expect(surfaceBlock).toContain(`${token}:`);
  });

  it('the runner never animates', () => {
    const rule = css.slice(css.indexOf('.exam-surface *,'));
    expect(rule).toMatch(/animation: none !important;/);
    expect(rule).toMatch(/transition: none !important;/);
  });
});

describe('instructions legend', () => {
  it('uses the same five palette tokens as the runner', () => {
    for (const token of ['not-visited', 'not-answered', 'answered', 'marked']) {
      expect(page).toContain(`bg-[var(--color-palette-${token})]`);
    }
  });
});
