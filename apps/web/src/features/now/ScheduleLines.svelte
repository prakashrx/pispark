<script lang="ts">
  /**
   * Schedules and routines as lines: whose each is (its mark), when it runs, how its last run went
   * and its switch. A schedule's line opens its form; a routine's unfolds what it sends, its last
   * runs and Run now. Schedules (over Now) lists them all; App info lists one app's.
   */
  import Button from "../../lib/ui/Button.svelte";
  import { shortDate } from "../../../../server/src/contract/cron";
  import type { Routine, ScheduleSummary } from "../../../../server/src/contract/schedule-protocol";
  import { href } from "../../routes";
  import ScheduleDialog from "../schedules/ScheduleDialog.svelte";
  import WorkRow from "../started/WorkRow.svelte";
  import type { Work } from "../started/work";
  import { useSessions } from "../workspace/session-client.svelte";
  import { sourceOf } from "./now";

  let {
    works,
    named = true,
    empty = "",
  }: {
    works: Work[];
    /** Say whose each is, in words and by its mark: where the lines of several owners meet. */
    named?: boolean;
    empty?: string;
  } = $props();
  const client = useSessions();
  const markOf = (work: Work) => (work.routine ? work.routine.agent.name : work.owner && sourceOf(work.owner));

  /** The schedule open in its form, and the routine whose prompt and runs show under its line. */
  let editing = $state<ScheduleSummary>();
  let unfolded = $state<string>();
  let error = $state("");
  async function runNow(routine: Routine) {
    error = "";
    try {
      await client.routines.run(routine);
      await client.refresh();
    } catch {
      error = "Couldn’t run it. Try again.";
    }
  }
</script>

{#if error}<p role="alert" class="text-sm text-[var(--danger-foreground)]">{error}</p>{/if}
<ul>
  {#each works as work (work.key)}
    <li>
      <WorkRow
        {work}
        {named}
        mark={named ? markOf(work) : undefined}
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
  {:else}
    {#if empty}<li class="empty">{empty}</li>{/if}
  {/each}
</ul>

{#if editing}<ScheduleDialog sessionId={editing.sessionId} schedule={editing} onclose={() => (editing = undefined)} />{/if}

<style>
  /* A routine unfolded under its line: what it sends, its last runs, and Run now. */
  .more {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.375rem;
    padding: 0.125rem 0 0.625rem 2.5rem;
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
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
</style>
