<script lang="ts">
  import type { PageData } from './$types';
  import { enhance } from '$app/forms';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import Alert from '#lib/components/Alert.svelte';
  import Avatar from '#lib/components/Avatar.svelte';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import Field from '#lib/components/Field.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import Modal from '#lib/components/Modal.svelte';
  import RowMenu from '#lib/components/RowMenu.svelte';
  import TokenReveal from '#lib/components/TokenReveal.svelte';
  import { longAge } from '#lib/health.js';
  import { accessLabel } from '#lib/team-members.js';
  import { inPlace } from '#lib/in-place.js';

  // Every action returns `{ success }`, with a temporary password for two of
  // them, or `{ error }`.
  interface UsersFormResult {
    success?: boolean;
    error?: string;
    temporaryPassword?: string;
    warning?: string;
    /** Whose temporary password this is. */
    forUserId?: string;
  }
  interface Props {
    data: PageData;
    form: UsersFormResult | null;
  }
  let { data, form }: Props = $props();

  // Your own row offers no demotion, deletion or reset: the server refuses them.
  const myId = $derived(data.user?.id ?? null);
  const creating = $derived(page.url.searchParams.has('new'));

  let dialog = $state<{ kind: 'reset' | 'delete'; userId: string } | null>(null);
  const target = $derived(data.users.find((user) => user.id === dialog?.userId));
  const nameOf = (user: PageData['users'][number]) => user.displayName ?? user.email;

  // A result stays in `form` after its dialog is closed.
  let closed = $state.raw<UsersFormResult | null>(null);
  const shown = $derived(form === closed ? null : form);

  // The name comes from the reloaded list, never from a form field.
  const passwordOwner = $derived(data.users.find((user) => user.id === form?.forUserId)?.email ?? null);

  function show(kind: 'reset' | 'delete', userId: string) {
    closed = form;
    dialog = { kind, userId };
  }

  function closeReveal() {
    closed = form;
    if (creating) goto('/admin/users', { replace: true });
  }
</script>

<svelte:head>
  <title>Users · Administration | Flackyness</title>
</svelte:head>

<h1 class="sr-only">Users</h1>

{#if shown?.error && !dialog && !creating}<Alert message={shown.error} class="mb-4" />{/if}

{#if data.users.length === 0}
  <EmptyState icon="user" title="No users yet" text="Create one to give someone access to the dashboard." />
{:else}
  <section class="card px-3 py-2 md:px-5 md:py-3">
    <table class="w-full md:table-fixed text-[13px] text-fg-muted">
      <thead class="text-left text-xs text-fg-subtle max-md:sr-only">
        <tr>
          <th class="py-2 font-normal">User</th>
          <th class="w-32 py-2 font-normal max-md:hidden">Access</th>
          <th class="w-40 py-2 font-normal max-lg:hidden">Teams</th>
          <th class="w-28 py-2 text-right font-normal max-md:hidden">Last sign-in</th>
          <th class="w-12 py-2"><span class="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {#each data.users as user (user.id)}
          <tr>
            <td class="py-2.5 max-md:w-full max-md:max-w-0">
              <div class="flex items-center gap-3.5">
                <Avatar name={nameOf(user)} />
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium text-fg">{nameOf(user)}{#if user.id === myId}{' '}(you){/if}</p>
                  {#if user.displayName}<p class="truncate">{user.email}</p>{/if}
                  <p class="truncate text-xs md:hidden">{accessLabel(user)}</p>
                </div>
              </div>
            </td>
            <td class="py-2.5 max-md:hidden {user.isGlobalAdmin ? 'font-medium text-fg' : ''}">{accessLabel(user)}</td>
            <td class="truncate py-2.5 max-lg:hidden">{user.teams.map((team) => team.name).join(', ') || 'None'}</td>
            <td class="py-2.5 text-right max-md:hidden">{user.lastLoginAt ? longAge(user.lastLoginAt, data.now) : 'Never'}</td>
            <td class="w-12 py-2.5">
              <div class="flex justify-end">
                <RowMenu label="Actions for {nameOf(user)}">
                  {#if !(user.id === myId && user.isGlobalAdmin)}
                    <form method="POST" action="?/toggleGlobalAdmin" use:enhance={inPlace}>
                      <input type="hidden" name="userId" value={user.id} />
                      <input type="hidden" name="isGlobalAdmin" value={(!user.isGlobalAdmin).toString()} />
                      <button type="submit" class="menu-item">
                        <Icon name="shield-check" size={15} />
                        {user.isGlobalAdmin ? 'Remove global admin' : 'Make global admin'}
                      </button>
                    </form>
                  {/if}
                  {#if user.id === myId}
                    <a href="/change-password" class="menu-item"><Icon name="key-round" size={15} /> Change password</a>
                  {:else}
                    <button type="button" class="menu-item" onclick={() => show('reset', user.id)}>
                      <Icon name="key-round" size={15} /> Reset password
                    </button>
                    <button type="button" class="menu-item text-danger-text" onclick={() => show('delete', user.id)}>
                      <Icon name="trash-2" size={15} /> Delete user
                    </button>
                  {/if}
                </RowMenu>
              </div>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </section>
{/if}

{#if shown?.temporaryPassword}
  <TokenReveal
    title={passwordOwner ? `Temporary password for ${passwordOwner}` : 'Temporary password'}
    warning={shown.warning ?? ''}
    token={shown.temporaryPassword}
    onclose={closeReveal}
  />
{:else if creating}
  <Modal title="New user" text="You get a temporary password to give them." onclose={() => goto('/admin/users')}>
    <form method="POST" action="?/create" use:enhance={inPlace} class="flex flex-col gap-4">
      {#if shown?.error}<Alert message={shown.error} />{/if}
      <Field id="email" label="Email">
        {#snippet children(control)}<input {...control} name="email" type="email" required autocomplete="off" class="field" />{/snippet}
      </Field>
      <Field id="displayName" label="Name" optional>
        {#snippet children(control)}<input {...control} name="displayName" type="text" autocomplete="off" class="field" />{/snippet}
      </Field>
      <Field id="isGlobalAdmin" label="Global admin" help="Sees every project, and manages teams and users." layout="row" width="">
        {#snippet children(control)}<input {...control} name="isGlobalAdmin" type="checkbox" role="switch" class="switch block" />{/snippet}
      </Field>
      <div class="flex justify-end gap-2">
        <a href="/admin/users" class="pill-btn pill-btn-ghost">Cancel</a>
        <button type="submit" class="pill-btn pill-btn-primary">Create user</button>
      </div>
    </form>
  </Modal>
{:else if target && dialog?.kind === 'reset'}
  <ConfirmDialog
    title="Reset the password of {nameOf(target)}?"
    text="Signs {target.email} out everywhere and sets a new temporary password."
    confirm="Reset password"
    action="?/resetPassword"
    fields={{ userId: target.id }}
    error={shown?.error}
    onclose={() => (dialog = null)}
  />
{:else if target && dialog?.kind === 'delete'}
  <ConfirmDialog
    title="Delete {nameOf(target)}?"
    text="They can no longer sign in. This cannot be undone."
    confirm="Delete user"
    action="?/delete"
    fields={{ userId: target.id }}
    typed={{ name: 'confirmEmail', value: target.email }}
    error={shown?.error}
    onclose={() => (dialog = null)}
  />
{/if}
