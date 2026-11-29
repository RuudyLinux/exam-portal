import { useEffect } from 'react';

/** Ctrl+K / ⌘K opens the command palette from anywhere in the shell. */
export function useCommandHotkey(onOpen: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        // Owned by the palette even inside inputs: browsers bind Ctrl+K to the
        // address bar otherwise, which is never what a user here wants.
        e.preventDefault();
        onOpen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOpen]);
}
