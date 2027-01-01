<script lang="ts">
  import Segments from '#lib/components/Segments.svelte';

  interface Props {
    projectId: string;
    value: 'settings' | 'rules';
    ruleCount: number;
  }

  let { projectId, value, ruleCount }: Props = $props();

  const items = $derived([
    { value: 'settings' as const, label: 'Settings', href: `/admin/${projectId}` },
    { value: 'rules' as const, label: 'Mute rules', count: ruleCount, href: `/admin/${projectId}/rules` },
  ]);
</script>

<nav aria-label="Project" class="mb-4 flex">
  <Segments label="Sections" {items} {value} />
</nav>
