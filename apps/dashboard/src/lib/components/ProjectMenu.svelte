<script lang="ts">
  import { page } from '$app/state';
  import Icon from '#lib/components/Icon.svelte';
  import TeamSwitcher from '#lib/components/TeamSwitcher.svelte';
  import { projectSwitchHref } from '#lib/href.js';
  import { partitionProjects } from '#lib/project-groups.js';
  import type { Project, TeamSummary } from '../../app.d';

  interface Props {
    id: string;
    projects: Project[];
    selectedProject: Project | null;
    teams: TeamSummary[];
    activeTeam: string | null;
    isGlobalAdmin: boolean;
  }

  let { id, projects, selectedProject, teams, activeTeam, isGlobalAdmin }: Props = $props();

  // An instance can have thousands of projects, so a long list gets a filter.
  const FILTER_FROM = 10;
  let query = $state('');

  // Discharges the plan 059 Task 6 Global Constraint: a `teamId === null`
  // project is invisible to every non-global-admin via canReadProject, so it
  // must render under its own "Unassigned" heading — never merged silently
  // into the regular list — and only for the one caller who can read it at
  // all. See #lib/project-groups.ts.
  const groups = $derived.by(() => {
    const wanted = query.trim().toLowerCase();
    const { assigned, unassigned } = partitionProjects(
      wanted ? projects.filter((p) => p.name.toLowerCase().includes(wanted)) : projects
    );
    return [
      { title: 'Projects', items: assigned },
      { title: 'Unassigned', items: isGlobalAdmin ? unassigned : [] },
    ].filter(({ items }) => items.length > 0);
  });
</script>

<div {id} popover class="menu-popover top-14 left-3 w-72 origin-top-left">
  <div class="flex max-h-[70vh] flex-col gap-2">
    <TeamSwitcher {teams} {activeTeam} />
    {#if projects.length >= FILTER_FROM}
      <input
        type="search"
        bind:value={query}
        aria-label="Filter projects"
        placeholder="Filter projects"
        class="h-8 shrink-0 rounded-lg border border-edge bg-raised px-3 text-[13px] placeholder:text-fg-subtle"
      />
    {/if}
    <div class="min-h-0 overflow-y-auto overscroll-contain">
      {#each groups as { title, items } (title)}
        <h2 class="px-2.5 pt-1.5 pb-1 text-xs text-fg-subtle">{title}</h2>
        <ul>
          {#each items as project (project.id)}
            {@const selected = project.id === selectedProject?.id}
            <li>
              <a
                href={projectSwitchHref(page.url, project.id)}
                aria-current={selected ? 'page' : undefined}
                class="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] hover:bg-subtle
                  {selected ? 'font-medium text-fg' : 'text-fg-muted'}"
              >
                <span class="min-w-0 flex-1 truncate">{project.name}</span>
                {#if selected}<Icon name="check" size={14} />{/if}
              </a>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="px-2.5 py-2 text-[13px] text-fg-muted">{query ? 'No project matches.' : 'No projects yet.'}</p>
      {/each}
    </div>
  </div>
</div>
