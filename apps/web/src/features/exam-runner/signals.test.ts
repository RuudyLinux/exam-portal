import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installSignals } from './signals';

describe('installSignals', () => {
  const report = vi.fn();
  let cleanup: () => void = () => undefined;

  beforeEach(() => {
    report.mockReset();
    sessionStorage.clear();
    Object.defineProperty(window, 'outerWidth', { value: 1200, configurable: true });
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
    Object.defineProperty(window, 'outerHeight', { value: 800, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const install = (id = 's1') => (cleanup = installSignals(report, id));
  const key = (init: KeyboardEventInit) => {
    const e = new KeyboardEvent('keydown', { cancelable: true, bubbles: true, ...init });
    document.dispatchEvent(e);
    return e;
  };

  it('records the window losing focus and the tab being hidden', () => {
    install();
    window.dispatchEvent(new Event('blur'));
    expect(report).toHaveBeenCalledWith('WINDOW_BLUR');

    report.mockClear();
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(report).toHaveBeenCalledWith('WINDOW_BLUR');
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    report.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(report).not.toHaveBeenCalled(); // coming back is not an event
  });

  it('records leaving full screen, but not entering it', () => {
    install();
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(report).toHaveBeenCalledWith('FULLSCREEN_EXIT');

    report.mockClear();
    Object.defineProperty(document, 'fullscreenElement', {
      value: document.body,
      configurable: true,
    });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(report).not.toHaveBeenCalled();
    Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
  });

  it('blocks and records copy, cut and paste, and blocks the context menu quietly', () => {
    install();
    for (const [type, expected] of [
      ['copy', 'COPY'],
      ['cut', 'COPY'],
      ['paste', 'PASTE'],
    ] as const) {
      const e = new Event(type, { cancelable: true });
      document.dispatchEvent(e);
      expect(e.defaultPrevented, type).toBe(true);
      expect(report).toHaveBeenCalledWith(expected);
    }
    report.mockClear();
    const menu = new Event('contextmenu', { cancelable: true });
    document.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    expect(report).not.toHaveBeenCalled();
  });

  it('traps the developer-tools shortcuts and leaves ordinary keys alone', () => {
    install();
    for (const init of [
      { key: 'F12' },
      { key: 'I', ctrlKey: true, shiftKey: true },
      { key: 'j', metaKey: true, shiftKey: true },
      { key: 'u', ctrlKey: true },
    ]) {
      report.mockClear();
      const e = key(init);
      expect(e.defaultPrevented, init.key).toBe(true);
      expect(report).toHaveBeenCalledWith('DEVTOOLS', { key: init.key });
    }
    report.mockClear();
    for (const init of [
      { key: 'a' },
      { key: 'Enter' },
      { key: 'u' },
      { key: 'i', ctrlKey: true },
    ]) {
      expect(key(init).defaultPrevented).toBe(false);
    }
    expect(report).not.toHaveBeenCalled();
  });

  it('turns the Back button into a recorded attempt that goes nowhere', () => {
    const push = vi.spyOn(window.history, 'pushState');
    install();
    expect(push).toHaveBeenCalledTimes(1); // the page's own entry, so Back lands here
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(report).toHaveBeenCalledWith('NAV_ATTEMPT');
    expect(push).toHaveBeenCalledTimes(2); // and the entry is put back
    push.mockRestore();
  });

  it('flags a window much larger than its page as a heuristic, and only then', () => {
    vi.useFakeTimers();
    install();
    vi.advanceTimersByTime(2100);
    expect(report).not.toHaveBeenCalled();

    Object.defineProperty(window, 'outerWidth', { value: 1600, configurable: true });
    vi.advanceTimersByTime(2100);
    expect(report).toHaveBeenCalledWith('DEVTOOLS', { heuristic: true });
  });

  it('reports a second monitor when the browser says there is one', () => {
    Object.defineProperty(window.screen, 'isExtended', { value: true, configurable: true });
    install();
    expect(report).toHaveBeenCalledWith('MULTI_MONITOR');
    Object.defineProperty(window.screen, 'isExtended', { value: undefined, configurable: true });
  });

  it('reports a reload once, when the page comes back, not while it is going away', () => {
    install('s9');
    window.dispatchEvent(new Event('beforeunload'));
    expect(report).not.toHaveBeenCalledWith('REFRESH'); // cannot be sent mid-unload
    expect(sessionStorage.getItem('exam:s9:unloaded')).toBe('1');
    cleanup();

    report.mockClear();
    install('s9'); // the reloaded page
    expect(report).toHaveBeenCalledWith('REFRESH');
    expect(sessionStorage.getItem('exam:s9:unloaded')).toBeNull();
    cleanup();

    report.mockClear();
    install('s9'); // and a third load without a reload in between
    expect(report).not.toHaveBeenCalledWith('REFRESH');
  });

  it("keeps one session's reload note from being read by another", () => {
    install('a');
    window.dispatchEvent(new Event('beforeunload'));
    cleanup();
    report.mockClear();
    install('b');
    expect(report).not.toHaveBeenCalledWith('REFRESH');
  });

  it('removes every listener and timer on cleanup', () => {
    vi.useFakeTimers();
    install();
    cleanup();
    report.mockClear();

    window.dispatchEvent(new Event('blur'));
    document.dispatchEvent(new Event('fullscreenchange'));
    const e = new Event('copy', { cancelable: true });
    document.dispatchEvent(e);
    Object.defineProperty(window, 'outerWidth', { value: 2000, configurable: true });
    vi.advanceTimersByTime(5000);

    expect(report).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
  });
});
