<script lang="ts">
  import type { ProjectHealth } from '../../../app.d';
  import DailyChart from '#lib/components/DailyChart.svelte';

  interface Props {
    daily: ProjectHealth['daily'];
  }

  let { daily }: Props = $props();

  const today = $derived(daily[daily.length - 1]);
  const problems = (day: ProjectHealth['daily'][number]) => (day.failed ?? 0) + (day.retried ?? 0);
</script>

<section class="card flex flex-col gap-3.5 p-4 md:p-5" aria-labelledby="daily-title">
  <div>
    <h2 id="daily-title" class="text-[13px] text-fg-muted">Problems today</h2>
    {#if today.failed === null || today.retried === null}
      <p class="text-2xl font-medium text-fg-muted">No runs yet</p>
    {:else}
      <p class="text-2xl font-medium">{problems(today)}</p>
      <p class="text-[13px] text-fg-muted">
        {today.failed} {today.failed === 1 ? 'failure' : 'failures'}, {today.retried} passed on retry
      </p>
    {/if}
  </div>

  <DailyChart {daily} />
</section>
