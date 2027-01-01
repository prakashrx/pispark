<script lang="ts">
  /**
   * A session's screen (set 3): its name, state and actions in the top bar; its notices; the
   * conversation as Main, the screen's only scroll; and the dock: the shelf, the reply box and the
   * status line. Its extensions' views show in a split beside the conversation (the whole width
   * where two don't fit), as tabs; its Details float over the screen, or rise as a sheet on compact.
   */
  import { tick, untrack } from "svelte";
  import { focusMain } from "../../lib/focus";
  import Icon from "../../lib/ui/Icon.svelte";
  import Menu from "../../lib/ui/Menu.svelte";
  import Sheet from "../../lib/ui/Sheet.svelte";
  import { href, type DetailsView } from "../../routes";
  import Screen from "../../shell/Screen.svelte";
  import SidePanel from "../../shell/SidePanel.svelte";
  import { layout } from "../../shell/layout.svelte";
  import { router } from "../../shell/router.svelte";
  import Composer from "./Composer.svelte";
  import ReadOnlyReply from "./ReadOnlyReply.svelte";
  import ContributionPoint from "./ContributionPoint.svelte";
  import Conversation from "./Conversation.svelte";
  import SessionBar from "./SessionBar.svelte";
  import SessionDetails, { detailsTitle } from "./SessionDetails.svelte";
  import SessionNotices from "./SessionNotices.svelte";
  import SessionView from "./SessionView.svelte";
  import Shelf from "./Shelf.svelte";
  import ActivityStrip from "../started/ActivityStrip.svelte";
  import StatusLine from "./StatusLine.svelte";
  import { details } from "./details.svelte";
  import { askForReplyBox } from "./reply-box.svelte";
  import type { Session } from "./session.svelte";
  import { provideSession, useSessions } from "./session-client.svelte";
  import { canArchive, sessionName } from "./session-presentation";

  let { session }: { session: Session } = $props();
  // svelte-ignore state_referenced_locally
  provideSession(session);
  const client = useSessions();
  const name = $derived(session.info ? sessionName(session.info) : "Session");
  let renaming = $state(false);
  // Looking at it reads it (L-17): when it is on screen and the page is in view.
  let visible = $state(typeof document === "undefined" || document.visibilityState === "visible");
  $effect(() => {
    function foreground() {
      visible = document.visibilityState === "visible";
      if (visible) void session.recheckCommand();
    }
    document.addEventListener("visibilitychange", foreground);
    return () => document.removeEventListener("visibilitychange", foreground);
  });
  $effect(() => {
    // Looking at it reads it, and what it noted is no longer new.
    if ((session.info?.unread || session.info?.notes) && visible) void client.seen(session.id);
  });
  const agent = $derived(session.info?.agent.name);
  // A session another one started: its parent is the way back, and is told what the person changes
  // here while it still works on what the parent asked.
  const parent = $derived(session.info?.ask ? client.sessions.find((each) => each.id === session.info!.parent) : undefined);
  const asked = $derived(!!parent && ["working", "waiting", "asked"].includes(session.info!.ask!.state));
  const view = $derived(session.views.find((offer) => offer.key === session.shownView));
  const compact = $derived(layout.size === "compact");
  /** The view rises over the conversation as a sheet, as Details do. */
  const viewSheet = $derived(!!view?.sheet && compact);
  /** The views have the whole width where they and the conversation don't fit side by side (a phone, an upright tablet). */
  const viewFull = $derived(!!view && !viewSheet && (compact || !(view.wide ? layout.wideFits : layout.panelFits)));
  /** The view has the whole width, not a column beside the conversation. */
  let wide = $state(false);
  /** The bar of the panel or screen a view shows in, for the view's own controls. */
  let viewBar = $state<HTMLElement>();
  // A question is asked in the conversation, so the conversation comes back.
  $effect(() => {
    if (!session.info?.waiting) return;
    wide = false;
    if (untrack(() => viewSheet)) session.showView();
  });
  // A view the person opened takes focus, as Details do; one that was there when the screen opened does not.
  let focusView = $state(false);
  let lastView = untrack(() => view?.key);
  /** A tab was chosen: focus stays on the tabs rather than moving to the view's title. */
  let byTab = false;
  $effect(() => {
    const key = view?.key;
    if (key === lastView) return;
    lastView = key;
    if (key && byTab) return void (byTab = false);
    if (key) return void (focusView = true);
    wide = false;
    // Its extension took the view away while focus was in it: focus goes to the conversation, not to nowhere.
    void tick().then(() => document.activeElement === document.body && focusMain());
  });
  function closeView() {
    session.showView();
    void tick().then(() => document.querySelector<HTMLElement>("[data-views-toggle]")?.focus());
  }
  /** Left/Right, Home and End move between the views' tabs, showing each. */
  function tabKeys(event: KeyboardEvent) {
    const index = session.views.findIndex((offer) => offer.key === view?.key);
    const count = session.views.length;
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1 + count, Home: 0, End: count - 1 }[event.key];
    if (next === undefined || !count) return;
    event.preventDefault();
    const key = session.views[next % count]!.key;
    byTab = true;
    session.showView(key);
    // The tabs are drawn anew where the view shows: find the tab again once they are.
    void tick().then(() => document.querySelector<HTMLElement>(`[role="tab"][data-view="${CSS.escape(key)}"]`)?.focus());
  }
  /** How tall the reply box and what sits with it are, so floating Details end above them. */
  let dockHeight = $state(0);
  /** The sheet's Close on compact: back to the session's own address. */
  const closeSheet = () => details.closeSheet(session.id);
  $effect(() => {
    if (!panelRoute) untrack(() => details.forgetSheet(session.id));
  });
  // An extension's window title names the browser tab while this session is open.
  $effect(() => {
    const title = session.doc?.extensions.title;
    if (!title) return;
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  });

  // The address may name a view of Details: on compact that is the screen; wider, the side panel
  // opens on it and the address goes back to the session's own.
  const panelRoute = $derived(router.route.name === "session" && router.route.id === session.id ? router.route.panel : undefined);
  $effect(() => {
    const opened = panelRoute;
    if (compact || !opened) return;
    untrack(() => {
      details.show(session.id, opened, details.focus(session.id));
      router.replace({ name: "session", id: session.id });
    });
  });
  const side = $derived(compact ? undefined : details.view(session.id));
  // One message box on screen: while this screen shows its reply box, a conversation an extension
  // places beside it (in a view) has none.
  const replyShown = $derived(!viewFull);
  $effect(() => {
    if (!replyShown) return;
    const box = askForReplyBox(true);
    return () => box.release();
  });
  // Details' own actions: editing the agent for this session is an action, not a panel.
  const detailsActions = $derived([
    ...(session.doc ? [{ id: "edit-agent", label: "Edit agent for this session", onselect: () => details.show(session.id, "agent") }] : []),
    ...(session.info && canArchive(session.info)
      ? [{ id: "archive", label: "Archive", onselect: () => void client.archive(session.id) }]
      : []),
  ]);
