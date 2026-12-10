<script lang="ts">
  /**
   * App info: the one page about an app, outside the app, in the same quiet lines as Now. What of
   * the app waits for you, didn't work or happened while you were away; what of it runs in the
   * background; its schedules and routines; its sessions; then About: where its data is, how it is
   * doing (and its log), its session and agent, and removing it. Everything is read from what
   * PiSpark already lists; the app does not have to be running.
   */
  import { agentIcon } from "../../../../server/src/contract/agent-protocol";
  import { href } from "../../routes";
  import { formatBytes } from "../../lib/bytes";
  import Icon from "../../lib/ui/Icon.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import { useNow } from "../../lib/clock.svelte";
  import Screen from "../../shell/Screen.svelte";
  import NowGroups from "../now/NowGroups.svelte";
  import ScheduleLines from "../now/ScheduleLines.svelte";
  import { nowFor, nowOf } from "../now/now";
  import ScheduleDialog from "../schedules/ScheduleDialog.svelte";
  import WorkRow from "../started/WorkRow.svelte";
  import { sourcesOf } from "../started/work";
  import SessionMark from "../workspace/SessionMark.svelte";
  import SessionRow from "../workspace/SessionRow.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import { sessionName } from "../workspace/session-presentation";
  import { requestJson } from "../workspace/transport";
  import Toggle from "../../lib/ui/Toggle.svelte";
  import { mutedApps } from "../notifications/notifications.svelte";
  import type { AppData } from "../../../../server/src/contract/protocol";
  import type { ScheduleSummary } from "../../../../server/src/contract/schedule-protocol";
  import AppHealth from "./AppHealth.svelte";
  import AppRemove from "./AppRemove.svelte";
  import { build, canBuild } from "./app-builder";
  import { appStanding } from "./app-standing";

  let { id }: { id: string } = $props();
  const client = useSessions();
  const agent = $derived(client.agents.items.find((each) => each.id === id));
  const app = $derived(agent?.home ? agent : undefined);
  const unknown = $derived(!agent && (client.agents.loading || !client.agents.items.length));
  const standing = $derived(appStanding(id, client.sessions));
  const own = $derived(standing.own);
  // Its routines' runs and any other session of its agent: the sessions it is made of, besides its own.
  const others = $derived(standing.work.filter((session) => session.agent.id === id));
  // "Running · 4 min" keeps counting while something of it runs.
  const clock = useNow(() => mine.running.some((work) => work.kind === "process"));
  const mine = $derived(
    nowFor(
      nowOf(sourcesOf(client), clock.now),
      id,
      [own, ...standing.work].flatMap((session) => (session ? [session.id] : [])),
    ),
  );
  const quiet = $derived(!mine.waiting.length && !mine.failed.length && !mine.away.length && !mine.running.length && !mine.timers.length);

  let data = $state<AppData>();
  $effect(() => {
    if (!app) return;
    void own?.id;
    let current = true;
    requestJson<AppData>(`/api/apps/${encodeURIComponent(id)}/data`).then(
      (found) => current && (data = found),
      () => current && (data = undefined),
    );
    return () => {
      current = false;
    };
  });
  $effect(() => {
    void client.routines.refresh().catch(() => {});
    void client.processes.refresh().catch(() => {});
  });

  let editing = $state<ScheduleSummary>();
  let removing = $state(false);

  // Its news (its notes) notifies, on every device, unless it is muted here. Unknown until read.
  let news = $state<boolean>();
  $effect(() => {
    let current = true;
    mutedApps().then(
      (muted) => current && (news = !muted.includes(id)),
      () => current && (news = undefined),
    );
    return () => {
      current = false;
    };
  });
  async function setNews(on: boolean) {
    news = on;
    try {
      news = !(await mutedApps({ agent: id, muted: !on })).includes(id);
    } catch (error) {
      news = !on;
      client.report(error);
    }
  }
</script>

