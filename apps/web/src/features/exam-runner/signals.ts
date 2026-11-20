export type Report = (type: string, details?: Record<string, unknown>) => void;

interface Env {
  window: Window;
  document: Document;
}

/** A browser window this much bigger than its page often has developer tools docked in it. */
const DEVTOOLS_GAP_PX = 200;
const DEVTOOLS_POLL_MS = 2000;

/**
 * Collects the browser-side signals the design calls for (docs/04 §3) and hands
 * each to `report`. Returns a function that removes everything it installed.
 *
 * These are ADVISORY. They run in a browser the student controls, so a
 * determined student can suppress any of them; they exist to record honest
 * evidence and to make monitoring visible, not to catch anyone. Nothing here ends
 * or penalizes an exam. The server assigns severity and keeps its own evidence,
 * which is the part to trust.
 *
 * Suppressing copy, paste and the context menu is a deterrent and a courtesy to
 * honest students (no accidental paste), and says nothing stronger than that.
 */
export function installSignals(
  report: Report,
  sessionId: string,
  env: Env = { window, document },
): () => void {
  const { window: win, document: doc } = env;
  const cleanups: (() => void)[] = [];
  const on = <K extends string>(
    target: EventTarget,
    type: K,
    handler: (e: Event) => void,
  ): void => {
    target.addEventListener(type, handler);
    cleanups.push(() => target.removeEventListener(type, handler));
  };

  // Focus
  on(win, 'blur', () => report('WINDOW_BLUR'));
  on(doc, 'visibilitychange', () => {
    if (doc.hidden) report('WINDOW_BLUR');
  });

  // Full screen
  on(doc, 'fullscreenchange', () => {
    if (!doc.fullscreenElement) report('FULLSCREEN_EXIT');
  });

  // Clipboard and the context menu
  const block = (type: string) => (e: Event) => {
    e.preventDefault();
    report(type);
  };
  on(doc, 'copy', block('COPY'));
  on(doc, 'cut', block('COPY'));
  on(doc, 'paste', block('PASTE'));
  on(doc, 'contextmenu', (e) => e.preventDefault());

  // Developer-tools shortcuts
  on(doc, 'keydown', (e) => {
    const k = e as KeyboardEvent;
    const mod = k.ctrlKey || k.metaKey;
    const key = k.key?.toLowerCase();
    const devtools =
      k.key === 'F12' ||
      (mod && k.shiftKey && ['i', 'j', 'c'].includes(key)) ||
      (mod && key === 'u');
    if (devtools) {
      e.preventDefault();
      report('DEVTOOLS', { key: k.key });
    }
  });

  // Back and forward. The page pushes its own entry so Back lands here, and each
  // attempt is recorded and then undone.
  try {
    win.history.pushState(null, '', win.location.href);
  } catch {
    /* a sandboxed frame may refuse */
  }
  on(win, 'popstate', () => {
    try {
      win.history.pushState(null, '', win.location.href);
    } catch {
      /* ignore */
    }
    report('NAV_ATTEMPT');
  });

  // Developer tools docked into the window. A heuristic with a high false-positive
  // rate (zoom, toolbars, a second window layout), so it is reported as such and
  // the server records it as informational only.
  const checkDevtools = () => {
    const wide = win.outerWidth - win.innerWidth > DEVTOOLS_GAP_PX;
    const tall = win.outerHeight - win.innerHeight > DEVTOOLS_GAP_PX;
    if (wide || tall) report('DEVTOOLS', { heuristic: true });
  };
  const poll = win.setInterval(checkDevtools, DEVTOOLS_POLL_MS);
  cleanups.push(() => win.clearInterval(poll));

  // More than one monitor, where the browser says so.
  const screenInfo = win.screen as Screen & { isExtended?: boolean };
  if (screenInfo?.isExtended === true) report('MULTI_MONITOR');
  // Not every environment's screen object can be listened to.
  if (typeof (screenInfo as Partial<EventTarget>)?.addEventListener === 'function') {
    on(screenInfo as unknown as EventTarget, 'change', () => {
      if ((win.screen as Screen & { isExtended?: boolean }).isExtended === true) {
        report('MULTI_MONITOR');
      }
    });
  }

  // A reload. The page cannot report during its own unload, so it leaves a note
  // and reports it, once, when it comes back.
  const flag = `exam:${sessionId}:unloaded`;
  try {
    if (win.sessionStorage.getItem(flag)) {
      win.sessionStorage.removeItem(flag);
      report('REFRESH');
    }
  } catch {
    /* storage unavailable */
  }
  on(win, 'beforeunload', () => {
    try {
      win.sessionStorage.setItem(flag, '1');
    } catch {
      /* ignore */
    }
  });

  return () => {
    for (const c of cleanups) c();
  };
}
