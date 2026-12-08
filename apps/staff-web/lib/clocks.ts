import type { ClockState, DeadlineState } from '@safelytold/ui/api';
import type { Tone } from '@safelytold/ui/components';

export const CLOCK_TONE: Record<ClockState | DeadlineState, Tone> = {
  breached: 'danger',
  at_risk: 'warn',
  running: 'info',
  met: 'ok',
  met_late: 'warn',
  closed_unmet: 'neutral',
  not_started: 'neutral',
  closed: 'neutral',
};

export const CLOCK_LABEL: Record<ClockState | DeadlineState, string> = {
  breached: 'Overdue',
  at_risk: 'At risk',
  running: 'On track',
  met: 'Met',
  met_late: 'Met late',
  closed_unmet: 'Closed before due',
  not_started: 'Not started',
  closed: 'Closed',
};

/** "in 3d 4h" / "5h overdue", from hours remaining. */
export function remainingLabel(hours: number | null): string {
  if (hours === null) return '';
  const abs = Math.abs(hours);
  const days = Math.floor(abs / 24);
  const rest = Math.round(abs % 24);
  const span = days ? `${days}d${rest ? ` ${rest}h` : ''}` : `${Math.max(1, rest)}h`;
  return hours < 0 ? `${span} overdue` : `${span} left`;
}

export function label(value: unknown): string {
  return String(value ?? '').replaceAll('_', ' ');
}
