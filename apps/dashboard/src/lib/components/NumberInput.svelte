<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLInputAttributes, 'value'> {
    value: number | string | null | undefined;
    unit?: string;
  }

  let { value, unit, ...rest }: Props = $props();
</script>

<!-- Text, not number: the server explains a wrong value, and the wheel cannot change it. -->
<span class="relative block">
  <input type="text" inputmode="decimal" autocomplete="off" {...rest} value={value ?? ''} class="field {unit ? 'pr-12' : ''}" />
  {#if unit}
    <span aria-hidden="true" class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] text-fg-subtle">{unit}</span>
  {/if}
</span>
