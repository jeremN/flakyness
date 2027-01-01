<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    text?: string;
    /** Called when the reader closes the dialog with Escape. */
    onclose: () => void;
    /** `false` for what is shown only once: only the page's own button closes it. */
    dismissible?: boolean;
    children: Snippet;
  }

  let { title, text, onclose, dismissible = true, children }: Props = $props();

  const id = $props.id();

  // Render it inside an `{#if}`: it opens when it appears. The browser keeps the
  // focus inside and gives it back to the button that opened the dialog.
  function open(dialog: HTMLDialogElement) {
    dialog.showModal();
    return () => dialog.close();
  }
</script>

<dialog
  {@attach open}
  class="modal"
  aria-labelledby="{id}-title"
  aria-describedby={text ? `${id}-text` : undefined}
  closedby={dismissible ? 'closerequest' : 'none'}
  oncancel={(event) => {
    event.preventDefault();
    if (dismissible) onclose();
  }}
>
  <h2 id="{id}-title" class="text-[17px] leading-6 font-medium break-words">{title}</h2>
  {#if text}<p id="{id}-text" class="mt-0.5 text-[13px] text-fg-muted">{text}</p>{/if}
  <div class="mt-4">{@render children()}</div>
</dialog>
