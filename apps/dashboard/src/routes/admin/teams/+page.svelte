<script lang="ts">
  import type { PageData } from './$types';
  import type { SubmitFunction } from '$app/forms';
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
  import Notice from '#lib/components/Notice.svelte';
  import { findUser, membersOfTeam, projectState, teamSummary, usersAvailableForTeam } from '#lib/team-members.js';
  import { inPlace } from '#lib/in-place.js';

  // Every action returns `{ success }` or `{ error }`, so one shape covers them all.
  interface TeamsFormResult {
    success?: boolean;
    error?: string;
    createdTeamId?: string;
    orphanedProjects?: number;
  }
  interface Props {
    data: PageData;
    form: TeamsFormResult | null;
  }
  let { data, form }: Props = $props();

  // The address holds the open team (`?team=<id>`) and the creation dialog (`?new`).
  const chosen = $derived(data.teams.find((team) => team.id === page.url.searchParams.get('team')));
  const team = $derived(chosen ?? data.teams[0]);
  const creating = $derived(page.url.searchParams.has('new'));
  const members = $derived(team ? membersOfTeam(data.users, team.id) : []);
  const available = $derived(team ? usersAvailableForTeam(data.users, team.id) : []);
  const projects = $derived(team ? data.adminProjects.filter((project) => project.teamId === team.id) : []);

  let dialog = $state<'rename' | 'delete' | null>(null);
  // An error stays in `form` after its dialog is closed.
  let closed = $state.raw<TeamsFormResult | null>(null);
  const error = $derived(form === closed ? undefined : form?.error);

  let person = $state('');
  const found = $derived(findUser(available, person));

  function show(name: 'rename' | 'delete') {
    closed = form;
    dialog = name;
  }
  function hide() {
    closed = form;
    dialog = null;
  }

  const submitCreate: SubmitFunction = () => async ({ result, update }) => {
    await update({ reset: false, navigate: false });
    if (result.type === 'success') await goto(`/admin/teams?team=${result.data?.createdTeamId}`, { replace: true });
  };
  const submitRename: SubmitFunction = () => async ({ result, update }) => {
    await update({ reset: false, navigate: false });
    if (result.type === 'success') hide();
  };
  const submitMember: SubmitFunction = () => async ({ result, update }) => {
    await update({ reset: false, navigate: false });
    if (result.type === 'success') person = '';
  };

  const orphaned = $derived(form?.orphanedProjects);
</script>

<svelte:head>
  <title>Teams · Administration | Flackyness</title>
</svelte:head>

<h1 class="sr-only">Teams</h1>

