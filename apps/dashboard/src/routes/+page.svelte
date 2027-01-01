<script lang="ts">
  import type { PageData } from './$types';
  import { invalidateAll } from '$app/navigation';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import AttentionList from '#lib/components/home/AttentionList.svelte';
  import DailyProblems from '#lib/components/home/DailyProblems.svelte';
  import HealthSummary from '#lib/components/home/HealthSummary.svelte';
  import LatestRuns from '#lib/components/home/LatestRuns.svelte';
  import WaitingForReport from '#lib/components/home/WaitingForReport.svelte';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();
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
{:else if !data.health.lastRunAt}
  <WaitingForReport project={data.selectedProject} minRuns={data.health.minRuns} canManage={data.canManage} />
{:else}
  <div class="grid items-start gap-3 md:gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
    <div class="flex min-w-0 flex-col gap-3 md:gap-4">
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
      {#if data.health.muted.total > 0}
        <a
          href="/flaky?status=ignored&project={data.selectedProject.id}"
          class="card flex items-center gap-3 px-4 py-3.5 hover:bg-subtle"
        >
          <Icon name="bell-off" class="text-fg-muted" />
          <span class="min-w-0 flex-1">
            <span class="block text-[13px] font-medium">
              {data.health.muted.total === 1 ? '1 test is muted' : `${data.health.muted.total} tests are muted`}
            </span>
            {#if data.health.muted.total === 1}
              <span class="block truncate text-xs text-fg-muted">{data.health.muted.firstName}</span>
            {/if}
          </span>
          <Icon name="chevron-right" size={15} class="text-fg-subtle" />
        </a>
      {/if}
    </div>
  </div>
{/if}
