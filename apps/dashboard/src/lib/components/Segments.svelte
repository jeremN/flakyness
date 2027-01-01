<script lang="ts" generics="T extends string">
  interface Props {
    label: string;
    items: { value: T; label: string; count?: number; href?: string }[];
    value: T;
    /** Not needed when every item has an `href`. */
    onselect?: (value: T) => void;
    class?: string;
  }

  let { label, items, value, onselect, class: className = '' }: Props = $props();

  // The background of the chosen item slides to the next one.
  let strip = $state<HTMLElement>();
  let thumb = $state<{ x: number; width: number } | null>(null);
  $effect(() => {
    void items;
    const chosen = strip?.querySelector<HTMLElement>(`[data-value="${value}"]`);
    if (chosen) thumb = { x: chosen.offsetLeft, width: chosen.offsetWidth };
  });

  const look = (chosen: boolean) =>
    `relative flex h-7 shrink-0 cursor-pointer items-center rounded-md px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors max-md:h-9 ${
      chosen ? 'text-fg' : 'text-fg-muted hover:text-fg'
    }`;
</script>

{#snippet content(item: Props['items'][number])}
  {item.label}{#if item.count !== undefined}{' '}<span class="ml-1.5 text-xs text-fg-subtle tabular-nums">{item.count}</span>{/if}
{/snippet}

<div
  bind:this={strip}
  role="group"
  aria-label={label}
  class="relative flex max-w-full overflow-x-auto rounded-lg bg-subtle p-[3px] [scrollbar-width:none] {className}"
>
  {#if thumb}
    <span
      aria-hidden="true"
      class="absolute inset-y-[3px] left-0 rounded-md border border-edge bg-raised transition-[translate,width] duration-200 ease-(--ease-ui)"
      style:width="{thumb.width}px"
      style:translate="{thumb.x}px"
    ></span>
  {/if}
  {#each items as item (item.value)}
    {@const chosen = item.value === value}
    {#if item.href}
      <a
        href={item.href}
        data-value={item.value}
        data-sveltekit-reset="false"
        aria-current={chosen ? 'true' : undefined}
        class={look(chosen)}
      >
        {@render content(item)}
      </a>
    {:else}
      <button
        type="button"
        data-value={item.value}
        aria-pressed={chosen}
        onclick={() => onselect?.(item.value)}
        class={look(chosen)}
      >
        {@render content(item)}
      </button>
    {/if}
  {/each}
</div>
