<script lang="ts">
  import type { PageData } from './$types';
  import Chart from '#lib/components/Chart.svelte';
  import ErrorState from '#lib/components/ErrorState.svelte';
  import { invalidateAll } from '$app/navigation';
  import { MediaQuery } from 'svelte/reactivity';
  import type { EChartsOption } from 'echarts';
  import {
    statusBadgeClass as getStatusBadgeClass,
    trendDirectionLabel,
    trendDirectionBadgeClass,
  } from '#lib/status.js';
  import { formatDateTime, formatDuration, trendTooltipLabel } from '#lib/format.js';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  // ECharts draws on a canvas, so CSS variables cannot reach it: pick the
  // colours here, and again when the system theme changes.
  const dark = new MediaQuery('prefers-color-scheme: dark');
  const chartColors = $derived(
    dark.current
      ? { surface: '#242424', text: '#ededed', label: '#aeaeb3', line: '#3a3a3a', grid: '#262626', series: '#f0b232' }
      : { surface: '#ffffff', text: '#18181b', label: '#535358', line: '#d4d4d8', grid: '#f4f4f5', series: '#d98a0b' }
  );

  const statCards = $derived([
    { label: 'Total Runs', value: data.testHistory.stats.totalRuns, color: 'purple' },
    { label: 'Passed', value: data.testHistory.stats.passed, color: 'green' },
    { label: 'Failed', value: data.testHistory.stats.failed, color: 'red' },
    { label: 'Flaky', value: data.testHistory.stats.flaky, color: 'orange' },
    { label: 'Skipped', value: data.testHistory.stats.skipped, color: 'gray' },
    { label: 'Avg Duration', value: formatDuration(data.testHistory.stats.avgDuration), color: 'blue' },
  ]);

  // A day with no runs (`flakeRate: null`) must render as a gap in the
  // line, not a flat 0% — that flat line is exactly the lie plan 028 exists
  // to remove. `connectNulls` is left at its default (false/unset) so
  // ECharts breaks the line across the gap instead of bridging it.
  const trendChartOptions: EChartsOption = $derived(data.testTrend ? {
    tooltip: {
      trigger: 'axis',
      backgroundColor: chartColors.surface,
      borderColor: chartColors.line,
      textStyle: { color: chartColors.text },
      formatter: (params: unknown) => {
        const p = params as Array<{ name: string; value: number | null }>;
        const value = p[0]?.value ?? null;
        return `${p[0].name}<br/>Flake Rate: <b>${trendTooltipLabel(value)}</b>`;
      },
    },
    grid: {
      left: '3%',
      right: '4%',
      bottom: '3%',
      top: '10%',
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      data: data.testTrend.trend.map((bucket) => bucket.date),
      boundaryGap: false,
      axisLine: { lineStyle: { color: chartColors.line } },
      axisLabel: { color: chartColors.label },
    },
    yAxis: {
      type: 'value',
      axisLabel: {
        formatter: '{value}%',
        color: chartColors.label,
      },
      axisLine: { show: false },
      splitLine: { lineStyle: { color: chartColors.grid } },
      min: 0,
    },
    series: [
      {
        name: 'Flake Rate',
        type: 'line',
        smooth: true,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: {
          color: chartColors.series,
          width: 3,
        },
        itemStyle: {
          color: chartColors.series,
          borderColor: chartColors.surface,
          borderWidth: 2,
        },
        data: data.testTrend.trend.map((bucket) =>
          bucket.flakeRate === null ? null : Math.round(bucket.flakeRate * 1000) / 10
        ),
      },
    ],
  } : {});
</script>

<svelte:head>
  <title>{data.testHistory.testName} | Flackyness</title>
</svelte:head>

<!-- Back button -->
<a href="/flaky?project={data.projectId}" class="inline-flex items-center gap-2 text-muted hover:text-fg mb-6 transition-colors text-sm font-medium">
  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/>
  </svg>
  Back to Flaky Tests
</a>

