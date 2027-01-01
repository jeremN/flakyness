<script lang="ts">
  import type { PageData } from './$types';
  import { enhance } from '$app/forms';
  import { CONFIG_DEFAULTS, toPercent } from '#lib/admin-validation.js';
  import Alert from '#lib/components/Alert.svelte';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import Field from '#lib/components/Field.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import Notice from '#lib/components/Notice.svelte';
  import NumberInput from '#lib/components/NumberInput.svelte';
  import ProjectTabs from '#lib/components/admin/ProjectTabs.svelte';
  import SettingsSection from '#lib/components/admin/SettingsSection.svelte';
  import TokenReveal from '#lib/components/TokenReveal.svelte';
  import { formatDate } from '#lib/format.js';
  import { SETTINGS_FORM } from '#lib/nav.js';
  import { inPlace } from '#lib/in-place.js';

  // `data` uses the generated PageData; `form` is hand-typed: the union of all
  // the actions' returns is not worth narrowing.
  interface DetailFormResult {
    action?: 'patch' | 'rotate' | 'prune' | 'delete';
    success?: boolean;
    errors?: Record<string, string>;
    message?: string;
    token?: string;
    prune?: {
      dryRun: boolean;
      cutoff: string;
      runsToDelete?: number;
      resultsToDelete?: number;
      runsDeleted?: number;
      resultsDeleted?: number;
    };
  }
  interface Props {
    data: PageData;
    form: DetailFormResult | null;
  }

  let { data, form }: Props = $props();

  const project = $derived(data.project);
  const errors: Record<string, string> = $derived((form?.action === 'patch' && form.errors) || {});
  const percent = (share: number | null) => (share === null ? null : toPercent(share));
  const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;

  let dialog = $state<'token' | 'delete' | null>(null);
  // A result stays in `form` after its dialog is closed.
  let closed = $state.raw<DetailFormResult | null>(null);
  const shown = $derived(form === closed ? null : form);

  function open(name: 'token' | 'delete') {
    closed = form;
    dialog = name;
  }

  // The deletion follows the saved duration, so a changed one is saved first.
  let typedRetention = $state<string | null>(null);
  const retentionChanged = $derived(typedRetention !== null && typedRetention.trim() !== String(project.retentionDays ?? ''));

  const notice = $derived.by(() => {
    if (form?.action === 'patch' && form.success) return 'Settings saved';
    if (form?.action === 'prune' && form.prune && !form.prune.dryRun) {
      return `Deleted ${plural(form.prune.runsDeleted ?? 0, 'run')} and ${plural(form.prune.resultsDeleted ?? 0, 'result')}`;
    }
    return null;
  });
</script>

<svelte:head>
  <title>{project.name} · Administration | Flackyness</title>
</svelte:head>

<h1 class="sr-only">{project.name}</h1>
<ProjectTabs projectId={project.id} value="settings" ruleCount={data.ruleCount} />

