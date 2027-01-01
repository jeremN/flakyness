<script lang="ts">
  import type { TestRun } from '../../../app.d';
  import Icon from '#lib/components/Icon.svelte';
  import { runOutcome, shortAge } from '#lib/health.js';

  interface Props {
    runs: TestRun[];
    projectId: string;
    now: number;
  }

  let { runs, projectId, now }: Props = $props();
</script>

<section class="card px-4 pt-4 pb-2 md:px-5" aria-labelledby="runs-title">
  <header class="flex items-center justify-between pb-1">
    <h2 id="runs-title" class="text-[15px] font-semibold">Latest runs</h2>
    <a
      href="/runs?project={projectId}"
      aria-label="View all runs"
      class="-mr-2 rounded-md px-2 py-1 text-[13px] font-medium text-fg-muted hover:text-fg"
    >
      View all
    </a>
  </header>
  <ul>
    {#each runs as run (run.id)}
      {@const outcome = runOutcome(run)}
      <li>
        <a
          href="/runs/{run.id}?project={projectId}"
          class="-mx-2 flex items-center gap-2.5 rounded-lg px-2 py-[7px] hover:bg-subtle"
        >
          <Icon name={outcome.ok ? 'check' : 'x'} class={outcome.ok ? 'text-success-text' : 'text-danger-text'} />
          <span class="min-w-0 flex-1">
            <span class="block text-[13px] font-medium">{outcome.label}</span>
            <span class="block truncate text-xs text-fg-muted">{run.branch} · {run.commitSha.slice(0, 7)}</span>
          </span>
          <time datetime={run.createdAt} class="text-xs whitespace-nowrap text-fg-muted">{shortAge(run.createdAt, now)}</time>
        </a>
      </li>
    {/each}
  </ul>
</section>
