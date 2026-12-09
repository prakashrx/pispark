<script lang="ts">
  /**
   * What is for you, in two groups, each shown only when it holds something: what wants you, which
   * is what waits for you (with the question) and then what didn't work (with Run again for a
   * schedule or routine), and what happened while you were away (with Clear). Each line says whose it is by its mark and opens
   * the session it is about. Now shows them for all of PiSpark; App info for one app.
   */
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Line, { type LineAction } from "../../lib/ui/Line.svelte";
  import StatusMark, { type StatusKind } from "../../lib/ui/StatusMark.svelte";
  import { go } from "../../routes";
  import { useSessions } from "../workspace/session-client.svelte";
  import type { NowItem } from "./now";

  let { waiting, failed, away }: { waiting: NowItem[]; failed: NowItem[]; away: NowItem[] } = $props();
  const client = useSessions();

  const open = (item: NowItem) => item.route && go(item.route);
  function again(item: NowItem) {
    const work = item.again;
    if (work?.schedule) void client.schedules.run(work.schedule.id).catch(() => {});
    else if (work?.routine)
      void client.routines
        .run(work.routine)
        .then(() => client.refresh())
        .catch(() => {});
  }
  /** Read, all of it: nothing here needed you. */
  function clear() {
    for (const id of new Set(away.flatMap((item) => item.sessions))) void client.seen(id);
  }
</script>

{#snippet rows(items: NowItem[], kind: StatusKind, words: string, actions: (item: NowItem) => LineAction[])}
  {#if items.length}<ul>
      {#each items as item (item.key)}
        <li>
          <Line
            title={item.title}
            detail={item.detail}
            wrap={kind === "attention"}
            onopen={() => open(item)}
            actions={actions(item)}
            purpose="now-item"
          >
            {#snippet lead()}
              {#if item.source}<IdentityMark name={item.source} src={item.icon} fill /><span class="sr-only">{item.source}:</span>
              {:else}<span class="plain"></span>{/if}
            {/snippet}
            {#snippet state()}<StatusMark {kind} label={words} />{/snippet}
          </Line>
        </li>
      {/each}
    </ul>{/if}
{/snippet}

{#if waiting.length || failed.length}
  <p class="label">Waiting for you</p>
  {@render rows(waiting, "attention", "Needs you", (item) => [
    { label: "Answer", name: `Answer ${item.title}`, primary: true, onselect: () => open(item) },
  ])}
  {@render rows(failed, "error", "Didn’t work", (item) =>
    item.again ? [{ label: "Run again", name: `Run ${item.title} again`, primary: true, onselect: () => again(item) }] : [],
  )}
{/if}
{#if away.length}
  <p class="label">
    While you were away<button type="button" class="clear" onclick={clear}>Clear</button>
  </p>
  {@render rows(away, "fresh", "New since you looked", () => [])}
{/if}

<style>
  .label {
    display: flex;
    align-items: center;
    min-height: 1.75rem;
    padding: 0.75rem var(--group-inset, 0.75rem) 0.25rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--subtle-foreground);
  }
  .clear {
    margin-left: auto;
    min-height: 1.5rem;
    padding: 0 0.25rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .clear:hover {
    color: var(--foreground);
  }
  /* A plain session has no mark of its own: a quiet tile keeps the names in line. */
  .plain {
    width: 1.125rem;
    height: 1.125rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-sm);
  }
  @media (hover: none) {
    .clear {
      min-height: 2.75rem;
      padding: 0 0.5rem;
    }
  }
</style>
