<script lang="ts">
  import Button from "../../lib/ui/Button.svelte";
  import { tick } from "svelte";
  import { useScreen } from "../../shell/screen-context";
  import ResponseTurn from "./ResponseTurn.svelte";
  import { buildTurns } from "./session-turns";
  import UserTurn from "./UserTurn.svelte";
  import { activityWords, callGroups, placedPoints } from "./extension-views";
  import { useSession, useSessions } from "./session-client.svelte";
  import { sessionName } from "./session-presentation";
  import Icon from "../../lib/ui/Icon.svelte";
  import ImageViewer, { nameOf, VIEWABLE, type Shown } from "../files/ImageViewer.svelte";

  /** PiSpark's own conversation: the session's items as turns, in one continuous scroll. */
  // An image opens in the viewer, with every image the conversation shows; a modified click still opens a tab.
  let viewing = $state<{ images: Shown[]; start: number }>();
  function openImage(event: MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const clicked = (event.target as Element).closest?.("img");
    if (!clicked || !clicked.matches(VIEWABLE) || !column) return;
    event.preventDefault();
    const elements = [...column.querySelectorAll<HTMLImageElement>(VIEWABLE)].filter((image) => image.src);
    viewing = {
      images: elements.map((element, index) => ({ element, src: element.currentSrc || element.src, name: nameOf(element, index) })),
      start: elements.indexOf(clicked),
    };
  }
  const session = useSession();
  const doc = $derived(session.doc);
  const client = useSessions();
  // A child that has answered says so at the end of what it did: the name of the session it answered.
  const answered = $derived.by(() => {
    const info = session.info;
    if (info?.ask?.state !== "answered") return undefined;
    const parent = client.sessions.find((each) => each.id === info.parent);
    return parent ? sessionName(parent) : "the session that asked";
  });
  const placed = $derived(placedPoints(doc?.extensions));
  const activity = $derived(activityWords(doc?.extensions));
  const groups = $derived(callGroups(doc?.extensions));
  // While your message waits for a summary first, the turn before it is done; the message says so.
  const running = $derived(["running", "cancelling"].includes(session.info?.status ?? "") && !(doc?.compacting && doc.queuedText));
  // The session as turns of ordered segments; extension notices land where they happened. Saved
  // messages show as soon as they are read, before the session's live state arrives.
  const turns = $derived(
    buildTurns(session.items, {
      running,
      notices: doc?.extensions.notices,
      thinkingLabel: doc?.extensions.thinkingLabel,
      progress: session.progress,
      placed: (point) => placed.has(point),
      activity: (tool) => activity.get(tool),
      group: (tool) => groups.get(tool),
    }),
  );

  // One continuous scroll: older items are read in above as you reach the top, the view stays
  // where it was, and new output follows while you are at the bottom. Following stops only when
  // you scroll up, not because something grew below you, and starts again at the bottom.
  // The screen's Main is the scroll (design language §1.4), so the bars and the composer stay put.
  const screen = useScreen();
  const scroller = $derived(screen?.main);
  let column = $state<HTMLElement>();
  let top = $state<HTMLElement>();
  let following = $state(session.readingTop === undefined);
  let lastTop = 0;
  let loadingEarlier = $state(false);
  let earlierFailed = $state(false);
  const atBottom = () => !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  async function earlier() {
    if (loadingEarlier || !session.more || !scroller) return;
    loadingEarlier = true;
    const fromBottom = scroller.scrollHeight - scroller.scrollTop;
    earlierFailed = !(await session.loadEarlier());
    await tick();
    if (scroller) scroller.scrollTop = scroller.scrollHeight - fromBottom;
    loadingEarlier = false;
    // Still at the top (the older page did not fill the view): keep reading.
    if (scroller && scroller.scrollTop < 40 && session.more && !earlierFailed) void earlier();
  }
  $effect(() => {
    if (!scroller || !top) return;
    const watcher = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !earlierFailed) void earlier();
      },
      { root: scroller },
    );
    watcher.observe(top);
    return () => watcher.disconnect();
  });
  function toBottom() {
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
    lastTop = scroller.scrollTop;
  }
  $effect(() => {
    const element = scroller;
    if (!element) return;
    if (session.readingTop !== undefined) {
      element.scrollTop = session.readingTop;
      lastTop = element.scrollTop;
    }
    element.addEventListener("scroll", onscroll, { passive: true });
    return () => element.removeEventListener("scroll", onscroll);
  });
  function onscroll() {
    if (!scroller) return;
    if (atBottom()) following = true;
    else if (scroller.scrollTop < lastTop - 2) following = false;
    lastTop = scroller.scrollTop;
    session.readingTop = following ? undefined : lastTop;
  }
  // Anything that makes the conversation taller (a reply, a late image, a diff, a question) keeps
  // the end in view while following.
  $effect(() => {
    if (!column || !scroller) return;
    const watcher = new ResizeObserver(() => {
      if (following) toBottom();
    });
    watcher.observe(column);
    watcher.observe(scroller);
    return () => watcher.disconnect();
  });
  function jumpToLatest() {
    session.readingTop = undefined;
    following = true;
    toBottom();
  }
  const button = "conversation-action";
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="conversation py-4 flex flex-col items-center" onclick={openImage}>
  <div class="conversation-content w-full min-w-0 flex flex-col gap-6" bind:this={column}>
    {#if doc || turns.length}
      <div bind:this={top} aria-hidden="true"></div>
      {#if loadingEarlier}<p role="status" class="text-sm text-muted-foreground">Loading earlier messages…</p>
      {:else if session.more && earlierFailed}<Button
          class={button}
          onclick={() => {
            earlierFailed = false;
            void earlier();
          }}
        >
          Load earlier messages
        </Button>{/if}
      <div class="flex flex-col gap-6">
        {#each turns as turn (turn.key)}
          <ResponseTurn {turn} sessionId={session.id} />
        {/each}
        {#if answered}<p class="answered" data-purpose="sent-up">
            <Icon name="checkBold" class="h-3.5 w-3.5 shrink-0" />Answered {answered}
          </p>{/if}
        {#if doc?.queuedText && (doc.status === "queued" || doc.compacting)}<div class="queued-turn">
            <UserTurn text={doc.queuedText} />
            <p role="status" class="queued-note">
              {#if doc.status !== "queued"}Compacting context… Sends when it's done.
              {:else}{doc.restored ? "Queued from before PiSpark restarted." : "Queued."} Starts when another session finishes.{/if}
            </p>
          </div>{/if}
      </div>
    {:else if session.opening}<p role="status" class="opening">Opening…</p>
    {/if}
    <div class="h-10"></div>
    {#if !following && turns.length}<div class="jump">
        <Button class={button} onclick={jumpToLatest}>Jump to latest</Button>
      </div>{/if}
  </div>
</div>
{#if viewing}<ImageViewer images={viewing.images} start={viewing.start} onclose={() => (viewing = undefined)} />{/if}

<style>
  /* Prepending older items must not move what you are reading; the position is restored by hand. */
  .conversation {
    overflow-anchor: none;
    padding-inline: var(--conversation-gutter);
  }
  .conversation-content {
    max-width: var(--conversation-width);
    --reading-width: none;
  }
  /* Said only when it takes long enough to notice, so a quick switch shows nothing. */
  .opening {
    font-size: var(--text-sm);
    color: var(--muted-foreground);
    animation: opening 0s 300ms backwards;
  }
  @keyframes opening {
    from {
      opacity: 0;
    }
  }
  .queued-turn {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.5rem;
    opacity: 0.75;
  }
  .queued-note {
    font-size: 0.8125rem;
    color: var(--muted-foreground);
  }
  .answered {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8125rem;
    color: var(--muted-foreground);
  }
  .jump {
    position: sticky;
    bottom: 0.5rem;
    display: flex;
    justify-content: center;
    pointer-events: none;
    margin-top: -2.5rem;
  }
  .jump :global(.ui-button) {
    pointer-events: auto;
  }
</style>
