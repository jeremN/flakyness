<script lang="ts">
  import type { PageData } from './$types';
  import { enhance } from '$app/forms';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { flip } from 'svelte/animate';
  import { prefersReducedMotion } from 'svelte/motion';
  import Alert from '#lib/components/Alert.svelte';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import ProjectTabs from '#lib/components/admin/ProjectTabs.svelte';
  import RowMenu from '#lib/components/RowMenu.svelte';
  import RuleEditor from '#lib/components/admin/RuleEditor.svelte';
  import { describeEffect, describeRule } from '#lib/rule-summary.js';
  import { inPlace } from '#lib/in-place.js';

  interface RulesFormResult {
    action?: 'create' | 'update' | 'toggle' | 'delete' | 'reorder';
    success?: boolean;
    errors?: Record<string, string>;
    message?: string;
  }
  interface Props {
    data: PageData;
    form: RulesFormResult | null;
  }
  let { data, form }: Props = $props();

  const project = $derived(data.project);
  const rules = $derived(data.rules);
  const fallback = $derived(data.fallback);

  // The open rule is in the address: `?rule=new`, or the id of one.
  const openId = $derived(page.url.searchParams.get('rule'));
  const openIndex = $derived(rules.findIndex((rule) => rule.id === openId));
  const editing = $derived(openId === 'new' || openIndex >= 0);
  const close = () => goto(page.url.pathname, { reset: false });

  let deletingId = $state<string | null>(null);
  const deleting = $derived(rules.find((rule) => rule.id === deletingId));
  const nameOf = (rule: PageData['rules'][number]) => rule.name ?? describeRule(rule);

  const inEditor = $derived(form?.action === 'create' || form?.action === 'update');

  // Drag and drop with a mouse. The menu of each rule does the same with a
  // keyboard or a finger.
  let dragged = $state<number | null>(null);
  let over = $state<number | null>(null);
  let dropForm = $state<HTMLFormElement>();

  function drop(event: DragEvent) {
    event.preventDefault();
    if (dragged !== null && over !== null && dragged !== over && dropForm) {
      (dropForm.elements.namedItem('ruleId') as HTMLInputElement).value = rules[dragged].id;
      (dropForm.elements.namedItem('to') as HTMLInputElement).value = String(over);
      dropForm.requestSubmit();
    }
    dragged = over = null;
  }
</script>

<svelte:head>
  <title>{project.name}, mute rules · Administration | Flackyness</title>
</svelte:head>

<h1 class="sr-only">{project.name}, mute rules</h1>
<ProjectTabs projectId={project.id} value="rules" ruleCount={rules.length} />

