<script lang="ts">
  import Icon from '#lib/components/Icon.svelte';

  interface Props {
    message: string;
    class?: string;
  }

  let { message, class: className = '' }: Props = $props();
</script>

<div role="alert" class="flex items-start gap-2.5 rounded-lg bg-danger-soft px-3 py-2.5 text-[13px] text-danger-text {className}">
  <Icon name="circle-alert" class="mt-px" />
  {message}
</div>
