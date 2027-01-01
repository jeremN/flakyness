<script lang="ts">
  import type { ProjectHealth } from '../../../app.d';
  import { dayLabel, shortDay } from '#lib/health.js';

  interface Props {
    daily: ProjectHealth['daily'];
  }

  let { daily }: Props = $props();

  const CHART_HEIGHT = 112;

  const today = $derived(daily[daily.length - 1]);
  const problems = (day: ProjectHealth['daily'][number]) => (day.failed ?? 0) + (day.retried ?? 0);
  // At least 4, so that one retry on a calm week does not fill the chart.
  const top = $derived(Math.max(4, ...daily.map(problems)));
  // A problem never rounds down to nothing.
  const barHeight = (count: number) => Math.max(6, Math.round((count / top) * (CHART_HEIGHT - 3)));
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

  <ol class="flex items-end gap-1" style:height="{CHART_HEIGHT}px" aria-label="Problems per day">
    {#each daily as day (day.date)}
      <li class="flex h-full flex-1 flex-col justify-end gap-[3px]" title={dayLabel(day)}>
        <span class="sr-only">{dayLabel(day)}</span>
        {#if day.failed === null}
          <span class="h-4 rounded-[3px] border border-dashed border-fg-subtle"></span>
        {:else if problems(day) === 0}
          <span class="h-[3px] rounded-full bg-track"></span>
        {:else}
          {#if day.retried}
            <span class="rounded-[3px] bg-warning" style:height="{barHeight(day.retried)}px"></span>
          {/if}
          {#if day.failed}
            <span class="rounded-[3px] bg-danger" style:height="{barHeight(day.failed)}px"></span>
          {/if}
        {/if}
      </li>
    {/each}
  </ol>

  <div class="flex justify-between text-xs text-fg-muted" aria-hidden="true">
    <span>{shortDay(daily[0].date)}</span>
    <span>{shortDay(daily[Math.floor((daily.length - 1) / 2)].date)}</span>
    <span>{shortDay(today.date)}</span>
  </div>

  <div class="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-fg-muted" aria-hidden="true">
    <span class="flex items-center gap-1.5"><span class="size-[7px] rounded-full bg-danger"></span>Failures</span>
    <span class="flex items-center gap-1.5"><span class="size-[7px] rounded-full bg-warning"></span>On retry</span>
    <span class="flex items-center gap-1.5">
      <span class="size-2 rounded-full border border-dashed border-fg-subtle"></span>No runs
    </span>
  </div>
</section>
