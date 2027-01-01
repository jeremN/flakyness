<script lang="ts">
  import Icon from '#lib/components/Icon.svelte';
  import type { IconName } from '#lib/icons.js';

  interface Props {
    icon: IconName;
    title: string;
    text: string;
  }

  let { icon, title, text }: Props = $props();
</script>

<section class="card flex flex-col items-center px-6 py-14 text-center">
  <span class="mb-3 flex size-11 items-center justify-center rounded-xl bg-subtle text-fg-muted">
    <Icon name={icon} size={20} />
  </span>
  <h2 class="text-base font-medium">{title}</h2>
  <p class="mt-1 text-[13px] text-fg-muted">{text}</p>
</section>
