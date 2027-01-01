import { describe, it, expect, vi } from 'vitest';
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import ConfirmDialog from './ConfirmDialog.svelte';

const props = { title: 'Delete Alpha?', text: 'For good.', confirm: 'Delete', action: '?/delete' };

describe('ConfirmDialog', () => {
  it('asks for the exact name first', async () => {
    render(ConfirmDialog, { props: { ...props, typed: { name: 'confirmName', value: 'Alpha' }, onclose: vi.fn() } });
    const button = page.getByRole('button', { name: 'Delete' });
    const input = page.getByLabelText('Type Alpha to confirm');
    await expect.element(button).toBeDisabled();
    await input.fill('alpha');
    await expect.element(button).toBeDisabled();
    await input.fill('Alpha');
    await expect.element(button).toBeEnabled();
    await expect.element(input).toHaveAttribute('name', 'confirmName');
  });

  it('sends its fields and shows why the action failed', async () => {
    render(ConfirmDialog, { props: { ...props, fields: { teamId: 't1' }, error: 'Not allowed', onclose: vi.fn() } });
    await expect.element(page.getByRole('alert')).toMatchTextContent('Not allowed');
    await expect.element(page.getByRole('button', { name: 'Delete' })).toBeEnabled();
    const form = document.querySelector('dialog form')!;
    expect(form.getAttribute('action')).toBe('?/delete');
    expect(form.querySelector<HTMLInputElement>('input[name=teamId]')?.value).toBe('t1');
  });

  it('closes with Cancel and with Escape', async () => {
    const onclose = vi.fn();
    render(ConfirmDialog, { props: { ...props, onclose } });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await userEvent.keyboard('{Escape}');
    expect(onclose).toHaveBeenCalledTimes(2);
  });
});
