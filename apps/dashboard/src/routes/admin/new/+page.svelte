<script lang="ts">
  import type { PageData } from './$types';
  import { enhance } from '$app/forms';
  import { goto } from '$app/navigation';
  import Alert from '#lib/components/Alert.svelte';
  import Field from '#lib/components/Field.svelte';
  import Modal from '#lib/components/Modal.svelte';
  import ProjectTable from '#lib/components/admin/ProjectTable.svelte';
  import TokenReveal from '#lib/components/TokenReveal.svelte';
  import { inPlace } from '#lib/in-place.js';

  interface CreateFormResult {
    created?: boolean;
    token?: string;
    warning?: string;
    projectName?: string;
    message?: string;
    name?: string;
    teamId?: string;
  }
  interface Props {
    data: PageData;
    form: CreateFormResult | null;
  }

  let { data, form }: Props = $props();

  const close = () => goto('/admin');
</script>

<svelte:head>
  <title>New project · Administration | Flackyness</title>
</svelte:head>

<ProjectTable {...data} />

{#if form?.created && form.token}
  <TokenReveal
    title="Copy the token of {form.projectName}"
    warning="It is shown only once. Save it as the secret FLACKYNESS_TOKEN in your repository."
    token={form.token}
    onclose={close}
  />
{:else}
  <Modal title="New project" text="You get its upload token right after." onclose={close}>
    <!-- Keeps what was typed when the name is refused. -->
    <form method="POST" use:enhance={inPlace} class="flex flex-col gap-4">
      {#if form?.message}<Alert message={form.message} />{/if}
      <Field id="name" label="Name">
        {#snippet children(control)}
          <input {...control} name="name" type="text" required autocomplete="off" value={form?.name ?? ''} class="field" />
        {/snippet}
      </Field>
      <Field id="teamId" label="Team">
        {#snippet children(control)}
          <select {...control} name="teamId" class="field">
            <option value="">Unassigned</option>
            {#each data.assignableTeams as team (team.id)}
              <option value={team.id} selected={team.id === form?.teamId}>{team.name}</option>
            {/each}
          </select>
        {/snippet}
      </Field>
      <Field id="gitlabProjectId" label="GitLab project ID" optional>
        {#snippet children(control)}
          <input {...control} name="gitlabProjectId" type="text" autocomplete="off" placeholder="None" class="field" />
        {/snippet}
      </Field>
      <div class="flex justify-end gap-2">
        <a href="/admin" class="pill-btn pill-btn-ghost">Cancel</a>
        <button type="submit" class="pill-btn pill-btn-primary">Create project</button>
      </div>
    </form>
  </Modal>
{/if}
