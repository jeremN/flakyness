import { test } from '@playwright/test';

test('works', () => {});
test('works again', () => {});
test.describe('Login', () => {
  test('works', () => {});
  test('costs $5 (50% off) [beta]', () => {});
  test.describe('with a token', { tag: ['@slow', '@auth'] }, () => {
    test('works', { tag: '@smoke' }, () => {});
    test('has a › in its title @inline', () => {});
  });
});
