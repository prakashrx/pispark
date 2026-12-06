<script lang="ts">
  /**
   * Running, over Now: the task manager. What works in the background, under whom it belongs to: a
   * session's processes and the ports it opened, an app that stays awake. Sessions at work are not
   * repeated here: the session list shows those. A line opens the thing; a quiet word stops it.
   */
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Modal from "../../lib/ui/Modal.svelte";
  import { useNow } from "../../lib/clock.svelte";
  import type { SessionInfo } from "../../../../server/src/contract/protocol";
  import WorkRow from "../started/WorkRow.svelte";
  import { everywhere, isRunning, sourcesOf, type Work } from "../started/work";
  import { useSessions } from "../workspace/session-client.svelte";
  import { sessionName } from "../workspace/session-presentation";
  import { sourceOf } from "./now";

  let { onclose }: { onclose: () => void } = $props();
  const client = useSessions();
  // "Running · 4 min" keeps counting.
  const clock = useNow(() => works.some((work) => work.kind === "process"));
  const works = $derived(everywhere(sourcesOf(client), clock.now).filter(isRunning));
  const groups = $derived.by(() => {
    const owners = new Map<string, { owner?: SessionInfo; rows: Work[] }>();
    for (const work of works) {
      const key = work.owner?.id ?? "";
      owners.set(key, { owner: work.owner, rows: [...(owners.get(key)?.rows ?? []), work] });
    }
    return [...owners.values()];
  });
  // The ports a session opened to your devices: read when this opens, not kept current.
  $effect(() => void client.remote.refresh().catch(() => {}));
  const ports = (owner?: SessionInfo) => (owner ? (client.remote.status?.forwards ?? []).filter((open) => open.session === owner.id) : []);
</script>

<Modal label="Running" title="Running" help="In the background. Sessions at work are in your list." {onclose}>
  {#each groups as group (group.owner?.id ?? "")}
    {@const source = group.owner && sourceOf(group.owner)}
    <section aria-label={sessionName(group.owner)}>
      <p class="group">
        {#if source}<IdentityMark name={source} />{/if}
        <span class="truncate">{group.owner ? sessionName(group.owner) : "PiSpark"}{group.owner?.app ? " · app" : ""}</span>
        {#each ports(group.owner) as open (open.port)}<a
            class="port"
            href={open.address}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open port ${open.port}`}
          >
            :{open.port}
          </a>{/each}
      </p>
      <ul>
        {#each group.rows as work (work.key)}<li><WorkRow {work} onschedule={() => {}} onopened={onclose} /></li>{/each}
      </ul>
    </section>
  {:else}
    <p class="empty">Nothing runs in the background. Commands an agent starts and leaves running show here.</p>
  {/each}
</Modal>

<style>
  section + section {
    margin-top: 0.75rem;
  }
  .group {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0 0.5rem 0.125rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .port {
    font-family: var(--font-mono);
    color: var(--interactive-text);
  }
  .port:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .empty {
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
</style>
