import { describe, it, expect, vi } from 'vitest';
vi.mock('$app/state', () => ({ page: { status: 404, error: { message: 'nope' }, url: new URL('http://localhost/x') } }));
import { render } from 'vitest-browser-svelte';
import { page as vitestPage } from 'vitest/browser';
import ErrorPage from './+error.svelte';

describe('+error', () => {
  it('says what happened and where to go', async () => {
    render(ErrorPage, { props: {} });
    await expect.element(vitestPage.getByRole('heading', { name: 'This page does not exist' })).toBeInTheDocument();
    await expect.element(vitestPage.getByText('The link may be old, or the run was deleted.')).toBeInTheDocument();
    await expect.element(vitestPage.getByRole('link', { name: 'Go to the overview' })).toHaveAttribute('href', '/');
  });
});
