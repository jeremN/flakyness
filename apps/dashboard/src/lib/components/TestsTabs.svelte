<script lang="ts">
  import { page } from '$app/state';
  import { appendProjectParam } from '#lib/href.js';

  let { projectId }: { projectId: string | undefined } = $props();

  const tabs = [
    { href: '/flaky', label: 'Flaky' },
    { href: '/analysis', label: 'All tests' },
  ];
</script>

<nav aria-label="Tests" class="mb-5 flex w-fit rounded-lg bg-subtle p-[3px]">
  {#each tabs as tab (tab.href)}
    {@const current = page.url.pathname === tab.href}
    <a
      href={appendProjectParam(tab.href, projectId)}
      aria-current={current ? 'page' : undefined}
      class="rounded-md border px-3 py-1 text-[13px] font-medium
        {current ? 'border-edge bg-raised text-fg' : 'border-transparent text-fg-muted hover:text-fg'}"
    >
      {tab.label}
    </a>
  {/each}
</nav>
