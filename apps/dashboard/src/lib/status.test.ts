import { expect, it } from 'vitest';
import { icons } from './icons';
import { resultLook } from './status';

it('resultLook knows each status and treats the rest as skipped', () => {
  const looks = ['failed', 'flaky', 'passed', 'skipped', 'x'].map((s) => resultLook(s));
  expect(looks.map((l) => l.label)).toEqual(['Failed', 'On retry', 'Passed', 'Skipped', 'Skipped']);
  expect(looks.map((l) => l.text)).toEqual([
    'text-danger-text', 'text-warning-text', 'text-success-text', 'text-fg', 'text-fg',
  ]);
  expect(looks.map((l) => l.tile.split(' ')[0])).toEqual([
    'bg-danger-soft', 'bg-warning-soft', 'bg-success-soft', 'bg-subtle', 'bg-subtle',
  ]);
  for (const look of looks) expect(icons).toHaveProperty(look.icon);
});
