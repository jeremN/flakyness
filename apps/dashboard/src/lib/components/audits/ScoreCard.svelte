<script lang="ts">
  import { points, scoreChange, scoreLook } from '#lib/audits.js';

  interface Props {
    label: string;
    score: number | null;
    previous?: number | null;
    /** Scores over time, oldest first. `label` says when. */
    history?: { id: string; label: string; score: number | null }[];
  }

  let { label, score, previous, history = [] }: Props = $props();

  const look = $derived(scoreLook(score));
  const change = $derived(scoreChange(score, previous));
  const said = (value: number | null) => (value === null ? 'not measured' : `${points(value)} of 100`);
</script>

<section class="card flex flex-col gap-3.5 p-4 md:p-5" aria-label={label}>
  <div>
    <h2 class="text-[13px] text-fg-muted">{label}</h2>
    {#if score === null}
      <p class="text-2xl font-medium text-fg-muted">Not measured</p>
    {:else}
      <p class="flex items-baseline gap-2">
        <span class="text-2xl font-medium tabular-nums">{points(score)}<span class="sr-only"> of 100</span></span>
        <span class="text-[13px] font-medium {look.text}">{look.label}</span>
      </p>
    {/if}
    {#if change}<p class="text-[13px] text-fg-muted">{change}</p>{/if}
  </div>

  {#if history.length > 1}
    <ol class="mt-auto flex h-16 items-end gap-1" aria-label="{label} over time">
      {#each history as item (item.id)}
        <li class="flex h-full max-w-5 flex-1 flex-col justify-end" title="{item.label}: {said(item.score)}">
          <span class="sr-only">{item.label}: {said(item.score)}</span>
          {#if item.score === null}
            <span class="h-4 rounded-[3px] border border-dashed border-fg-subtle"></span>
          {:else}
            <span class="min-h-[3px] rounded-[3px] {scoreLook(item.score).fill}" style:height="{points(item.score)}%"></span>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
</section>
