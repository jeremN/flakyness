import { describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import TokenReveal from './TokenReveal.svelte';

describe('TokenReveal', () => {
  it('shows the token and the warning verbatim, and closes with its own button only', async () => {
    const onclose = vi.fn();
    render(TokenReveal, { props: { title: 'Copy the token', token: 'flk_secret_123', warning: 'Save this now.', onclose } });
    await expect.element(page.getByRole('dialog', { name: 'Copy the token' })).toBeVisible();
    await expect.element(page.getByText('flk_secret_123')).toBeVisible();
    await expect.element(page.getByText('Save this now.')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Copy' })).toBeVisible();

    // It is never shown again, so Escape must not lose it.
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByText('flk_secret_123')).toBeVisible();
    expect(onclose).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'I saved it' }).click();
    expect(onclose).toHaveBeenCalledOnce();
  });
});
