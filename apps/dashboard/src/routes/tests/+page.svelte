<script lang="ts">
  import type { PageData } from './$types';
  import { page } from '$app/state';
  import { untrack } from 'svelte';
  import Icon from '#lib/components/Icon.svelte';
  import MuteToast from '#lib/components/MuteToast.svelte';
  import RecentResults from '#lib/components/RecentResults.svelte';
  import Segments from '#lib/components/Segments.svelte';
  import MuteButton from '#lib/components/tests/MuteButton.svelte';
  import { shortAge } from '#lib/health.js';
  import { formActionHref, withQueryParam } from '#lib/href.js';
  import { Muting } from '#lib/muting.svelte.js';
  import {
    filterTests, firstPage, listReason, moreLabel, PAGE_SIZE, parseState, problemRate, stateFilters,
  } from '#lib/test-list.js';
  import { MUTED_LOOK, verdictLook } from '#lib/verdict.js';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const PERIODS = [7, 14, 30, 90];

  const muting = new Muting();
  let form = $state<HTMLFormElement>();
  let searchField = $state<HTMLInputElement>();

  const current = $derived(parseState(page.url.searchParams.get('state')));
  const urlQuery = $derived(page.url.searchParams.get('q') ?? '');
  // The list follows the field at once. The address follows the field too, a
  // moment later, so it must not write over what is being typed.
  let query = $state(untrack(() => urlQuery));
  $effect(() => {
    const next = urlQuery;
    if (document.activeElement !== searchField) query = next;
  });

  const tests = $derived(data.list?.tests ?? []);
  const filters = $derived(
    stateFilters(tests, current).map((f) => ({
      ...f,
      href: withQueryParam(page.url, 'state', f.value === 'all' ? null : f.value),
    }))
  );
  const matching = $derived(filterTests(tests, current, query));

  let extra = $state(0);
  $effect(() => {
    void [current, query, data.selectedProject?.id];
    extra = 0;
  });
  const shown = $derived(firstPage(matching, current !== 'all' || query.trim() !== '') + extra);
  const visible = $derived(matching.slice(0, shown));
  const hidden = $derived(matching.slice(shown));

  const periods = $derived(
    data.list ? [...new Set([...PERIODS, data.list.windowDays])].sort((a, b) => a - b) : PERIODS
  );
  const action = $derived(formActionHref(page.url, 'setStatus'));
  const testHref = (testName: string) =>
    `/tests/${encodeURIComponent(testName)}?project=${data.selectedProject?.id}`;

  let typing: ReturnType<typeof setTimeout> | undefined;
  function oninput() {
    clearTimeout(typing);
    typing = setTimeout(() => form?.requestSubmit(), 300);
  }
  function clearSearch() {
    query = '';
    searchField?.focus();
    oninput();
  }
</script>

<svelte:head>
  <title>Tests | Flackyness</title>
</svelte:head>

<h1 class="sr-only">Tests</h1>

