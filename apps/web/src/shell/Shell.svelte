<script lang="ts">
  /**
   * One shell, three sizes (design language §1, §7). Expanded: the sidebar beside the screen.
   * Medium: the sidebar is a drawer over it. Compact: one screen at a time, and the session list
   * is the first. The address says which screen is shown, and which session.
   */
  import { onMount, tick, untrack } from "svelte";
  import { focusMain } from "../lib/focus";
  import { href, routeTitle } from "../routes";
  import { useSessions } from "../features/workspace/session-client.svelte";
  import { sessionName } from "../features/workspace/session-presentation";
  import NewSession from "../features/workspace/NewSession.svelte";
  import SessionScreen from "../features/workspace/SessionScreen.svelte";
  import AppScreen from "../features/apps/AppScreen.svelte";
  import AppInfo from "../features/apps/AppInfo.svelte";
  import AppsScreen from "../features/apps/AppsScreen.svelte";
  import Screen from "./Screen.svelte";
  import Button from "../lib/ui/Button.svelte";
  import Sidebar from "./Sidebar.svelte";
  import NudgeHost from "./NudgeHost.svelte";
  import { deviceNotifications, followPresence } from "../features/notifications/notifications.svelte";
  import ToastHost from "./ToastHost.svelte";
  import OpenPort from "../features/remote/OpenPort.svelte";
  import { hostBridge } from "../features/host/host-bridge.svelte";
  import { layout } from "./layout.svelte";
  import { router } from "./router.svelte";

  /**
   * A screen most visits never open, loaded the first time it's shown (or once the page is idle), so
   * the first load carries less. Focus on its placeholder moves to it when it arrives.
   */
  function later<C>(load: () => Promise<{ default: C }>) {
    const state = $state<{ screen?: C; failed?: boolean }>({});
    let loading: Promise<void> | undefined;
    const start = () =>
      (loading ??= load().then(
        async (module) => {
          if (closed) return; // the shell is gone: nothing to show it in
          const focused = document.activeElement?.tagName === "MAIN";
          state.screen = module.default;
          state.failed = false;
          if (focused) await tick().then(focusMain);
        },
        () => {
          // Offline, or a newer build replaced the file: say so, and try again when asked.
          state.failed = true;
          loading = undefined;
        },
      ));
    return {
      get screen() {
        void start();
        return state.screen;
      },
      get failed() {
        return state.failed;
      },
      start,
    };
  }
  /** The shell has been taken down (a test's page torn down): a screen that arrives after is not shown. */
  let closed = false;
  onMount(() => () => (closed = true));
  const Archived = later(() => import("../features/workspace/ArchivedScreen.svelte"));
  const Agents = later(() => import("../features/agent/AgentsScreen.svelte"));
  const Settings = later(() => import("../features/settings/SettingsScreen.svelte"));
  onMount(() => {
    const preload = () => [Archived, Agents, Settings].forEach((screen) => void screen.start());
    if (!window.requestIdleCallback) {
      const timer = setTimeout(preload, 2000);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(preload);
    return () => cancelIdleCallback(idle);
  });

  const sessions = useSessions();
  const route = $derived(router.route);
  const compact = $derived(layout.size === "compact");
  let drawer = $state<HTMLDialogElement>();

  // The session on screen is the one the address names; an app's address names its own session.
  $effect(() => {
    const shown = route.name === "session" ? route.id : undefined;
    // App info is about the app, outside it: nothing of the app is opened for it.
    const opened = route.name === "app" && !route.info ? route.id : undefined;
    untrack(() => {
      if (opened) {
        if (route.name === "app") sessions.appShown(opened, route.view);
        return void sessions.openApp(opened);
      }
      sessions.app = undefined;
      if (shown) void sessions.select(shown);
      else sessions.leave();
    });
  });
  const app = $derived(route.name === "app" && sessions.app?.agent === route.id ? sessions.app : undefined);
  const appSession = $derived(app?.session && sessions.current?.id === app.session ? sessions.current : undefined);
  // Going somewhere closes the drawer, starts the screen at its top and moves focus there, so
  // screen readers start on the new screen. The first screen keeps focus where the page put it.
  // A session's side panel is not another screen: where it sits beside the conversation, what it
  // shows changes the address but not the screen, and the panel looks after focus itself. An
  // app's pages are one screen too: focus stays on the page link that was followed.
  let first = true;
  let screen = "";
  $effect(() => {
    void route;
    const now = untrack(() => {
      layout.drawerOpen = false;
      if (route.name === "agents") sessions.agents.enterRoute();
      if (route.name === "app" && !route.info) return `app ${route.id}`;
      return route.name === "session" && layout.size !== "compact" ? `session ${route.id}` : href(route);
    });
    const moved = now !== screen;
    screen = now;
    if (first) return void (first = false);
    if (moved) void tick().then(() => focusMain());
  });
  $effect(() => {
    if (!drawer) return;
    if (layout.drawerOpen && !drawer.open) drawer.showModal();
    else if (!layout.drawerOpen && drawer.open) drawer.close();
  });
  onMount(() => router.sync());
  // While this page is in view, this device gets the nudge rather than a notification; and whether
  // notifications are on here is read once, for the offer in the nudge.
  onMount(() => {
    void deviceNotifications.load();
    return followPresence();
  });
  // A native shell hosting this page (the phone app) hears this server's name, Now and where you are.
  onMount(() => hostBridge.follow(sessions, () => sessions.host.status?.version));

  const title = $derived(
    route.name === "session" && sessions.current?.info
      ? sessionName(sessions.current.info)
      : route.name === "app" && !route.info
        ? (sessions.agents.items.find((agent) => agent.id === route.id)?.name ?? routeTitle(route))
        : routeTitle(route),
  );

  function shortcut(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "b") return;
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector("dialog[open]:not(.drawer)")) return;
    event.preventDefault();
    layout.toggleSidebar();
  }
  function drawerClosed() {
    layout.drawerOpen = false;
    document.querySelector<HTMLElement>("[data-sidebar-toggle]")?.focus();
  }
