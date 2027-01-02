<script lang="ts">
  import '../app.css';
  import { page } from '$app/state';
  import Icon from '#lib/components/Icon.svelte';
  import ProjectMenu from '#lib/components/ProjectMenu.svelte';
  import { lastRunLabel } from '#lib/health.js';
  import { appendProjectParam } from '#lib/href.js';
  import { adminNav, initials, isActive, MAIN_NAV, pageAction, type NavItem } from '#lib/nav.js';
  import { version } from '../../package.json';
  import type { LayoutData } from './$types';
  import type { AuditDetail, Project, ProjectHealth, RunDetail } from '../app.d';

  interface Props {
    children: import('svelte').Snippet;
    data: LayoutData;
  }

  let { children, data }: Props = $props();

  const path = $derived(page.url.pathname);
  const administration = $derived(adminNav(data.user?.isGlobalAdmin ?? false));
  const inAdministration = $derived(administration.some((item) => isActive(item, path)));
  const current = $derived([...MAIN_NAV, ...administration].find((item) => isActive(item, path)));
  // The last step of the breadcrumb on the page of one test, run, audit or project.
  const detailName = $derived(
    page.params?.testName ??
      (page.params?.runId ? ((page.data?.runDetail as RunDetail | null)?.run.commitSha.slice(0, 7) ?? 'Run') : undefined) ??
      (page.params?.auditId ? ((page.data?.auditDetail as AuditDetail | null)?.run.commitSha?.slice(0, 7) ?? 'Audit') : undefined) ??
      (page.params?.projectId ? (page.data?.project as Project | undefined)?.name : undefined)
  );
  const action = $derived(pageAction(path, data.user?.isGlobalAdmin ?? false));
  // Somebody who still has to replace a temporary password can go nowhere else,
  // so that page has no navigation, like the sign-in page.
  const signedIn = $derived(data.user !== null && !data.user.mustChangePassword);
  const userName = $derived(data.user?.displayName || data.user?.email || '');

  // Only some pages load these; the top bar shows them when they are there.
  const health = $derived(
    (page.data?.health ?? page.data?.list) as Pick<ProjectHealth, 'lastRunAt' | 'defaultBranch'> | null | undefined
  );
  const now = $derived(page.data?.now as number | undefined);

  let menuOpen = $state(false);
  let sidebar = $state<HTMLElement>();
  let menuButton = $state<HTMLButtonElement>();
  let search = $state<HTMLInputElement>();
  let shortcut = $state('⌘K');

  $effect(() => {
    if (!/Mac|iPhone|iPad/.test(navigator.userAgent)) shortcut = 'Ctrl K';
  });

  // The layout outlives a navigation, so close whatever was open on the page
  // the reader just left.
  $effect(() => {
    void page.url.href;
    menuOpen = false;
    for (const open of document.querySelectorAll<HTMLElement>('.menu-popover:popover-open')) open.hidePopover();
  });

  function openMenu() {
    menuOpen = true;
    sidebar?.focus();
  }

  function closeMenu() {
    menuOpen = false;
    menuButton?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && menuOpen) closeMenu();
    if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey) && search) {
      event.preventDefault();
      menuOpen = true;
      search.focus();
      search.select();
    }
  }
</script>

<svelte:window {onkeydown} />

