<script lang="ts">
  import type { PageData } from './$types';
  import ProjectTable from '#lib/components/admin/ProjectTable.svelte';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();
</script>

<svelte:head>
  <title>Projects · Administration | Flackyness</title>
</svelte:head>

<ProjectTable {...data} />
