<script lang="ts">
  /**
   * How an app is doing, in App info: whether it runs now and what keeps it running, the last thing
   * that went wrong, and the newest lines of its log (what its code wrote and what failed in it).
   * Read from the session list and the app's log; nothing has to run to show it.
   */
  import CardRow from "../../lib/ui/CardRow.svelte";
  import Disclosure from "../../lib/ui/Disclosure.svelte";
  import type { LogEntry } from "../../../../server/src/contract/log";
  import type { SessionInfo } from "../../../../server/src/contract/protocol";
  import { requestJson } from "../workspace/transport";

  let { id, own }: { id: string; own?: SessionInfo } = $props();

  let entries = $state<LogEntry[]>();
  $effect(() => {
    // Read again whenever the app's own session did something.
    void own?.lastActivity;
    void own?.status;
    let current = true;
    requestJson<{ entries: LogEntry[] }>(`/api/apps/${encodeURIComponent(id)}/log`).then(
      (found) => current && (entries = found.entries),
      () => current && (entries = undefined),
    );
    return () => {
      current = false;
    };
  });

  const running = $derived(!!own && own.status !== "unloaded");
  const standing = $derived(
    !own
      ? "Not opened yet."
      : own.problem
        ? "Did not load the last time it was opened."
        : own.held
          ? "Running, and kept awake."
          : running
            ? "Running. It stops a while after no one has it open."
            : "Not running. It starts when it is opened, or when a routine runs.",
  );
  const failure = $derived(entries?.find((entry) => entry.level === "error"));

  /** A time as a person says it: today's by the clock, an earlier one with its day. */
  function time(iso: string): string {
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return "";
    const clock = then.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(then).setHours(0, 0, 0, 0)) / 86_400_000);
    if (days === 0) return clock;
    if (days === 1) return `yesterday, ${clock}`;
    return `${then.toLocaleDateString([], days < 7 ? { weekday: "short" } : { day: "numeric", month: "short" })}, ${clock}`;
  }
  const levelWord = { info: "Note", warn: "Warning", error: "Error" } as const;
</script>

<CardRow>
  <div class="health">
    <p class="state"><span class="dot" data-on={running ? "" : undefined} aria-hidden="true"></span>{standing}</p>
    {#if own?.problem}<p class="why">{own.problem}</p>{/if}
    {#if failure}
      <p class="failure"><strong>Last error</strong> · {time(failure.at)}<span class="text">{failure.text}</span></p>
    {/if}
  </div>
</CardRow>
{#if entries?.length}
  <div class="log">
    <Disclosure variant="plain" title="Recent log">
      <ol class="lines" aria-label="Recent log, newest first">
        {#each entries.slice(0, 20) as entry, index (index)}
          <li data-level={entry.level}>
            <span class="meta">{time(entry.at)} · {levelWord[entry.level]}{entry.from === "failure" ? " · caught by PiSpark" : ""}</span>
            <span class="text">{entry.text}</span>
          </li>
        {/each}
      </ol>
    </Disclosure>
  </div>
{/if}

<style>
  .health {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    font-size: var(--text-sm);
  }
  .state {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .dot {
    width: 0.5rem;
    height: 0.5rem;
    flex: none;
    border-radius: 999px;
    border: 1.5px solid var(--muted-foreground);
  }
  .dot[data-on] {
    border-color: var(--success, #16a34a);
    background: var(--success, #16a34a);
  }
  .why {
    color: var(--muted-foreground);
    font-family: var(--font-mono, monospace);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }
  .failure .text {
    display: block;
    margin-top: 0.125rem;
    color: var(--muted-foreground);
    overflow-wrap: anywhere;
  }
  .log {
    padding: 0.25rem 1rem 0.75rem;
  }
  .lines {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .lines li {
    display: flex;
    flex-direction: column;
    padding-left: 0.625rem;
    border-left: 2px solid var(--border);
  }
  .lines li[data-level="error"] {
    border-left-color: var(--destructive);
  }
  .lines li[data-level="warn"] {
    border-left-color: var(--warning, #d97706);
  }
  .meta {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .text {
    overflow-wrap: anywhere;
  }
</style>
