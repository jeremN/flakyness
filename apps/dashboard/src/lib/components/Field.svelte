<script lang="ts">
  import type { Snippet } from 'svelte';

  /** What the control needs, to be tied to its label, help and error. */
  interface Control {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': true | undefined;
  }
  interface Props {
    id: string;
    label: string;
    help?: string;
    error?: string;
    optional?: boolean;
    /** `row`: the control sits at the end of the line, `width` wide. */
    layout?: 'stack' | 'row';
    width?: string;
    children: Snippet<[Control]>;
  }

  let { id, label, help, error, optional = false, layout = 'stack', width = 'md:w-[150px]', children }: Props = $props();

  const control: Control = $derived({
    id,
    'aria-describedby': [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
    'aria-invalid': error ? true : undefined,
  });
</script>

{#snippet helpText()}
  {#if help}<p id="{id}-help" class="text-xs text-fg-muted">{help}</p>{/if}
{/snippet}
{#snippet errorText()}
  {#if error}<p id="{id}-error" class="mt-1 text-xs text-danger-text first-letter:uppercase">{error}</p>{/if}
{/snippet}

{#if layout === 'row'}
  <div class="flex justify-between gap-x-6 gap-y-1.5 md:items-center {width ? 'max-md:flex-col' : 'items-center'}">
    <div class="min-w-0">
      <label for={id} class="text-[13px] font-medium">{label}</label>
      {@render helpText()}
    </div>
    <div class="shrink-0 {width}">
      {@render children(control)}
      {@render errorText()}
    </div>
  </div>
{:else}
  <div class="min-w-0">
    <div class="mb-1.5 flex items-baseline justify-between gap-2">
      <label for={id} class="text-[13px] font-medium">{label}</label>
      {#if optional}<span class="text-xs text-fg-subtle">Optional</span>{/if}
    </div>
    {@render children(control)}
    {#if help}<div class="mt-1.5">{@render helpText()}</div>{/if}
    {@render errorText()}
  </div>
{/if}
