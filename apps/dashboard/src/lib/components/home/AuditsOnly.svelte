<script lang="ts">
  import type { AuditRun } from '../../../app.d';
  import ScoreCard from '#lib/components/audits/ScoreCard.svelte';
  import WaitingForReport from '#lib/components/home/WaitingForReport.svelte';
  import { CATEGORIES, loadsLabel } from '#lib/audits.js';
  import { longAge } from '#lib/health.js';

  interface Props {
    audit: AuditRun;
    project: { id: string; name: string };
    minRuns: number;
    canManage: boolean;
    now: number;
  }

  let { audit, project, minRuns, canManage, now }: Props = $props();
</script>

<!-- The overview of a project that receives audits and no test report. -->
<div class="flex flex-col gap-3 md:gap-4">
  <section class="card flex flex-wrap items-center justify-between gap-4 p-4 md:p-6" aria-labelledby="audit-title">
    <div class="min-w-0">
      <h2 id="audit-title" class="text-2xl font-medium tracking-tight">Latest audit</h2>
      <p class="text-[13px] break-words text-fg-muted">
        On {audit.branch}, <time datetime={audit.createdAt}>{longAge(audit.createdAt, now)}</time>. {loadsLabel(audit)}.
      </p>
    </div>
    <div class="flex flex-wrap gap-2">
      <a href="/audits/{audit.id}?project={project.id}" class="pill-btn pill-btn-primary">See this audit</a>
      <a href="/audits?project={project.id}" class="pill-btn pill-btn-ghost">All audits</a>
    </div>
  </section>

  <div class="grid gap-3 md:grid-cols-3 md:gap-4">
    {#each CATEGORIES as { value, label } (value)}
      <ScoreCard {label} score={audit.scores[value]} />
    {/each}
  </div>

  <details>
    <summary class="w-fit cursor-pointer py-2 text-[13px] text-fg-muted hover:text-fg">This project has no test report. How to send one</summary>
    <div class="mt-2"><WaitingForReport {project} {minRuns} {canManage} /></div>
  </details>
</div>
