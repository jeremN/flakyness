<script lang="ts">
  import type { PageData } from './$types';
  import TestsTabs from '#lib/components/TestsTabs.svelte';
  import { formatDate } from '#lib/format.js';
  import { verdictBadgeClass, verdictLabel, verdictReason, verdictSummary } from '#lib/verdict.js';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const tests = $derived.by(() => {
    const all = data.analysis?.allTests ?? [];
    const wanted = data.query.toLowerCase();
    return wanted ? all.filter((t) => `${t.testName} ${t.testFile}`.toLowerCase().includes(wanted)) : all;
  });
</script>

<svelte:head>
  <title>Analysis | Flackyness</title>
</svelte:head>

<!-- Header -->
<div class="mb-8">
  <h1 class="text-2xl font-bold text-fg mb-1">Analysis</h1>
  {#if data.currentProject}
    <p class="text-muted">Project: {data.currentProject.name}</p>
  {/if}
</div>

<TestsTabs projectId={data.currentProject?.id} />

<!-- Controls -->
<div class="card p-6 mb-6">
  <form method="GET" class="flex flex-wrap items-end gap-4">
    {#if data.currentProject}
      <input type="hidden" name="project" value={data.currentProject.id} />
    {/if}
    <div>
      <label for="q" class="block text-xs text-muted uppercase tracking-wider mb-2 font-medium">
        Name or file
      </label>
      <input
        id="q"
        name="q"
        type="search"
        value={data.query}
        class="w-56 bg-surface border border-subtle rounded-xl px-3 py-2.5 text-sm text-fg focus:ring-2 focus:ring-link focus:border-transparent"
      />
    </div>
    <div>
      <label for="days" class="block text-xs text-muted uppercase tracking-wider mb-2 font-medium">
        Window (days)
      </label>
      <input
        id="days"
        name="days"
        type="number"
        min="1"
        max="90"
        value={data.days}
        class="w-32 bg-surface border border-subtle rounded-xl px-3 py-2.5 text-sm text-fg focus:ring-2 focus:ring-link focus:border-transparent"
      />
    </div>
    <div>
      <label for="threshold" class="block text-xs text-muted uppercase tracking-wider mb-2 font-medium">
        Threshold
      </label>
      <input
        id="threshold"
        name="threshold"
        type="number"
        min="0"
        max="1"
        step="0.01"
        value={data.threshold}
        class="w-32 bg-surface border border-subtle rounded-xl px-3 py-2.5 text-sm text-fg focus:ring-2 focus:ring-link focus:border-transparent"
      />
    </div>
    <button type="submit" class="pill-btn pill-btn-primary">
      Analyze
    </button>
  </form>
</div>

{#if !data.analysis}
  <div class="card p-12 flex flex-col items-center justify-center text-center">
    <div class="icon-circle icon-circle-purple mb-4 w-16 h-16 text-2xl">📭</div>
    <h3 class="text-lg font-semibold text-fg mb-2">No Project Selected</h3>
    <p class="text-muted">Select a project to run a real-time flakiness analysis.</p>
  </div>
{:else}
  <p class="text-muted mb-4">
    {data.analysis.flakyTests.length} of {data.analysis.allTests.length} tests flaky at &ge;{(data.analysis.threshold * 100).toFixed(0)}% over {data.analysis.windowDays} days
  </p>

  {#if data.analysis.allTests.length > 0}
    <p class="text-muted text-sm mb-4">
      Health verdict (preview): {verdictSummary(data.analysis.allTests)}. It compares results on the
      same commit and on <span class="font-mono">{data.analysis.defaultBranch}</span>, and does not
      affect quarantine or notifications.
    </p>
  {/if}

  {#if data.analysis.allTests.length === 0}
    <div class="card p-12 flex flex-col items-center justify-center text-center">
      <div class="icon-circle icon-circle-green mb-4 w-16 h-16 text-2xl">🎉</div>
      <h3 class="text-lg font-semibold text-fg mb-2">No tests found.</h3>
      <p class="text-muted">No test runs fall within this window yet.</p>
    </div>
  {:else if tests.length === 0}
    <div class="card p-12 text-center">
      <h3 class="text-lg font-semibold text-fg mb-2">No test matches “{data.query}”</h3>
      <p class="text-muted">A test shows up here once it has enough runs in this window.</p>
    </div>
  {:else}
    {#if data.query}
      <p class="text-muted text-sm mb-4">Showing {tests.length} matching “{data.query}”.</p>
    {/if}
    <div class="card overflow-x-auto">
      <table class="w-full">
        <thead>
          <tr class="text-left text-xs text-muted uppercase tracking-wider border-b border-subtle-light bg-subtle">
            <th class="py-4 px-4 font-medium">Test Name</th>
            <th class="py-4 px-4 font-medium">File</th>
            <th class="py-4 px-4 font-medium">Runs</th>
            <th class="py-4 px-4 font-medium">Passed</th>
            <th class="py-4 px-4 font-medium">Failed</th>
            <th class="py-4 px-4 font-medium">Flaky</th>
            <th class="py-4 px-4 font-medium">Flake Rate</th>
            <th class="py-4 px-4 font-medium">Verdict</th>
            <th class="py-4 px-4 font-medium">Last Seen</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-hair">
          {#each tests as test}
            <tr class="hover:bg-subtle transition-colors">
              <td class="py-4 px-4 max-w-md">
                <a
                  href="/tests/{encodeURIComponent(test.testName)}?project={data.currentProject?.id}"
                  class="text-link font-medium hover:underline"
                >
                  {test.testName}
                </a>
                {#if test.isFlaky}
                  <span class="badge badge-orange ml-2 uppercase">Flaky</span>
                {/if}
              </td>
              <td class="py-4 px-4 text-muted font-mono text-sm max-w-xs truncate">
                {test.testFile}
              </td>
              <td class="py-4 px-4 text-muted">
                {test.totalRuns}
              </td>
              <td class="py-4 px-4 text-muted">
                {test.passCount}
              </td>
              <td class="py-4 px-4 text-muted">
                {test.failCount}
              </td>
              <td class="py-4 px-4 text-muted">
                {test.flakyCount}
              </td>
              <td class="py-4 px-4">
                <div class="flex items-center gap-3">
                  <div class="w-16 bg-track rounded-full h-1.5 overflow-hidden">
                    <div
                      class="bg-warning h-full rounded-full"
                      style="width: {Math.min(test.flakeRate * 100, 100)}%"
                    ></div>
                  </div>
                  <span class="text-sm font-semibold text-fg">
                    {(test.flakeRate * 100).toFixed(1)}%
                  </span>
                </div>
              </td>
              <td class="py-4 px-4">
                <span class="badge {verdictBadgeClass(test.verdict)}">{verdictLabel(test.verdict)}</span>
                {#if verdictReason(test, data.analysis.defaultBranch)}
                  <p class="text-xs text-muted mt-1">{verdictReason(test, data.analysis.defaultBranch)}</p>
                {/if}
              </td>
              <td class="py-4 px-4 text-muted text-sm">
                {formatDate(test.lastSeen)}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
{/if}
