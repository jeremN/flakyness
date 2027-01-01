<script lang="ts">
  import EmptyState from '#lib/components/EmptyState.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import { lastRun, notificationChannel, problemTests } from '#lib/admin-projects.js';
  import type { AdminProject } from '../../../app.d';

  interface Props {
    adminProjects: AdminProject[];
    adminEnabled: boolean;
    assignableTeams: { id: string; name: string }[];
    now: number;
  }

  let { adminProjects, adminEnabled, assignableTeams, now }: Props = $props();

  const teamNames = $derived(new Map(assignableTeams.map((team) => [team.id, team.name])));
  const teamOf = (project: AdminProject) => (project.teamId && teamNames.get(project.teamId)) || 'Unassigned';
</script>

<h1 class="sr-only">Projects</h1>

{#if !adminEnabled}
  <EmptyState
    icon="lock"
    title="You cannot manage projects"
    text="Ask a global administrator to give you access."
  />
{:else if adminProjects.length === 0}
  <EmptyState icon="folder" title="No projects yet" text="Create one to get the token that sends its reports." />
{:else}
  <section class="card px-3 py-2 md:px-5 md:py-3">
    <table class="w-full md:table-fixed text-[13px] text-fg-muted">
      <thead class="text-left text-xs text-fg-subtle max-md:sr-only">
        <tr>
          <th class="py-2 font-normal">Project</th>
          <th class="w-32 py-2 font-normal max-lg:hidden">Team</th>
          <th class="w-20 py-2 text-right font-normal max-md:hidden">Runs</th>
          <th class="w-32 py-2 text-right font-normal">Problem tests</th>
          <th class="w-32 py-2 pl-5 font-normal max-lg:hidden">Notifications</th>
          <th class="w-8 py-2"><span class="sr-only">Open</span></th>
        </tr>
      </thead>
      <tbody>
        {#each adminProjects as project (project.id)}
          {@const problems = problemTests(project)}
          <tr class="group relative">
            <td class="py-2.5 max-md:w-full max-md:max-w-0">
              <div class="icon-host flex items-center gap-3.5">
                <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-subtle"><Icon name="folder" /></span>
                <div class="min-w-0">
                  <!-- The link covers the whole row. -->
                  <a
                    href="/admin/{project.id}"
                    class="block truncate text-sm font-medium text-fg after:absolute after:-inset-x-2 after:inset-y-0 after:rounded-lg group-hover:after:bg-fg/4"
                  >
                    {project.name}
                  </a>
                  <p class="truncate">{lastRun(project, now)}</p>
                </div>
              </div>
            </td>
            <td class="truncate py-2.5 max-lg:hidden">{teamOf(project)}</td>
            <td class="py-2.5 text-right tabular-nums max-md:hidden">{project.stats.totalRuns}</td>
            <td class="py-2.5 pl-3 text-right whitespace-nowrap tabular-nums {problems.some ? 'font-medium text-fg' : ''}">{problems.label}</td>
            <td class="truncate py-2.5 pl-5 max-lg:hidden">{notificationChannel(project)}</td>
            <td class="py-2.5 pl-2"><Icon name="chevron-right" size={15} class="ml-auto text-fg-subtle" /></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </section>
{/if}
