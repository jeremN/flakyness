<script lang="ts">
  import type { AuditRun } from '../../../app.d';
  import Score from '#lib/components/audits/Score.svelte';
  import { CATEGORIES } from '#lib/audits.js';
  import { shortAge } from '#lib/health.js';

  interface Props {
    audit: AuditRun;
    projectId: string;
    now: number;
  }

  let { audit, projectId, now }: Props = $props();
</script>

<section class="card px-4 pt-4 pb-2 md:px-5" aria-labelledby="audit-title">
  <header class="flex items-center justify-between pb-1">
    <h2 id="audit-title" class="text-[15px] font-semibold">Latest audit</h2>
    <a
      href="/audits?project={projectId}"
      aria-label="View all audits"
      class="-mr-2 rounded-md px-2 py-1 text-[13px] font-medium text-fg-muted hover:text-fg"
    >
      View all
    </a>
  </header>
  <a href="/audits/{audit.id}?project={projectId}" class="-mx-2 flex flex-col gap-2 rounded-lg px-2 py-[7px] hover:bg-subtle">
    {#each CATEGORIES as { value, label } (value)}
      <Score spread {label} score={audit.scores[value]} />
    {/each}
    <span class="text-xs text-fg-muted">{audit.branch} · <time datetime={audit.createdAt}>{shortAge(audit.createdAt, now)}</time></span>
  </a>
</section>
