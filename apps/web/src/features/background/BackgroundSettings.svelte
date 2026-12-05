<script lang="ts">
  /**
   * Settings › Background: the one list of what runs without you, across all of PiSpark, that is
   * not itself a conversation. The sidebar's foot leads here when something runs or a run failed.
   * Quiet lines in three groups, each shown only when it holds something: what failed, what runs
   * now, what is on a schedule. Each row names whom it belongs to and opens it. Pause all and how
   * many sessions may work at once come last.
   */
  import Toggle from "../../lib/ui/Toggle.svelte";
  import Stepper from "../../lib/ui/Stepper.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import Button from "../../lib/ui/Button.svelte";
  import { shortDate } from "../../../../server/src/contract/cron";
  import type { Routine, ScheduleSummary } from "../../../../server/src/contract/schedule-protocol";
  import { href } from "../../routes";
  import ScheduleDialog from "../schedules/ScheduleDialog.svelte";
  import WorkRow from "../started/WorkRow.svelte";
  import { everywhere, isFailedRun, isRunning, sourcesOf, type Work } from "../started/work";
  import { useNow } from "../../lib/clock.svelte";
  import { useSessions } from "../workspace/session-client.svelte";

  const client = useSessions();
  const schedules = client.schedules;
  let error = $state("");
  $effect(() => {
    void schedules.refresh().catch(() => (error = "Couldn’t load the schedules."));
    void client.routines.refresh().catch(() => {});
    void client.processes.refresh().catch(() => {});
  });

  // "Running · 4 min" keeps counting while something runs.
  const clock = useNow(() => works.some((work) => work.kind === "process"));
  const works = $derived(everywhere(sourcesOf(client), clock.now));
  const groups = $derived(
    [
      { id: "failed", label: "Didn’t go well", rows: works.filter(isFailedRun), empty: "" },
      {
        id: "running",
        label: "Running now",
        rows: works.filter(isRunning),
        empty: "Nothing is running. Commands an agent runs in the background show here.",
      },
      {
        id: "timed",
        label: "On a schedule",
        rows: works.filter((work) => !isRunning(work) && !isFailedRun(work)),
        empty: "Nothing is scheduled. Ask a session to do something later or every day.",
      },
    ].filter((group) => group.rows.length || group.empty),
  );
  /** The schedule open in its form, and the routine whose prompt and runs show under its row. */
  let editing = $state<ScheduleSummary>();
  let unfolded = $state<string>();

  async function act(work: () => Promise<unknown>, failed = "Couldn’t save. Try again.") {
    error = "";
    try {
      await work();
    } catch {
      error = failed;
    }
  }
  async function pause(paused: boolean) {
    await act(() => client.saveSettings({ unattendedPaused: paused }));
    await schedules.refresh().catch(() => {});
    await client.refresh().catch(() => {});
  }
  const runNow = (routine: Routine) => act(() => client.routines.run(routine).then(() => client.refresh()), "Couldn’t run it. Try again.");
</script>

{#snippet row(work: Work)}
  <li>
    <WorkRow
      {work}
      named
      expanded={unfolded === work.key}
      onschedule={(schedule) => (editing = schedule)}
      onroutine={() => (unfolded = unfolded === work.key ? undefined : work.key)}
    />
    {#if work.routine && unfolded === work.key}
      {@const routine = work.routine}
      <div class="more">
        <p class="prompt">{routine.prompt}</p>
        {#if routine.runs.length}<p class="runs">
            Recent runs:
            {#each routine.runs.slice(0, 3) as run, index (run.session)}{index
                ? " · "
                : " "}{#if client.sessions.some((s) => s.id === run.session)}<a
                  class="link"
                  href={href({ name: "session", id: run.session })}
                >
                  {shortDate(new Date(run.due))}
                </a>{:else}{shortDate(new Date(run.due))}{run.archived ? " (archived)" : ""}{/if}{/each}
          </p>{/if}
        <Button size="compact" onclick={() => void runNow(routine)}>Run now</Button>
      </div>
    {/if}
  </li>
{/snippet}

<div class="background">
  {#if schedules.paused}<p class="paused" role="status">
      <Icon name="clock" class="mt-0.5 h-4 w-4 shrink-0" />Paused. Schedules and routines don’t run and nothing stays awake until you turn
      it back on. Processes keep running.
    </p>{/if}
  {#if error}<p role="alert" class="text-sm text-[var(--danger-foreground)]">{error}</p>{/if}

  {#if !schedules.loaded}<p role="status" class="empty">Loading…</p>
  {:else}
    {#each groups as group (group.id)}
      <section aria-labelledby={`background-${group.id}`}>
        <h2 id={`background-${group.id}`} class="label">{group.label}</h2>
        {#if group.rows.length}
          <ul>
            {#each group.rows as work (work.key)}{@render row(work)}{/each}
          </ul>
        {:else}<p class="empty">{group.empty}</p>{/if}
      </section>
    {/each}
  {/if}

  <section class="settings" aria-label="Background settings">
    <div class="line">
      <span class="grow">
        <span class="block text-sm">Pause all</span>
        <span class="block text-xs text-muted-foreground">Schedules, routines and staying awake stop until you turn this off.</span>
      </span>
      <Toggle
        label="Pause all unattended runs"
        checked={schedules.paused}
        onchange={(event) => void pause((event.currentTarget as HTMLInputElement).checked)}
      />
    </div>
    <div class="line">
      <span class="grow">
        <span class="block text-sm">Sessions working at once</span>
        <span class="block text-xs text-muted-foreground">More wait their turn and start when one finishes.</span>
      </span>
      {#if client.settings}<Stepper
          label="Sessions working at once"
          value={client.settings.maxRunning}
          min={1}
          max={32}
          onchange={(value) => void act(() => client.saveSettings({ maxRunning: value }))}
        />{/if}
    </div>
  </section>
</div>

{#if editing}<ScheduleDialog sessionId={editing.sessionId} schedule={editing} onclose={() => (editing = undefined)} />{/if}

<style>
  /* A list, not cards: it takes the whole width of Settings' grid. */
  .background {
    grid-column: 1 / -1;
    max-width: 44rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .paused {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius);
    background: var(--muted);
    font-size: var(--text-sm);
  }
  .label {
    padding-bottom: 0.125rem;
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--muted-foreground);
  }
  /* A routine unfolded under its row: what it sends, its last runs, and Run now. */
  .more {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.375rem;
    padding: 0.125rem 0 0.625rem 1.75rem;
    font-size: var(--text-sm);
  }
  .prompt {
    white-space: pre-wrap;
  }
  .runs {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .link {
    color: var(--interactive-text);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .empty {
    padding: 0.25rem 0;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .settings {
    border-top: 1px solid var(--border);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.25rem;
    padding: 0.5rem 0;
  }
  .line + .line {
    border-top: 1px solid var(--border);
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
</style>
