<script lang="ts">
  /**
   * Schedules, over Now: every schedule and routine in one list (`ScheduleLines`), with how many are
   * on, how many didn't work, and which runs next.
   */
  import Modal from "../../lib/ui/Modal.svelte";
  import { shortDate } from "../../../../server/src/contract/cron";
  import { sourcesOf } from "../started/work";
  import { useSessions } from "../workspace/session-client.svelte";
  import { isOn, nextOf, nowOf } from "./now";
  import ScheduleLines from "./ScheduleLines.svelte";

  let { onclose }: { onclose: () => void } = $props();
  const client = useSessions();
  $effect(() => {
    void client.schedules.refresh().catch(() => {});
    void client.routines.refresh().catch(() => {});
  });
  const works = $derived(nowOf(sourcesOf(client), Date.now()).timers);
  const failed = $derived(works.filter((work) => work.failed).length);
  const next = $derived(client.schedules.paused ? undefined : works.find((work) => nextOf(work)));
  const summary = $derived(
    [`${works.filter(isOn).length} on`, failed ? `${failed} didn’t work` : "", client.schedules.paused ? "all paused" : ""]
      .filter(Boolean)
      .join(" · "),
  );
</script>

<Modal label="Schedules" title="Schedules" help={works.length ? summary : undefined} {onclose}>
  {#if next}<p class="next">Next: <strong>{next.routine ? next.title : next.of}</strong> · {shortDate(new Date(nextOf(next)!))}</p>{/if}
  {#if !client.schedules.loaded}<p role="status" class="empty">Loading…</p>
  {:else}<ScheduleLines {works} empty="Nothing is scheduled. Ask a session to do something later or every day." />{/if}
</Modal>

<style>
  .next {
    padding: 0 0.5rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .next strong {
    font-weight: 600;
    color: var(--foreground);
  }
  .empty {
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
</style>
