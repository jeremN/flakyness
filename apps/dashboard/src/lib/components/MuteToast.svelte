<script lang="ts">
  import { enhance } from '$app/forms';
  import Toast from '#lib/components/Toast.svelte';
  import type { Muting } from '#lib/muting.svelte.js';

  interface Props {
    muting: Muting;
    /** The `setStatus` form action of the page. */
    action: string;
  }

  let { muting, action }: Props = $props();
</script>

<Toast shown={muting.last !== null} class="md:w-96">
  {#if muting.last}
    <span class="min-w-0 flex-1 truncate">Muted {muting.last.testName}</span>
    <form method="POST" {action} use:enhance={muting.submit(muting.last, 'active')} class="-mr-2">
      <input type="hidden" name="id" value={muting.last.id} />
      <input type="hidden" name="status" value="active" />
      <button type="submit" class="pill-btn pill-btn-ghost">Undo</button>
    </form>
  {/if}
</Toast>
