<script lang="ts">
  import { icons, type IconName } from '#lib/icons.js';

  interface Props {
    name: IconName;
    size?: number;
    class?: string;
    /** Draw the strokes once when the icon appears. */
    drawn?: boolean;
  }

  let { name, size = 16, class: className = '', drawn = false }: Props = $props();

  const icon = $derived(icons[name]);
  const redrawn = $derived(typeof icon.motion === 'object' ? icon.motion.draw : []);
</script>

<!-- Always decorative: the text or aria-label beside it carries the meaning. -->
<svg
  aria-hidden="true"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.75"
  stroke-linecap="round"
  stroke-linejoin="round"
  class="shrink-0 {typeof icon.motion === 'string' ? icon.motion : ''} {className}"
>
  {#each icon.paths as d, i (d)}
    <path {d} pathLength="1" class:redrawn={redrawn.includes(i)} class:drawn />
  {/each}
</svg>

<style>
  @media (prefers-reduced-motion: no-preference) {
    .drawn {
      stroke-dasharray: 1;
      animation: draw 400ms var(--ease-ui) backwards;
    }

    @media (hover: hover) {
      :global(.icon-host:hover) .redrawn {
        stroke-dasharray: 1;
        animation: draw 300ms var(--ease-ui);
      }

      :global(.icon-host:hover) .turn {
        animation: turn 300ms var(--ease-ui);
      }

      :global(.icon-host:hover) .lift {
        animation: lift 250ms var(--ease-ui);
      }
    }
  }

  @keyframes draw {
    from {
      stroke-dashoffset: 1;
    }
    to {
      stroke-dashoffset: 0;
    }
  }

  @keyframes turn {
    50% {
      transform: rotate(-35deg);
    }
  }

  @keyframes lift {
    50% {
      transform: translateY(-2px);
    }
  }
</style>