{#snippet moveItem(rule: PageData['rules'][number], direction: 'up' | 'down', disabled: boolean)}
  <form method="POST" action="?/reorder" use:enhance={inPlace}>
    <input type="hidden" name="ruleId" value={rule.id} />
    <input type="hidden" name="direction" value={direction} />
    <button type="submit" class="menu-item" {disabled}>
      <Icon name={direction === 'up' ? 'arrow-up' : 'arrow-down'} size={15} /> Move {direction}
    </button>
  </form>
{/snippet}

<div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 {editing ? 'lg:grid-cols-[minmax(0,1fr)_340px]' : ''}">
  <section class="card p-2 pt-4 md:p-2.5 md:pt-5 {editing ? 'max-lg:order-last' : ''}" aria-labelledby="rules">
    <div class="px-2.5">
      <h2 id="rules" class="text-[15px] leading-5 font-medium">Rules</h2>
      <p class="mt-0.5 text-[13px] text-fg-muted">
        {rules.length ? 'Read from top to bottom. The first rule that matches a test decides.' : 'No rules yet. Add one to treat some tests differently.'}
      </p>
      {#if !inEditor && form?.message}<Alert message={form.message} class="mt-3" />{/if}
    </div>

    {#if rules.length}
      <ol class="mt-2">
        {#each rules as rule, i (rule.id)}
          <li
            animate:flip={{ duration: prefersReducedMotion.current ? 0 : 200 }}
            ondragover={(event) => {
              if (dragged === null) return;
              event.preventDefault();
              over = i;
            }}
            ondrop={drop}
            class="relative flex items-center gap-3 rounded-lg px-2.5 py-2.5 hover:bg-subtle
              {rule.id === openId ? 'bg-subtle' : ''} {dragged === i ? 'opacity-40' : ''}
              {over === i && dragged !== null && dragged !== i ? (dragged > i ? 'shadow-[0_-2px_0_var(--ui-link)]' : 'shadow-[0_2px_0_var(--ui-link)]') : ''}"
          >
            <span
              role="presentation"
              draggable="true"
              ondragstart={(event) => {
                dragged = i;
                if (event.dataTransfer) {
                  event.dataTransfer.effectAllowed = 'move';
                  const row = event.currentTarget.closest('li');
                  if (row) event.dataTransfer.setDragImage(row, 16, 24);
                }
              }}
              ondragend={() => (dragged = over = null)}
              class="relative z-1 -mx-1 cursor-grab py-1 text-fg-subtle max-md:hidden"
            >
              <Icon name="grip-vertical" />
            </span>
            <span class="flex size-6 shrink-0 items-center justify-center rounded-full border border-edge text-[11px] font-semibold" aria-hidden="true">{i + 1}</span>
            <div class="flex min-w-0 flex-1 flex-col md:flex-row md:items-center md:gap-4 {rule.enabled ? '' : 'text-fg-muted'}">
              <div class="min-w-0 flex-1">
                <!-- The link covers the whole row, except its own controls. -->
                <a href="?rule={rule.id}" data-sveltekit-reset="false" class="block truncate text-sm font-medium after:absolute after:inset-0 after:rounded-lg">
                  {nameOf(rule)}
                </a>
                {#if rule.name}<p class="truncate text-[13px] text-fg-muted">{describeRule(rule)}</p>{/if}
              </div>
              <span class="text-[13px] font-medium whitespace-nowrap">{describeEffect(rule, fallback.days)}</span>
            </div>
            <form method="POST" action="?/toggle" use:enhance={inPlace} class="relative z-1 flex">
              <input type="hidden" name="ruleId" value={rule.id} />
              <input type="hidden" name="enabled" value={(!rule.enabled).toString()} />
              <button type="submit" role="switch" aria-checked={rule.enabled} aria-label="Use the rule {nameOf(rule)}" class="switch"></button>
            </form>
            <div class="relative z-1">
              <RowMenu label="More actions for {nameOf(rule)}">
                <a href="?rule={rule.id}" data-sveltekit-reset="false" class="menu-item"><Icon name="pencil" size={15} /> Edit</a>
                {@render moveItem(rule, 'up', i === 0)}
                {@render moveItem(rule, 'down', i === rules.length - 1)}
                <button type="button" class="menu-item text-danger-text" onclick={() => (deletingId = rule.id)}>
                  <Icon name="trash-2" size={15} /> Delete
                </button>
              </RowMenu>
            </div>
          </li>
        {/each}
      </ol>
    {/if}

    <div class="mx-2.5 mt-2 flex items-center gap-3 border-t border-hair py-3 text-[13px] text-fg-muted">
      <Icon name="corner-down-right" class="text-fg-subtle" />
      <p class="flex-1">
        {#if fallback.enabled}
          When no rule matches, a test is muted from {fallback.percent}% of problem runs.
        {:else}
          Automatic mute is off, so these rules are not used.
        {/if}
      </p>
      <a href="/admin/{project.id}" class="font-medium text-fg hover:underline">{fallback.enabled ? 'Change' : 'Turn it on'}</a>
    </div>
  </section>

  {#if editing}
    {#key openId}
      <RuleEditor
        rule={rules[openIndex] ?? null}
        title={openIndex >= 0 ? `Edit rule ${openIndex + 1}` : 'New rule'}
        defaultDays={fallback.days}
        errors={(inEditor && form?.errors) || {}}
        message={inEditor ? form?.message : undefined}
        onclose={close}
        ondelete={() => (deletingId = openId)}
      />
    {/key}
  {/if}
</div>

<form bind:this={dropForm} method="POST" action="?/reorder" use:enhance={inPlace} hidden>
  <input type="hidden" name="ruleId" />
  <input type="hidden" name="to" />
</form>

{#if deleting}
  <ConfirmDialog
    title="Delete this rule?"
    text="{nameOf(deleting)}. Tests that it muted stay muted until their time is over."
    confirm="Delete rule"
    action="?/delete"
    fields={{ ruleId: deleting.id }}
    error={form?.action === 'delete' ? form.message : undefined}
    onclose={() => (deletingId = null)}
  />
{/if}
