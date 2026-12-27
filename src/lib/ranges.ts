import type { CalendarRange, Range, TimeWindow } from './types';

export const rangeOptions: { id: Range; label: string }[] = [
  { id: 'five', label: '5 Minutes' },
  { id: 'three', label: '3 Hours' },
  { id: 'day', label: '24 Hours' },
  { id: 'week', label: 'Last 7 Days' },
  { id: 'month', label: 'Last 30 Days' },
  { id: 'calendarDay', label: 'Day' },
  { id: 'calendarWeek', label: 'Week' },
  { id: 'calendarMonth', label: 'Month' },
  { id: 'unlimited', label: 'Unlimited' },
  { id: 'custom', label: 'Custom' },
];

export function isCalendarRange(range: Range): range is CalendarRange {
  return range === 'calendarDay' || range === 'calendarWeek' || range === 'calendarMonth';
}

export function inputDate(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function inputDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${inputDate(timestamp)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function localDate(input: string, time = false): Date {
  const match = (time ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/ : /^(\d{4})-(\d{2})-(\d{2})$/).exec(input);
  if (!match) throw new Error('Choose a valid local date and time.');
  const [, year, month, day, hour = '0', minute = '0'] = match.map(Number);
  const date = new Date(year, month - 1, day, Number(hour), Number(minute));
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== Number(hour) ||
    date.getMinutes() !== Number(minute)
  ) {
    throw new Error('Choose a valid local date and time.');
  }
  return date;
}

export function calendarWindow(kind: CalendarRange, input: string): TimeWindow {
  const start = localDate(input);
  if (kind === 'calendarWeek') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  if (kind === 'calendarMonth') start.setDate(1);
  const next = new Date(start);
  if (kind === 'calendarMonth') next.setMonth(next.getMonth() + 1);
  else next.setDate(next.getDate() + (kind === 'calendarWeek' ? 7 : 1));
  return { start: +start, end: +next - 1 };
}

export function customWindow(from: string, to: string): TimeWindow {
  const start = +localDate(from, true),
    end = +localDate(to, true);
  if (end <= start) throw new Error('The interval end must be after its start.');
  return { start, end };
}

export function shiftCalendarWindow(kind: CalendarRange, period: TimeWindow, amount: number): TimeWindow {
  const date = new Date(period.start);
  if (kind === 'calendarMonth') date.setMonth(date.getMonth() + amount);
  else date.setDate(date.getDate() + amount * (kind === 'calendarWeek' ? 7 : 1));
  return calendarWindow(kind, inputDate(+date));
}

export function previewWindow(range: Range, period: TimeWindow | null, end = Date.now()): TimeWindow {
  if (period) return period;
  const durations: Partial<Record<Range, number>> = {
    live: 120_000,
    five: 300_000,
    hour: 3_600_000,
    three: 10_800_000,
    day: 86_400_000,
    week: 604_800_000,
    month: 2_592_000_000,
  };
  return { start: end - (durations[range] ?? 300_000), end };
}
