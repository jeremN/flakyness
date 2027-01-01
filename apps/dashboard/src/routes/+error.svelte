<script lang="ts">
  import { page } from '$app/state';
  import { errorTitle, errorIcon } from '#lib/error-page.js';

  // Get error info from page store
  const status = $derived(page.status);
  const message = $derived(page.error?.message || 'An unexpected error occurred');
</script>

<svelte:head>
  <title>{status} | Flackyness</title>
</svelte:head>

<div class="min-h-[70vh] flex items-center justify-center p-4">
  <div class="text-center max-w-md">
    <div class="text-8xl mb-6">{errorIcon(status)}</div>

    <h1 class="text-4xl font-semibold text-fg mb-2">{status}</h1>
    <h2 class="text-xl text-fg-subtle mb-4">{errorTitle(status)}</h2>
    
    <p class="text-fg-muted mb-8">{message}</p>
    
    <div class="flex gap-4 justify-center">
      <a 
        href="/"
        class="px-6 py-3 bg-inverse text-inverse-fg rounded-lg transition-colors"
      >
        Go Home
      </a>
      <button 
        onclick={() => history.back()}
        class="px-6 py-3 bg-raised hover:bg-active text-fg rounded-lg transition-colors"
      >
        Go Back
      </button>
    </div>
  </div>
</div>
