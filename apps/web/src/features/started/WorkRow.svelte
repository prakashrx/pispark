<script lang="ts">
  /**
   * One line for anything a session started. A child session, a process, a schedule and a routine
   * look and behave alike: the line opens the thing itself, a quiet word stops it (or runs a failed
   * one again), and a schedule or a routine has its switch.
   */
  import type { Routine, ScheduleSummary } from "../../../../server/src/contract/schedule-protocol";
  import Icon from "../../lib/ui/Icon.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Line, { type LineAction } from "../../lib/ui/Line.svelte";
  import Toggle from "../../lib/ui/Toggle.svelte";
  import { details } from "../workspace/details.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import AskMark from "./AskMark.svelte";
  import type { Work, WorkKind } from "./work";

  let {
    work,
    named = false,
    mark,
    expanded,
    onschedule,
    onroutine,
    onopened,
  }: {
    work: Work;
    /** Say whom it belongs to: on Background, where the rows of every conversation meet. */
    named?: boolean;
    /** Whose it is, as that name's mark at the start of the line, where lines of several owners meet. */
    mark?: string;
    /** A routine's row unfolds what it sends and its runs, under it: whether that shows. */
    expanded?: boolean;
    /** A schedule's row opens its form, which whoever lists the rows shows. */
    onschedule: (schedule: ScheduleSummary) => void;
    onroutine?: (routine: Routine) => void;
    /** The line opened what it leads to: where it is listed over a page (Running) closes. */
    onopened?: () => void;
  } = $props();
  const client = useSessions();
  const ICON: Record<Exclude<WorkKind, "session">, "terminal" | "clock" | "pin"> = {
    process: "terminal",
    schedule: "clock",
    routine: "clock",
    kept: "pin",
  };
  const detail = $derived(named ? `${work.of} · ${work.detail}` : work.detail);

  /** Where a row leads: a child's conversation, a process's output, a schedule's form, a routine's runs, or (kept running) its conversation. */
  function open() {
    if (work.kind === "session") client.open(work.ref);
    else if (work.schedule) onschedule(work.schedule);
    else if (work.routine) onroutine?.(work.routine);
    else if (work.kind === "process" && work.owner) details.show(work.owner.id, "tasks", work.ref);
    else if (work.owner) client.open(work.owner.id);
    onopened?.();
  }
  /** Stop is the same act for every kind; a child also stops what it started. */
  function stop() {
    if (work.kind === "session") void client.stop(work.ref);
    else if (work.kind === "process" && work.owner) void client.processes.stop(work.owner.id, work.ref);
    else if (work.kind === "kept" && work.owner) void client.hold(work.owner.id, "release-hold");
  }
  /** Why the switch couldn't change it: said under the line, where the person tapped. */
  let refused = $state("");
  /** A schedule's or a routine's own switch. */
  async function switched(on: boolean) {
    refused = "";
    try {
      if (work.schedule) await client.schedules.update(work.schedule.id, { on });
      else if (work.routine) {
        await client.routines.set(work.routine, on);
        await client.refresh().catch(() => {});
      }
    } catch (error) {
      refused = (error as Error).message;
    }
  }
  /** A schedule's or a routine's failed run, once more, now. */
  function again() {
    if (work.schedule) void client.schedules.run(work.schedule.id).catch(() => {});
    else if (work.routine)
      void client.routines
        .run(work.routine)
        .then(() => client.refresh())
        .catch(() => {});
  }
  const timer = $derived(work.schedule ?? work.routine);
  const actions = $derived<LineAction[]>(
    timer
      ? work.failed && timer.on
        ? [{ label: "Run again", name: `Run ${work.title} again`, onselect: again, primary: true }]
        : []
      : work.open
        ? [{ label: work.kind === "kept" ? "Let it sleep" : "Stop", name: `Stop ${work.title}`, onselect: stop }]
        : [],
  );
</script>

<Line
  title={work.title}
  {detail}
  mono={work.kind === "process"}
  strong={work.failed}
  popup={!!work.schedule}
  expanded={work.routine ? !!expanded : undefined}
  onopen={open}
  {actions}
  purpose="work-row"
>
  {#snippet lead()}
    {#if mark}<IdentityMark name={mark} />
    {:else if work.kind === "session"}{#if work.state}<AskMark state={work.state} />{/if}
    {:else}<Icon name={ICON[work.kind]} class="h-4 w-4" />{/if}
  {/snippet}
  {#snippet trailing()}
    {#if timer}<Toggle
        label={`Run ${work.title}`}
        checked={timer.on}
        disabled={!!work.schedule?.held}
        onchange={(event) => switched((event.currentTarget as HTMLInputElement).checked)}
      />{/if}
  {/snippet}
</Line>
{#if refused}<p role="alert" class="refused">{refused}</p>{/if}

<style>
  /* Under the line's name: past its mark. */
  .refused {
    padding: 0 0.5rem 0.375rem 2.5rem;
    font-size: var(--text-xs);
    color: var(--danger-foreground);
  }
</style>
