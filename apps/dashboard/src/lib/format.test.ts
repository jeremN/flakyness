import { describe, it, expect } from 'vitest';
import {
  formatDate,
  formatDateTime,
  formatDuration,
  runDurationMs,
  formatLongDuration,
} from './format';

describe('formatDate', () => {
  it('returns the em dash for null', () => {
    expect(formatDate(null)).toBe('—');
  });
  it('includes the year and omits the time', () => {
    const out = formatDate('2026-03-15T13:45:00.000Z');
    expect(out).toContain('2026');
    expect(out).not.toMatch(/\d{1,2}:\d{2}/); // no HH:MM
  });
});

describe('formatDateTime', () => {
  it('returns the em dash for null', () => {
    expect(formatDateTime(null)).toBe('—');
  });
  it('includes a HH:MM time and omits the year', () => {
    const out = formatDateTime('2026-03-15T13:45:00.000Z');
    expect(out).toMatch(/\d{1,2}:\d{2}/);
    expect(out).not.toContain('2026');
  });
});

describe('formatDuration', () => {
  it('is the em dash for null', () => expect(formatDuration(null)).toBe('—'));
  it('is milliseconds under 1000', () => expect(formatDuration(999)).toBe('999ms'));
  it('is seconds with one decimal at/above 1000', () =>
    expect(formatDuration(1500)).toBe('1.5s'));
});

describe('runDurationMs', () => {
  it('is null when either side is missing', () => {
    expect(runDurationMs({ startedAt: null, finishedAt: '2026-01-01T00:00:01Z' })).toBeNull();
    expect(runDurationMs({ startedAt: '2026-01-01T00:00:00Z', finishedAt: null })).toBeNull();
  });
  it('is the elapsed milliseconds when both are present', () => {
    expect(
      runDurationMs({ startedAt: '2026-01-01T00:00:00Z', finishedAt: '2026-01-01T00:00:02Z' })
    ).toBe(2000);
  });
});

it('formatLongDuration uses the two largest units', () => {
  expect([null, 400, 59_400, 59_600, 184_000, 3_599_000, 3_600_000, 7_500_000].map(formatLongDuration)).toEqual([
    '—', '0 s', '59 s', '1 min 0 s', '3 min 4 s', '59 min 59 s', '1 h 0 min', '2 h 5 min',
  ]);
});
