<script lang="ts">
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '$app/forms';
  import Alert from '#lib/components/Alert.svelte';
  import Field from '#lib/components/Field.svelte';
  import Modal from '#lib/components/Modal.svelte';

  interface Props {
    title: string;
    text: string;
    /** The label of the button that does it. */
    confirm: string;
    /** The form action, and the hidden fields it needs. */
    action: string;
    fields?: Record<string, string>;
    /** What to type first, for what cannot be undone. `name` is its form field. */
    typed?: { name: string; value: string };
    danger?: boolean;
    error?: string;
    onclose: () => void;
  }

  let { title, text, confirm, action, fields = {}, typed, danger = true, error, onclose }: Props = $props();

  const id = $props.id();
  let answer = $state('');
  let sending = $state(false);

  // Stays open when the action fails, with the reason.
  const submit: SubmitFunction = () => {
    sending = true;
    return async ({ result, update }) => {
      await update({ reset: false, navigate: false });
      sending = false;
      if (result.type === 'success') onclose();
    };
  };
</script>

<Modal {title} {text} {onclose}>
  <form method="POST" {action} use:enhance={submit} class="flex flex-col gap-4">
    {#each Object.entries(fields) as [name, value] (name)}
      <input type="hidden" {name} {value} />
    {/each}
    {#if error}<Alert message={error} />{/if}
    {#if typed}
      <Field {id} label="Type {typed.value} to confirm">
        {#snippet children(control)}
          <input {...control} name={typed.name} type="text" autocomplete="off" bind:value={answer} class="field" />
        {/snippet}
      </Field>
    {/if}
    <div class="flex justify-end gap-2">
      <button type="button" class="pill-btn pill-btn-ghost" onclick={onclose}>Cancel</button>
      <button
        type="submit"
        disabled={sending || (typed !== undefined && answer !== typed.value)}
        class="pill-btn {danger ? 'pill-btn-danger' : 'pill-btn-primary'}"
      >
        {confirm}
      </button>
    </div>
  </form>
</Modal>
