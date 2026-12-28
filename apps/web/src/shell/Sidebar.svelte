<script lang="ts">
  /**
   * The app's navigation: PiSpark's mark, then Agents, Settings and New session as icons; Search,
   * Apps (a row that opens their own screen), sessions by date, Archived. The mark is also the status: it says when a
   * session works, how many wait for you and when a run didn't work, and pressing it shows Now in
   * place of the sessions. The same content is the sidebar on expanded, the drawer on medium and
   * the first screen on compact.
   */
  import { untrack } from "svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Input from "../lib/ui/Input.svelte";
  import InputFrame from "../lib/ui/InputFrame.svelte";
  import SparkMark from "../lib/ui/SparkMark.svelte";
  import { canBuild, isBuild } from "../features/apps/app-builder";
  import { appStanding } from "../features/apps/app-standing";
  import SessionMark from "../features/workspace/SessionMark.svelte";
  import SessionTree from "../features/workspace/SessionTree.svelte";
  import SessionRow from "../features/workspace/SessionRow.svelte";
  import { useSessions } from "../features/workspace/session-client.svelte";
  import { dateGroups, sessionName } from "../features/workspace/session-presentation";
  import type { Route } from "../routes";
  import NowList from "../features/now/NowList.svelte";
  import { nowOf, sparkOf } from "../features/now/now";
  import { sourcesOf } from "../features/started/work";
  import { layout } from "./layout.svelte";
  import { hostBridge } from "../features/host/host-bridge.svelte";
  import { router } from "./router.svelte";

  let { screen = false }: { screen?: boolean } = $props();
  const client = useSessions();
  let query = $state(untrack(() => (screen ? client.phoneList.query : "")));
  function restoreList(node: HTMLElement) {
    if (screen) node.scrollTop = client.phoneList.top;
  }

  const backend = $derived(
    ["Connected", "Live", "Resuming", "Unloaded"].includes(client.connection)
      ? "ok"
      : client.connection === "Disconnected"
        ? "offline"
        : "connecting",
  );
  // Most recently active first (L-07): a session you just replied to is at the top, whenever it started.
  const newestFirst = $derived([...client.sessions].sort((a, b) => b.lastActivity.localeCompare(a.lastActivity)));
  // A session another one started is listed under it (when that one is listed). An app's own
  // session is the app, and the other sessions of its agent are its work: App info lists them.
  // The conversations apps are built in are on Apps.
  const listed = $derived(new Set(client.sessions.map((session) => session.id)));
  const roots = $derived(
    newestFirst.filter((session) => !session.agent?.home && !isBuild(session) && !(session.parent && listed.has(session.parent))),
  );
  // Apps: one row, there when there are apps or they can be built; it says when one needs you.
  const apps = $derived(client.agents.items.filter((agent) => agent.valid && agent.home));
  const showApps = $derived(apps.length > 0 || canBuild(client));
  const appNeedsYou = $derived(apps.some((agent) => appStanding(agent.id, client.sessions).state === "needs-you"));
  $effect(() => {
    if (screen) client.phoneList.query = query;
  });
  const needle = $derived(query.trim().toLowerCase());
  const found = $derived(needle ? newestFirst.filter((session) => sessionName(session).toLowerCase().includes(needle)) : []);
  const groups = $derived(dateGroups(roots));
  // The open session moves to the top when it does something (L-07): keep its row in sight.
  let sessionsNav = $state<HTMLElement>();
  const openAt = $derived(newestFirst.findIndex((session) => session.id === client.selected));
  $effect(() => {
    if (openAt < 0) return;
    sessionsNav?.querySelector<HTMLElement>('a[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  });
  // What is for you, and the mark that says so. Read again as the lists change.
  const now = $derived(nowOf(sourcesOf(client), Date.now()));
  const spark = $derived(sparkOf(now, client.sessions));
  const route = $derived(router.route);
  const at = (name: Route["name"]) => (route.name === name ? "page" : undefined);
</script>

<div class="sidebar" class:screen>
  <div class="head">
    <button
      type="button"
      class="brand"
      aria-pressed={layout.now}
      aria-label={`Now${spark.label ? `: ${spark.label}` : ""}`}
      title={layout.now ? "Back to sessions" : spark.label || "Now"}
      data-purpose="now-toggle"
      onclick={() => layout.toggleNow()}
    >
      <SparkMark count={spark.count} failed={spark.failed} live={spark.live} />
      {#if !hostBridge.can("places")}<span class="brand-name">PiSpark</span>{/if}
    </button>
    <!-- Hosted by an app that keeps several servers: the server's name, which opens the app's list of them. -->
    {#if hostBridge.can("places")}<button
        type="button"
        class="server"
        aria-label={`${hostBridge.serverName ?? client.host.status?.name ?? "This server"}: your servers`}
        data-purpose="places"
        onclick={() => hostBridge.places()}
      >
        <span class="brand-name truncate">{hostBridge.serverName ?? client.host.status?.name ?? "PiSpark"}</span><Icon
          name="chevronDown"
          class="h-4 w-4 shrink-0"
        />
      </button>{/if}
    <!-- Quiet when the server is reached; otherwise said in words, not only colour. -->
    <span
      class="backend"
      data-state={backend}
      role="img"
      aria-label={`Backend: ${client.connection}`}
      title={`Backend: ${client.connection}`}
    >
      {#if backend !== "ok"}<span aria-hidden="true">{backend === "offline" ? "Offline" : "Connecting…"}</span>{/if}
    </span>
    <span class="grow"></span>
    <a
      class="tap"
      href="#/agents"
      aria-label="Agents"
      title="Agents"
      aria-current={at("agents")}
      onclick={() => client.agents.collection()}
    >
      <Icon name="people" class="h-4 w-4" />
    </a>
    <a class="tap" href="#/settings" aria-label="Settings" title="Settings" aria-current={at("settings")}>
      <Icon name="settings" class="h-4 w-4" />
    </a>
    <a class="tap" href="#/new" aria-label="New session" title="New session" aria-current={at("new")}>
      <Icon name="compose" class="h-4 w-4" />
    </a>
    {#if !screen && layout.size === "expanded"}
      <button type="button" class="tap" aria-label="Hide sidebar" aria-expanded="true" onclick={() => layout.toggleSidebar()}>
        <Icon name="collapse" class="h-4 w-4" />
      </button>
    {/if}
  </div>

  {#if client.sessions.length && !layout.now}<div class="top">
      <InputFrame variant="filled" class="search">
        {#snippet leading()}<Icon name="search" class="h-4 w-4" />{/snippet}
        <Input type="search" appearance="bare" label="Search sessions" placeholder="Search" bind:value={query} />
      </InputFrame>
    </div>{/if}

  <div
    class="list"
    use:restoreList
    onscroll={(event) => {
      if (screen) client.phoneList.top = event.currentTarget.scrollTop;
    }}
  >
    <!-- Apps: a screen of their own, one row above the sessions; it says when one needs you. -->
    {#if showApps && !layout.now && !needle}<a class="nav-item apps-row" href="#/apps" aria-current={at("apps")}>
        <Icon name="apps" class="h-4 w-4" /><span class="flex-1">Apps</span>
        {#if appNeedsYou}<SessionMark state="needs-you" />{/if}
      </a>{/if}
    {#if layout.now}<nav aria-label="Now"><NowList {now} /></nav>
    {:else}<nav aria-label="Sessions" bind:this={sessionsNav}>
        {#if needle}
          <p class="label">Results</p>
          {#each found as session (session.id)}<SessionRow {session} name={sessionName(session)} />{:else}<p class="empty">
              No session matches “{query.trim()}”.
            </p>{/each}
        {:else}
          {#each groups as group (group.label)}
            <p class="label">{group.label}</p>
            <div class="space-y-px">
              {#each group.items as session (session.id)}<SessionTree {session} name={sessionName(session)} />{/each}
            </div>
          {:else}
            {#if screen && !client.catalogLoading && client.providers.noProvider}
              <div class="first">
                <span class="first-mark"><SparkMark size={44} /></span>
                <p class="first-title">Welcome to PiSpark</p>
                <p class="first-text">Connect a model provider first, such as OpenAI or Anthropic. It takes a minute.</p>
                <a class="ui-button" data-variant="primary" href="#/settings/providers">Set up a provider</a>
              </div>
            {:else if screen && !client.catalogLoading}
              <div class="first">
                <span class="first-mark"><SparkMark size={44} /></span>
                <p class="first-title">No sessions yet</p>
                <p class="first-text">Ask anything to start one. Sessions keep running here, even with the browser closed.</p>
                <a class="ui-button" data-variant="primary" href="#/new">New session</a>
              </div>
            {:else}<p class="empty">No sessions yet.</p>{/if}
          {/each}
          {#if client.archivedCount}<a class="nav-item archived" href="#/archived" aria-current={at("archived")}>
              <Icon name="archive" class="h-4 w-4" /><span class="flex-1">Archived</span>
              <span class="count">{client.archivedCount}</span>
            </a>{/if}
        {/if}
      </nav>{/if}
  </div>
</div>

<style>
  .sidebar {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--sidebar);
    color: var(--sidebar-foreground);
    /* For the lines of Now and the badge on the mark: this place's own colours. */
    --line-hover: var(--sidebar-hover);
    --badge-ring: var(--sidebar);
  }
  .sidebar.screen {
    background: var(--background);
    --badge-ring: var(--background);
  }
  .screen :global([data-session-link]) {
    font-size: 1rem;
    letter-spacing: -0.01em;
  }
  .screen .label {
    padding-top: 0.55rem;
    padding-bottom: 0.125rem;
  }
  .head {
    display: flex;
    align-items: center;
    min-height: 3rem;
    padding: 0.25rem 0.5rem 0.25rem 0.75rem;
  }
  /* The mark and the name are one control: Now, and back. */
  .brand {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-height: 2.25rem;
    margin-right: 0.5rem;
    padding: 0 0.5rem 0 0.25rem;
    border-radius: var(--radius-sm);
  }
  .server {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
    min-height: 2.25rem;
    margin-right: 0.5rem;
    padding: 0 0.375rem;
    border-radius: var(--radius-sm);
    color: var(--sidebar-foreground);
  }
  .server:hover,
  .brand:hover,
  .brand[aria-pressed="true"] {
    background: var(--sidebar-hover);
  }
  .brand-name {
    font-size: var(--text-lg);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .backend {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-size: var(--text-xs);
    font-weight: 600;
  }
  .backend[data-state="offline"] {
    color: var(--danger-foreground);
  }
  .backend[data-state="connecting"] {
    color: var(--muted-foreground);
  }
  /* A small dot always; words only when the server isn't reached. */
  .backend::before {
    content: "";
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: var(--radius-full);
    background: currentColor;
  }
  .backend[data-state="ok"] {
    color: var(--success);
  }
  .backend[data-state="connecting"]::before {
    animation: backend-pulse 2s ease-in-out infinite;
  }
  @keyframes backend-pulse {
    50% {
      opacity: 0.4;
    }
  }
  .grow {
    flex: 1;
  }
  .tap {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: var(--radius-sm);
    color: var(--muted-foreground);
  }
  .tap:hover,
  .tap[aria-current="page"] {
    background: var(--sidebar-hover);
    color: var(--foreground);
  }
  /* Touch: full-size targets. */
  @media (hover: none) {
    .tap {
      width: 2.75rem;
      height: 2.75rem;
    }
    .brand {
      min-height: 2.75rem;
    }
  }
  .top {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    padding: 0.25rem 0.75rem 0.5rem;
  }
  .sidebar :global(.search) {
    min-height: 2.25rem;
  }
  .sidebar :global(.search .ui-input) {
    font-size: var(--text-md);
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 0.5rem 0.75rem;
  }
  .label {
    padding: 0.75rem 0.75rem 0.25rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--subtle-foreground);
  }
  .empty {
    padding: 0.75rem;
    font-size: var(--text-md);
    color: var(--muted-foreground);
  }
  .apps-row {
    margin-bottom: 0.25rem;
  }
  .archived {
    margin-top: 0.5rem;
    color: var(--muted-foreground);
  }
  .count {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .first {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
    padding: 3rem 1rem 1rem;
    text-align: center;
  }
  .first-mark {
    margin-bottom: 0.25rem;
  }
  .first-title {
    font-weight: 600;
  }
  .first-text {
    max-width: 18rem;
    margin-bottom: 0.25rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
</style>
