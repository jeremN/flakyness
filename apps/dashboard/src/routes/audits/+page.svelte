<script lang="ts">
  import type { PageData } from './$types';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import Score from '#lib/components/audits/Score.svelte';
  import ScoreCard from '#lib/components/audits/ScoreCard.svelte';
  import { AUDITS_SHOWN, CATEGORIES, GOOD_FROM, loadsLabel, POOR_BELOW } from '#lib/audits.js';
  import { dayAndTime } from '#lib/runs.js';
  import { TimeZone } from '#lib/time-zone.svelte.js';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const timeZone = new TimeZone();
  let form = $state<HTMLFormElement>();

  const runs = $derived(data.audits?.runs ?? []);
  const oldestFirst = $derived([...runs].reverse());
  // A branch from the address stays in the list even when it has no audit.
  const branches = $derived([...new Set([...(data.branch ? [data.branch] : []), ...(data.audits?.branches ?? [])])]);
</script>

<svelte:head>
  <title>Audits | Flackyness</title>
</svelte:head>

<h1 class="sr-only">Audits</h1>

{#if !data.audits}
  {#if !data.apiError}
    <EmptyState icon="gauge" title="No projects yet" text="Audits show up here once a project receives one." />
  {/if}
{:else if data.audits.branches.length === 0}
  <section class="card flex flex-col items-center px-6 py-14 text-center">
    <span class="mb-3 flex size-11 items-center justify-center rounded-xl bg-subtle text-fg-muted"><Icon name="gauge" size={20} /></span>
    <h2 class="text-base font-medium">No audits yet</h2>
    <p class="mt-1 max-w-md text-[13px] text-fg-muted">
      An audit checks the accessibility, SEO and performance of the pages you list, and says what got worse since the previous one.
    </p>
    <a href="https://github.com/jeremN/flakyness/tree/main/apps/auditor#readme" class="pill-btn pill-btn-ghost mt-4">How to send an audit</a>
  </section>
{:else}
  <div class="flex flex-col gap-3 md:gap-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="text-[13px] text-fg-muted">Average score of the audited pages, out of 100. Good from {GOOD_FROM}, poor below {POOR_BELOW}.</p>
      <form bind:this={form} aria-label="Branch filter" data-sveltekit-reset="false" class="max-md:w-full">
        {#if data.selectedProject}<input type="hidden" name="project" value={data.selectedProject.id} />{/if}
        {#if data.activeTeam}<input type="hidden" name="team" value={data.activeTeam} />{/if}
        <span class="relative block">
          <Icon name="git-branch" size={15} class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2" />
          <select
            name="branch"
            aria-label="Branch"
            value={data.branch}
            onchange={() => form?.requestSubmit()}
            class="h-[34px] cursor-pointer appearance-none truncate rounded-lg border border-edge bg-raised pr-8 pl-[34px] text-[13px] font-medium max-md:h-11 max-md:w-full md:max-w-64"
          >
            {#each branches as branch (branch)}
              <option value={branch}>{branch}</option>
            {/each}
          </select>
          <Icon name="chevron-down" size={15} class="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-fg-subtle" />
        </span>
      </form>
    </div>

    {#if runs.length === 0}
      <EmptyState icon="gauge" title="No audit here" text="Choose another branch to see its audits." />
    {:else}
      <div class="grid gap-3 md:grid-cols-3 md:gap-4">
        {#each CATEGORIES as { value, label } (value)}
          <ScoreCard
            {label}
            score={runs[0].scores[value]}
            previous={runs[1]?.scores[value]}
            history={oldestFirst.map((run) => ({ id: run.id, label: dayAndTime(run.createdAt, timeZone.name), score: run.scores[value] }))}
          />
        {/each}
      </div>

      <section class="card px-4 pt-4 pb-2 lg:px-5" aria-labelledby="audits-title">
        <h2 id="audits-title" class="pb-1 text-[15px] font-semibold">
          {runs.length === AUDITS_SHOWN ? `Latest ${AUDITS_SHOWN} audits` : 'All audits'}
        </h2>
        <ul>
          {#each runs as run (run.id)}
            <li>
              <a
                href="/audits/{run.id}?project={data.selectedProject?.id}"
                class="-mx-2 flex items-center gap-x-6 gap-y-2 max-md:gap-x-3 rounded-lg px-2 py-2.5 hover:bg-subtle max-md:flex-wrap"
              >
                <span class="min-w-0 flex-1 max-md:basis-full">
                  <time datetime={run.createdAt} class="block text-sm font-medium">{dayAndTime(run.createdAt, timeZone.name)}</time>
                  <span class="block truncate text-[13px] text-fg-muted">
                    {[loadsLabel(run), run.commitSha?.slice(0, 7), run.pipelineId && `#${run.pipelineId}`].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {#each CATEGORIES as { value, label } (value)}
                  <Score {label} score={run.scores[value]} class="md:min-w-[116px]" />
                {/each}
                <Icon name="chevron-right" size={15} class="text-fg-subtle max-md:hidden" />
              </a>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  </div>
{/if}
