<script lang="ts">
  import type { PageData } from './$types';
  import { page } from '$app/state';
  import { invalidateAll } from '$app/navigation';
  import DailyChart from '#lib/components/DailyChart.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import MuteToast from '#lib/components/MuteToast.svelte';
  import Segments from '#lib/components/Segments.svelte';
  import MuteButton from '#lib/components/tests/MuteButton.svelte';
  import { formatDate, formatDuration } from '#lib/format.js';
  import { recentLabel, shortAge } from '#lib/health.js';
  import { formActionHref } from '#lib/href.js';
  import { Muting } from '#lib/muting.svelte.js';
  import { limitLabel, muteNote, resultDetail } from '#lib/test-detail.js';
  import { resultLook } from '#lib/status.js';
  import { problemRate } from '#lib/test-list.js';
  import {
    MISSING_LOOK, missingReason, MUTED_LOOK, SLOWER_LOOK, slowdownReason, verdictLook, verdictReason,
  } from '#lib/verdict.js';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const SHOWN = 10;
  const BAR: Record<string, string> = {
    passed: 'h-2.5 bg-track',
    flaky: 'h-[22px] bg-warning',
    failed: 'h-9 bg-danger',
  };

  const muting = new Muting();
  let filter = $state<'all' | 'problems'>('all');
  let expanded = $state(false);
  let showStack = $state(false);
  let copied = $state(false);

  const name = $derived(data.testHistory.testName);
  const health = $derived(data.health);
  const history = $derived(data.testHistory.history);
  const problems = $derived(history.filter((run) => run.status === 'failed' || run.status === 'flaky'));
  const matching = $derived(filter === 'all' ? history : problems);
  const visible = $derived(expanded ? matching : matching.slice(0, SHOWN));
  const latest = $derived(history[0]);
  const action = $derived(formActionHref(page.url, 'setStatus'));
  const canMuteThis = $derived(
    data.canMute && health?.flakyTestId && (health.muted || health.verdict !== 'healthy')
  );
  const change = $derived(
    health?.missing
      ? { look: MISSING_LOOK, text: missingReason(health.missing) }
      : health?.slowdown
        ? { look: SLOWER_LOOK, text: slowdownReason(health.slowdown) }
        : null
  );
  const counts = $derived(
    health
      ? [
          { label: 'Failed', value: String(health.failed), dot: 'bg-danger' },
          { label: 'Passed on retry', value: String(health.flaky), dot: 'bg-warning' },
          { label: 'Passed', value: String(health.passed), dot: 'bg-track' },
          { label: 'Average duration', value: formatDuration(health.avgDurationMs), dot: null },
        ]
      : []
  );
  const failureText = $derived(
    health?.latestFailure ? (showStack && health.latestFailure.stack) || health.latestFailure.message : null
  );

  async function copyError() {
    try {
      await navigator.clipboard.writeText(health?.latestFailure?.stack ?? health?.latestFailure?.message ?? '');
      copied = true;
    } catch {
      // No clipboard access: the error stays on screen, to be selected by hand.
      copied = false;
    }
  }

  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => (copied = false), 2000);
    return () => clearTimeout(timer);
  });
</script>

<svelte:head>
  <title>{name} | Flackyness</title>
</svelte:head>

