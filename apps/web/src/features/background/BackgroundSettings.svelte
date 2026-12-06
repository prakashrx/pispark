<script lang="ts">
  /**
   * Settings › Background: the two switches for what runs without you. Pause all stops schedules,
   * routines and staying awake; the limit is how many sessions may work at once. What runs and
   * what is scheduled are listed over Now (the mark in the sidebar), not here.
   */
  import Toggle from "../../lib/ui/Toggle.svelte";
  import Stepper from "../../lib/ui/Stepper.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { useSessions } from "../workspace/session-client.svelte";

  const client = useSessions();
  const schedules = client.schedules;
  let error = $state("");
  $effect(() => void schedules.refresh().catch(() => (error = "Couldn’t load whether runs are paused.")));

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
</script>

<div class="background">
  {#if schedules.paused}<p class="paused" role="status">
      <Icon name="clock" class="mt-0.5 h-4 w-4 shrink-0" />Paused. Schedules and routines don’t run and nothing stays awake until you turn
      it back on. Processes keep running.
    </p>{/if}
  {#if error}<p role="alert" class="text-sm text-[var(--danger-foreground)]">{error}</p>{/if}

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
