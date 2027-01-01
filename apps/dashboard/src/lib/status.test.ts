import { describe, it, expect } from 'vitest';
import { statusBadgeClass } from './status';

describe('statusBadgeClass', () => {
  it('maps each known status', () => {
    expect(statusBadgeClass('passed')).toBe('badge-green');
    expect(statusBadgeClass('failed')).toBe('badge-red');
    expect(statusBadgeClass('flaky')).toBe('badge-orange');
    expect(statusBadgeClass('skipped')).toBe('badge-gray');
  });
  it('falls back to gray for the unknown', () =>
    expect(statusBadgeClass('nonsense')).toBe('badge-gray'));
});
