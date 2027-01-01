<script lang="ts">
  import type { RunResult } from '../../../app.d';
  import Icon from '#lib/components/Icon.svelte';
  import { formatDuration } from '#lib/format.js';
  import { plainText, resultErrors, resultReason } from '#lib/runs.js';
  import { resultLook } from '#lib/status.js';

  interface Props {
    result: RunResult;
    branch: string;
    testHref: string;
    /** Whether the error is shown from the start. */
    open?: boolean;
  }

  let { result, branch, testHref, open = false }: Props = $props();

  let showStack = $state(false);

  const look = $derived(resultLook(result.status));
  const reason = $derived(resultReason(result, branch));
  const errors = $derived(resultErrors(result));
  const hasStack = $derived(errors.some((error) => error.stack));
  const outputs = $derived(
    [
      { label: 'Output', text: result.failureDetail?.stdout },
      { label: 'Error output', text: result.failureDetail?.stderr },
    ].filter((output): output is { label: string; text: string } => !!output.text)
  );
  const attachments = $derived(result.failureDetail?.attachments ?? []);
  const expandable = $derived(errors.length + outputs.length + attachments.length > 0);
  const notes = $derived([
    ...(result.tags ?? []),
    ...(result.annotations ?? []).map((a) => (a.description ? `${a.type}: ${a.description}` : a.type)),
  ]);
</script>

{#snippet row()}
  <span class="flex size-8 shrink-0 items-center justify-center rounded-lg {look.tile}"><Icon name={look.icon} /></span>
  <span class="min-w-0 flex-1">
    {#if expandable}
      <span class="block text-sm font-medium break-words">{result.testName}</span>
    {:else}
      <a href={testHref} class="block text-sm font-medium break-words hover:underline">{result.testName}</a>
    {/if}
    <span class="block text-[13px] text-fg-muted">
      <span class="mr-1 font-medium {look.text}">{look.label}</span>
      {reason}
    </span>
    {#if result.testFile}
      <span class="block truncate font-mono text-xs leading-5 text-fg-muted max-md:hidden" title={result.testFile}>{result.testFile}</span>
    {/if}
    {#if notes.length > 0}
      <span class="block text-xs leading-5 break-words text-fg-muted">{notes.join(', ')}</span>
    {/if}
  </span>
  <span class="text-[13px] whitespace-nowrap text-fg-muted tabular-nums max-md:hidden">{formatDuration(result.durationMs)}</span>
{/snippet}

{#if expandable}
  <details class="group" {open}>
    <summary class="-mx-2 flex cursor-pointer list-none items-center gap-3.5 rounded-lg px-2 py-[11px] hover:bg-subtle max-md:items-start [&::-webkit-details-marker]:hidden">
      {@render row()}
      <Icon name="chevron-down" size={15} class="shrink-0 text-fg-subtle transition-[rotate] duration-200 group-open:rotate-180 max-md:mt-1" />
    </summary>
    <div class="mb-3 flex flex-col gap-3 rounded-lg bg-subtle p-4 md:ml-[46px]">
      {#each errors as error, i (i)}
        <!-- Focusable, so that the keyboard can scroll a long trace. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <pre
          tabindex="0"
          aria-label="Error"
          class="max-h-96 overflow-auto font-mono text-xs leading-[19px] break-words whitespace-pre-wrap"
        >{showStack && error.stack ? error.stack : error.message}</pre>
      {/each}
      {#each outputs as output (output.label)}
        <details>
          <summary class="cursor-pointer text-[13px] font-medium">{output.label}</summary>
          <pre class="mt-2 max-h-96 overflow-auto font-mono text-xs leading-[19px] break-words whitespace-pre-wrap text-fg-muted">{plainText(output.text)}</pre>
        </details>
      {/each}
      {#if attachments.length > 0}
        <div class="text-xs text-fg-muted">
          <p>Attachments, kept by your CI job:</p>
          <ul class="mt-1 list-inside list-disc">
            {#each attachments as attachment, i (i)}
              <li class="break-words">{attachment.name}{attachment.path ? `, ${attachment.path}` : ''}</li>
            {/each}
          </ul>
        </div>
      {/if}
      <p class="flex flex-wrap gap-x-5 gap-y-2 text-[13px] font-medium">
        {#if hasStack}
          <button type="button" aria-expanded={showStack} onclick={() => (showStack = !showStack)} class="cursor-pointer hover:underline">
            {showStack ? 'Hide stack trace' : 'Show stack trace'}
          </button>
        {/if}
        <a href={testHref} class="hover:underline">See the history of this test</a>
      </p>
    </div>
  </details>
{:else}
  <div class="flex items-center gap-3.5 py-[11px] max-md:items-start">
    {@render row()}
  </div>
{/if}
