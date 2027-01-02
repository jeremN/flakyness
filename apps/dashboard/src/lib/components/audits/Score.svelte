<script lang="ts">
  import { points, scoreLook } from '#lib/audits.js';

  interface Props {
    label: string;
    score: number | null;
    /** The number at the far end, for scores one under the other. */
    spread?: boolean;
    class?: string;
  }

  let { label, score, spread = false, class: className = '' }: Props = $props();

  const look = $derived(scoreLook(score));
</script>

<span class="flex items-center gap-1.5 text-[13px] max-md:text-xs whitespace-nowrap {className}" title={look.label}>
  <span class="size-[7px] shrink-0 rounded-full {look.fill}"></span>
  <span class="text-fg-muted">{label}</span>
  <span class="font-medium tabular-nums {spread ? 'ml-auto' : ''}">
    {#if score === null}<span aria-hidden="true">–</span><span class="sr-only">{look.label}</span>{:else}{points(score)}{/if}
  </span>
</span>
