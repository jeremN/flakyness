<script lang="ts">
  import type { PageData } from './$types';
  import { page } from '$app/state';
  import Icon from '#lib/components/Icon.svelte';
  import Segments from '#lib/components/Segments.svelte';
  import RunBar from '#lib/components/runs/RunBar.svelte';
  import { formatLongDuration, runDurationMs } from '#lib/format.js';
  import { runOutcome } from '#lib/health.js';
  import { withQueryParam } from '#lib/href.js';
  import { clockTime, daySummary, groupByDay, runCounts, runLook, RUNS_PAGE } from '#lib/runs.js';
  import { TimeZone } from '#lib/time-zone.svelte.js';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const timeZone = new TimeZone();
  let form = $state<HTMLFormElement>();

  const filters = $derived(data.filters);
  // Another filter starts again from the newest run.
  const unpaged = $derived.by(() => {
    const [pathname, search = ''] = withQueryParam(page.url, 'page', null).split('?');
    return { pathname, search };
  });
  const outcomes = $derived(
    data.list
      ? ([
          { value: 'all', label: 'All', count: data.list.counts.all },
          { value: 'failed', label: 'Failed', count: data.list.counts.failed },
          { value: 'passed', label: 'Passed', count: data.list.counts.passed },
        ] as const).map((item) => ({
          ...item,
          href: withQueryParam(unpaged, 'status', item.value === 'all' ? null : item.value),
        }))
      : []
  );
  // A branch from the address stays in the list even when it has no run.
  const branches = $derived(
    data.list ? [...new Set([...(filters.branch ? [filters.branch] : []), ...data.list.branches])] : []
  );

  const matching = $derived(data.list?.counts[filters.status ?? 'all'] ?? 0);
  const hasNewer = $derived(filters.page > 1);
  const hasOlder = $derived(matching > filters.page * RUNS_PAGE);
  const days = $derived(groupByDay(data.list?.runs ?? [], data.now, timeZone.name));
  // A day cut by the end of a page has runs that are not counted here.
  const isWhole = (index: number) => !(index === 0 && hasNewer) && !(index === days.length - 1 && hasOlder);
  const pageHref = (number: number) => withQueryParam(page.url, 'page', number > 1 ? String(number) : null);
</script>

<svelte:head>
  <title>Runs | Flackyness</title>
</svelte:head>

<h1 class="sr-only">Runs</h1>

