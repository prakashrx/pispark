<script lang="ts">
  /**
   * One of a session's extensions asks to keep it running while no one watches (`holdAsked`), and
   * the person answers here: in the session's notices, and at an app's foot, where its session is
   * not on screen. Allowed, the agent allows it from then on; the extension is told either way.
   */
  import Button from "../../lib/ui/Button.svelte";
  import { useSession, useSessions } from "./session-client.svelte";

  let { app = false }: { /** Shown at an app's foot: the app is named, not its extension. */ app?: boolean } = $props();
  const client = useSessions();
  const session = useSession();
  const asked = $derived(session.doc?.holdAsked);
  const name = $derived(session.info?.agent.name ?? "This app");
</script>

{#if asked}
  <div role="status" class="hold">
    <span class="what">
      {#if app}
        <strong>{name}</strong> asks to stay awake when no one has it open: <em>{asked.reason}</em>.
      {:else}
        <strong>{asked.extension}</strong> (an extension of {name}) wants to keep this session running when no one is watching:
        <em>{asked.reason}</em>.
      {/if}
      <span class="more">Allowed, it stays loaded and starts again after PiSpark restarts. Pause all stops it.</span>
    </span>
    <span class="choices">
      <Button size="compact" variant="primary" onclick={() => void client.hold(session.id, "allow-hold")}>
        {app ? "Allow" : `Allow for ${name}`}
      </Button>
      <Button size="compact" onclick={() => void client.hold(session.id, "deny-hold")}>Not now</Button>
    </span>
  </div>
{/if}

<style>
  .hold {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .what {
    min-width: 0;
    flex: 1 1 20rem;
  }
  .more {
    display: block;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .choices {
    display: flex;
    gap: 0.5rem;
  }
</style>
