<script lang="ts">
  /**
   * Now, in the sidebar in place of the sessions: what waits for you, what didn't work and what
   * happened while you were away (`NowGroups`). Two small icons open what runs in the background
   * and the schedules, over it; each shows only while it has something. PiSpark's own lines (an
   * update, everything paused) come first.
   */
  import Icon from "../../lib/ui/Icon.svelte";
  import { untrack } from "svelte";
  import { href } from "../../routes";
  import { router } from "../../shell/router.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import type { Now } from "./now";
  import NowGroups from "./NowGroups.svelte";
  import Running from "./Running.svelte";
  import Schedules from "./Schedules.svelte";

  let { now }: { now: Now } = $props();
  const client = useSessions();
  let over = $state<"running" | "schedules">();
  // A line in them leads somewhere: going there closes them.
  $effect(() => {
    void router.route;
    untrack(() => (over = undefined));
  });

  const scheduled = $derived(now.timers.filter((work) => (work.schedule ?? work.routine)?.on).length);
  const scheduleFailed = $derived(now.timers.some((work) => work.failed));
  const quiet = $derived(!now.waiting.length && !now.failed.length && !now.away.length);
</script>

<div class="now" data-purpose="now">
  <!-- Where you are, quietly, with what opens over it at the end. -->
  <div class="tools">
    <h2 class="here">Now</h2>
    {#if now.running.length}<button
        type="button"
        class="tool"
        aria-haspopup="dialog"
        aria-label={`Running in the background: ${now.running.length}`}
        title="Running in the background"
        onclick={() => (over = "running")}
      >
        <Icon name="terminal" class="h-4 w-4" /><span class="n" aria-hidden="true">{now.running.length}</span>
      </button>{/if}
    <!-- Shown while there is any schedule or routine, so one switched off can be found again. -->
    {#if now.timers.length}<button
        type="button"
        class="tool"
        aria-haspopup="dialog"
        aria-label={`Schedules: ${scheduled} on${scheduleFailed ? ", one didn’t work" : ""}`}
        title="Schedules"
        onclick={() => (over = "schedules")}
      >
        <Icon name="clock" class="h-4 w-4" />{#if scheduleFailed || scheduled}<span
            class="n"
            class:failed={scheduleFailed}
            aria-hidden="true"
          >
            {scheduleFailed ? "!" : scheduled}
          </span>{/if}
      </button>{/if}
  </div>

  {#if client.host.available}<a class="own" href={href({ name: "settings", section: "about" })} data-purpose="update-available">
      <Icon name="arrowUp" class="h-4 w-4 shrink-0" /><span class="flex-1 truncate">PiSpark {client.host.available} is ready</span>
      <span class="go">Update</span>
    </a>{/if}
  {#if client.schedules.paused}<a class="own" href={href({ name: "settings", section: "background" })} data-purpose="runs-paused">
      <Icon name="clock" class="h-4 w-4 shrink-0" /><span class="flex-1 truncate">Runs paused</span>
      <span class="go">Resume</span>
    </a>{/if}

  <NowGroups waiting={now.waiting} failed={now.failed} away={now.away} />
  {#if quiet}<p class="empty">Nothing needs you. What waits for you, fails or finishes while you are away shows here.</p>{/if}
</div>

{#if over === "running"}<Running onclose={() => (over = undefined)} />{/if}
{#if over === "schedules"}<Schedules onclose={() => (over = undefined)} />{/if}

<style>
  .tools {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 2rem;
    padding: 0.25rem 0.75rem 0;
  }
  .here {
    flex: 1;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--subtle-foreground);
  }
  .tool {
    position: relative;
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: var(--radius-sm);
    color: var(--muted-foreground);
  }
  .tool:hover {
    background: var(--line-hover, var(--muted));
    color: var(--foreground);
  }
  .n {
    position: absolute;
    top: -0.125rem;
    right: -0.375rem;
    min-width: 1rem;
    height: 1rem;
    padding: 0 0.1875rem;
    border-radius: var(--radius-full);
    background: var(--muted);
    color: var(--foreground);
    font-size: 0.625rem;
    font-weight: 700;
    line-height: 1rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .n.failed {
    background: var(--danger);
    color: #fff;
  }
  .own {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-height: 2.5rem;
    padding: 0.375rem 0.75rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .own:hover {
    background: var(--line-hover, var(--muted));
    color: var(--foreground);
  }
  .go {
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--interactive-text);
  }
  .empty {
    padding: 0.75rem;
    font-size: var(--text-md);
    color: var(--muted-foreground);
  }
  @media (hover: none) {
    .tool {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
</style>
