<script lang="ts">
  import { enhance } from '$app/forms';
  import { fade } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { Muting } from '#lib/muting.svelte.js';

  interface Props {
    muting: Muting;
    /** The `setStatus` form action of the page. */
    action: string;
  }

  let { muting, action }: Props = $props();
</script>

<div role="status" class="fixed inset-x-4 bottom-4 z-30 md:left-auto md:w-96">
  {#if muting.last}
    <div
      class="toast flex items-center gap-3 rounded-xl border border-edge bg-surface py-2 pr-2 pl-4 text-[13px] shadow-lg"
      out:fade={{ duration: prefersReducedMotion.current ? 0 : 200 }}
    >
      <span class="min-w-0 flex-1 truncate">Muted {muting.last.testName}</span>
      <form method="POST" {action} use:enhance={muting.submit(muting.last, 'active')}>
        <input type="hidden" name="id" value={muting.last.id} />
        <input type="hidden" name="status" value="active" />
        <button type="submit" class="pill-btn pill-btn-ghost">Undo</button>
      </form>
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
