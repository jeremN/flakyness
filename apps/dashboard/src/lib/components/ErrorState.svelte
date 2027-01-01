<script lang="ts">
  import Icon from '#lib/components/Icon.svelte';

  interface Props {
    message?: string;
    onRetry?: () => void;
  }

  let { message = 'Something went wrong', onRetry }: Props = $props();
</script>

<div class="flex flex-col items-center px-6 py-12 text-center">
  <span class="mb-3 flex size-10 items-center justify-center rounded-[10px] bg-danger-soft text-danger-text">
    <Icon name="circle-alert" size={20} />
  </span>
  <h3 class="max-w-md text-[15px] font-medium">{message}</h3>
  {#if onRetry}
    <button type="button" onclick={onRetry} class="pill-btn pill-btn-ghost mt-3">Try again</button>
  {/if}
</div>
