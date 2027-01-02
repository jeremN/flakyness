<script lang="ts">
  import { pageLabel, type Finding } from '#lib/audits.js';
  import Icon from '#lib/components/Icon.svelte';

  interface Props {
    finding: Finding;
    /** Left out of the addresses when every page is on it. */
    origin: string | null;
  }

  let { finding, origin }: Props = $props();

  const SHOWN = 20;
  let showAll = $state(false);
  const places = $derived(showAll ? finding.places : finding.places.slice(0, SHOWN));
</script>

<details class="group">
  <summary class="-mx-2 flex cursor-pointer list-none items-center gap-3.5 rounded-lg px-2 py-[11px] hover:bg-subtle max-md:items-start [&::-webkit-details-marker]:hidden">
    <span class="flex size-8 shrink-0 items-center justify-center rounded-lg {finding.look.tile}"><Icon name={finding.look.icon} /></span>
    <span class="min-w-0 flex-1">
      <span class="block text-sm font-medium break-words">{finding.title}</span>
      <span class="block text-[13px] text-fg-muted">
        <span class="mr-1 font-medium {finding.look.text}">{finding.look.label}</span>
        {finding.summary}
      </span>
    </span>
    <Icon name="chevron-down" size={15} class="shrink-0 text-fg-subtle transition-[rotate] duration-200 group-open:rotate-180 max-md:mt-1" />
  </summary>
  <div class="mb-3 rounded-lg bg-subtle p-4 md:ml-[46px]">
    <ul class="flex flex-col gap-2.5">
      {#each places as place, i (i)}
        <li class="text-[13px]">
          <span class="font-mono text-xs break-all">{pageLabel(place.url, origin)}</span>
          <span class="block break-words text-fg-muted">{[place.devices.join(' and '), place.detail].filter(Boolean).join(', ')}</span>
        </li>
      {/each}
    </ul>
    {#if places.length < finding.places.length}
      <button type="button" onclick={() => (showAll = true)} class="mt-3 cursor-pointer text-[13px] font-medium hover:underline">
        Show all {finding.places.length} places
      </button>
    {/if}
  </div>
</details>
