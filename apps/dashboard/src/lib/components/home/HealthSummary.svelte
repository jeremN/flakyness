<script lang="ts">
  import type { ProjectHealth, Verdict } from '../../../app.d';
  import { healthHeadline, lastRunLabel } from '#lib/health.js';
  import { verdictLabel } from '#lib/verdict.js';

  interface Props {
    health: ProjectHealth;
    now: number;
  }

  let { health, now }: Props = $props();

  const COLORS: Record<Verdict, string> = {
    broken: 'bg-danger',
    failing: 'bg-danger-2',
    flaky: 'bg-warning',
    healthy: 'bg-success',
    'insufficient-data': 'bg-track',
  };

  const parts = $derived(
    (Object.keys(COLORS) as Verdict[])
      .map((verdict) => ({ verdict, count: health.counts[verdict] }))
      .filter(({ count }) => count > 0)
  );
</script>

<section class="card flex flex-col gap-5 p-4 md:p-6" aria-labelledby="health-headline">
  <div class="flex flex-col gap-1">
    <p class="text-[13px] text-fg-muted">Health on {health.defaultBranch}</p>
    <h2 id="health-headline" class="text-2xl font-medium tracking-tight text-balance md:text-[30px] md:leading-9">
      {healthHeadline(health)}
    </h2>
    <p class="text-[13px] text-fg-muted">
      {health.totalTests}
      {health.totalTests === 1 ? 'test' : 'tests'} over the last {health.windowDays} days
      {#if health.lastRunAt}
        <span class="md:hidden">· {lastRunLabel(health.lastRunAt, now)}</span>
      {/if}
    </p>
  </div>

  {#if parts.length > 0}
    <div class="flex h-3 gap-[3px]" aria-hidden="true">
      {#each parts as { verdict, count } (verdict)}
        <span class="min-w-1.5 basis-0 rounded-[3px] {COLORS[verdict]}" style:flex-grow={count}></span>
      {/each}
    </div>

    <dl class="grid auto-cols-fr grid-flow-col gap-2">
      {#each parts as { verdict, count } (verdict)}
        <div class="flex flex-col-reverse justify-end">
          <dt class="flex items-center gap-1.5 text-[13px] text-fg-muted">
            <span class="size-[7px] shrink-0 rounded-full {COLORS[verdict]}"></span>
            {verdictLabel(verdict)}
          </dt>
          <dd class="text-[22px] font-medium">{count}</dd>
        </div>
      {/each}
    </dl>
  {/if}
</section>
