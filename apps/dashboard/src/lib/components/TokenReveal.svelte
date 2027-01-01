<script lang="ts">
  interface Props {
    token: string;
    warning: string;
    label?: string;
  }

  let { token, warning, label = 'API token' }: Props = $props();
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

<div class="card p-6 border border-edge bg-warning-soft" data-testid="token-reveal">
  <h3 class="text-lg font-semibold text-fg mb-2">{label}</h3>
  <p class="text-sm text-warning-text mb-3">{warning}</p>
  <div class="flex items-center gap-2">
    <code class="flex-1 font-mono text-sm bg-surface border border-subtle rounded-lg px-3 py-2 break-all">{token}</code>
    <button type="button" class="pill-btn pill-btn-primary" onclick={copy}>
      {copied ? 'Copied' : 'Copy'}
    </button>
  </div>
</div>
