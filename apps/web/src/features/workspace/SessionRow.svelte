<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import Button from "../../lib/ui/Button.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import Modal from "../../lib/ui/Modal.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import InlineEdit from "../../lib/ui/InlineEdit.svelte";
  import SessionMark from "./SessionMark.svelte";
  import { useSessions } from "./session-client.svelte";
  import { canArchive, parentState, sessionRoute, type SessionState } from "./session-presentation";
  import { sourcesOf, startedBy, summary } from "../started/work";
  import { runFailed } from "../schedules/schedule-presentation";
  import { describeSchedule } from "../../../../server/src/contract/cron";
  import { agentIcon, DEFAULT_AGENT } from "../../../../server/src/contract/agent-protocol";
  import type { SessionInfo } from "../../../../server/src/contract/protocol";
  import { href } from "../../routes";
  /**
   * A session in the sidebar, on one line: its agent's mark, its name, how
   * many of the sessions and processes it started are still going, a clock when it owns a schedule
   * that is on (a mark instead when that schedule's last run failed), and its state, which speaks for
   * the sessions it started too (they have no rows of their own). A note it left since the person
   * last looked is a second line under its name, until they open it. Rename (in place) and Archive show on hover or
   * focus; on a touch screen a long press (or a right-click anywhere) opens the row's actions in a sheet.
   */
  let {
    session,
    name,
    muted = false,
    before,
    status,
    class: className = "",
  }: {
    session: SessionInfo;
    name: string;
    /** The name is a stand-in (an app's untitled session). */
    muted?: boolean;
    /** A control at the start of the row, such as the toggle for the sessions it started. */
    before?: Snippet;
    /** The mark to show instead of the session's own, such as the foremost of it and its children. */
    status?: SessionState;
    class?: string;
  } = $props();
  const client = useSessions();
  const archivable = $derived(canArchive(session));
  // Its schedules that are on: few sessions own one, so the clock is always shown, never only on hover.
  const timers = $derived(client.schedules.schedules.filter((x) => x.sessionId === session.id && x.on));
  const timerFailed = $derived(timers.some((x) => x.runs[0] && runFailed(x.runs[0])));
  // What it started that is still going: the sessions and processes, which "Started here" lists.
  const going = $derived(
    startedBy(session, sourcesOf(client), Date.now()).filter((work) => work.open && (work.kind === "session" || work.kind === "process")),
  );
  const shown = $derived(
    status ??
      parentState(
        session,
        client.sessions.filter((each) => each.parent === session.id && each.ask),
      ),
  );
  // Every session carries its agent's mark, Default's too, except where something else says more. A
  // session of an app's agent is listed in the app's App info, where its mark would only repeat it. A
  // Default conversation an app or agent started for the person carries its starter's mark: where it
  // came from. Default goes without saying to a screen reader.
  const marked = $derived(session.agent.home || (session.from && session.agent.id === DEFAULT_AGENT) ? session.from : session.agent);
  const agent = $derived(marked?.name);
  let row = $state<HTMLElement>();
  /** The row's actions, opened by a long press or a right-click. */
  let actions = $state(false);
  let renaming = $state(false);
  function startRename() {
    actions = false;
    renaming = true;
  }
  let press: ReturnType<typeof setTimeout> | undefined;
  let pressed = false;
  function pressStart(event: PointerEvent) {
    if (event.pointerType !== "touch") return;
    pressed = false;
    press = setTimeout(() => {
      pressed = true;
      actions = true;
    }, 500);
  }
  const pressEnd = () => clearTimeout(press);
  async function archive() {
    // The row goes away: focus moves to the next session in the sidebar, else the one before.
    const links = [...document.querySelectorAll<HTMLElement>("[data-session-link]")];
    const at = links.findIndex((link) => row?.contains(link));
    const neighbour = (links[at + 1] ?? links[at - 1])?.dataset.sessionLink;
    actions = false;
    if (!(await client.archive(session.id))) return;
    await tick();
    const next = neighbour && document.querySelector<HTMLElement>(`[data-session-link="${neighbour}"]`);
    if (next) next.focus();
    else document.querySelector<HTMLElement>('nav[aria-label="Sessions"] a, nav[aria-label="Sessions"] button')?.focus();
  }
</script>

