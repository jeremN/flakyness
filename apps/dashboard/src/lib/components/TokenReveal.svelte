<script lang="ts">
  import Icon from '#lib/components/Icon.svelte';
  import Modal from '#lib/components/Modal.svelte';

  interface Props {
    title: string;
    /** What the API says about it. */
    warning: string;
    token: string;
    onclose: () => void;
  }

  let { title, warning, token, onclose }: Props = $props();
  let copied = $state(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(token);
      copied = true;
    } catch {
      copied = false;
    }
  }
</script>

<Modal {title} text={warning} {onclose} dismissible={false}>
  <div data-testid="token-reveal" class="flex items-center gap-3 rounded-lg bg-subtle py-2.5 pr-2.5 pl-3.5">
    <code class="min-w-0 flex-1 font-mono text-xs break-all">{token}</code>
    <button type="button" class="pill-btn pill-btn-ghost shrink-0" onclick={copy}>
      <Icon name={copied ? 'check' : 'copy'} size={15} />
      <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  </div>
  <div class="mt-4 flex justify-end">
    <button type="button" class="pill-btn pill-btn-primary" onclick={onclose}>I saved it</button>
  </div>
</Modal>
