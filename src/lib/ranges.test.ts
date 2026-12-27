import { afterEach, expect, it, vi } from 'vitest';
import { calendarWindow, customWindow, rangeOptions, shiftCalendarWindow } from './ranges';

afterEach(() => vi.unstubAllEnvs());

it('offers every observed monitoring range, without catalog-only choices', () => {
  expect(rangeOptions.map((range) => range.label)).toEqual([
    '5 Minutes',
    '3 Hours',
    '24 Hours',
    'Last 7 Days',
    'Last 30 Days',
    'Day',
    'Week',
    'Month',
    'Unlimited',
    'Custom',
  ]);
});

it('uses local calendar boundaries and Monday-based weeks', () => {
  const day = calendarWindow('calendarDay', '2026-11-10');
  expect(day).toEqual({ start: +new Date(2026, 10, 10), end: +new Date(2026, 10, 11) - 1 });
  const week = calendarWindow('calendarWeek', '2026-11-10');
  expect(week).toEqual({ start: +new Date(2026, 10, 9), end: +new Date(2026, 10, 16) - 1 });
  const month = calendarWindow('calendarMonth', '2026-11-10');
  expect(month).toEqual({ start: +new Date(2026, 10, 1), end: +new Date(2026, 11, 1) - 1 });
});

it('does not turn a daylight-saving calendar day into a fixed 24-hour period', () => {
  vi.stubEnv('TZ', 'America/New_York');
  const spring = calendarWindow('calendarDay', '2026-03-08');
  const autumn = calendarWindow('calendarDay', '2026-11-01');
  expect(spring.end - spring.start + 1).toBe(23 * 3_600_000);
  expect(autumn.end - autumn.start + 1).toBe(25 * 3_600_000);
  expect(() => customWindow('2026-03-08T02:30', '2026-03-08T04:00')).toThrow('valid local');
});

it('validates real custom endpoints rather than applying a rolling-range approximation', () => {
  expect(customWindow('2026-11-01T08:30', '2026-11-04T17:45')).toEqual({
    start: +new Date(2026, 10, 1, 8, 30),
    end: +new Date(2026, 10, 4, 17, 45),
  });
  expect(() => customWindow('2026-02-30T08:30', '2026-03-01T17:45')).toThrow('valid local');
  expect(() => customWindow('', '2026-11-04T17:45')).toThrow('valid local');
  expect(() => customWindow('2026-11-04T17:45', '2026-11-01T08:30')).toThrow('after');
  expect(() => customWindow('2026-11-04T17:45', '2026-11-04T17:45')).toThrow('after');
});

it('moves calendar periods through month and year boundaries', () => {
  expect(shiftCalendarWindow('calendarMonth', calendarWindow('calendarMonth', '2026-12-31'), 1)).toEqual(
    calendarWindow('calendarMonth', '2027-01-01'),
  );
  expect(shiftCalendarWindow('calendarWeek', calendarWindow('calendarWeek', '2026-11-10'), -1)).toEqual(
    calendarWindow('calendarWeek', '2026-11-02'),
  );
});