{#snippet message(icon: 'search' | 'list-checks', title: string, text: string)}
  <div class="flex flex-col items-center px-6 py-14 text-center">
    <span class="mb-3 flex size-11 items-center justify-center rounded-xl bg-subtle text-fg-muted">
      <Icon name={icon} size={20} />
    </span>
    <h2 class="text-base font-medium break-words">{title}</h2>
    <p class="mt-1 text-[13px] text-fg-muted">{text}</p>
  </div>
{/snippet}

{#if !data.list}
  {#if !data.apiError}
    <section class="card">{@render message('list-checks', 'No projects yet', 'Tests show up here once a project receives a report.')}</section>
  {/if}
{:else}
  {@const list = data.list}
  <section class="card px-4 pt-4 pb-2 lg:px-5" aria-label="Tests">
    <div class="flex flex-wrap items-center justify-between gap-3 pb-2 max-lg:flex-col-reverse max-lg:items-stretch">
      <Segments label="Filter by state" items={filters} value={current} class="max-md:-mx-1" />

      <form
        bind:this={form}
        role="search"
        aria-label="This list"
        class="flex gap-2 max-lg:w-full"
        data-sveltekit-keepfocus
        data-sveltekit-noscroll
        data-sveltekit-replacestate
      >
        {#if data.selectedProject}<input type="hidden" name="project" value={data.selectedProject.id} />{/if}
        {#if data.activeTeam}<input type="hidden" name="team" value={data.activeTeam} />{/if}
        {#if current !== 'all'}<input type="hidden" name="state" value={current} />{/if}
        <span class="relative min-w-0 flex-1">
          <Icon name="search" size={15} class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-subtle" />
          <input
            bind:this={searchField}
            bind:value={query}
            {oninput}
            type="search"
            name="q"
            aria-label="Name or file"
            placeholder="Name or file"
            class="h-[34px] w-full rounded-lg border border-edge bg-raised pr-3 pl-[34px] text-[13px] placeholder:text-fg-subtle max-md:h-11 lg:w-[200px]"
          />
        </span>
        <span class="relative">
          <select
            name="days"
            aria-label="Period"
            value={list.windowDays}
            onchange={() => form?.requestSubmit()}
            class="h-[34px] cursor-pointer appearance-none rounded-lg border border-edge bg-raised pr-8 pl-3 text-[13px] font-medium max-md:h-11"
          >
            {#each periods as days (days)}
              <option value={days}>{days === 1 ? 'Last day' : `Last ${days} days`}</option>
            {/each}
          </select>
          <Icon name="chevron-down" size={15} class="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-fg-subtle" />
        </span>
      </form>
    </div>

    {#if muting.error}
      <p role="alert" class="mb-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger-text">{muting.error}</p>
    {/if}

    {#if tests.length === 0}
      {@render message(
        'list-checks',
        list.lastRunAt ? `No test ran in the last ${list.windowDays} days` : 'No tests yet',
        list.lastRunAt ? 'Choose a longer period to see older results.' : 'They show up here after the first report.'
      )}
    {:else if matching.length === 0}
      {#if query.trim()}
        {@render message('search', `No test matches “${query.trim()}”`, 'Check the spelling, or search for a file name.')}
        <p class="-mt-10 pb-12 text-center">
          <button type="button" onclick={clearSearch} class="pill-btn pill-btn-ghost">Clear the search</button>
        </p>
      {:else}
        {@render message('list-checks', 'No test in this state', 'Choose another filter to see the other tests.')}
      {/if}
    {:else}
      <div aria-hidden="true" class="flex gap-x-5 pt-1 text-xs text-fg-muted max-lg:hidden">
        <span class="flex-1">Test</span>
        <span class="w-[93px]">Last results</span>
        <span class="w-[92px] text-right">Problem runs</span>
        <span class="w-[70px] text-right">Last run</span>
        {#if data.canMute}<span class="w-[76px]"></span>{/if}
      </div>
      <ul>
        {#each visible as test (test.testName)}
          {@const look = test.muted ? MUTED_LOOK : verdictLook(test.verdict)}
          <li class="flex flex-wrap items-center gap-x-5 gap-y-2 py-[11px] max-lg:border-hair max-lg:not-first:border-t lg:flex-nowrap">
            <div class="flex min-w-0 flex-1 basis-full gap-3.5 lg:basis-0 lg:items-center">
              <span class="flex size-8 shrink-0 items-center justify-center rounded-lg {look.tile}">
                <Icon name={look.icon} />
              </span>
              <div class="min-w-0 flex-1">
                <a href={testHref(test.testName)} class="line-clamp-2 text-sm font-medium break-words hover:underline">
                  {test.testName}
                </a>
                <p class="text-[13px] text-fg-muted">
                  <span class="mr-1 font-medium {look.text}">{look.label}</span>
                  {listReason(test, list)}
                </p>
                {#if test.testFile}
                  <p class="truncate font-mono text-xs leading-5 text-fg-muted max-lg:hidden" title={test.testFile}>{test.testFile}</p>
                {/if}
              </div>
            </div>
            <div class="flex items-center gap-x-5 max-lg:ml-[46px] max-lg:flex-1 max-lg:justify-between">
              <RecentResults recent={test.recent} />
              <span class="text-right text-[13px] tabular-nums max-lg:ml-auto max-lg:whitespace-nowrap lg:w-[92px] {test.flakeRate ? 'font-medium' : 'text-fg-muted'}">
                {problemRate(test.flakeRate)}
                {#if test.flakeRate !== null}
                  <span class="font-normal text-fg-muted max-lg:block max-lg:text-xs lg:sr-only">problem runs</span>
                {/if}
              </span>
              <span class="w-[70px] text-right text-[13px] text-fg-muted max-lg:hidden">
                <span class="sr-only">Last run</span>
                {test.lastSeen ? shortAge(test.lastSeen, data.now) : 'Unknown'}
              </span>
              {#if data.canMute}
                <span class="flex w-[76px] justify-end {test.flakyTestId && (test.muted || test.verdict !== 'healthy') ? '' : 'max-lg:hidden'}">
                  {#if test.flakyTestId && (test.muted || test.verdict !== 'healthy')}
                    <MuteButton
                      test={{ id: test.flakyTestId, testName: test.testName }}
                      muted={test.muted}
                      {muting}
                      {action}
                    />
                  {/if}
                </span>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
      {#if hidden.length > 0}
        <p class="flex justify-center py-2">
          <button type="button" onclick={() => (extra += PAGE_SIZE)} class="pill-btn pill-btn-ghost max-md:h-11 max-md:w-full max-md:justify-center">
            {moreLabel(hidden)}
          </button>
        </p>
      {/if}
    {/if}
  </section>
{/if}

<MuteToast {muting} {action} />
