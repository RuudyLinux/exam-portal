import { TIMER_WARNING_MINUTES, type SessionClock } from '@exam/shared';

export type TimerLevel = 'normal' | 'warning' | 'critical';

/**
 * Renders a countdown from the server's clock.
 *
 * The browser clock is never the authority: it may be wrong, or changed by the
 * student. On every sync this stores the *difference* between the server's
 * "now" and the local one, and counts down against the server-stated deadline.
 * The server is what actually ends the exam; this only displays.
 */
export class ClockSync {
  private offsetMs = 0;
  private endsAtMs = 0;

  /** Call with every response that carries a clock (start, heartbeat, clock). */
  update(clock: Pick<SessionClock, 'serverNow' | 'endsAt'>, localNowMs = Date.now()): void {
    this.offsetMs = Date.parse(clock.serverNow) - localNowMs;
    this.endsAtMs = Date.parse(clock.endsAt);
  }

  /** Seconds left by the server's reckoning, never below zero. */
  remainingSec(localNowMs = Date.now()): number {
    if (!this.endsAtMs) return 0;
    return Math.max(0, Math.ceil((this.endsAtMs - (localNowMs + this.offsetMs)) / 1000));
  }
}

export function formatRemaining(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s % 60)}`;
}

/** The colour of the timer: warns at the final 5 minutes and the final minute. */
export function timerLevel(remainingSec: number): TimerLevel {
  const [, five, one] = TIMER_WARNING_MINUTES;
  if (remainingSec <= one * 60) return 'critical';
  if (remainingSec <= five * 60) return 'warning';
  return 'normal';
}

/**
 * The warning threshold crossed between two readings, if any, so a message
 * appears once at 15, 5 and 1 minutes rather than on every tick below them.
 */
export function crossedWarning(prevSec: number, nowSec: number): number | null {
  for (const minutes of TIMER_WARNING_MINUTES) {
    const threshold = minutes * 60;
    if (prevSec > threshold && nowSec <= threshold) return minutes;
  }
  return null;
}