</script>

{#snippet loading(screen: { failed?: boolean; start: () => unknown })}
  <Screen title={routeTitle(route)}>
    {#if screen.failed}<p role="alert" class="text-sm">
        This screen couldn’t be loaded. <Button size="compact" onclick={() => void screen.start()}>Try again</Button>
      </p>
    {:else}<p role="status" class="text-sm text-muted-foreground">Loading…</p>{/if}
  </Screen>
{/snippet}

<svelte:window onkeydown={shortcut} />
<svelte:head><title>PiSpark — {title}</title></svelte:head>

<OpenPort />

<div class="shell" data-size={layout.size}>
  {#if layout.sidebarShown}<aside class="sidebar" aria-label="Sidebar"><Sidebar /></aside>{/if}

  <div class="content">
    {#if route.name === "home" && compact}
      <main id="main" class="list-screen" aria-label="Sessions" tabindex="-1"><Sidebar screen /></main>
      <NudgeHost />
      <ToastHost bottom="calc(4.5rem + env(safe-area-inset-bottom))" />
    {:else if route.name === "home" || route.name === "new"}
      <NewSession />
    {:else if route.name === "session"}
      {#if sessions.current?.id === route.id}
        {#key route.id}<SessionScreen session={sessions.current} />{/key}
      {:else}
        <Screen title="Session"><p role="status" class="text-sm text-muted-foreground">Opening…</p></Screen>
      {/if}
    {:else if route.name === "apps"}
      <AppsScreen />
    {:else if route.name === "app" && route.info}
      {#key route.id}<AppInfo id={route.id} />{/key}
    {:else if route.name === "app"}
      {#key `${route.id} ${appSession?.id ?? ""}`}
        <AppScreen id={route.id} view={route.view} session={appSession} failed={app?.failed} why={app?.why} />
      {/key}
    {:else if route.name === "archived"}
      {#if Archived.screen}<Archived.screen />{:else}{@render loading(Archived)}{/if}
    {:else if route.name === "agents"}
      {#if Agents.screen}<Agents.screen id={route.id} />{:else}{@render loading(Agents)}{/if}
    {:else if Settings.screen}<Settings.screen section={route.section} />{:else}{@render loading(Settings)}{/if}
  </div>

  {#if layout.size === "medium"}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <dialog
      bind:this={drawer}
      class="drawer"
      aria-label="Sessions"
      onclose={drawerClosed}
      onclick={(event) => event.target === drawer && drawer?.close()}
    >
      {#if layout.drawerOpen}<Sidebar />{/if}
    </dialog>
  {/if}
</div>

<style>
  .shell {
    display: flex;
    height: 100dvh;
    overflow: hidden;
    background: var(--background);
    color: var(--foreground);
  }
  .sidebar {
    width: 272px;
    flex-shrink: 0;
    border-right: 1px solid var(--sidebar-border);
  }
  /* Below expanded the sidebar is a drawer or the first screen: gone from the first frame of a resize. */
  @media (max-width: 1023.98px) {
    .sidebar {
      display: none;
    }
  }
  .content {
    flex: 1;
    min-width: 0;
    display: flex;
    position: relative;
  }
  .list-screen {
    flex: 1;
    min-width: 0;
    outline: none;
  }
  .drawer {
    margin: 0;
    width: min(320px, 85vw);
    max-width: none;
    height: 100dvh;
    max-height: none;
    padding: 0;
    border: 0;
    border-right: 1px solid var(--border);
    background: var(--sidebar);
    color: var(--foreground);
    box-shadow: var(--shadow-popover);
  }
  .drawer[open] {
    animation: drawer-in 0.18s ease-out;
  }
  .drawer::backdrop {
    background: rgb(0 0 0 / 0.32);
  }
  @keyframes drawer-in {
    from {
      transform: translateX(-100%);
    }
  }
</style>
