<script lang="ts">
  import type { StoppedSuite } from '../../../app.d';
  import Icon from '#lib/components/Icon.svelte';
  import { stoppedSuitesTitle } from '#lib/health.js';
  import { shortDay } from '#lib/verdict.js';

  interface Props {
    suites: StoppedSuite[];
    projectId: string;
  }

  let { suites, projectId }: Props = $props();
</script>

<section class="card flex gap-3.5 p-4 md:px-5" aria-labelledby="stopped-title">
  <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning-text">
    <Icon name="circle-alert" />
  </span>
  <div class="min-w-0 flex-1">
    <h2 id="stopped-title" class="text-sm font-medium">{stoppedSuitesTitle(suites.length)}</h2>
    <p class="text-[13px] text-fg-muted">Other reports still do. Check the job that sends {suites.length === 1 ? 'it' : 'them'}.</p>
    <ul class="mt-1.5">
      {#each suites as suite (suite.lastRunId)}
        <li>
          <a href="/runs/{suite.lastRunId}?project={projectId}" class="-mx-2 flex items-center gap-2.5 rounded-lg px-2 py-[7px] hover:bg-subtle">
            <span class="min-w-0 flex-1">
              <span class="block text-[13px] font-medium">
                {suite.tests} {suite.tests === 1 ? 'test' : 'tests'}, last received {shortDay(suite.lastRunAt)}
              </span>
              <span class="block truncate text-xs text-fg-muted {suite.firstFile ? 'font-mono' : ''}">{suite.firstFile ?? suite.firstTest}</span>
            </span>
            <Icon name="chevron-right" size={15} class="text-fg-subtle" />
          </a>
        </li>
      {/each}
    </ul>
  </div>
</section>
