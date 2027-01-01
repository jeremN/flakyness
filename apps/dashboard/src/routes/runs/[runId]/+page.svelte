<script lang="ts">
  import type { PageData } from './$types';
  import { page } from '$app/state';
  import { invalidateAll } from '$app/navigation';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import Segments from '#lib/components/Segments.svelte';
  import RunBar from '#lib/components/runs/RunBar.svelte';
  import RunResult from '#lib/components/runs/RunResult.svelte';
  import { formatDuration, formatLongDuration, runDurationMs } from '#lib/format.js';
  import { longAge } from '#lib/health.js';
  import { withQueryParam } from '#lib/href.js';
  import { dayAndTime, newFailuresLabel, runHeadline } from '#lib/runs.js';
  import { TimeZone } from '#lib/time-zone.svelte.js';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const SHOWN = 50;

  const timeZone = new TimeZone();

  const detail = $derived(data.runDetail);
  const run = $derived(detail?.run);
  const problemCount = $derived(run ? run.failed + run.flaky : 0);
  const counts = $derived(
    run
      ? [
          { label: 'Failed', value: run.failed, dot: 'bg-danger' },
          { label: 'On retry', value: run.flaky, dot: 'bg-warning' },
          { label: 'Passed', value: run.passed, dot: 'bg-success' },
          { label: 'Skipped', value: run.skipped, dot: 'bg-track' },
        ]
      : []
  );

  let extra = $state(0);
  $effect(() => {
    void [run?.id, data.showAll];
    extra = 0;
  });
  const visible = $derived(detail?.results.slice(0, SHOWN + extra) ?? []);
  const hiddenCount = $derived((detail?.results.length ?? 0) - visible.length);

  const allHref = $derived(withQueryParam(page.url, 'status', 'all'));
  const testHref = (testName: string) => `/tests/${encodeURIComponent(testName)}?project=${data.projectId}`;
</script>

<svelte:head>
  <title>{run ? `Run ${run.commitSha.slice(0, 7)}` : 'Run'} | Flackyness</title>
</svelte:head>

