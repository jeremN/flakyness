<script lang="ts">
  import { recentLabel } from '#lib/health.js';

  let { recent }: { recent: string[] } = $props();

  // Height as well as colour tells the results apart.
  const TICK: Record<string, string> = {
    passed: 'h-2 bg-track',
    flaky: 'h-4 bg-warning',
    failed: 'h-6 bg-danger',
  };
</script>

{#if recent.length > 0}
  <span
    role="img"
    aria-label={recentLabel(recent)}
    title={recentLabel(recent)}
    class="flex h-6 w-[93px] items-end gap-[3px] md:justify-end"
  >
    {#each recent as status, i (i)}
      <span class="w-[5px] rounded-[2px] {TICK[status]}"></span>
    {/each}
  </span>
{:else}
  <span class="h-6 w-[93px]"></span>
{/if}