{#snippet message(title: string, text: string)}
  <div class="flex flex-col items-center px-6 py-14 text-center">
    <span class="mb-3 flex size-11 items-center justify-center rounded-xl bg-subtle text-fg-muted">
      <Icon name="history" size={20} />
    </span>
    <h2 class="text-base font-medium break-words">{title}</h2>
    <p class="mt-1 text-[13px] text-fg-muted">{text}</p>
  </div>
{/snippet}

{#if !data.list}
  {#if !data.apiError}
    <section class="card">{@render message('No projects yet', 'Runs show up here once a project receives a report.')}</section>
  {/if}
{:else if !data.list.lastRunAt}
  <section class="card">{@render message('No runs yet', 'They show up here after the first report.')}</section>
{:else}
  <section class="card px-4 pt-4 pb-2 lg:px-5" aria-label="Runs">
    <div class="flex flex-wrap items-center justify-between gap-3 max-md:flex-col-reverse max-md:items-stretch">
      <Segments label="Filter by outcome" items={outcomes} value={filters.status ?? 'all'} class="max-md:-mx-1" />

      <form bind:this={form} aria-label="Branch filter" data-sveltekit-keepfocus data-sveltekit-noscroll>
        {#if data.selectedProject}<input type="hidden" name="project" value={data.selectedProject.id} />{/if}
        {#if data.activeTeam}<input type="hidden" name="team" value={data.activeTeam} />{/if}
        {#if filters.status}<input type="hidden" name="status" value={filters.status} />{/if}
        <span class="relative block">
          <Icon name="git-branch" size={15} class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2" />
          <select
            name="branch"
            aria-label="Branch"
            value={filters.branch ?? ''}
            onchange={() => form?.requestSubmit()}
            class="h-[34px] cursor-pointer appearance-none truncate rounded-lg border border-edge bg-raised pr-8 pl-[34px] text-[13px] font-medium max-md:h-11 max-md:w-full md:max-w-64"
          >
            <option value="">All branches</option>
            {#each branches as branch (branch)}
              <option value={branch}>{branch}</option>
            {/each}
          </select>
          <Icon name="chevron-down" size={15} class="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-fg-subtle" />
        </span>
      </form>
    </div>

    {#if days.length === 0}
      {@render message(
        hasNewer ? 'No older runs' : filters.status === 'failed' ? 'No run failed' : 'No run here',
        hasNewer || !filters.branch ? 'Choose another filter to see the other runs.' : `On ${filters.branch}, with these filters.`
      )}
    {/if}

    {#each days as day, index (day.date)}
      <section aria-labelledby="day-{day.date}">
        <header class="flex items-baseline justify-between gap-4 pt-5 pb-1">
          <h2 id="day-{day.date}" class="text-[13px] font-medium">{day.label}</h2>
          {#if isWhole(index)}
            <p class="text-xs text-fg-muted max-md:hidden">{daySummary(day.runs)}</p>
          {/if}
        </header>
        <ul>
          {#each day.runs as run (run.id)}
            {@const look = runLook(run)}
            {@const duration = formatLongDuration(runDurationMs(run))}
            <li>
              <a href="/runs/{run.id}?project={data.selectedProject?.id}" class="-mx-2 flex items-center gap-3.5 rounded-lg px-2 py-2.5 hover:bg-subtle">
                <span class="flex size-8 shrink-0 items-center justify-center rounded-lg {look.tile}"><Icon name={look.icon} /></span>
                <span class="flex min-w-0 flex-1 flex-col md:flex-row md:items-center md:gap-5">
                  <span class="min-w-0 md:flex-1">
                    <span class="flex justify-between gap-3 text-sm font-medium">
                      {run.passed + run.failed + run.flaky > 0 ? runOutcome(run).label : run.skipped > 0 ? 'All skipped' : 'No tests'}
                      <time datetime={run.createdAt} class="text-[13px] font-normal text-fg-muted tabular-nums md:hidden">{clockTime(run.createdAt, timeZone.name)}</time>
                    </span>
                    <span class="block truncate text-[13px] text-fg-muted max-md:hidden">{run.branch} · {run.commitSha.slice(0, 7)}</span>
                  </span>
                  <span class="block max-md:my-1 md:w-[36%]">
                    <RunBar {run} />
                    <!-- The bar says the same to a screen reader. -->
                    <span aria-hidden="true" class="mt-1 block text-xs text-fg-muted max-md:hidden">{runCounts(run)}</span>
                  </span>
                  <span class="truncate text-[13px] text-fg-muted md:hidden">{run.branch} · {run.commitSha.slice(0, 7)} · {duration}</span>
                </span>
                <span class="w-[76px] truncate text-right text-[13px] text-fg-muted tabular-nums max-lg:hidden" title={run.pipelineId}>
                  {run.pipelineId ? `#${run.pipelineId}` : ''}
                </span>
                <span class="w-[84px] text-right text-[13px] whitespace-nowrap text-fg-muted tabular-nums max-md:hidden">{duration}</span>
                <time datetime={run.createdAt} class="w-10 text-right text-[13px] text-fg-muted tabular-nums max-md:hidden">{clockTime(run.createdAt, timeZone.name)}</time>
                <Icon name="chevron-right" size={15} class="text-fg-subtle max-md:hidden" />
              </a>
            </li>
          {/each}
        </ul>
      </section>
    {/each}

    {#if hasNewer || hasOlder}
      <nav aria-label="Pages" class="flex justify-center gap-2 py-3">
        {#if hasNewer}
          <a href={pageHref(filters.page - 1)} class="pill-btn pill-btn-ghost max-md:h-11 max-md:flex-1 max-md:justify-center">Show newer runs</a>
        {/if}
        {#if hasOlder}
          <a href={pageHref(filters.page + 1)} class="pill-btn pill-btn-ghost max-md:h-11 max-md:flex-1 max-md:justify-center">Show older runs</a>
        {/if}
      </nav>
    {/if}
  </section>
{/if}
