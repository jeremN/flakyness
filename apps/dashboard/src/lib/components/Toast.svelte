<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fade } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';

  interface Props {
    /** The region stays in the page when nothing is shown, so that screen readers announce it. */
    shown: boolean;
    children: Snippet;
    class?: string;
  }

  let { shown, children, class: className = '' }: Props = $props();
</script>

<div role="status" class="fixed bottom-4 z-30 max-md:inset-x-4 md:right-4 {className}">
  {#if shown}
    <div
      class="toast flex min-h-11 items-center gap-3 rounded-xl border border-edge bg-surface px-4 py-2 text-[13px] shadow-lg"
      out:fade={{ duration: prefersReducedMotion.current ? 0 : 200 }}
    >
      {@render children()}
    </div>
  {/if}
</div>

<style>
  .toast {
    transition:
      opacity 400ms ease,
      translate 400ms ease;

    @starting-style {
      opacity: 0;
      translate: 0 100%;
    }
  }
</style>
