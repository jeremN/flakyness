<script lang="ts">
  import { enhance } from '$app/forms';
  import CenteredForm from '#lib/components/CenteredForm.svelte';
  import Field from '#lib/components/Field.svelte';

  // `password` is left out on purpose: the action never returns it, so there is
  // nothing here to render again by accident.
  interface LoginFormResult {
    email?: string;
    error?: string;
  }
  interface Props {
    form: LoginFormResult | null;
  }

  let { form }: Props = $props();
</script>

<svelte:head>
  <title>Sign in | Flackyness</title>
</svelte:head>

<CenteredForm title="Sign in to Flackyness" text="Your administrator gave you an account." error={form?.error}>
  <form method="POST" use:enhance class="flex flex-col gap-5">
    <Field id="email" label="Email">
      {#snippet children(control)}
        <input {...control} name="email" type="email" autocomplete="email" required value={form?.email ?? ''} class="field" />
      {/snippet}
    </Field>
    <Field id="password" label="Password">
      {#snippet children(control)}
        <!-- No `value`: a failed submit must not put the password back in the page. -->
        <input {...control} name="password" type="password" autocomplete="current-password" required class="field" />
      {/snippet}
    </Field>
    <button type="submit" class="pill-btn pill-btn-primary h-9 w-full justify-center max-md:h-11">Sign in</button>
  </form>
</CenteredForm>
