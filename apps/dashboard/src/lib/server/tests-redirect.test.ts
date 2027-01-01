import { describe, expect, it } from 'vitest';
import { redirectToTests } from './tests-redirect';

describe('redirectToTests', () => {
  it.each([
    ['/flaky', '/tests'],
    ['/flaky?status=active&project=p1', '/tests?project=p1'],
    ['/flaky?status=ignored&project=p1&team=t1', '/tests?project=p1&team=t1&state=muted'],
    ['/analysis?q=a+b&days=30&threshold=0.1&project=p1', '/tests?project=p1&days=30&q=a+b'],
  ])('%s leads to %s', (from, to) => {
    expect(() => redirectToTests(new URL(from, 'http://x'))).toThrow(
      expect.objectContaining({ status: 308, location: to })
    );
  });
});
