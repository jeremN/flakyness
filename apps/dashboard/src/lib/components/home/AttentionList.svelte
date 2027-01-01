<script lang="ts">
  import { enhance } from '$app/forms';
  import { flip } from 'svelte/animate';
  import { fade } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { AttentionTest, AttentionVerdict, ProjectHealth } from '../../../app.d';
  import Icon from '#lib/components/Icon.svelte';
  import type { IconName } from '#lib/icons.js';
  import { ATTENTION_VERDICTS, attentionReason, recentLabel } from '#lib/health.js';
  import { verdictLabel } from '#lib/verdict.js';

  interface Props {
    health: ProjectHealth;
    projectId: string;
    canMute: boolean;
  }

  let { health, projectId, canMute }: Props = $props();

  const SHOWN = 5;
  const UNDO_MS = 8000;

  const LOOK: Record<AttentionVerdict, { icon: IconName; text: string; tile: string }> = {
    broken: { icon: 'circle-x', text: 'text-danger-text', tile: 'bg-danger-soft text-danger-text' },
    failing: { icon: 'circle-alert', text: 'text-danger-text', tile: 'bg-danger-soft text-danger-text' },
    flaky: { icon: 'shuffle', text: 'text-warning-text', tile: 'bg-warning-soft text-warning-text' },
  };
  // Height as well as colour tells the results apart.
  const TICK: Record<string, string> = {
    passed: 'h-2 bg-track',
    flaky: 'h-4 bg-warning',
    failed: 'h-6 bg-danger',
  };

  let chosen = $state<AttentionVerdict | 'all'>('all');
  let expanded = $state(false);
  let muted = $state<{ id: string; testName: string } | null>(null);
  let muteError = $state<string | null>(null);

  const total = $derived(ATTENTION_VERDICTS.reduce((sum, v) => sum + health.attentionCounts[v], 0));
  const filters = $derived([
    { value: 'all' as const, label: 'All', count: total },
    ...ATTENTION_VERDICTS.filter((v) => health.attentionCounts[v] > 0).map((v) => ({
      value: v,
      label: verdictLabel(v),
      count: health.attentionCounts[v],
    })),
  ]);
  // Muting the last test of a kind removes its filter: fall back to all.
  const filter = $derived(filters.some((f) => f.value === chosen) ? chosen : 'all');
  const matching = $derived(
    filter === 'all' ? health.attention : health.attention.filter((t) => t.verdict === filter)
  );
  const visible = $derived(expanded ? matching : matching.slice(0, SHOWN));
  const matchingTotal = $derived(filter === 'all' ? total : health.attentionCounts[filter]);

  // The check is drawn only when the list empties in front of the reader, not
  // on every visit to a healthy project.
  let hadProblems = $state(false);
  $effect(() => {
    if (total > 0) hadProblems = true;
  });

  const motion = $derived(prefersReducedMotion.current ? 0 : 200);

  // The background of the chosen filter slides to the next one.
  let strip = $state<HTMLElement>();
  let thumb = $state<{ x: number; width: number } | null>(null);
  $effect(() => {
    void filters;
    const button = strip?.querySelector<HTMLElement>(`[data-filter="${filter}"]`);
    if (button) thumb = { x: button.offsetLeft, width: button.offsetWidth };
  });

  $effect(() => {
    if (!muted) return;
    const timer = setTimeout(() => (muted = null), UNDO_MS);
    return () => clearTimeout(timer);
  });

  // `project` stays in the URL so that the form also works without JavaScript.
  const action = $derived(`?project=${projectId}&/setStatus`);

  function submitStatus(test: { id: string; testName: string }, mute: boolean) {
    return () =>
      async ({ result, update }: { result: { type: string; data?: Record<string, unknown> }; update: () => Promise<void> }) => {
        const failed = result.type !== 'success';
        muteError = failed ? String(result.data?.message ?? 'Failed to update status') : null;
        muted = mute && !failed ? test : null;
        await update();
      };
  }

  const testHref = (test: AttentionTest) => `/tests/${encodeURIComponent(test.testName)}?project=${projectId}`;
</script>

