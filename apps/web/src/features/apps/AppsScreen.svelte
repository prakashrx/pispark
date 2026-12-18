<script lang="ts">
  /**
   * Apps, a screen of their own: every app as an icon, as a phone's or tablet's home screen sets
   * them, and under them the conversations apps are being built or changed in, which the session
   * list leaves out, and the examples a person can add.
   */
  import Screen from "../../shell/Screen.svelte";
  import SessionRow from "../workspace/SessionRow.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import { sessionName } from "../workspace/session-presentation";
  import AppExamples from "./AppExamples.svelte";
  import AppIcons from "./AppIcons.svelte";
  import { buildSessions } from "./app-builder";

  const client = useSessions();
  const building = $derived(buildSessions(client.sessions));
</script>

<Screen title="Apps" wide>
  <div class="page">
    <AppIcons />
    {#if building.length}
      <section class="building" aria-labelledby="apps-building">
        <h2 id="apps-building" class="label">Being built</h2>
        <div class="space-y-px">
          {#each building as session (session.id)}<SessionRow {session} name={sessionName(session)} />{/each}
        </div>
      </section>
    {/if}
    <AppExamples />
  </div>
</Screen>

<style>
  .page {
    width: 100%;
    max-width: 54rem;
    margin: 0 auto;
    padding-top: 2.5rem;
  }
  :global([data-size="compact"]) .page {
    padding-top: 0.5rem;
  }
  .building {
    margin-top: 3rem;
  }
  .label {
    padding: 0 0.75rem 0.375rem;
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--muted-foreground);
  }
</style>