{#snippet fact(label: string, value: string, mono = false)}
  <div>
    <dt class="text-xs text-fg-muted">{label}</dt>
    <dd class="text-[13px] break-words {mono ? 'font-mono text-xs leading-5' : ''}">{value}</dd>
  </div>
{/snippet}

<a
  href="/tests?project={data.projectId}"
  class="mb-2 inline-flex h-9 items-center gap-1.5 text-[13px] font-medium text-fg-muted hover:text-fg md:hidden"
>
  <Icon name="chevron-left" size={15} /> Tests
</a>

<div class="grid items-start gap-3 md:gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
  <div class="flex min-w-0 flex-col gap-3 md:gap-4">
    <section class="card flex flex-col gap-5 p-4 md:p-6" aria-labelledby="test-name">
      <div class="flex items-start justify-between gap-4 max-md:flex-col">
        <div class="min-w-0">
          {#if health}
            {@const look = health.muted ? MUTED_LOOK : verdictLook(health.verdict)}
            <p class="text-[13px] font-medium {look.text}">
              {look.label}{#if health.muted}<span class="font-normal text-fg-muted">, {verdictLook(health.verdict).label.toLowerCase()} otherwise</span>{/if}
            </p>
          {/if}
          <h1 id="test-name" class="text-2xl font-medium tracking-tight break-words md:text-[26px] md:leading-8">{name}</h1>
          {#if health}
            <p class="mt-1 text-[13px] text-fg-muted">
              {verdictReason(health, health)}{health.verdict === 'flaky' || health.flakeRate === 0
                ? ` over the last ${health.windowDays} days`
                : ''}
            </p>
            {#if change}
              <p class="mt-1 flex items-start gap-1.5 text-[13px] text-fg-muted">
                <Icon name={change.look.icon} size={15} class="mt-0.5 {change.look.text}" />
                <span><span class="mr-1 font-medium {change.look.text}">{change.look.label}</span> {change.text}</span>
              </p>
            {/if}
          {/if}
        </div>
        {#if canMuteThis && health?.flakyTestId}
          <div class="shrink-0 max-md:w-full">
            <MuteButton
              test={{ id: health.flakyTestId, testName: name }}
              muted={health.muted !== null}
              {muting}
              {action}
              icon
              class="max-md:h-11 max-md:w-full max-md:justify-center"
            />
          </div>
        {/if}
      </div>

      {#if muting.error}
        <p role="alert" class="rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger-text">{muting.error}</p>
      {/if}

      {#if !health}
        <ErrorState message="Couldn't load the health of this test." onRetry={() => invalidateAll()} />
      {:else if health.totalRuns > 0}
        <div role="img" aria-label={recentLabel(health.recent)} title={recentLabel(health.recent)} class="flex h-9 items-end gap-1">
          {#each health.recent as status, i (i)}
            <span class="max-w-6 min-w-0 flex-1 rounded-[3px] {BAR[status]}"></span>
          {/each}
        </div>
        <dl class="grid grid-cols-2 gap-x-2 gap-y-3 md:grid-cols-4">
          {#each counts as { label, value, dot } (label)}
            <div class="flex flex-col-reverse justify-end">
              <dt class="flex items-center gap-1.5 text-[13px] text-fg-muted">
                {#if dot}<span class="size-[7px] shrink-0 rounded-full {dot}"></span>{/if}
                {label}
              </dt>
              <dd class="text-[22px] font-medium tabular-nums">{value}</dd>
            </div>
          {/each}
        </dl>
      {/if}
    </section>

    {#if health?.latestFailure}
      {@const failure = health.latestFailure}
      <section class="card p-4 md:p-5" aria-labelledby="failure-title">
        <header class="flex flex-wrap items-baseline justify-between gap-x-4">
          <h2 id="failure-title" class="text-[15px] font-semibold">Latest failure</h2>
          <p class="text-[13px] text-fg-muted">
            <a href="/runs/{failure.runId}?project={data.projectId}" class="hover:text-fg hover:underline">
              {failure.branch} · {failure.commitSha.slice(0, 7)}</a>
            · <time datetime={failure.createdAt}>{shortAge(failure.createdAt, data.now)}</time>{failure.status === 'flaky'
              ? ', then passed on retry'
              : ''}
          </p>
        </header>
        {#if failureText}
          <!-- Focusable, so that the keyboard can scroll a long trace. -->
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <pre
            tabindex="0"
            aria-label="Error"
            class="mt-3 max-h-96 overflow-auto rounded-lg bg-subtle p-4 font-mono text-xs leading-[19px] break-words whitespace-pre-wrap"
          >{failureText}</pre>
          <div class="mt-3 flex gap-2">
            {#if failure.stack && failure.stack !== failure.message}
              <button type="button" aria-expanded={showStack} onclick={() => (showStack = !showStack)} class="pill-btn pill-btn-ghost max-md:h-11">
                {showStack ? 'Hide stack trace' : 'Show stack trace'}
                <Icon name="chevron-down" size={15} class="transition-[rotate] duration-200 {showStack ? 'rotate-180' : ''}" />
              </button>
            {/if}
            <button type="button" onclick={copyError} class="pill-btn pill-btn-ghost max-md:h-11">
              <Icon name={copied ? 'check' : 'copy'} size={15} />
              <span aria-live="polite">{copied ? 'Copied' : 'Copy error'}</span>
            </button>
          </div>
        {:else}
          <p class="mt-2 text-[13px] text-fg-muted">The report has no error message.</p>
        {/if}
      </section>
    {/if}

    <section class="card px-4 pt-4 pb-2 md:px-5" aria-labelledby="history-title">
      <header class="flex min-h-[34px] items-center justify-between gap-4 pb-1.5">
        <h2 id="history-title" class="text-[15px] font-semibold">Run history</h2>
        {#if problems.length > 0 && problems.length < history.length}
          <Segments
            label="Filter the history"
            items={[
              { value: 'all' as const, label: 'All', count: history.length },
              { value: 'problems' as const, label: 'Problems', count: problems.length },
            ]}
            value={filter}
            onselect={(value) => (filter = value)}
          />
        {/if}
      </header>
      {#if history.length === 0}
        <p class="py-6 text-center text-[13px] text-fg-muted">This project has no result for this test.</p>
      {/if}
      <ul>
        {#each visible as run (run.id)}
          {@const look = resultLook(run.status)}
          <li>
            <a href="/runs/{run.runId}?project={data.projectId}" class="-mx-2 flex items-center gap-3.5 rounded-lg px-2 py-2.5 hover:bg-subtle">
              <span class="flex size-8 shrink-0 items-center justify-center rounded-lg {look.tile}"><Icon name={look.icon} /></span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] text-fg-muted">
                  <span class="mr-1 font-medium {look.text}">{look.label}</span>
                  {run.branch} · {run.commitSha.slice(0, 7)}
                </span>
                <span class="block truncate text-xs leading-5 text-fg-muted {run.status === 'failed' && run.errorMessage ? 'font-mono' : ''}">
                  {resultDetail(run)}
                </span>
              </span>
              <span class="text-[13px] text-fg-muted tabular-nums max-md:hidden">{formatDuration(run.durationMs)}</span>
              <time datetime={run.createdAt} class="w-14 text-right text-xs whitespace-nowrap text-fg-muted">{shortAge(run.createdAt, data.now)}</time>
            </a>
          </li>
        {/each}
      </ul>
      {#if visible.length < matching.length}
        <p class="flex justify-center py-2">
          <button type="button" onclick={() => (expanded = true)} class="pill-btn pill-btn-ghost max-md:h-11 max-md:w-full max-md:justify-center">
            Show {matching.length - visible.length} more {matching.length - visible.length === 1 ? 'result' : 'results'}
          </button>
        </p>
      {/if}
    </section>
  </div>

  <div class="grid min-w-0 items-start gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-1">
    {#if health && health.flakeRate !== null}
      <section class="card flex flex-col gap-3.5 p-4 md:p-5" aria-labelledby="rate-title">
        <div>
          <h2 id="rate-title" class="text-[13px] text-fg-muted">Problem runs</h2>
          <p class="text-2xl font-medium">{problemRate(health.flakeRate)}</p>
          <p class="text-[13px] text-fg-muted">{limitLabel(health.flakeRate, health.flakeThreshold)}</p>
        </div>
        <DailyChart daily={health.daily} />
      </section>
    {/if}

    {#if latest}
      <section class="card p-4 md:p-5" aria-labelledby="about-title">
        <h2 id="about-title" class="text-[15px] font-semibold">About this test</h2>
        <dl class="mt-3 flex flex-col gap-2.5">
          {#if latest.testFile}{@render fact('File', latest.testFile, true)}{/if}
          {#if data.testHistory.flakyInfo && data.testHistory.flakyInfo.status !== 'resolved'}
            {@render fact('Flaky since', formatDate(data.testHistory.flakyInfo.firstDetected))}
          {/if}
          {#if health?.lastPassedAt}{@render fact('Last passed on the first attempt', formatDate(health.lastPassedAt))}{/if}
          {#if latest.tags?.length}{@render fact('Tags', latest.tags.join(', '))}{/if}
          {#each latest.annotations ?? [] as annotation, i (i)}
            {@render fact(annotation.type, annotation.description || 'Yes')}
          {/each}
        </dl>
      </section>
    {/if}

    {#if health && (health.muted || canMuteThis)}
      {@const note = muteNote(health.muted)}
      <section class="card px-4 py-3.5">
        <h2 class="text-[13px] font-medium">{note.title}</h2>
        <p class="mt-0.5 text-xs text-fg-muted">{note.text}</p>
      </section>
    {/if}
  </div>
</div>

<MuteToast {muting} {action} />
