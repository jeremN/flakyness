<script lang="ts">
  import { enhance } from '$app/forms';
  import { flip } from 'svelte/animate';
  import { fade } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { AttentionTest, AttentionVerdict, ProjectHealth } from '../../../app.d';
  import Icon from '#lib/components/Icon.svelte';
  import MuteToast from '#lib/components/MuteToast.svelte';
  import RecentResults from '#lib/components/RecentResults.svelte';
  import Segments from '#lib/components/Segments.svelte';
  import { ATTENTION_VERDICTS } from '#lib/health.js';
  import { Muting } from '#lib/muting.svelte.js';
  import { attentionReason, verdictLabel, verdictLook } from '#lib/verdict.js';

  interface Props {
    health: ProjectHealth;
    projectId: string;
    canMute: boolean;
  }

  let { health, projectId, canMute }: Props = $props();

  const SHOWN = 5;

  let chosen = $state<AttentionVerdict | 'all'>('all');
  let expanded = $state(false);
  const muting = new Muting();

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

  // `project` stays in the URL so that the form also works without JavaScript.
  const action = $derived(`?project=${projectId}&/setStatus`);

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
        <Segments
          label="Filter by verdict"
          items={filters}
          value={filter}
          onselect={(value) => (chosen = value)}
          class="max-md:hidden"
        />
      {/if}
    </header>

    {#if muting.error}
      <p role="alert" class="mb-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger-text">{muting.error}</p>
    {/if}

    <ul>
      {#each visible as test (test.testName)}
        {@const look = verdictLook(test.verdict)}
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
              <span class="mr-1 font-medium {look.text}">{look.label}</span>
              {attentionReason(test, health.defaultBranch)}
            </p>
            {#if test.lastError}
              <p class="truncate font-mono text-xs leading-5 text-fg-muted" title={test.lastError}>{test.lastError}</p>
            {/if}
          </div>
          <div class="flex items-center justify-between gap-3.5 max-md:ml-[46px] max-md:basis-full">
            <RecentResults recent={test.recent} />
            {#if canMute}
              <span class="flex w-[58px] justify-end">
                {#if test.flakyTestId}
                  {@const id = test.flakyTestId}
                  <form method="POST" {action} use:enhance={muting.submit({ id, testName: test.testName }, 'ignored')}>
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
      <a href="/tests?project={projectId}" class="pill-btn pill-btn-ghost my-2 w-full justify-center max-md:h-11">
        See all tests
      </a>
    {/if}
  </section>
{/if}

<MuteToast {muting} {action} />