{#snippet projectButton(className: string)}
  <button
    type="button"
    popovertarget="project-menu"
    class="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1 text-left hover:bg-active {className}"
  >
    <span class="flex size-[30px] shrink-0 items-center justify-center rounded-lg bg-inverse text-inverse-fg">
      <Icon name="activity" />
    </span>
    <span class="min-w-0 flex-1">
      <span class="block text-[13px] leading-[17px] font-semibold">Flackyness</span>
      <span class="block truncate text-xs text-fg-muted">{data.selectedProject?.name ?? 'No project'}</span>
    </span>
    <Icon name="chevrons-up-down" size={15} class="text-fg-subtle" />
  </button>
{/snippet}

{#snippet navLink(item: NavItem)}
  {@const active = isActive(item, path)}
  <a
    href={appendProjectParam(item.href, data.selectedProject?.id)}
    aria-current={active ? 'page' : undefined}
    class="icon-host flex h-[34px] items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium max-md:h-11
      {active ? 'bg-active text-fg' : 'text-fg-muted hover:bg-active hover:text-fg'}"
  >
    <Icon name={item.icon} />
    {item.label}
  </a>
{/snippet}

{#if signedIn && data.user}
  <ProjectMenu
    id="project-menu"
    projects={data.projects}
    selectedProject={data.selectedProject}
    teams={data.teams}
    activeTeam={data.activeTeam}
    isGlobalAdmin={data.user.isGlobalAdmin}
  />

  <!-- Phone only: the sidebar below becomes a drawer, opened from here. -->
  <header class="sticky top-0 z-20 flex h-[60px] items-center gap-2 border-b border-hair bg-panel px-2 md:hidden">
    {@render projectButton('h-11 flex-1')}
    <button
      bind:this={menuButton}
      type="button"
      aria-label="Open menu"
      aria-expanded={menuOpen}
      aria-controls="sidebar"
      onclick={openMenu}
      class="flex size-11 items-center justify-center rounded-lg"
    >
      <Icon name="menu" size={22} />
    </button>
  </header>
  {#if menuOpen}
    <button
      type="button"
      aria-label="Close menu"
      onclick={closeMenu}
      class="fixed inset-0 z-30 bg-black/50 md:hidden"
    ></button>
  {/if}

  <div class="flex min-h-screen">
    <!-- `sticky top-0 h-screen` bounds the SIDEBAR to the viewport, and the
         wrapper stays at `min-h-screen`: the window must remain the scroller.
         SvelteKit only restores the window's scroll position, so an inner
         scroller would lose scroll-to-top on navigate and back/forward
         restoration. See plan 059 Task 6 review round 2, Important #1. -->
    <aside
      bind:this={sidebar}
      id="sidebar"
      tabindex="-1"
      class="z-40 flex w-[228px] shrink-0 flex-col gap-4 overflow-y-auto bg-shell px-3 py-2 outline-none
        md:sticky md:top-0 md:h-screen
        max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:w-72 max-md:transition-[translate,visibility] max-md:duration-250 max-md:ease-(--ease-ui)
        {menuOpen ? '' : 'max-md:invisible max-md:-translate-x-full'}"
    >
      {@render projectButton('mt-1 max-md:hidden')}

      <form action="/tests" role="search" class="relative shrink-0 max-md:mt-2">
        {#if data.selectedProject}
          <input type="hidden" name="project" value={data.selectedProject.id} />
        {/if}
        <Icon name="search" size={15} class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-subtle" />
        <input
          bind:this={search}
          type="search"
          name="q"
          aria-label="Search tests"
          placeholder="Search tests"
          class="peer h-[34px] w-full rounded-lg border border-edge bg-raised pr-3 pl-[34px] text-[13px] placeholder:text-fg-subtle"
        />
        <kbd
          aria-hidden="true"
          class="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-sans text-xs text-fg-subtle peer-focus:hidden peer-[:not(:placeholder-shown)]:hidden max-md:hidden"
        >
          {shortcut}
        </kbd>
      </form>

      <nav aria-label="Main" class="flex flex-col gap-0.5">
        {#each MAIN_NAV as item (item.href)}
          {@render navLink(item)}
        {/each}
      </nav>

      <nav aria-labelledby="admin-nav" class="flex flex-col gap-0.5">
        <h2 id="admin-nav" class="px-2.5 py-1 text-xs text-fg-subtle">Administration</h2>
        {#each administration as item (item.href)}
          {@render navLink(item)}
        {/each}
      </nav>

      <button
        type="button"
        popovertarget="account-menu"
        aria-label="Account: {userName}"
        class="mt-auto flex shrink-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1 text-left hover:bg-active"
      >
        <span
          aria-hidden="true"
          class="flex size-7 shrink-0 items-center justify-center rounded-full border border-edge bg-subtle text-[11px] font-semibold"
        >
          {initials(userName)}
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[13px] leading-[17px] font-medium">{userName}</span>
          {#if data.user.isGlobalAdmin}
            <span class="block text-xs text-fg-muted">Global admin</span>
          {/if}
        </span>
        <Icon name="chevrons-up-down" size={15} class="text-fg-subtle" />
      </button>
    </aside>

    <div id="account-menu" popover class="menu-popover bottom-14 left-3 w-[204px] origin-bottom-left">
      <form method="POST" action="/logout">
        <button type="submit" class="w-full cursor-pointer rounded-lg px-2.5 py-2 text-left text-[13px] font-medium hover:bg-subtle">
          Sign out
        </button>
      </form>
      <p class="px-2.5 py-1 text-xs text-fg-subtle">Flackyness v{version}</p>
    </div>

    <main
      class="min-w-0 flex-1 bg-panel md:my-2 md:mr-2 md:rounded-xl md:border md:border-hair"
      inert={menuOpen}
    >
      <div class="flex h-14 items-center justify-between gap-4 border-b border-hair px-6 text-[13px] max-md:px-4 {action ? '' : 'max-md:hidden'}">
        <nav aria-label="Breadcrumb" class="min-w-0">
          <ol class="flex min-w-0 items-center gap-2">
            {#if inAdministration}
              <li class="flex items-center gap-2 text-fg-muted max-md:hidden">
                Administration
                <Icon name="chevron-right" size={14} class="text-fg-subtle" />
              </li>
            {/if}
            {#if data.selectedProject && current && !inAdministration}
              <li class="flex min-w-0 items-center gap-2 text-fg-muted">
                <span class="truncate">{data.selectedProject.name}</span>
                <Icon name="chevron-right" size={14} class="text-fg-subtle" />
              </li>
            {/if}
            {#if detailName && current}
              <li class="flex items-center gap-2 text-fg-muted">
                <a href={appendProjectParam(current.href, data.selectedProject?.id)} class="hover:text-fg">{current.label}</a>
                <Icon name="chevron-right" size={14} class="text-fg-subtle" />
              </li>
            {/if}
            <li class="min-w-0 truncate font-medium" aria-current="page">{detailName ?? current?.label ?? 'Flackyness'}</li>
          </ol>
        </nav>
        {#if health?.lastRunAt && now}
          <div class="flex items-center gap-3 whitespace-nowrap text-fg-muted">
            {lastRunLabel(health.lastRunAt, now)}
            <span class="flex h-8 items-center gap-1.5 rounded-lg border border-edge bg-raised px-3 font-medium text-fg">
              <Icon name="git-branch" size={15} />
              <span class="sr-only">Default branch:</span>
              {health.defaultBranch}
            </span>
          </div>
        {/if}
        {#if action?.href}
          <a href={action.href} data-sveltekit-reset="false" class="pill-btn pill-btn-primary shrink-0">
            {#if action.icon}<Icon name={action.icon} size={15} />{/if}
            {action.label}
          </a>
        {:else if action}
          <button type="submit" form={action.form} class="pill-btn pill-btn-primary shrink-0">{action.label}</button>
        {/if}
      </div>

      <div class="p-3 md:p-6">
        {#if data.apiError}
          <div role="alert" class="mb-4 rounded-lg bg-danger-soft px-4 py-3 text-[13px] text-danger-text">
            {data.apiError}
          </div>
        {/if}
        {@render children()}
      </div>
    </main>
  </div>
{:else}
  <!-- Nobody signed in, or a password to replace first: the page alone, without
       navigation. +layout.server.ts also loads no data for an anonymous visitor. -->
  <div class="min-h-screen bg-panel md:bg-shell md:p-2">
    <main class="bg-panel md:min-h-[calc(100vh-1rem)] md:rounded-xl md:border md:border-hair md:py-[5vh]">
      {@render children()}
    </main>
  </div>
{/if}
