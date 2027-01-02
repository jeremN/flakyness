<script lang="ts">
  import type { PageData } from './$types';
  import { invalidateAll } from '$app/navigation';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import AttentionList from '#lib/components/home/AttentionList.svelte';
  import AuditsOnly from '#lib/components/home/AuditsOnly.svelte';
  import DailyProblems from '#lib/components/home/DailyProblems.svelte';
  import HealthSummary from '#lib/components/home/HealthSummary.svelte';
  import LatestAudit from '#lib/components/home/LatestAudit.svelte';
  import LatestRuns from '#lib/components/home/LatestRuns.svelte';
  import StoppedSuites from '#lib/components/home/StoppedSuites.svelte';
  import WaitingForReport from '#lib/components/home/WaitingForReport.svelte';
  import { healthNotes } from '#lib/health.js';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const notes = $derived(data.health ? healthNotes(data.health) : []);
</script>

<svelte:head>
  <title>Overview | Flackyness</title>
</svelte:head>

<h1 class="sr-only">Overview</h1>

{#if !data.selectedProject}
  {#if !data.apiError}
    <section class="card mx-auto flex max-w-[660px] flex-col items-center px-6 py-14 text-center">
      <span class="mb-3 flex size-11 items-center justify-center rounded-xl bg-subtle text-fg-muted">
        <Icon name="folder" size={20} />
      </span>
      <h2 class="text-base font-medium">No projects yet</h2>
      <p class="mt-1 text-[13px] text-fg-muted">A project collects the test reports of one repository.</p>
      {#if data.user?.isGlobalAdmin}
        <a href="/admin/new" class="pill-btn pill-btn-primary mt-4">Create a project</a>
      {/if}
    </section>
  {/if}
{:else if !data.health}
  <section class="card">
    <ErrorState message="Couldn't load the health of this project." onRetry={() => invalidateAll()} />
  </section>
{:else if !data.health.lastRunAt && data.latestAudit}
  <AuditsOnly audit={data.latestAudit} project={data.selectedProject} minRuns={data.health.minRuns} canManage={data.canManage} now={data.now} />
{:else if !data.health.lastRunAt}
  <WaitingForReport project={data.selectedProject} minRuns={data.health.minRuns} canManage={data.canManage} />
{:else}
  <div class="grid items-start gap-3 md:gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
    <div class="flex min-w-0 flex-col gap-3 md:gap-4">
      {#if data.health.stoppedSuites.length > 0}
        <StoppedSuites suites={data.health.stoppedSuites} projectId={data.selectedProject.id} />
      {/if}
      <HealthSummary health={data.health} now={data.now} />
      <!-- Keyed: an open filter or an undo message belongs to one project. -->
      {#key data.selectedProject.id}
        {#if data.health.totalTests > 0}
          <AttentionList health={data.health} projectId={data.selectedProject.id} canMute={data.canManage} />
        {/if}
      {/key}
    </div>

    <div class="grid min-w-0 gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-1">
      <DailyProblems daily={data.health.daily} />
      {#if data.recentRuns}
        <LatestRuns runs={data.recentRuns} projectId={data.selectedProject.id} now={data.now} />
      {:else}
        <section class="card">
          <ErrorState message="Couldn't load the latest runs." onRetry={() => invalidateAll()} />
        </section>
      {/if}
      {#if data.latestAudit}
        <LatestAudit audit={data.latestAudit} projectId={data.selectedProject.id} now={data.now} />
      {/if}
      {#each notes as note (note.state)}
        <a
          href="/tests?state={note.state}&project={data.selectedProject.id}"
          class="card flex items-center gap-3 px-4 py-3.5 hover:bg-subtle"
        >
          <Icon name={note.look.icon} class={note.look.text === 'text-fg' ? 'text-fg-muted' : note.look.text} />
          <span class="min-w-0 flex-1">
            <span class="block text-[13px] font-medium">{note.text}</span>
            {#if note.detail}
              <span class="block truncate text-xs text-fg-muted">{note.detail}</span>
            {/if}
          </span>
          <Icon name="chevron-right" size={15} class="text-fg-subtle" />
        </a>
      {/each}
    </div>
  </div>
{/if}