<div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
  <form
    id={SETTINGS_FORM}
    method="POST"
    action="?/patch"
    use:enhance={() => async ({ result, update }) => {
      await update({ reset: false, navigate: false });
      if (result.type === 'success') typedRetention = null;
    }}
    class="flex flex-col gap-4"
  >
    {#if form?.action === 'patch' && form.message}<Alert message={form.message} />{/if}
    {#if Object.keys(errors).length}<Alert message="Nothing was saved. Correct the fields marked in red." />{/if}

    <SettingsSection title="General" text="Who sees this project, and which branch decides its health.">
      {#if data.user?.isGlobalAdmin}
        <!-- Only a global admin may move a project: the API refuses the others.
             Left out rather than disabled, so that the form does not send it. -->
        <Field id="teamId" label="Team" help="Members of this team can open the project." layout="row" width="md:w-[220px]">
          {#snippet children(control)}
            <select {...control} name="teamId" class="field">
              <option value="" selected={project.teamId === null}>Unassigned</option>
              {#each data.assignableTeams as team (team.id)}
                <option value={team.id} selected={project.teamId === team.id}>{team.name}</option>
              {/each}
            </select>
          {/snippet}
        </Field>
      {/if}
      <Field
        id="defaultBranch"
        label="Default branch"
        help="Broken and failing are judged on this branch."
        error={errors.defaultBranch}
        layout="row"
        width="md:w-[220px]"
      >
        {#snippet children(control)}
          <input {...control} name="defaultBranch" type="text" autocomplete="off" placeholder="main" value={project.defaultBranch ?? ''} class="field" />
        {/snippet}
      </Field>
    </SettingsSection>

    <SettingsSection title="Detection" text="An empty field uses the default value shown in grey.">
      <Field id="flakeThreshold" label="Flaky from" help="Share of runs that failed or passed on retry." error={errors.flakeThreshold} layout="row">
        {#snippet children(control)}
          <NumberInput {...control} name="flakeThreshold" value={percent(project.flakeThreshold)} placeholder={String(CONFIG_DEFAULTS.flakeThreshold)} unit="%" />
        {/snippet}
      </Field>
      <Field id="windowDays" label="Period" help="Only runs from this period count." error={errors.windowDays} layout="row">
        {#snippet children(control)}
          <NumberInput {...control} name="windowDays" value={project.windowDays} placeholder={String(CONFIG_DEFAULTS.windowDays)} unit="days" />
        {/snippet}
      </Field>
      <Field id="minRuns" label="Minimum runs" help="Below this, a test has no verdict." error={errors.minRuns} layout="row">
        {#snippet children(control)}
          <NumberInput {...control} name="minRuns" value={project.minRuns} placeholder={String(CONFIG_DEFAULTS.minRuns)} unit="runs" />
        {/snippet}
      </Field>
    </SettingsSection>

    <SettingsSection title="Automatic mute" text="Flackyness can mute unstable tests on its own, for a limited time.">
      <Field id="autoQuarantineEnabled" label="Mute unstable tests" help="Tests you mute by hand stay muted." layout="row" width="">
        {#snippet children(control)}
          <input {...control} name="autoQuarantineEnabled" type="checkbox" role="switch" checked={project.autoQuarantineEnabled} class="switch block" />
        {/snippet}
      </Field>
      <Field id="quarantineThreshold" label="Mute from" help="Used when no rule matches." error={errors.quarantineThreshold} layout="row">
        {#snippet children(control)}
          <NumberInput {...control} name="quarantineThreshold" value={percent(project.quarantineThreshold)} placeholder={String(CONFIG_DEFAULTS.quarantineThreshold)} unit="%" />
        {/snippet}
      </Field>
      <Field id="quarantineMinRuns" label="Minimum runs" help="Runs needed before a test can be muted." error={errors.quarantineMinRuns} layout="row">
        {#snippet children(control)}
          <NumberInput {...control} name="quarantineMinRuns" value={project.quarantineMinRuns} placeholder={String(project.minRuns ?? CONFIG_DEFAULTS.minRuns)} unit="runs" />
        {/snippet}
      </Field>
      <Field id="quarantineTtlDays" label="Unmute after" help="The test comes back to the list after this." error={errors.quarantineTtlDays} layout="row">
        {#snippet children(control)}
          <NumberInput {...control} name="quarantineTtlDays" value={project.quarantineTtlDays} placeholder={String(CONFIG_DEFAULTS.quarantineTtlDays)} unit="days" />
        {/snippet}
      </Field>
    </SettingsSection>

    <SettingsSection title="Notifications" text="Sent when a test becomes flaky, recovers or is muted.">
      <Field id="webhookUrl" label="Webhook address" help="Slack is recognised from the address." error={errors.webhookUrl} layout="row" width="md:w-[330px]">
        {#snippet children(control)}
          <input {...control} name="webhookUrl" type="text" inputmode="url" autocomplete="off" placeholder="None" value={project.webhookUrl ?? ''} class="field" />
        {/snippet}
      </Field>
      <Field id="webhookKind" label="Message format" help="Change it only if the detection is wrong." error={errors.webhookKind} layout="row" width="md:w-[330px]">
        {#snippet children(control)}
          <select {...control} name="webhookKind" class="field">
            <option value="" selected={project.webhookKind === null}>Automatic</option>
            <option value="slack" selected={project.webhookKind === 'slack'}>Slack</option>
            <option value="generic" selected={project.webhookKind === 'generic'}>Generic JSON</option>
          </select>
        {/snippet}
      </Field>
    </SettingsSection>
  </form>

  <div class="flex flex-col gap-4">
    <SettingsSection title="Upload token" text="Creating a new token stops the current one at once. Update the secret in your CI right after.">
      <button type="button" class="pill-btn pill-btn-ghost self-start" onclick={() => open('token')}>
        <Icon name="key-round" size={15} /> Create a new token
      </button>
    </SettingsSection>

    <SettingsSection
      title="Old runs"
      text={project.retentionDays === null
        ? 'Runs are kept forever. Enter a duration to be able to delete old ones.'
        : `Runs are kept for ${plural(project.retentionDays, 'day')}. You see what would be deleted before you confirm.`}
    >
      {#if form?.action === 'prune' && form.message}<Alert message={form.message} />{/if}
      <form method="POST" action="?/pruneDryRun" use:enhance={inPlace} class="flex items-end gap-2.5">
        <div class="flex-1">
          <!-- Part of the settings: saved with them, not by this button. -->
          <Field id="retentionDays" label="Keep for" error={errors.retentionDays}>
            {#snippet children(control)}
              <NumberInput
                {...control}
                form={SETTINGS_FORM}
                name="retentionDays"
                value={typedRetention ?? project.retentionDays}
                oninput={(event) => (typedRetention = event.currentTarget.value)}
                placeholder="Forever"
                unit="days"
              />
            {/snippet}
          </Field>
        </div>
        <button type="submit" class="pill-btn pill-btn-ghost h-[34px] max-md:h-11" disabled={project.retentionDays === null || retentionChanged}>
          Preview
        </button>
      </form>
      {#if retentionChanged}<p class="text-xs text-fg-muted">Save your changes to preview with this duration.</p>{/if}
    </SettingsSection>

    <SettingsSection
      title="Delete this project"
      text="Deletes its {plural(project.stats.totalRuns, 'run')}, results and history. This cannot be undone."
    >
      <button type="button" class="pill-btn pill-btn-ghost self-start text-danger-text" onclick={() => open('delete')}>Delete project</button>
    </SettingsSection>
  </div>
</div>

{#if shown?.action === 'rotate' && shown.token}
  <TokenReveal
    title="Copy the token of {project.name}"
    warning="It is shown only once, and the previous one no longer works. Save it as the secret FLACKYNESS_TOKEN in your repository."
    token={shown.token}
    onclose={() => (closed = form)}
  />
{:else if dialog === 'token'}
  <ConfirmDialog
    title="Create a new token?"
    text="The current token stops at once. Reports are refused until your CI uses the new one."
    confirm="Create a new token"
    action="?/rotate"
    danger={false}
    error={shown?.action === 'rotate' ? shown.message : undefined}
    onclose={() => (dialog = null)}
  />
{:else if dialog === 'delete'}
  <ConfirmDialog
    title="Delete {project.name}?"
    text="Its {plural(project.stats.totalRuns, 'run')}, results and history are deleted for good."
    confirm="Delete project"
    action="?/delete"
    typed={{ name: 'confirmName', value: project.name }}
    error={shown?.action === 'delete' ? shown.message : undefined}
    onclose={() => (dialog = null)}
  />
{:else if shown?.action === 'prune' && shown.prune?.dryRun}
  {@const { runsToDelete = 0, resultsToDelete = 0, cutoff } = shown.prune}
  {#if runsToDelete > 0}
    <ConfirmDialog
      title="Delete {plural(runsToDelete, 'old run')}?"
      text="{plural(runsToDelete, 'run')} and {plural(resultsToDelete, 'result')} from before {formatDate(cutoff)} are deleted for good."
      confirm="Delete old runs"
      action="?/pruneConfirm"
      onclose={() => (closed = form)}
    />
  {/if}
{/if}

<Notice
  of={form}
  message={form?.action === 'prune' && form.prune?.dryRun && !form.prune.runsToDelete ? 'No run is old enough to be deleted' : notice}
/>
