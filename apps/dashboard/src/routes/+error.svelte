<script lang="ts">
  import { page } from '$app/state';
  import Icon from '#lib/components/Icon.svelte';
  import { errorIcon, errorText, errorTitle } from '#lib/error-page.js';

  const title = $derived(errorTitle(page.status));
</script>

<svelte:head>
  <title>{title} | Flackyness</title>
</svelte:head>

<div class="flex min-h-[80vh] flex-col items-center justify-center p-4 text-center">
  <span class="mb-5 flex size-12 items-center justify-center rounded-xl bg-subtle text-fg-muted">
    <Icon name={errorIcon(page.status)} size={22} />
  </span>
  <h1 class="text-[26px] leading-9 font-medium tracking-tight text-balance">{title}</h1>
  <p class="max-w-md text-[13px] text-fg-muted">{errorText(page.status, page.error?.message)}</p>
  <div class="mt-4 flex gap-2">
    <a href="/" class="pill-btn pill-btn-primary">Go to the overview</a>
    <button type="button" onclick={() => history.back()} class="pill-btn pill-btn-ghost">Go back</button>
  </div>
</div>
