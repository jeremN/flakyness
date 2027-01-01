<script lang="ts">
  import type { TestRun } from '../../../app.d';
  import { runCounts } from '#lib/runs.js';

  interface Props {
    run: Pick<TestRun, 'passed' | 'failed' | 'flaky' | 'skipped'>;
  }

  let { run }: Props = $props();

  const parts = $derived(
    [
      { count: run.failed, colour: 'bg-danger' },
      { count: run.flaky, colour: 'bg-warning' },
      { count: run.passed, colour: 'bg-success' },
      { count: run.skipped, colour: 'bg-track' },
    ].filter((part) => part.count > 0)
  );
</script>

<!-- The least width keeps one failure visible among thousands of tests. -->
<span role="img" aria-label={runCounts(run)} class="flex h-3 gap-[3px]">
  {#each parts as { count, colour } (colour)}
    <span class="min-w-2 basis-0 rounded-[3px] {colour}" style:flex-grow={count}></span>
  {:else}
    <span class="flex-1 rounded-[3px] bg-track"></span>
  {/each}
</span>
