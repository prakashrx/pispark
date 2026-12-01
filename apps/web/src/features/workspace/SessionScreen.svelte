<script lang="ts">
  /**
   * A session's screen (set 3): its name, state and actions in the top bar; its notices; the
   * conversation as Main, the screen's only scroll; and the dock: the shelf, the reply box and the
   * status line. Beside it, in the side panel (design language §1.5): its Details, or a view one of
   * its extensions offers. On compact those are screens of their own.
   */
  import { tick, untrack } from "svelte";
  import { focusMain } from "../../lib/focus";
  import Icon from "../../lib/ui/Icon.svelte";
  import Menu from "../../lib/ui/Menu.svelte";
  import { href } from "../../routes";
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
  /** The view has the whole width, not a column beside the conversation. */
  let wide = $state(false);
  /** The bar of the panel or screen a view shows in, for the view's own controls. */
  let viewBar = $state<HTMLElement>();
  // A question is asked in the conversation, so the conversation comes back beside the view.
  $effect(() => {
    if (session.info?.waiting) wide = false;
  });
  // A view the person opened takes focus, as Details do; one that was there when the screen opened does not.
  let focusView = $state(false);
  let lastView = untrack(() => view?.key);
  $effect(() => {
    const key = view?.key;
    if (key === lastView) return;
    lastView = key;
    if (key) return void (focusView = true);
    wide = false;
    // Its extension took the view away while focus was in it: focus goes to the conversation, not to nowhere.
    void tick().then(() => document.activeElement === document.body && focusMain());
  });
  function toDetails() {
    details.show(session.id);
    session.showView();
  }
  /**
   * From a view, the session's other views and its Details are one step away: the view's own
   * controls take the panel's title and Back, and going through Details to switch was awkward.
   */
  const switchTo = $derived([
    ...session.views
      .filter((offer) => offer.key !== view?.key)
      .map((offer) => ({
        id: `view-${offer.key}`,
        label: `${offer.title ?? offer.key}${offer.badge ? ` · ${offer.badge}` : ""}`,
        onselect: () => session.showView(offer.key),
      })),
    { id: "details", label: "Details", onselect: toDetails },
  ]);
  function closeView() {
    details.close(session.id);
    session.showView();
  }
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
      history.replaceState(history.state, "", href({ name: "session", id: session.id }));
      router.sync();
    });
  });
  const side = $derived(compact ? undefined : details.view(session.id));
  // One message box on screen: while this screen shows its reply box, a conversation an extension
  // places beside it (in a view) has none.
  const replyShown = $derived(!(compact && (view || panelRoute)));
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

{#snippet viewMenu()}
  <Menu label="Switch view" items={switchTo}>
    {#snippet trigger()}<Icon name="views" class="h-4 w-4 text-muted-foreground" />{/snippet}
  </Menu>
{/snippet}

{#snippet detailsMenu()}{#if detailsActions.length}<Menu label="Details actions" items={detailsActions} />{/if}{/snippet}

{#if compact && view}
  <Screen title={view.title ?? view.key} back={{ name: "session", id: session.id }} flush scroll={false} bind:bar={viewBar}>
    {#snippet actions()}{@render viewMenu()}{/snippet}
    {#snippet notices()}<SessionNotices />{/snippet}
    <SessionView {view} bar={viewBar} />
  </Screen>
{:else if compact && panelRoute}
  <Screen
    title={detailsTitle(panelRoute, agent)}
    back={panelRoute === "details" ? { name: "session", id: session.id } : { name: "session", id: session.id, panel: "details" }}
  >
    {#snippet actions()}{#if panelRoute === "details"}{@render detailsMenu()}{/if}{/snippet}
    <SessionDetails view={panelRoute} focus={details.focus(session.id)} />
  </Screen>
{:else}
  <Screen
    title={name}
    {...parent ? { back: client.backTo(parent), backLabel: sessionName(parent) } : {}}
    rename={session.info ? (title) => session.rename(title) : undefined}
    bind:renaming
    flush
    dock={replyDock}
  >
    {#snippet actions()}<SessionBar onrename={() => (renaming = true)} />{/snippet}
    {#snippet notices()}<SessionNotices />{/snippet}
    <Conversation />
  </Screen>
  {#if view}
    <SidePanel
      title={view.title ?? view.key}
      flush
      wide={view.wide}
      bind:bar={viewBar}
      over={!(view.wide ? layout.wideFits : layout.panelFits)}
      expanded={wide}
      wantsFocus={focusView}
      onfocused={() => (focusView = false)}
      onexpand={(expanded) => (wide = expanded)}
      onback={toDetails}
      backLabel="Back to Details"
      onclose={closeView}
      closeLabel={`Close ${view.title ?? view.key}`}
    >
      {#snippet actions()}{@render viewMenu()}{/snippet}
      <SessionView {view} bar={viewBar} />
    </SidePanel>
  {:else if side}
    <SidePanel
      title={detailsTitle(side, agent)}
      over={!layout.panelFits}
      expanded={side !== "details" && details.expanded}
      wantsFocus={details.wantsFocus}
      onfocused={() => (details.wantsFocus = false)}
      onexpand={side === "details" ? undefined : (expanded) => (details.expanded = expanded)}
      onback={side === "details" ? undefined : () => details.back(session.id)}
      backLabel="Back to Details"
      onclose={() => details.close(session.id)}
      closeLabel="Close Details"
    >
      {#snippet actions()}{#if side === "details"}{@render detailsMenu()}{/if}{/snippet}
      <SessionDetails view={side} focus={details.focus(session.id)} />
    </SidePanel>
  {/if}
{/if}

<style>
  /* Inside a child, by its message box: who hears what the person changes here. */
  .told {
    padding: 0 0.25rem 0.25rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
</style>
