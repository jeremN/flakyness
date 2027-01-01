<script lang="ts">
  import { initials } from '#lib/nav.js';

  let { name }: { name: string } = $props();
</script>

<span
  aria-hidden="true"
  class="flex size-8 shrink-0 items-center justify-center rounded-full border border-edge bg-subtle text-[11px] font-semibold text-fg"
>
  {initials(name)}
</span>