<div class="nav-item session-row {className}" bind:this={row}>
  {@render before?.()}
  {#if renaming}
    <InlineEdit
      value={session.title ?? ""}
      label="Name"
      onsave={(title) => client.rename(session.id, title)}
      ondone={() => {
        renaming = false;
        void tick().then(() => row?.querySelector<HTMLElement>("[data-rename]")?.focus());
      }}
    />
  {:else}<a
      href={href(sessionRoute(session))}
      class="flex min-w-0 flex-1 items-center gap-2"
      data-session-link={session.id}
      aria-current={session.id === client.selected ? "page" : undefined}
      onpointerdown={pressStart}
      onpointerup={pressEnd}
      onpointercancel={pressEnd}
      onpointermove={pressEnd}
      oncontextmenu={(event) => {
        event.preventDefault();
        clearTimeout(press);
        actions = true;
      }}
      onclick={(event) => {
        // The long press opened the actions; the touch that ends it doesn't also open the session.
        if (pressed) {
          event.preventDefault();
          pressed = false;
        }
      }}
    >
      {#if agent}<span class="inline-flex" title={agent}>
          <IdentityMark name={agent} src={marked && agentIcon(marked)} fill />{#if marked?.id !== DEFAULT_AGENT}<span class="sr-only">
              {agent}:
            </span>{/if}
        </span>{/if}
      <span class="min-w-0 flex-1">
        <span class="block truncate" class:text-muted-foreground={muted} class:unread={session.unread}>{name}</span>
        {#if session.note && session.notes}<span class="note">
            <span class="sr-only">Note:</span>
            <span class="truncate">{session.note}</span>
            {#if session.notes > 1}<span class="more">
                <span aria-hidden="true">+{session.notes - 1}</span><span class="sr-only">
                  and {session.notes - 1} more since you looked
                </span>
              </span>{/if}
          </span>{/if}
      </span>
    </a>{/if}
  {#if timers.length}<span
      class="timer"
      class:failed={timerFailed}
      title={timerFailed ? "Its last scheduled run failed" : `On a schedule: ${timers.map((x) => describeSchedule(x)).join(", ")}`}
    >
      <Icon name={timerFailed ? "alert" : "clock"} class="h-3.5 w-3.5" /><span class="sr-only">
        {timerFailed ? "Its last scheduled run failed" : "On a schedule"}
      </span>
    </span>{/if}
  {#if going.length}<span class="going" title={`Still going: ${summary(going)}`}>
      <span aria-hidden="true">{going.length}</span><span class="sr-only">Still going: {summary(going)}</span>
    </span>{/if}
  <SessionMark state={shown} />
  {#if session.unread && !shown}<span class="unread-dot" title="New since you looked">
      <span class="sr-only">New since you looked</span>
    </span>{/if}
  {#if !renaming}<span class="row-actions">
      <button type="button" class="row-action" data-rename aria-label={`Rename ${name}`} title="Rename" onclick={startRename}>
        <Icon name="pencil" class="h-3.5 w-3.5" />
      </button>{#if archivable}<button type="button" class="row-action" aria-label={`Archive ${name}`} title="Archive" onclick={archive}>
          <Icon name="archive" class="h-4 w-4" />
        </button>{/if}
    </span>{/if}
</div>

{#if actions}
  <Modal label={name} title={name} size="small" onclose={() => (actions = false)}>
    <div class="flex flex-col gap-2">
      <Button onclick={startRename}><Icon name="pencil" class="h-4 w-4" />Rename</Button>
      {#if archivable}<Button onclick={() => void archive()}><Icon name="archive" class="h-4 w-4" />Archive</Button>{/if}
    </div>
  </Modal>
{/if}

<style>
  .session-row {
    position: relative;
    min-height: 2rem;
    padding-top: 0.25rem;
    padding-bottom: 0.25rem;
  }
  /* New since you looked (on any device): the name stands out and a dot says so (design set 9/2). */
  .unread {
    font-weight: 600;
  }
  /* What it noted since you looked: quieter than its name, on a line of its own. */
  .note {
    display: flex;
    gap: 0.375rem;
    font-size: var(--text-xs);
    font-weight: 400;
    color: var(--muted-foreground);
  }
  .more {
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }
  .unread-dot {
    flex-shrink: 0;
    width: 0.5rem;
    height: 0.5rem;
    margin-inline: 0.25rem;
    border-radius: var(--radius-full);
    background: var(--interactive);
  }
  .timer {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--subtle-foreground, var(--muted-foreground));
  }
  .timer.failed {
    color: var(--foreground);
  }
  .going {
    flex-shrink: 0;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    font-variant-numeric: tabular-nums;
  }
  .session-row:focus-within {
    background: var(--sidebar-hover);
  }
  /* The row is two controls; it is marked as the place you are through its link. */
  .session-row:has(a[aria-current="page"]) {
    background: var(--sidebar-accent);
    font-weight: 500;
  }
  /* Over the end of the row when pointed at or reached by keyboard, so the name keeps its width. */
  .row-actions {
    position: absolute;
    right: 0.375rem;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    background: var(--sidebar-hover);
    box-shadow: -0.75rem 0 0.5rem 0.125rem var(--sidebar-hover);
    border-radius: var(--radius-sm);
    opacity: 0;
  }
  .session-row:has(a[aria-current="page"]) .row-actions {
    background: var(--sidebar-accent);
    box-shadow: -0.75rem 0 0.5rem 0.125rem var(--sidebar-accent);
  }
  .session-row:hover .row-actions,
  .session-row:focus-within .row-actions {
    opacity: 1;
  }
  .row-action {
    display: inline-grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: var(--radius-sm);
    color: var(--muted-foreground);
  }
  .row-action:hover {
    color: var(--foreground);
  }
  /* Touch: no hover, so the action stays in reach. */
  @media (hover: none) {
    .session-row {
      min-height: 2.75rem;
    }
    /* Reached by a long press instead; still there for a screen reader. */
    .row-actions {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      opacity: 1;
    }
    a {
      -webkit-touch-callout: none;
      user-select: none;
    }
  }
</style>