{#if error && !dialog && !creating}<Alert message={error} class="mb-4" />{/if}

{#if !team}
  <EmptyState icon="users" title="No teams yet" text="A team decides who can open a project. Create one, then add people and projects to it." />
{:else}
  <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
    <!-- On a phone, an open team comes first. -->
    <section class="card p-2 pt-4 md:p-2.5 md:pt-4 {chosen ? 'max-lg:order-last' : ''}" aria-labelledby="teams">
      <h2 id="teams" class="px-2.5 pb-2 text-[15px] font-medium">Teams</h2>
      <ul class="flex flex-col gap-0.5">
        {#each data.teams as item (item.id)}
          {@const current = item.id === team.id}
          <li>
            <a
              href="/admin/teams?team={item.id}"
              data-sveltekit-reset="false"
              aria-current={current ? 'true' : undefined}
              class="icon-host flex items-center gap-3.5 rounded-lg px-2.5 py-2.5 hover:bg-subtle {current ? 'lg:bg-subtle' : ''}"
            >
              <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-fg-muted"><Icon name="users" /></span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium">{item.name}</span>
                <span class="block truncate text-[13px] text-fg-muted">{teamSummary(item)}</span>
              </span>
              <Icon name="chevron-right" size={15} class="text-fg-subtle" />
            </a>
          </li>
        {/each}
      </ul>
    </section>

    <div class="flex min-w-0 flex-col gap-4">
      <section class="card p-4 md:p-5" aria-labelledby="team">
        <div class="mb-3 flex items-center justify-between gap-3">
          <h2 id="team" class="min-w-0 truncate text-[15px] font-medium">{team.name}</h2>
          <button type="button" class="pill-btn pill-btn-ghost" onclick={() => show('rename')}>
            <Icon name="pencil" size={15} /> Rename
          </button>
        </div>
        {#if members.length}
          <ul aria-label="Members">
            {#each members as member (member.userId)}
              {@const name = member.displayName ?? member.email}
              <li class="flex items-center gap-3 py-2">
                <Avatar {name} />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[13px] font-medium">{name}</span>
                  {#if member.displayName}<span class="block truncate text-xs text-fg-muted">{member.email}</span>{/if}
                </span>
                <form method="POST" action="?/setRole" use:enhance={inPlace}>
                  <input type="hidden" name="teamId" value={team.id} />
                  <input type="hidden" name="userId" value={member.userId} />
                  <select name="role" aria-label="Role of {name}" class="field font-medium" onchange={(event) => event.currentTarget.form?.requestSubmit()}>
                    <option value="member" selected={member.role === 'member'}>Member</option>
                    <option value="team_admin" selected={member.role === 'team_admin'}>Team admin</option>
                  </select>
                </form>
                <form method="POST" action="?/removeMember" use:enhance={inPlace}>
                  <input type="hidden" name="teamId" value={team.id} />
                  <input type="hidden" name="userId" value={member.userId} />
                  <button
                    type="submit"
                    aria-label="Remove {name} from {team.name}"
                    class="flex size-7 cursor-pointer items-center justify-center rounded-lg text-fg-muted hover:bg-active hover:text-fg max-md:size-11"
                  >
                    <Icon name="x" />
                  </button>
                </form>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="py-2 text-[13px] text-fg-muted">No member yet.</p>
        {/if}

        {#if available.length}
          <form method="POST" action="?/addMember" use:enhance={submitMember} class="mt-2 flex gap-2">
            <input type="hidden" name="teamId" value={team.id} />
            <input type="hidden" name="userId" value={found?.id ?? ''} />
            <input type="hidden" name="role" value="member" />
            <input
              type="text"
              list="available-users"
              autocomplete="off"
              required
              aria-label="Add someone by name or email"
              placeholder="Add someone by name or email"
              bind:value={person}
              class="field min-w-0 flex-1"
            />
            <datalist id="available-users">
              {#each available as user (user.id)}
                <option value={user.email}>{user.displayName ?? user.email}</option>
              {/each}
            </datalist>
            <button type="submit" class="pill-btn pill-btn-ghost">Add</button>
          </form>
        {:else}
          <p class="mt-2 text-xs text-fg-muted">{data.users.length ? 'Every user is already in this team.' : 'No users exist yet.'}</p>
        {/if}
      </section>

      <section class="card p-4 md:p-5" aria-labelledby="team-projects">
        <h2 id="team-projects" class="mb-1 text-[15px] font-medium">Projects</h2>
        {#if projects.length}
          <ul>
            {#each projects as project (project.id)}
              <li>
                <a href="/admin/{project.id}" class="icon-host -mx-2 flex items-center gap-2.5 rounded-lg px-2 py-2.5 text-[13px] hover:bg-subtle">
                  <Icon name="folder" class="text-fg-muted" />
                  <span class="min-w-0 flex-1 truncate font-medium">{project.name}</span>
                  <span class="text-fg-muted">{projectState(project)}</span>
                </a>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="py-1 text-[13px] text-fg-muted">No project yet. Choose this team in the settings of a project.</p>
        {/if}
      </section>

      <section class="card flex flex-wrap items-center justify-between gap-3 p-4 md:px-5" aria-labelledby="team-delete">
        <div>
          <h2 id="team-delete" class="text-[13px] font-medium">Delete this team</h2>
          <p class="text-xs text-fg-muted">
            {projects.length === 0
              ? 'It has no project.'
              : projects.length === 1
                ? 'Its project becomes unassigned. It is not deleted.'
                : `Its ${projects.length} projects become unassigned. They are not deleted.`}
          </p>
        </div>
        <button type="button" class="pill-btn pill-btn-ghost text-danger-text" onclick={() => show('delete')}>Delete team</button>
      </section>
    </div>
  </div>
{/if}

{#if creating}
  <Modal title="New team" text="You add people and projects to it right after." onclose={() => goto('/admin/teams')}>
    <form method="POST" action="?/create" use:enhance={submitCreate} class="flex flex-col gap-4">
      {#if error}<Alert message={error} />{/if}
      <Field id="name" label="Name">
        {#snippet children(control)}<input {...control} name="name" type="text" required autocomplete="off" class="field" />{/snippet}
      </Field>
      <div class="flex justify-end gap-2">
        <a href="/admin/teams" class="pill-btn pill-btn-ghost">Cancel</a>
        <button type="submit" class="pill-btn pill-btn-primary">Create team</button>
      </div>
    </form>
  </Modal>
{:else if team && dialog === 'rename'}
  <Modal title="Rename {team.name}" onclose={hide}>
    <form method="POST" action="?/rename" use:enhance={submitRename} class="flex flex-col gap-4">
      {#if error}<Alert message={error} />{/if}
      <input type="hidden" name="teamId" value={team.id} />
      <Field id="rename" label="Name">
        {#snippet children(control)}<input {...control} name="name" type="text" required autocomplete="off" value={team.name} class="field" />{/snippet}
      </Field>
      <div class="flex justify-end gap-2">
        <button type="button" class="pill-btn pill-btn-ghost" onclick={hide}>Cancel</button>
        <button type="submit" class="pill-btn pill-btn-primary">Rename</button>
      </div>
    </form>
  </Modal>
{:else if team && dialog === 'delete'}
  <ConfirmDialog
    title="Delete {team.name}?"
    text="Its members lose access to its projects. The projects become unassigned, they are not deleted."
    confirm="Delete team"
    action="?/delete"
    fields={{ teamId: team.id }}
    typed={{ name: 'confirmName', value: team.name }}
    {error}
    onclose={hide}
  />
{/if}

<Notice
  of={form}
  message={orphaned === undefined ? null : `Team deleted. ${orphaned === 1 ? '1 project is' : `${orphaned} projects are`} now unassigned.`}
/>
