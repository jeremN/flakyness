<script lang="ts">
  import type { PageData } from './$types';
  import { invalidateAll } from '$app/navigation';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import Segments from '#lib/components/Segments.svelte';
  import FindingRow from '#lib/components/audits/FindingRow.svelte';
  import Score from '#lib/components/audits/Score.svelte';
  import ScoreCard from '#lib/components/audits/ScoreCard.svelte';
  import {
    auditHeadline,
    CATEGORIES,
    commonOrigin,
    comparedWith,
    issueFindings,
    loadsLabel,
    pageLabel,
    pageScores,
    regressionFindings,
  } from '#lib/audits.js';
  import { formatLongDuration, runDurationMs } from '#lib/format.js';
  import { longAge } from '#lib/health.js';
  import { dayAndTime } from '#lib/runs.js';
  import { TimeZone } from '#lib/time-zone.svelte.js';
  import type { AuditCategory } from '../../../app.d';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const PAGES_SHOWN = 50;
  const timeZone = new TimeZone();

  const detail = $derived(data.auditDetail);
  const run = $derived(detail?.run);
  const lines = $derived(detail ? pageScores(detail) : []);
  const origin = $derived(commonOrigin(lines.map((line) => line.url)));
  const worse = $derived(detail ? regressionFindings(detail.regressions) : []);
  const issues = $derived(detail ? issueFindings(detail.results) : []);

  let category = $state<AuditCategory | 'all'>('all');
  let showAllPages = $state(false);
  $effect(() => {
    void run?.id;
    category = 'all';
    showAllPages = false;
  });
  const shownIssues = $derived(issues.filter((issue) => category === 'all' || issue.category === category));
  const shownLines = $derived(showAllPages ? lines : lines.slice(0, PAGES_SHOWN));
  const filters = $derived([
    { value: 'all' as const, label: 'All', count: issues.length },
    ...CATEGORIES.map(({ value, label }) => ({
      value, label, count: issues.filter((issue) => issue.category === value).length,
    })),
  ]);
  const query = $derived(data.projectId ? `?project=${data.projectId}` : '');
</script>

<svelte:head>
  <title>Audit | Flackyness</title>
</svelte:head>

