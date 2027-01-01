<script lang="ts">
  import { page } from '$app/state';
  import { withQueryParam } from '#lib/href.js';
  import type { TeamSummary } from '../../app.d';

  interface Props {
    teams: TeamSummary[];
    activeTeam: string | null;
  }

  let { teams, activeTeam }: Props = $props();

  const options = $derived([{ id: null, name: 'All teams' }, ...teams]);
</script>

{#if teams.length >= 2}
  <nav aria-label="Team filter" class="flex flex-wrap gap-1 border-b border-hair px-1 pt-1 pb-2">
    {#each options as team (team.id)}
      {@const current = team.id === activeTeam}
      <a
        href={withQueryParam(page.url, 'team', team.id)}
        aria-current={current ? 'page' : undefined}
        class="max-w-full truncate rounded-md px-2 py-1 text-xs font-medium
          {current ? 'bg-inverse text-inverse-fg' : 'bg-subtle text-fg-muted hover:text-fg'}"
      >
        {team.name}
      </a>
    {/each}
  </nav>
{/if}
