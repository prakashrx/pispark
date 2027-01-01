<script lang="ts">
  import ExtensionQuestion from "./ExtensionQuestion.svelte";
  import { useSession } from "./session-client.svelte";

  /**
   * The questions the session's extensions asked through Pi's `ctx.ui` and that wait for an answer:
   * above the reply box in a session, at the foot of an app's frame. One its extension draws itself
   * (`pispark.ui.ask`) is not among them.
   */
  const session = useSession();
  const dialogs = $derived(session.doc?.extensions.dialogs.flatMap((dialog) => (dialog.kind === "own" ? [] : [dialog])) ?? []);
</script>

{#if dialogs.length}
  <div class="questions">
    {#each dialogs as dialog (dialog.id)}
      <ExtensionQuestion {dialog} onanswer={(value) => session.answer(dialog.id, value)} />
    {/each}
  </div>
{/if}

<style>
  .questions {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    max-height: 60dvh;
    overflow-y: auto;
    margin-bottom: 0.5rem;
  }
</style>
