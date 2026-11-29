import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useResolvedTheme } from './useResolvedTheme';

describe('useResolvedTheme', () => {
  it('tracks the theme applied to <html>', async () => {
    document.documentElement.dataset.theme = 'light';
    const { result } = renderHook(() => useResolvedTheme());
    expect(result.current).toBe('light');
    await act(async () => {
      document.documentElement.dataset.theme = 'dark';
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current).toBe('dark');
  });
});
