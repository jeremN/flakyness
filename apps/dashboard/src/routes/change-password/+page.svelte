<script lang="ts">
  import type { PageData } from './$types';
  import { enhance } from '$app/forms';
  import CenteredForm from '#lib/components/CenteredForm.svelte';
  import Field from '#lib/components/Field.svelte';
  import { MIN_PASSWORD_LENGTH } from '#lib/password-form.js';

  interface ChangePasswordFormResult {
    error?: string;
  }
  interface Props {
    data: PageData;
    form: ChangePasswordFormResult | null;
  }

  let { data, form }: Props = $props();
</script>

<svelte:head>
  <title>{data.forced ? 'Choose your password' : 'Change your password'} | Flackyness</title>
</svelte:head>

<!-- No field has a `value`: a failed submit must not put a password back in the page. -->
<CenteredForm
  title={data.forced ? 'Choose your password' : 'Change your password'}
  text={data.forced ? 'You signed in with a temporary one. Replace it to continue.' : 'Your other sessions are signed out.'}
  error={form?.error}
>
  <form method="POST" use:enhance class="flex flex-col gap-5">
    <Field id="currentPassword" label={data.forced ? 'Temporary password' : 'Current password'}>
      {#snippet children(control)}
        <input {...control} name="currentPassword" type="password" autocomplete="current-password" required class="field" />
      {/snippet}
    </Field>
    <Field id="newPassword" label="New password" help="At least {MIN_PASSWORD_LENGTH} characters.">
      {#snippet children(control)}
        <input {...control} name="newPassword" type="password" autocomplete="new-password" required minlength={MIN_PASSWORD_LENGTH} class="field" />
      {/snippet}
    </Field>
    <Field id="confirmPassword" label="New password, again">
      {#snippet children(control)}
        <input {...control} name="confirmPassword" type="password" autocomplete="new-password" required minlength={MIN_PASSWORD_LENGTH} class="field" />
      {/snippet}
    </Field>
    <button type="submit" class="pill-btn pill-btn-primary h-9 w-full justify-center max-md:h-11">
      {data.forced ? 'Save and continue' : 'Save password'}
    </button>
  </form>
  {#if data.forced}
    <form method="POST" action="/logout" class="mt-4 text-center">
      <button type="submit" class="cursor-pointer text-[13px] text-fg-muted hover:text-fg">Sign out</button>
    </form>
  {/if}
</CenteredForm>