<!-- Header -->
<div class="mb-8">
  <h1 class="text-2xl font-bold text-fg mb-1">{data.testHistory.testName}</h1>
  {#if data.testHistory.flakyInfo}
    <p class="text-muted font-mono text-sm">{data.testHistory.flakyInfo.testFile}</p>
  {/if}
</div>

<!-- Stats -->
<div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-8">
  {#each statCards as stat}
    <div class="card p-4">
      <div class="text-2xl font-bold mb-1 {stat.color === 'green' ? 'text-success-text' : stat.color === 'red' ? 'text-danger-text' : stat.color === 'orange' ? 'text-warning-text' : stat.color === 'gray' ? 'text-fg-subtle' : 'text-fg'}">
        {stat.value}
      </div>
      <div class="text-sm text-muted">{stat.label}</div>
    </div>
  {/each}
</div>

<!-- Flake Rate Trend -->
{#if data.testTrend}
  <div class="card p-6 mb-8">
    <div class="flex justify-between items-center mb-4">
      <h2 class="text-sm font-semibold text-muted uppercase tracking-wider">
        Flake Rate Trend ({data.testTrend.days} Days)
      </h2>
      <span class="badge {trendDirectionBadgeClass(data.testTrend.direction)}">
        {trendDirectionLabel(data.testTrend.direction)}
      </span>
    </div>
    <Chart options={trendChartOptions} height="240px" />
  </div>
{:else if data.trendFailed}
  <div class="card p-6 mb-8">
    <h2 class="text-sm font-semibold text-muted uppercase tracking-wider mb-4">Flake Rate Trend</h2>
    <ErrorState message="Couldn't load the flake-rate trend." onRetry={() => invalidateAll()} />
  </div>
{/if}

<!-- Flaky Info -->
{#if data.testHistory.flakyInfo}
  <div class="card p-6 mb-8 border-l-4 border-l-warning">
    <div class="flex items-center gap-3">
      <div class="icon-circle icon-circle-orange">
        ⚡
      </div>
      <div>
        <h2 class="font-semibold text-fg">This test is marked as flaky</h2>
        <p class="text-muted text-sm">
          Flake rate: <span class="font-semibold text-warning-text">{(parseFloat(data.testHistory.flakyInfo.flakeRate) * 100).toFixed(1)}%</span> • 
          First detected: {formatDateTime(data.testHistory.flakyInfo.firstDetected)}
        </p>
      </div>
    </div>
  </div>
{/if}

<!-- Run History -->
<div class="card overflow-x-auto">
  <div class="p-4 border-b border-subtle-light bg-subtle">
    <h2 class="text-sm font-semibold text-muted uppercase tracking-wider">Run History</h2>
  </div>
  
  <table class="w-full">
    <thead>
      <tr class="text-left text-xs text-muted uppercase tracking-wider border-b border-subtle-light">
        <th class="py-3 px-4 font-medium">Status</th>
        <th class="py-3 px-4 font-medium">Branch</th>
        <th class="py-3 px-4 font-medium">Commit</th>
        <th class="py-3 px-4 font-medium">Duration</th>
        <th class="py-3 px-4 font-medium">Retries</th>
        <th class="py-3 px-4 font-medium">Date</th>
      </tr>
    </thead>
    <tbody class="divide-y divide-hair">
      {#each data.testHistory.history as run}
        <tr class="hover:bg-subtle transition-colors">
          <td class="py-4 px-4">
            <span class="badge {getStatusBadgeClass(run.status)} uppercase">
              {run.status}
            </span>
            {#if run.tags && run.tags.length > 0}
              {#each run.tags as tag}
                <span class="badge badge-purple ml-1">{tag}</span>
              {/each}
            {/if}
          </td>
          <td class="py-4 px-4 font-mono text-sm font-medium">{run.branch}</td>
          <td class="py-4 px-4 font-mono text-muted text-sm">{run.commitSha.slice(0, 7)}</td>
          <td class="py-4 px-4 text-muted">{formatDuration(run.durationMs)}</td>
          <td class="py-4 px-4 text-muted">{run.retryCount}</td>
          <td class="py-4 px-4 text-muted text-sm">{formatDateTime(run.createdAt)}</td>
        </tr>
        {#if run.errorMessage}
          <tr class="bg-danger-soft">
            <td colspan="6" class="py-3 px-4">
              <pre class="text-danger-text text-xs font-mono whitespace-pre-wrap">{run.errorMessage}</pre>
            </td>
          </tr>
        {/if}
        {#if run.annotations && run.annotations.length > 0}
          <tr class="bg-subtle">
            <td colspan="6" class="py-2 px-4">
              <div class="flex flex-col gap-1 text-xs text-muted">
                {#each run.annotations as annotation}
                  <span><span class="font-medium">{annotation.type}</span>{annotation.description ? `: ${annotation.description}` : ''}</span>
                {/each}
              </div>
            </td>
          </tr>
        {/if}
      {/each}
    </tbody>
  </table>
</div>
