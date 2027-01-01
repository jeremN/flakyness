import { describe, expect, it } from 'vitest';
import { icons } from './icons';
import { limitLabel, muteNote, resultDetail, resultLook } from './test-detail';

it('resultLook knows each status and treats the rest as skipped', () => {
  const labels = ['failed', 'flaky', 'passed', 'skipped', 'x'].map((s) => resultLook(s).label);
  expect(labels).toEqual(['Failed', 'On retry', 'Passed', 'Skipped', 'Skipped']);
  for (const status of ['failed', 'flaky', 'passed', 'skipped']) expect(icons).toHaveProperty(resultLook(status).icon);
});

it('resultDetail keeps the first line of an error', () => {
  const detail = (status: string, errorMessage: string | null = null, retryCount: number | null = 0) =>
    resultDetail({ status, errorMessage, retryCount });
  expect(detail('failed', '\n  Error: boom\n at x')).toBe('Error: boom');
  expect(detail('failed')).toBe('No error message');
  expect(detail('flaky', 'Error: boom', 1)).toBe('Passed after 1 retry');
  expect(detail('flaky', null, 2)).toBe('Passed after 2 retries');
  expect(detail('passed')).toBe('Passed on the first attempt');
  expect(detail('skipped')).toBe('Did not run');
});

it('limitLabel compares with the limit of the project', () => {
  expect(limitLabel(0.05, 0.05)).toBe('At or above the 5% limit of the project');
  expect(limitLabel(0.01, 0.125)).toBe('Below the 12.5% limit of the project');
});

describe('muteNote', () => {
  it('explains a mute before it happens', () => {
    expect(muteNote(null).title).toBe('Muting skips this test in CI');
  });
  it('never promises an end to a mute made by hand', () => {
    expect(muteNote({ at: '2026-12-30T10:00:00Z', automatic: false, until: null })).toEqual({
      title: 'Muted since Dec 30', text: 'CI skips this test until someone unmutes it.',
    });
    expect(muteNote({ at: null, automatic: false, until: null }).title).toBe('Muted');
  });
  it('says when an automatic mute ends', () => {
    const note = muteNote({ at: '2026-12-30T10:00:00Z', automatic: true, until: '2027-01-13T10:00:00Z' });
    expect(note.title).toBe('Muted automatically since Dec 30');
    expect(note.text).toContain('until Jan 13');
    expect(muteNote({ at: null, automatic: true, until: null }).text).toBe('CI skips this test until someone unmutes it.');
  });
});
