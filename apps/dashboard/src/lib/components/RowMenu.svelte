<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '#lib/components/Icon.svelte';

  interface Props {
    label: string;
    /** Links and buttons with the `menu-item` class. */
    children: Snippet;
  }

  let { label, children }: Props = $props();

  const id = $props.id();
  let button = $state<HTMLButtonElement>();
  let menu = $state<HTMLElement>();
  let open = $state(false);
  let place = $state('');

  // The menu is in the top layer, so it takes its place from the button, on
  // the side that has more room.
  function onbeforetoggle(event: ToggleEvent) {
    open = event.newState === 'open';
    if (!open || !button) return;
    const { top, bottom, right } = button.getBoundingClientRect();
    const vertical = bottom > innerHeight / 2 ? `bottom: ${innerHeight - top + 4}px` : `top: ${bottom + 4}px`;
    place = `${vertical}; right: ${document.documentElement.clientWidth - right}px`;
  }

  const close = () => menu?.hidePopover();
</script>

<svelte:window onscroll={() => open && close()} onresize={() => open && close()} />

<button
  bind:this={button}
  type="button"
  popovertarget={id}
  aria-label={label}
  class="flex size-7 cursor-pointer items-center justify-center rounded-lg text-fg-muted hover:bg-active hover:text-fg max-md:size-11 {open ? 'bg-active text-fg' : ''}"
>
  <Icon name="ellipsis" />
</button>
<div bind:this={menu} {id} popover class="menu-popover min-w-52 p-1" style={place} {onbeforetoggle} onclick={close} role="presentation">
  {@render children()}
</div>
