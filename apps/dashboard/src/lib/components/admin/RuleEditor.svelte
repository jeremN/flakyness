<script lang="ts">
  import { enhance } from '$app/forms';
  import { toPercent } from '#lib/admin-validation.js';
  import Alert from '#lib/components/Alert.svelte';
  import Field from '#lib/components/Field.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import NumberInput from '#lib/components/NumberInput.svelte';
  import type { QuarantineRule } from '../../../app.d';

  interface Props {
    /** `null` to add one. */
    rule: QuarantineRule | null;
    title: string;
    defaultDays: number;
    errors: Record<string, string>;
    message?: string;
    onclose: () => void;
    ondelete: () => void;
  }

  let { rule, title, defaultDays, errors, message, onclose, ondelete }: Props = $props();

  // Recreated for each rule (`{#key}`), so the initial value is the right one.
  // svelte-ignore state_referenced_locally
  let action = $state<QuarantineRule['action']>(rule?.action ?? 'quarantine');
  // svelte-ignore state_referenced_locally
  let condition = $state<'flake_rate' | 'consecutive'>(rule?.conditionType ?? 'flake_rate');

  const problem = $derived(message ?? errors.action ?? errors.conditionType);

  function focusFirst(form: HTMLFormElement) {
    form.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
  }
</script>

<section class="card p-4 md:p-5" aria-labelledby="rule-editor">
  <div class="mb-3 flex items-center justify-between">
    <h2 id="rule-editor" class="text-[15px] font-medium">{title}</h2>
    <button type="button" aria-label="Close" onclick={onclose} class="-mr-1.5 flex size-7 cursor-pointer items-center justify-center rounded-lg text-fg-muted hover:bg-active hover:text-fg max-md:size-11">
      <Icon name="x" />
    </button>
  </div>
  <form
    {@attach focusFirst}
    method="POST"
    action={rule ? '?/update' : '?/create'}
    use:enhance={() => async ({ result, update }) => {
      await update({ reset: false, navigate: false });
      if (result.type === 'success') onclose();
    }}
    class="flex flex-col gap-3.5"
  >
    {#if problem}<Alert message={problem} />{/if}
    {#if rule}<input type="hidden" name="ruleId" value={rule.id} />{/if}
    <!-- The switch in the list turns a rule on and off: an edit keeps its state. -->
    {#if rule?.enabled ?? true}<input type="hidden" name="enabled" value="on" />{/if}

    <Field id="name" label="Name" optional error={errors.name}>
      {#snippet children(control)}
        <input {...control} name="name" type="text" autocomplete="off" value={rule?.name ?? ''} class="field" />
      {/snippet}
    </Field>

    <fieldset class="contents">
      <legend class="text-xs text-fg-subtle">Which tests</legend>
      <Field id="selectorBranch" label="Branch" optional>
        {#snippet children(control)}
          <input {...control} name="selectorBranch" type="text" autocomplete="off" placeholder="Any branch" value={rule?.selectorBranch ?? ''} class="field" />
        {/snippet}
      </Field>
      <div class="grid grid-cols-2 gap-2.5">
        <Field id="selectorFile" label="File" optional>
          {#snippet children(control)}
            <input {...control} name="selectorFile" type="text" autocomplete="off" placeholder="Any file" value={rule?.selectorFile ?? ''} class="field" />
          {/snippet}
        </Field>
        <Field id="selectorTag" label="Tag" optional>
          {#snippet children(control)}
            <input {...control} name="selectorTag" type="text" autocomplete="off" placeholder="Any tag" value={rule?.selectorTag ?? ''} class="field" />
          {/snippet}
        </Field>
      </div>
      <p class="-mt-1.5 text-xs text-fg-muted">* matches any text inside one folder, ** across folders.</p>
    </fieldset>

    <fieldset class="contents">
      <legend class="text-xs text-fg-subtle">What happens</legend>
      <Field id="action" label="Then">
        {#snippet children(control)}
          <select {...control} name="action" bind:value={action} class="field">
            <option value="quarantine">Mute</option>
            <option value="exempt">Never mute</option>
          </select>
        {/snippet}
      </Field>
      {#if action === 'quarantine'}
        <Field id="conditionType" label="When">
          {#snippet children(control)}
            <select {...control} name="conditionType" bind:value={condition} class="field">
              <option value="flake_rate">Share of problem runs</option>
              <option value="consecutive">Failures in a row</option>
            </select>
          {/snippet}
        </Field>
        <div class="grid grid-cols-2 gap-2.5">
          {#if condition === 'flake_rate'}
            <Field id="flakeThreshold" label="From" error={errors.flakeThreshold}>
              {#snippet children(control)}
                <NumberInput {...control} name="flakeThreshold" value={rule?.flakeThreshold != null ? toPercent(rule.flakeThreshold) : null} unit="%" />
              {/snippet}
            </Field>
            <Field id="minRuns" label="After" optional error={errors.minRuns}>
              {#snippet children(control)}
                <NumberInput {...control} name="minRuns" value={rule?.minRuns} placeholder="1" unit="runs" />
              {/snippet}
            </Field>
          {:else}
            <Field id="consecutiveFailures" label="Failures" error={errors.consecutiveFailures}>
              {#snippet children(control)}
                <NumberInput {...control} name="consecutiveFailures" value={rule?.consecutiveFailures} />
              {/snippet}
            </Field>
          {/if}
          <Field id="windowDays" label="Within" optional error={errors.windowDays}>
            {#snippet children(control)}
              <NumberInput {...control} name="windowDays" value={rule?.windowDays} placeholder="Any" unit="days" />
            {/snippet}
          </Field>
          <Field id="ttlDays" label="Mute for" optional error={errors.ttlDays}>
            {#snippet children(control)}
              <NumberInput {...control} name="ttlDays" value={rule?.ttlDays} placeholder={String(defaultDays)} unit="days" />
            {/snippet}
          </Field>
        </div>
      {/if}
    </fieldset>

    <div class="mt-1 flex gap-2">
      <button type="submit" class="pill-btn pill-btn-primary">{rule ? 'Save rule' : 'Add rule'}</button>
      <button type="button" class="pill-btn pill-btn-ghost" onclick={onclose}>Cancel</button>
      {#if rule}
        <button type="button" class="pill-btn pill-btn-ghost ml-auto text-danger-text" onclick={ondelete}>Delete</button>
      {/if}
    </div>
  </form>
</section>
