import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TestDirectory } from './test-set';

// A small alphabet makes shared names common; numbers go past one 32-bit word.
const names = fc.array(fc.integer({ min: 0, max: 200 }).map((n) => `t${n}`), { maxLength: 150 });

describe('TestSet', () => {
  it('behaves like a Set of names', () =>
    fc.assert(
      fc.property(names, names, (a, b) => {
        const directory = new TestDirectory();
        const [left, right] = [directory.set(a), directory.set(b)];
        const [wantedLeft, wantedRight] = [new Set(a), new Set(b)];
        expect(left.size).toBe(wantedLeft.size);
        expect(left.first()).toBe([...wantedLeft].sort()[0] ?? '');
        expect(left.countShared(right)).toBe([...wantedLeft].filter((name) => wantedRight.has(name)).length);
        left.addAll(right);
        expect(left.size).toBe(new Set([...a, ...b]).size);
        expect(left.countShared(right)).toBe(wantedRight.size);
      })
    ));
});
