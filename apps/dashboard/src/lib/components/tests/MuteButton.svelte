<script lang="ts">
  import { enhance } from '$app/forms';
  import Icon from '#lib/components/Icon.svelte';
  import type { Muting } from '#lib/muting.svelte.js';

  interface Props {
    test: { id: string; testName: string };
    muted: boolean;
    muting: Muting;
    /** The `setStatus` form action of the page. */
    action: string;
    icon?: boolean;
    class?: string;
  }

  let { test, muted, muting, action, icon = false, class: className = '' }: Props = $props();

  const status = $derived(muted ? 'active' : 'ignored');
  const label = $derived(muted ? 'Unmute' : 'Mute');
</script>

<form method="POST" {action} use:enhance={() => muting.submit(test, status)()}>
  <input type="hidden" name="id" value={test.id} />
  <input type="hidden" name="status" value={status} />
  <button type="submit" class="pill-btn pill-btn-ghost {className}" aria-label="{label} {test.testName}">
    {#if icon}<Icon name="bell-off" size={15} />{/if}
    {label}
  </button>
</form>
