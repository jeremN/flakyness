<script lang="ts">
  import type { Snippet } from 'svelte';
  import Alert from '#lib/components/Alert.svelte';
  import Icon from '#lib/components/Icon.svelte';

  interface Props {
    title: string;
    text: string;
    error?: string;
    children: Snippet;
  }

  let { title, text, error, children }: Props = $props();
</script>

<div class="flex min-h-[80vh] items-center justify-center p-4">
  <div class="w-full max-w-[360px]">
    <span class="mb-5 flex size-10 items-center justify-center rounded-[10px] bg-inverse text-inverse-fg">
      <Icon name="activity" size={22} />
    </span>
    <h1 class="text-[26px] leading-9 font-medium tracking-tight">{title}</h1>
    <p class="text-[13px] text-fg-muted">{text}</p>
    {#if error}<Alert message={error} class="mt-5" />{/if}
    <div class="mt-6">{@render children()}</div>
  </div>
</div>