{#if total === 0}
  <section class="card flex flex-col items-center px-6 py-14 text-center">
    <span class="mb-3 flex size-11 items-center justify-center rounded-xl bg-success-soft text-success-text">
      <Icon name="check" size={20} drawn={hadProblems} />
    </span>
    <h2 class="text-base font-medium">Nothing needs attention</h2>
    <p class="mt-1 text-[13px] text-fg-muted">
      No {health.muted.total > 0 ? 'unmuted ' : ''}broken, failing or unstable test in the last {health.windowDays} days.
    </p>
  </section>
{:else}
  <section class="card px-4 pt-4 pb-2 md:px-5" aria-labelledby="attention-title">
    <header class="flex min-h-[34px] items-center justify-between gap-4 pb-1.5">
      <h2 id="attention-title" class="text-[15px] font-semibold">Needs attention</h2>
      {#if filters.length > 2}
        <div
          bind:this={strip}
          role="group"
          aria-label="Filter by verdict"
          class="relative flex rounded-lg bg-subtle p-[3px] max-md:hidden"
        >
          {#if thumb}
            <span
              aria-hidden="true"
              class="absolute inset-y-[3px] left-0 rounded-md border border-edge bg-raised transition-[translate,width] duration-200 ease-(--ease-ui)"
              style:width="{thumb.width}px"
              style:translate="{thumb.x}px"
            ></span>
          {/if}
          {#each filters as f (f.value)}
            <button
              type="button"
              data-filter={f.value}
              aria-pressed={filter === f.value}
              onclick={() => (chosen = f.value)}
              class="relative h-7 cursor-pointer rounded-md px-2.5 text-[13px] font-medium transition-colors
                {filter === f.value ? 'text-fg' : 'text-fg-muted hover:text-fg'}"
            >
              {f.label} <span class="ml-0.5 text-xs text-fg-subtle tabular-nums">{f.count}</span>
            </button>
          {/each}
        </div>
      {/if}
    </header>

    {#if muteError}
      <p role="alert" class="mb-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger-text">{muteError}</p>
    {/if}

    <ul>
      {#each visible as test (test.testName)}
        {@const look = LOOK[test.verdict]}
        <li
          class="flex flex-wrap items-center gap-x-3.5 gap-y-2 py-[11px] md:flex-nowrap"
          animate:flip={{ duration: motion }}
          out:fade={{ duration: motion }}
        >
          <span class="flex size-8 shrink-0 items-center justify-center self-start rounded-lg md:self-center {look.tile}">
            <Icon name={look.icon} />
          </span>
          <div class="min-w-0 flex-1 basis-0">
            <a href={testHref(test)} class="line-clamp-2 text-sm font-medium break-words hover:underline">
              {test.testName}
            </a>
            <p class="text-[13px] text-fg-muted">
              <span class="mr-1 font-medium {look.text}">{verdictLabel(test.verdict)}</span>
              {attentionReason(test, health.defaultBranch)}
            </p>
            {#if test.lastError}
              <p class="truncate font-mono text-xs leading-5 text-fg-muted" title={test.lastError}>{test.lastError}</p>
            {/if}
          </div>
          <div class="flex items-center justify-between gap-3.5 max-md:ml-[46px] max-md:basis-full">
            <span
              role="img"
              aria-label={recentLabel(test.recent)}
              title={recentLabel(test.recent)}
              class="flex h-6 w-[93px] items-end gap-[3px] md:justify-end"
            >
              {#each test.recent as status, i (i)}
                <span class="w-[5px] rounded-[2px] {TICK[status]}"></span>
              {/each}
            </span>
            {#if canMute}
              <span class="flex w-[58px] justify-end">
                {#if test.flakyTestId}
                  {@const id = test.flakyTestId}
                  <form method="POST" {action} use:enhance={submitStatus({ id, testName: test.testName }, true)}>
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="status" value="ignored" />
                    <button type="submit" class="pill-btn pill-btn-ghost" aria-label="Mute {test.testName}">Mute</button>
                  </form>
                {/if}
              </span>
            {/if}
          </div>
        </li>
      {/each}
    </ul>

    {#if visible.length < matching.length}
      <button
        type="button"
        onclick={() => (expanded = true)}
        class="pill-btn pill-btn-ghost my-2 w-full justify-center max-md:h-11"
      >
        Show all {matching.length} tests
      </button>
    {:else if matching.length < matchingTotal}
      <a href="/analysis?project={projectId}" class="pill-btn pill-btn-ghost my-2 w-full justify-center max-md:h-11">
        See all tests
      </a>
    {/if}
  </section>
{/if}

<div role="status" class="fixed inset-x-4 bottom-4 z-30 md:left-auto md:w-96">
  {#if muted}
    <div
      class="toast flex items-center gap-3 rounded-xl border border-edge bg-surface py-2 pr-2 pl-4 text-[13px] shadow-lg"
      out:fade={{ duration: motion }}
    >
      <span class="min-w-0 flex-1 truncate">Muted {muted.testName}</span>
      <form method="POST" {action} use:enhance={submitStatus(muted, false)}>
        <input type="hidden" name="id" value={muted.id} />
        <input type="hidden" name="status" value="active" />
        <button type="submit" class="pill-btn pill-btn-ghost">Undo</button>
      </form>
    </div>
  {/if}
</div>

<style>
  .toast {
    transition:
      opacity 400ms ease,
      translate 400ms ease;

    @starting-style {
      opacity: 0;
      translate: 0 100%;
    }
  }
</style>
