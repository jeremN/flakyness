<script lang="ts">
  import Icon from '#lib/components/Icon.svelte';
  import { version } from '../../../../package.json';

  interface Props {
    project: { id: string; name: string };
    minRuns: number;
    /** May this user create a new token for the project? */
    canManage: boolean;
  }

  let { project, minRuns, canManage }: Props = $props();

  const step = $derived(`- name: Report to Flackyness
  if: always()
  uses: jeremN/flakyness@v${version}
  with:
    api-url: https://flackyness.example.com
    token: \${{ secrets.FLACKYNESS_TOKEN }}
    project-id: ${project.id}`);

  let copied = $state(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(step);
      copied = true;
    } catch {
      // No clipboard access: the step stays on screen, to be selected by hand.
      copied = false;
    }
  }

  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => (copied = false), 2000);
    return () => clearTimeout(timer);
  });
</script>

{#snippet number(n: number)}
  <span class="flex size-7 shrink-0 items-center justify-center rounded-full border border-edge bg-subtle text-[13px] font-medium">
    {n}
  </span>
{/snippet}

<section class="card mx-auto w-full max-w-[660px] p-4 md:p-7">
  <h2 class="text-2xl font-medium tracking-tight">Waiting for the first report</h2>
  <p class="mt-1 text-[13px] text-fg-muted">{project.name} has no runs yet, so its health is unknown.</p>

  <ol class="mt-6 flex flex-col gap-6">
    <li class="flex gap-3.5">
      {@render number(1)}
      <div class="min-w-0 flex-1">
        <h3 class="pt-0.5 text-[15px] font-medium">Add the project token to your repository</h3>
        <p class="mt-1.5 text-[13px] text-fg-muted">
          Save it as a secret named <code class="font-mono text-xs">FLACKYNESS_TOKEN</code>. It was shown once, when the
          project was created.
        </p>
        {#if canManage}
          <a href="/admin/{project.id}" class="pill-btn pill-btn-ghost mt-3">Create a new token</a>
        {/if}
      </div>
    </li>
    <li class="flex gap-3.5">
      {@render number(2)}
      <div class="min-w-0 flex-1">
        <h3 class="pt-0.5 text-[15px] font-medium">Add this step after your tests</h3>
        <p class="mt-1.5 text-[13px] text-fg-muted">
          For GitHub Actions. Replace <code class="font-mono text-xs">api-url</code> with the address of your Flackyness API.
        </p>
        <pre class="mt-3 overflow-x-auto rounded-lg bg-subtle p-4 font-mono text-xs leading-5">{step}</pre>
        <button type="button" onclick={copy} class="pill-btn pill-btn-primary mt-3">
          <span class="grid place-items-center">
            <span class="swap" class:shown={!copied}><Icon name="copy" /></span>
            <span class="swap" class:shown={copied}><Icon name="check" /></span>
          </span>
          <span aria-live="polite">{copied ? 'Copied' : 'Copy the step'}</span>
        </button>
      </div>
    </li>
    <li class="flex gap-3.5">
      {@render number(3)}
      <div class="min-w-0 flex-1">
        <h3 class="pt-0.5 text-[15px] font-medium">Run your CI</h3>
        <p class="mt-1.5 text-[13px] text-fg-muted">
          Results show up here as soon as the first report arrives. Verdicts need at least {minRuns} runs.
        </p>
      </div>
    </li>
  </ol>
</section>

<style>
  .swap {
    grid-area: 1 / 1;
    opacity: 0;
    scale: 0.5;
    transition:
      opacity 300ms var(--ease-ui),
      scale 300ms var(--ease-ui);
  }

  .shown {
    opacity: 1;
    scale: 1;
  }
</style>
