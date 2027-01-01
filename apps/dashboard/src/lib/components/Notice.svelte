<script lang="ts">
  import Toast from '#lib/components/Toast.svelte';

  interface Props {
    /** The result of a form action: the message shows again for each new one. */
    of: unknown;
    message: string | null | undefined;
  }

  let { of, message }: Props = $props();

  const VISIBLE_MS = 5000;
  let shown = $state<string | null>(null);

  $effect(() => {
    void of;
    shown = message ?? null;
    const timer = setTimeout(() => (shown = null), VISIBLE_MS);
    return () => clearTimeout(timer);
  });
</script>

<Toast shown={shown !== null}>{shown}</Toast>