<Screen title="App info" back={{ name: "apps" }} backLabel="Apps">
  {#if app}
    <div class="page">
      <header class="head">
        <IdentityMark name={app.name} size="lg" src={agentIcon(app)} fill />
        <div class="who">
          <h2 class="name">{app.name}</h2>
          <p class="line">
            {#if standing.state}<SessionMark state={standing.state} />{/if}
            <span>{standing.line || app.description || "An app"}</span>
          </p>
        </div>
        <!-- Quiet words, not buttons: Open is the one most wanted. Under the name on a phone. -->
        <span class="words">
          {#if canBuild(client)}<button
              type="button"
              class="word"
              onclick={() => void build(client, { app: id }).catch((error: unknown) => client.report(error))}
            >
              Change
            </button>{/if}
          <a class="word primary" href={href({ name: "app", id })}>Open</a>
        </span>
      </header>

      <div class="lines">
        <NowGroups waiting={mine.waiting} failed={mine.failed} away={mine.away} />
        {#if mine.running.length}
          <section aria-label="Running">
            <p class="label">Running</p>
            <ul>
              {#each mine.running as work (work.key)}<li><WorkRow {work} onschedule={(schedule) => (editing = schedule)} /></li>{/each}
            </ul>
          </section>
        {/if}
        {#if mine.timers.length}
          <section aria-label="Schedules">
            <p class="label">Schedules</p>
            <ScheduleLines works={mine.timers} named={false} />
          </section>
        {/if}
        {#if quiet}<p class="quiet calm">Nothing waits, runs or is scheduled. It works when you open it.</p>{/if}
        {#if others.length}
          <section aria-label="Its sessions">
            <p class="label">Its sessions</p>
            <div class="rows">
              {#each others as session (session.id)}<SessionRow {session} name={sessionName(session)} />{/each}
            </div>
          </section>
        {/if}
      </div>

      <section class="about" aria-label="About">
        <p class="label">About</p>
        <AppHealth {id} {own} />
        <div class="plain" data-purpose="app-data">
          {#if data}
            <p class="pair">
              <span>
                {#if !data.own}Works in its project’s folder{:else if data.files}{data.more ? "More than " : ""}{formatBytes(
                    data.bytes ?? 0,
                  )} in its folder{:else}Nothing in its folder yet{/if}
              </span>
              <code class="path">{data.folder}</code>
            </p>
          {:else}<span class="quiet">Its folder could not be read.</span>{/if}
        </div>
        {#if news !== undefined}<div class="row" data-purpose="app-news">
            <Icon name="bell" class="h-4 w-4" /><span class="grow">Tell me when it has news</span>
            <Toggle
              label="Tell me when it has news"
              checked={news}
              onchange={(e) => void setNews((e.currentTarget as HTMLInputElement).checked)}
            />
          </div>{/if}
        {#if own}
          <a class="row" href={href({ name: "session", id: own.id })}>
            <Icon name="sessionOut" class="h-4 w-4" /><span class="grow">Its session</span><Icon name="chevronRight" class="h-4 w-4" />
          </a>
        {:else}
          <div class="plain"><span class="quiet">Its session is made when the app is first opened.</span></div>
        {/if}
        <a class="row" href={href({ name: "agents", id })}>
          <Icon name="person" class="h-4 w-4" /><span class="grow">Its agent</span><Icon name="chevronRight" class="h-4 w-4" />
        </a>
        <div class="end">
          <button type="button" class="word danger" onclick={() => (removing = true)}>Remove from Apps</button>
          <p class="quiet">Nothing is deleted: its agent and everything it saved are kept.</p>
        </div>
      </section>
    </div>
  {:else if unknown}
    <p role="status" class="quiet">Loading…</p>
  {:else}
    <div class="none">
      <p class="none-title">There is no app here</p>
      <p class="quiet">It may have been removed, or it is no longer an app.</p>
      <a class="ui-button" href={href({ name: "apps" })}>Apps</a>
    </div>
  {/if}
</Screen>
{#if editing}<ScheduleDialog sessionId={editing.sessionId} schedule={editing} onclose={() => (editing = undefined)} />{/if}
{#if removing && app}<AppRemove {app} onclose={() => (removing = false)} />{/if}

<style>
  .page {
    max-width: 44rem;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
    padding-bottom: 1.5rem;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.875rem;
    padding: 0.25rem 0.25rem 0.5rem;
  }
  .head :global(.identity) {
    width: 3rem;
    height: 3rem;
    box-shadow:
      0 0 0 1px var(--border),
      var(--shadow-sm);
  }
  .who {
    flex: 1;
    min-width: 0;
  }
  .name {
    font-size: var(--text-xl);
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .quiet {
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .plain {
    padding: 0.25rem 0;
    font-size: var(--text-sm);
  }
  /* The same quiet lines as Now: small grey labels, flat lines, a hairline before About. */
  .lines {
    display: flex;
    flex-direction: column;
    margin: 0 -0.5rem;
    --group-inset: 0.5rem;
  }
  .label {
    padding: 0.75rem 0.5rem 0.25rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--subtle-foreground);
  }
  .about .label {
    padding-left: 0;
    padding-right: 0;
  }
  .calm {
    padding: 0.75rem 0.5rem 0;
  }
  .about {
    padding-top: 0.25rem;
    border-top: 1px solid var(--border);
  }
  .word {
    min-height: 2rem;
    padding: 0 0.5rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .word:hover {
    background: var(--muted);
    color: var(--foreground);
  }
  .word.primary {
    display: inline-flex;
    align-items: center;
    color: var(--interactive-text);
  }
  .word.danger {
    padding: 0;
    color: var(--danger-foreground);
  }
  .word.danger:hover {
    background: none;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  @media (hover: none) {
    .word {
      min-height: 2.75rem;
    }
  }
  .pair {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 1rem;
    font-size: var(--text-sm);
  }
  .path {
    font-family: var(--font-mono, monospace);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    overflow-wrap: anywhere;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-height: 2.75rem;
    margin: 0 -0.5rem;
    padding: 0.5rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    color: var(--foreground);
  }
  .row:hover {
    background: var(--accent);
  }
  .row :global(svg) {
    color: var(--muted-foreground);
  }
  .grow {
    flex: 1;
  }
  .end {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    padding: 0.5rem 0 0;
  }
  .words {
    display: flex;
    gap: 0.25rem;
  }
  @media (max-width: 599.98px) {
    .head {
      flex-wrap: wrap;
    }
    .words {
      width: 100%;
      margin-left: 3.375rem;
    }
  }
  .none {
    min-height: 50dvh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    text-align: center;
  }
  .none-title {
    font-size: var(--text-lg);
    font-weight: 600;
  }
</style>
