<script lang="ts">
  /**
   * App info: the one page about an app, outside the app. What you do to an app lives here and on
   * its icon's menu, never inside it: when it runs on its own, what it started, where its data
   * is, the session and the agent under it, and removing it. Everything is read from what PiSpark
   * already lists; the app does not have to be running.
   */
  import { href } from "../../routes";
  import { formatBytes } from "../../lib/bytes";
  import Button from "../../lib/ui/Button.svelte";
  import Card from "../../lib/ui/Card.svelte";
  import CardRow from "../../lib/ui/CardRow.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Screen from "../../shell/Screen.svelte";
  import RoutinesPanel from "../background/RoutinesPanel.svelte";
  import ScheduleDialog from "../schedules/ScheduleDialog.svelte";
  import StartedHere from "../started/StartedHere.svelte";
  import { sourcesOf, startedBy } from "../started/work";
  import SessionMark from "../workspace/SessionMark.svelte";
  import SessionRow from "../workspace/SessionRow.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import { sessionName } from "../workspace/session-presentation";
  import { requestJson } from "../workspace/transport";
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
  // Its routines' runs and any other session of its agent. What its own session started is listed with that session's work.
  const others = $derived(standing.work.filter((session) => session.agent.id === id));
  const routines = $derived(client.routines.of(id));
  // Whether its own session started anything, open or finished: "Started here" lists it.
  const started = $derived(!!own && startedBy(own, sourcesOf(client), Date.now()).length > 0);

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
  $effect(() => void client.routines.refresh().catch(() => {}));

  let editing = $state<ScheduleSummary>();
  let removing = $state(false);
</script>

<Screen title="App info" backLabel="Home">
  {#if app}
    <div class="page">
      <header class="head">
        <IdentityMark name={app.name} size="lg" />
        <div class="who">
          <h2 class="name">{app.name}</h2>
          <p class="line">
            {#if standing.state}<SessionMark state={standing.state} />{/if}
            <span>{standing.line || app.description || "An app"}</span>
          </p>
        </div>
        {#if canBuild(client)}
          <button
            type="button"
            class="ui-button"
            onclick={() => void build(client, { app: id }).catch((error: unknown) => client.report(error))}
          >
            Change
          </button>
        {/if}
        <a class="ui-button" data-variant="primary" href={href({ name: "app", id })}>Open</a>
      </header>

      <Card title="Health"><AppHealth {id} {own} /></Card>

      <Card title="Runs on its own">
        {#if routines.length}
          <div class="block"><RoutinesPanel agent={id} /></div>
        {:else if !own?.held}
          <CardRow><span class="quiet">Only when you open it.</span></CardRow>
        {/if}
        {#if own?.held}
          <CardRow>
            <span class="kept"><strong>Kept running</strong> by {own.held.extension}: {own.held.reason}</span>
            <span class="quiet">It is listed under Activity, where you can let it go.</span>
          </CardRow>
        {/if}
      </Card>

      <Card title="Activity">
        {#if own && started}
          <div class="block"><StartedHere owner={own} onschedule={(schedule) => (editing = schedule)} /></div>
        {/if}
        {#if others.length}
          <div class="block">
            <p class="sub">Its runs and other sessions</p>
            <div class="rows">
              {#each others as session (session.id)}<SessionRow {session} name={sessionName(session)} />{/each}
            </div>
          </div>
        {:else if !started}
          <CardRow><span class="quiet">Nothing yet. What the app starts shows here: runs, sessions and commands.</span></CardRow>
        {/if}
      </Card>

      <Card title="Data">
        <CardRow>
          {#if data}
            <p class="pair">
              <span>
                {#if !data.own}Works in its project’s folder{:else if data.files}{data.more ? "More than " : ""}{formatBytes(
                    data.bytes ?? 0,
                  )} in its folder{:else}Nothing in its folder yet{/if}
              </span>
              <code class="path">{data.folder}</code>
            </p>
            <p class="quiet">On the computer that runs PiSpark.</p>
          {:else}<span class="quiet">Its folder could not be read.</span>{/if}
        </CardRow>
      </Card>

      <Card title="Under the hood">
        {#if own}
          <a class="row" href={href({ name: "session", id: own.id })}>
            <Icon name="sessionOut" class="h-4 w-4" /><span class="grow">Its session</span><Icon name="chevronRight" class="h-4 w-4" />
          </a>
        {:else}
          <CardRow><span class="quiet">Its session is made when the app is first opened.</span></CardRow>
        {/if}
        <a class="row" href={href({ name: "agents", id })}>
          <Icon name="person" class="h-4 w-4" /><span class="grow">Its agent</span><Icon name="chevronRight" class="h-4 w-4" />
        </a>
      </Card>

      <div class="end">
        <Button onclick={() => (removing = true)}>Remove from Home</Button>
        <p class="quiet">Nothing is deleted: its agent and everything it saved are kept.</p>
      </div>
    </div>
  {:else if unknown}
    <p role="status" class="quiet">Loading…</p>
  {:else}
    <div class="none">
      <p class="none-title">There is no app here</p>
      <p class="quiet">It may have been removed, or it is no longer an app.</p>
      <a class="ui-button" href={href({ name: "home" })}>Home</a>
    </div>
  {/if}
</Screen>
{#if editing}<ScheduleDialog sessionId={editing.sessionId} schedule={editing} onclose={() => (editing = undefined)} />{/if}
{#if removing && app}<AppRemove {app} onclose={() => (removing = false)} />{/if}

<style>
  .page {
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
  .block {
    padding: 0.75rem 1rem;
  }
  .sub {
    padding-bottom: 0.25rem;
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--muted-foreground);
  }
  .rows {
    margin: 0 -0.5rem;
  }
  .kept {
    display: block;
    font-size: var(--text-sm);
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
    padding: 0.5rem 1rem;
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
    padding: 0.5rem 0.25rem 0;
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
