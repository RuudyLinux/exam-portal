import { describe, expect, it } from 'vitest';
import { formatCountdown } from './countdown';

describe('formatCountdown', () => {
  it('formats hours, minutes and seconds', () => {
    expect(formatCountdown(3_723_000)).toBe('01:02:03');
  });
  it('clamps negatives to zero', () => {
    expect(formatCountdown(-5)).toBe('00:00:00');
  });
  it('lets hours exceed 24', () => {
    expect(formatCountdown(49 * 3_600_000)).toBe('49:00:00');
  });
  it('rounds partial seconds down', () => {
    expect(formatCountdown(1_999)).toBe('00:00:01');
  });
});
