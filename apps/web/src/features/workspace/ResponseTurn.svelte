<script lang="ts">
  import TurnTime from "./TurnTime.svelte";
  import MessageReader from "./MessageReader.svelte";
  import UserTurn from "./UserTurn.svelte";
  import { clippedPart, itemText, type Turn } from "./session-turns";
  import "./default-views";
  import { resolveSegmentView } from "./views.svelte";
  import ContributionPoint from "./ContributionPoint.svelte";
  import { placedPoints, pointOf } from "./extension-views";
  import { useSession, useSessions } from "./session-client.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { attention } from "../../shell/attention.svelte";

  /**
   * One turn: your message, then everything the agent did and said, in order. Each segment is drawn
   * by an extension's component when one is placed at its point, else by the view registered for its
   * kind, so this component knows no kind by name.
   */
  let { turn, sessionId }: { turn: Turn; sessionId: string } = $props();
  const session = useSession();
  // What extensions placed components for; such a part is drawn by them instead of PiSpark's view.
  const placed = $derived(placedPoints(session.doc?.extensions));
  // Text cut at its limit ends where the cut was, not mid-word as if it were whole.
  const ellipsis = (text: string, cut: boolean) => (cut ? `${text.trimEnd()}…` : text);
  // Copy (C-20): the reply's text as it was written (Markdown), once it is finished.
  const replyText = $derived(
    turn.segments
      .flatMap((segment) => (segment.kind === "text" ? [segment.text] : []))
      .join("\n\n")
      .trim(),
  );
  // Pictures one after another (mockups, say) sit together as a grid of thumbnails; one stays as it is.
  const isPicture = (segment: Turn["segments"][number]) =>
    (segment.kind === "image" || segment.kind === "svg") && !(pointOf(segment) && placed.has(pointOf(segment)!.point));
  const runs = $derived.by(() => {
    const out: { key: string; segments: Turn["segments"] }[] = [];
    for (const segment of turn.segments) {
      const last = out.at(-1);
      if (last && isPicture(segment) && isPicture(last.segments.at(-1)!)) last.segments.push(segment);
      else out.push({ key: segment.key, segments: [segment] });
    }
    return out;
  });
  // Fork from here: a new session whose history ends with this reply, opened at once.
  const client = useSessions();
  let forking = $state(false);
  async function forkHere(entryId: string) {
    forking = true;
    try {
      const id = await session.fork(entryId);
      if (id) {
        await client.refresh();
        client.open(id);
      }
    } catch (error) {
      attention.say((error as Error).message);
    } finally {
      forking = false;
    }
  }
  async function copyReply() {
    try {
      await navigator.clipboard.writeText(replyText);
      attention.say("Reply copied");
    } catch {
      attention.say("Couldn’t copy the reply");
    }
  }
</script>

<div class="turn" data-purpose="turn">
  {#if turn.user}
    {@const detail = clippedPart(turn.user)}
    <UserTurn
      text={ellipsis(itemText(turn.user), !!detail)}
      woken={turn.woken}
      from={turn.from}
      together={turn.together}
      item={turn.user}
    />
    {#if detail}{#key detail.id}<MessageReader reference={detail} />{/key}{/if}
  {/if}
  {#if turn.segments.length}
    <div class="response" data-purpose="assistant-turn-stream">
      {#each runs as run (run.key)}
        {#if run.segments.length > 1}
          <div class="pictures" data-count={run.segments.length}>
            {#each run.segments as segment (segment.key)}
              {@const View = resolveSegmentView(segment.kind)}
              {#if View}<View {segment} {sessionId} />{/if}
            {/each}
          </div>
        {:else}
          {@const segment = run.segments[0]!}
          {@const extension = pointOf(segment)}
          {#if extension && placed.has(extension.point)}
            <ContributionPoint point={extension.point} data={extension.data} />
          {:else}
            {@const View = resolveSegmentView(segment.kind)}
            {#if View}<View {segment} {sessionId} />{/if}
          {/if}
        {/if}
      {/each}
    </div>
  {/if}
  <div class="foot">
    <TurnTime {turn} />
    {#if !turn.running && replyText}<button
        type="button"
        class="copy"
        aria-label="Copy reply"
        title="Copy reply"
        onclick={() => void copyReply()}
      >
        <Icon name="copy" class="h-3.5 w-3.5" />
      </button>{/if}
    {#if session && !turn.running && turn.replyId && session.doc && !session.doc.readOnly}<button
        type="button"
        class="copy"
        aria-label="Fork from here"
        title="Fork from here"
        disabled={forking}
        onclick={() => void forkHere(turn.replyId!)}
      >
        <Icon name="fork" class="h-3.5 w-3.5" />
      </button>{/if}
  </div>
</div>

<style>
  .turn {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-top: -0.25rem;
    min-height: 1.5rem;
  }
  .foot :global(.turn-time) {
    margin-top: 0;
  }
  /* Quiet until reached for: faint, clear on hover or focus. */
  .copy {
    display: inline-grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: var(--radius-sm);
    color: var(--muted-foreground);
    opacity: 0.6;
  }
  .copy:hover,
  .copy:focus-visible {
    opacity: 1;
    background: var(--accent);
    color: var(--foreground);
  }
  /* Several pictures: three across (two when there are two or four), two on a phone; cropped from the top. */
  .pictures {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.375rem;
    max-width: 40rem;
  }
  .pictures[data-count="2"],
  .pictures[data-count="4"] {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .pictures :global(a.artifact) {
    aspect-ratio: 16 / 10;
    max-width: none;
  }
  .pictures :global(a.artifact img) {
    width: 100%;
    height: 100%;
    max-height: none;
    object-fit: cover;
    object-position: top;
  }
  @media (max-width: 599.98px) {
    .pictures {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .response {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    min-width: 0;
  }
</style>
