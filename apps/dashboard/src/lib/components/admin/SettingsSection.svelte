<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    text: string;
    children: Snippet;
  }

  let { title, text, children }: Props = $props();

  const id = $props.id();
</script>

<section class="card p-4 md:p-5" aria-labelledby={id}>
  <h2 {id} class="text-[15px] leading-5 font-medium">{title}</h2>
  <p class="mt-0.5 text-[13px] text-fg-muted">{text}</p>
  <div class="mt-4 flex flex-col gap-4">{@render children()}</div>
</section>
