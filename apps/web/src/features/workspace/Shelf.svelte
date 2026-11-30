<script lang="ts">
  import SessionQuestions from "./SessionQuestions.svelte";
  import ContributionPoint from "./ContributionPoint.svelte";
  import { useSession } from "./session-client.svelte";

  /**
   * The shelf above the composer (design language §1.7): small, live things that belong next to
   * typing, in a fixed order: questions waiting for an answer, then messages waiting their turn,
   * then extensions' components for this place (`session.input.above`).
   */
  const session = useSession();
  const view = $derived(session.doc?.extensions);
  const queued = $derived((session.doc?.queue.steering ?? 0) + (session.doc?.queue.followUp ?? 0));
</script>

<SessionQuestions />
{#if queued > 0}<p role="status" class="queued">{queued} {queued === 1 ? "message" : "messages"} queued</p>{/if}
{#if view}<ContributionPoint point="session.input.above" />{/if}

<style>
  .queued {
    margin: 0 0 0.375rem 0.5rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
</style>