{#snippet fact(label: string, value: string, mono = false)}
  <div class="flex items-baseline justify-between gap-4 text-[13px]">
    <dt class="text-fg-muted">{label}</dt>
    <dd class="min-w-0 text-right font-medium break-words {mono ? 'font-mono text-xs' : ''}">{value}</dd>
  </div>
{/snippet}

<a href="/audits{query}" class="mb-2 inline-flex h-9 items-center gap-1.5 text-[13px] font-medium text-fg-muted hover:text-fg md:hidden">
  <Icon name="chevron-left" size={15} /> Audits
</a>

{#if data.loadFailed}
  <section class="card">
    <ErrorState message="Couldn't load this audit." onRetry={() => invalidateAll()} />
  </section>
{:else if !detail || !run}
  <section class="card px-6 py-14 text-center">
    <h1 class="text-base font-medium">No project to show</h1>
    <p class="mt-1 text-[13px] text-fg-muted">Choose a project to see its audits.</p>
  </section>
{:else}
  {@const duration = runDurationMs(run)}
  <div class="grid items-start gap-3 md:gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
    <div class="flex min-w-0 flex-col gap-3 md:gap-4">
      <header class="card p-4 md:p-6">
        <p class="text-[13px] break-words text-fg-muted">
          Audit {origin ? `of ${new URL(origin).host} ` : ''}on {run.branch}, <time datetime={run.createdAt}>{longAge(run.createdAt, data.now)}</time>
        </p>
        <h1 class="text-2xl font-medium tracking-tight break-words md:text-[28px] md:leading-9">{auditHeadline(detail)}</h1>
        <p class="mt-1 text-[13px] text-fg-muted">
          {comparedWith(detail)}{#if detail.previousRunId}.
            <a href="/audits/{detail.previousRunId}{query}" class="font-medium text-fg hover:underline">See the previous audit</a>{/if}
        </p>
      </header>

      <div class="grid gap-3 md:grid-cols-3 md:gap-4">
        {#each CATEGORIES as { value, label } (value)}
          <ScoreCard {label} score={run.scores[value]} previous={detail.previousScores?.[value]} />
        {/each}
      </div>

      {#if worse.length > 0}
        <section class="card px-4 pt-4 pb-2 md:px-5" aria-labelledby="worse-title">
          <h2 id="worse-title" class="pb-1.5 text-[15px] font-semibold">What got worse</h2>
          {#key run.id}
            <ul>
              {#each worse as finding (finding.key)}
                <li class="max-md:border-hair max-md:not-first:border-t"><FindingRow {finding} {origin} /></li>
              {/each}
            </ul>
          {/key}
        </section>
      {/if}

      <section class="card px-4 pt-4 pb-2 md:px-5" aria-labelledby="issues-title">
        <div class="flex min-h-[34px] flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-1.5">
          <h2 id="issues-title" class="text-[15px] font-semibold">Issues</h2>
          {#if issues.length > 0}
            <Segments label="Filter the issues" items={filters} value={category} onselect={(value) => (category = value)} />
          {/if}
        </div>
        {#if shownIssues.length === 0}
          <p class="py-8 text-center text-[13px] text-fg-muted">
            {detail.results.length === 0 ? 'Nothing was checked.' : 'No issue found.'}
          </p>
        {/if}
        {#key run.id}
          <ul>
            {#each shownIssues as finding (finding.key)}
              <li class="max-md:border-hair max-md:not-first:border-t"><FindingRow {finding} {origin} /></li>
            {/each}
          </ul>
        {/key}
      </section>

      <section class="card px-4 pt-4 pb-2 md:px-5" aria-labelledby="pages-title">
        <h2 id="pages-title" class="pb-1.5 text-[15px] font-semibold">Pages</h2>
        <ul>
          {#each shownLines as line (`${line.url} ${line.device}`)}
            <li class="flex items-center gap-x-6 gap-y-2 max-md:gap-x-3 border-hair py-2.5 not-first:border-t max-md:flex-wrap">
              <span class="min-w-0 flex-1 max-md:basis-full">
                <span class="block font-mono text-xs leading-5 break-all">{pageLabel(line.url, origin)}</span>
                <span class="block text-[13px] break-words text-fg-muted">
                  {line.device}{line.metrics ? `, ${line.metrics}` : ''}
                </span>
                {#if line.error}
                  <span class="block text-[13px] break-words text-danger-text">Did not load: {line.error}</span>
                {/if}
              </span>
              {#if !line.error}
                {#each CATEGORIES as { value, label } (value)}
                  <Score {label} score={line.scores[value]} class="md:min-w-[116px]" />
                {/each}
              {/if}
            </li>
          {/each}
        </ul>
        {#if shownLines.length < lines.length}
          <p class="flex justify-center py-2">
            <button type="button" onclick={() => (showAllPages = true)} class="pill-btn pill-btn-ghost max-md:h-11 max-md:w-full max-md:justify-center">
              Show all {lines.length} lines
            </button>
          </p>
        {/if}
      </section>
    </div>

    <section class="card p-4 md:p-5" aria-labelledby="about-title">
      <h2 id="about-title" class="text-[15px] font-semibold">About this audit</h2>
      <dl class="mt-3 flex flex-col gap-3">
        {@render fact('Checked', loadsLabel(run))}
        {@render fact('Branch', run.branch)}
        {#if run.commitSha}{@render fact('Commit', run.commitSha.slice(0, 7), true)}{/if}
        {#if run.pipelineId}{@render fact('Pipeline', `#${run.pipelineId}`)}{/if}
        {@render fact('Received', dayAndTime(run.createdAt, timeZone.name))}
        {#if duration !== null}{@render fact('Duration', formatLongDuration(duration))}{/if}
        {#if run.toolName}{@render fact('Tool', [run.toolName, run.toolVersion].filter(Boolean).join(' '))}{/if}
      </dl>
    </section>
  </div>
{/if}