</script>

{#snippet replyDock()}
  <Shelf />
  {#if session.info}<ActivityStrip owner={session.info} />{/if}
  {#if parent && asked}<p class="told">{sessionName(parent)} is told what you change here.</p>{/if}
  {#if session.doc?.readOnly}<ReadOnlyReply />{:else}<Composer mode="reply" />{/if}
  <ContributionPoint point="session.input.below" />
  <StatusLine />
{/snippet}

{#snippet viewTabs()}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div class="view-tabs" role="tablist" aria-label="Views" tabindex="-1" onkeydown={tabKeys}>
    {#each session.views as offer (offer.key)}
      {@const on = offer.key === view?.key}
      <button
        type="button"
        class="view-tab"
        role="tab"
        data-view={offer.key}
        aria-selected={on}
        tabindex={on ? 0 : -1}
        onclick={() => {
          if (on) return;
          byTab = true;
          session.showView(offer.key);
        }}
      >
        {offer.title ?? offer.key}{#if offer.badge && !on}<span class="badge">{offer.badge}</span>{/if}
      </button>
    {/each}
  </div>
{/snippet}

{#snippet detailsBody(shown: DetailsView)}
  <SessionDetails view={shown} focus={details.focus(session.id)} />
{/snippet}

{#snippet detailsMenu()}{#if detailsActions.length}<Menu label="Details actions" items={detailsActions} />{/if}{/snippet}

{#if view && viewFull}
  <!-- Where two columns don't fit, the views have the whole screen under the session's own bar; Views or Back bring the conversation back.
       The view's own controls sit in the tab row, as in the split, so the session's bar keeps its name. -->
  <Screen title={name} back={{ name: "session", id: session.id }} flush scroll={false}>
    {#snippet actions()}<SessionBar onrename={() => (renaming = true)} />{/snippet}
    {#snippet below()}<div class="view-row">
        {@render viewTabs()}
        <div class="view-own" bind:this={viewBar}></div>
      </div>{/snippet}
    {#snippet notices()}<SessionNotices />{/snippet}
    <SessionView {view} bar={viewBar} />
  </Screen>
{:else}
  <Screen
    title={name}
    {...parent ? { back: client.backTo(parent), backLabel: sessionName(parent) } : {}}
    rename={session.info ? (title) => session.rename(title) : undefined}
    bind:renaming
    flush
    dock={replyDock}
    bind:dockHeight
  >
    {#snippet actions()}<SessionBar onrename={() => (renaming = true)} />{/snippet}
    {#snippet notices()}<SessionNotices />{/snippet}
    <Conversation />
  </Screen>
  {#if view && viewSheet}
    <Sheet label={view.title ?? view.key} full={view.sheet === "full"} onclose={() => session.showView()}>
      <header class="sheet-bar">
        {#if session.views.length > 1}{@render viewTabs()}{/if}
        <div class="view-own" bind:this={viewBar}></div>
        <button type="button" class="tap" aria-label="Close" title="Close" onclick={() => session.showView()}>
          <Icon name="close" class="h-4 w-4" />
        </button>
      </header>
      <div class="sheet-view"><SessionView {view} bar={viewBar} /></div>
    </Sheet>
  {:else if view}
    <SidePanel
      title={view.title ?? view.key}
      flush
      wide={view.wide}
      bind:bar={viewBar}
      expanded={wide}
      wantsFocus={focusView}
      onfocused={() => (focusView = false)}
      onexpand={(expanded) => (wide = expanded)}
      onclose={closeView}
      closeLabel="Close views"
    >
      {#snippet tabs()}{@render viewTabs()}{/snippet}
      {#snippet actions()}{#if view.wide && layout.wideFits && !wide && Math.abs(layout.panelShare - 0.5) > 0.02}<button
            type="button"
            class="tap"
            aria-label="Split evenly"
            title="Split evenly"
            onclick={() => layout.evenSplit()}
          >
            <Icon name="panel" class="h-4 w-4" />
          </button>{/if}{/snippet}
      <SessionView {view} bar={viewBar} />
    </SidePanel>
  {/if}
  {#if side}
    <SidePanel
      title={detailsTitle(side, agent)}
      floating
      clear={view ? 0 : dockHeight + 8}
      expanded={side !== "details" && details.expanded}
      wantsFocus={details.wantsFocus}
      onfocused={() => (details.wantsFocus = false)}
      onexpand={side === "details" ? undefined : (expanded) => (details.expanded = expanded)}
      onback={side === "details" ? undefined : () => details.back()}
      backLabel="Back to Details"
      onclose={() => details.close()}
      closeLabel="Close Details"
    >
      {#snippet actions()}{#if side === "details"}{@render detailsMenu()}{/if}{/snippet}
      {@render detailsBody(side)}
    </SidePanel>
  {/if}
  {#if compact && panelRoute}
    <!-- Compact: Details rise as a sheet over the conversation; their pages open inside it with Back. -->
    <Sheet label={detailsTitle(panelRoute, agent)} onclose={closeSheet}>
      <header class="sheet-bar">
        {#if panelRoute !== "details"}<a
            class="tap"
            href={href({ name: "session", id: session.id, panel: "details" })}
            aria-label="Back to Details"
            title="Back to Details"
          >
            <Icon name="back" class="h-4 w-4" />
          </a>{/if}
        <h2 class="sheet-title" tabindex="-1">{detailsTitle(panelRoute, agent)}</h2>
        {#if panelRoute === "details"}{@render detailsMenu()}{/if}
        <button type="button" class="tap" aria-label="Close Details" title="Close Details" onclick={closeSheet}>
          <Icon name="close" class="h-4 w-4" />
        </button>
      </header>
      <div class="sheet-body">{@render detailsBody(panelRoute)}</div>
    </Sheet>
  {/if}
{/if}

<style>
  /* Compact: the tabs, then the view's own controls, under the session's bar; the controls take a line
     of their own when the tabs leave them too little room. */
  .view-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 0.25rem;
    min-width: 0;
  }
  .view-own {
    flex: 1 1 15rem;
    min-width: 0;
    display: flex;
    align-items: center;
  }
  .view-own:empty {
    display: none;
  }
  /* The views, as tabs: in the split's bar, or under the session's bar on compact. */
  .view-tabs {
    display: flex;
    align-items: stretch;
    gap: 0.25rem;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .view-tab {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: 2.75rem;
    padding: 0 0.5rem;
    font-size: var(--text-md);
    color: var(--muted-foreground);
    white-space: nowrap;
    box-shadow: inset 0 -2px 0 transparent;
  }
  .view-tab:hover {
    color: var(--foreground);
  }
  .view-tab[aria-selected="true"] {
    color: var(--foreground);
    box-shadow: inset 0 -2px 0 var(--interactive);
  }
  .view-tab:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }
  .badge {
    min-width: 1rem;
    padding: 0 0.3rem;
    border-radius: var(--radius-full);
    background: var(--chip);
    color: var(--foreground);
    font-size: var(--text-2xs);
    font-weight: 600;
    line-height: 1rem;
    text-align: center;
  }
  .tap {
    display: grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    flex-shrink: 0;
    border-radius: var(--radius);
    color: var(--muted-foreground);
  }
  .tap:hover {
    background: var(--accent);
    color: var(--foreground);
  }
  .sheet-bar {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.125rem;
    min-height: 3rem;
    padding: 0 0.5rem 0.25rem 1rem;
    border-bottom: 1px solid var(--border);
  }
  .sheet-bar > .tap:first-child {
    margin-left: -0.5rem;
  }
  .sheet-title {
    flex: 1;
    min-width: 0;
    font-size: var(--text-base);
    font-weight: 600;
    outline: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* A view fills the sheet, which is then as tall as a sheet gets. */
  .sheet-view {
    flex: 0 1 100dvh;
    min-height: 0;
    display: flex;
  }
  .sheet-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0.75rem 1rem 1.5rem;
    container-type: inline-size;
  }
  /* Inside a child, by its message box: who hears what the person changes here. */
  .told {
    padding: 0 0.25rem 0.25rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
</style>
