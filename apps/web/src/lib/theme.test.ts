import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, getThemePref, setThemePref } from './theme';

function mockMatchMedia(dark: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: dark && query.includes('dark'),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe('theme preference', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    mockMatchMedia(false);
  });
  afterEach(() => vi.restoreAllMocks());

  it('defaults to system when nothing stored', () => {
    expect(getThemePref()).toBe('system');
  });

  it('persists and applies dark', () => {
    setThemePref('dark');
    expect(localStorage.getItem('exam-theme')).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('ignores invalid stored value', () => {
    localStorage.setItem('exam-theme', 'purple');
    expect(getThemePref()).toBe('system');
  });

  it('survives storage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(getThemePref()).toBe('system');
    expect(() => setThemePref('dark')).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('system resolves via matchMedia', () => {
    mockMatchMedia(true);
    applyTheme('system');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('system resolves to light when OS is light', () => {
    applyTheme('system');
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