{#snippet fact(label: string, value: string, mono = false)}
  <div class="flex items-baseline justify-between gap-4 text-[13px]">
    <dt class="text-fg-muted">{label}</dt>
    <dd class="min-w-0 text-right font-medium break-words {mono ? 'font-mono text-xs' : ''}">{value}</dd>
  </div>
{/snippet}

<a
  href={data.projectId ? `/runs?project=${data.projectId}` : '/runs'}
  class="mb-2 inline-flex h-9 items-center gap-1.5 text-[13px] font-medium text-fg-muted hover:text-fg md:hidden"
>
  <Icon name="chevron-left" size={15} /> Runs
</a>

{#if data.loadFailed}
  <section class="card">
    <ErrorState message="Couldn't load this run." onRetry={() => invalidateAll()} />
  </section>
{:else if !detail || !run}
  <section class="card px-6 py-14 text-center">
    <h1 class="text-base font-medium">No project to show</h1>
    <p class="mt-1 text-[13px] text-fg-muted">Choose a project to see its runs.</p>
  </section>
{:else}
  {@const fresh = newFailuresLabel(detail.results, run.branch)}
  {@const duration = runDurationMs(run)}
  {@const slowestMs = detail.slowest[0]?.durationMs ?? 0}
  <div class="grid items-start gap-3 md:gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
    <div class="flex min-w-0 flex-col gap-3 md:gap-4">
      <section class="card flex flex-col gap-5 p-4 md:p-6" aria-labelledby="run-title">
        <div>
          <p class="text-[13px] break-words text-fg-muted">
            Run on {run.branch}, <time datetime={run.createdAt}>{longAge(run.createdAt, data.now)}</time>
          </p>
          <h1 id="run-title" class="text-2xl font-medium tracking-tight md:text-[28px] md:leading-9">{runHeadline(run)}</h1>
          {#if fresh}<p class="mt-1 text-[13px] text-fg-muted">{fresh}</p>{/if}
        </div>
        <RunBar {run} />
        <dl class="grid grid-cols-4 gap-2">
          {#each counts as { label, value, dot } (label)}
            <div class="flex flex-col-reverse justify-end">
              <dt class="flex items-center gap-1.5 text-[13px] text-fg-muted">
                <span class="size-[7px] shrink-0 rounded-full {dot}"></span>{label}
              </dt>
              <dd class="text-[22px] font-medium tabular-nums">{value}</dd>
            </div>
          {/each}
        </dl>
      </section>

      <section class="card px-4 pt-4 pb-2 md:px-5" aria-labelledby="results-title">
        <header class="flex min-h-[34px] flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-1.5">
          <h2 id="results-title" class="text-[15px] font-semibold">Results</h2>
          {#if run.totalTests > 0}
            <Segments
              label="Filter the results"
              items={[
                { value: 'problems' as const, label: 'Problems', count: problemCount, href: withQueryParam(page.url, 'status', null) },
                { value: 'all' as const, label: 'All', count: run.totalTests, href: allHref },
              ]}
              value={data.showAll ? 'all' : 'problems'}
            />
          {/if}
        </header>

        {#if detail.results.length === 0}
          <div class="flex flex-col items-center px-6 py-10 text-center">
            {#if run.totalTests > 0}
              <span class="mb-3 flex size-11 items-center justify-center rounded-xl bg-success-soft text-success-text"><Icon name="check" size={20} /></span>
              <h3 class="text-base font-medium">No problem in this run</h3>
              <p class="mt-3"><a href={allHref} data-sveltekit-reset="false" class="pill-btn pill-btn-ghost">See every result</a></p>
            {:else}
              <h3 class="text-base font-medium">This report has no test</h3>
            {/if}
          </div>
        {/if}

        {#key `${run.id} ${data.showAll}`}
          <ul>
            {#each visible as result, i (i)}
              <li class="max-md:border-hair max-md:not-first:border-t">
                <RunResult {result} branch={run.branch} testHref={testHref(result.testName)} open={i === 0} />
              </li>
            {/each}
          </ul>
        {/key}
        {#if hiddenCount > 0}
          <p class="flex justify-center py-2">
            <button type="button" onclick={() => (extra += SHOWN)} class="pill-btn pill-btn-ghost max-md:h-11 max-md:w-full max-md:justify-center">
              {hiddenCount > SHOWN ? `Show ${SHOWN} more of ${hiddenCount} results` : `Show ${hiddenCount} more ${hiddenCount === 1 ? 'result' : 'results'}`}
            </button>
          </p>
        {:else if detail.truncated}
          <p class="py-2 text-center text-xs text-fg-muted">Only the first {detail.results.length} results are listed, problems first.</p>
        {/if}
      </section>
    </div>

    <div class="grid min-w-0 items-start gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-1">
      <section class="card p-4 md:p-5" aria-labelledby="about-title">
        <h2 id="about-title" class="text-[15px] font-semibold">About this run</h2>
        <dl class="mt-3 flex flex-col gap-3">
          {@render fact('Commit', run.commitSha.slice(0, 7), true)}
          {@render fact('Branch', run.branch)}
          {#if run.pipelineId}{@render fact('Pipeline', `#${run.pipelineId}`)}{/if}
          {#if run.startedAt}{@render fact('Started', dayAndTime(run.startedAt, timeZone.name))}{/if}
          {#if duration !== null}{@render fact('Duration', formatLongDuration(duration))}{/if}
        </dl>
      </section>

      {#if slowestMs > 0}
        <section class="card p-4 md:p-5" aria-labelledby="slowest-title">
          <h2 id="slowest-title" class="text-[15px] font-semibold">Slowest tests</h2>
          <ul class="mt-3 flex flex-col gap-3.5">
            {#each detail.slowest as test, i (i)}
              <li>
                <span class="flex items-start justify-between gap-4 text-[13px]">
                  <a href={testHref(test.testName)} class="min-w-0 font-medium break-words hover:underline">{test.testName}</a>
                  <span class="whitespace-nowrap text-fg-muted tabular-nums">{formatDuration(test.durationMs)}</span>
                </span>
                <span class="mt-1.5 block h-1 rounded-full bg-track" style:width="{(test.durationMs / slowestMs) * 100}%"></span>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  </div>
{/if}
