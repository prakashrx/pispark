<script lang="ts">
  /**
   * One session's conversation in a box (see ConversationPart): what a session's screen has between
   * its top bar and its status line. The session's notices, the conversation, and under it the
   * waiting question and the reply box, or the read-only note. Not the top bar, the session's name,
   * Details or the status line: opening the session reaches those.
   */
  import { getContext, onDestroy, setContext } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { href } from "../../routes";
  import Composer from "./Composer.svelte";
  import Conversation from "./Conversation.svelte";
  import ReadOnlyReply from "./ReadOnlyReply.svelte";
  import SessionNotices from "./SessionNotices.svelte";
  import Shelf from "./Shelf.svelte";
  import { askForReplyBox } from "./reply-box.svelte";
  import type { Session } from "./session.svelte";
  import { provideSession } from "./session-client.svelte";
  import { sessionName } from "./session-presentation";

  let { session, reply }: { session: Session; reply: boolean } = $props();
  // Everything inside draws this session, whichever session the screen around it is.
  // svelte-ignore state_referenced_locally
  provideSession(session);
  // The conversation scrolls the screen it is on: here, that is this box.
  let scroller = $state<HTMLElement>();
  setContext("screen", {
    get main() {
      return scroller;
    },
  });
  // One message box on screen: this part has the reply box only when it is its turn.
  // svelte-ignore state_referenced_locally
  const box = reply ? askForReplyBox() : undefined;
  onDestroy(() => box?.release());
  // With the reply box, its session is followed here as on its own screen: a message goes at once and its reply shows.
  $effect(() => {
    if (box?.given) return session.attend();
  });
  // An app's frame already shows its own session's waiting question at its foot: not twice.
  // svelte-ignore state_referenced_locally
  const docked = getContext<string | undefined>("questions-docked") === session.id;
  const name = $derived(session.info ? sessionName(session.info) : "Session");
</script>

<section class="conversation-part" aria-label={`Conversation: ${name}`}>
  <div class="inner">
    <div class="notices"><SessionNotices /></div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="scroll" bind:this={scroller} tabindex="0" role="group" aria-label="Messages">
      {#if session.doc}<Conversation />{:else}<p role="status" class="opening">Opening…</p>{/if}
    </div>
    {#if reply}
      <div class="dock">
        <div class="column">
          {#if box?.given}
            <Shelf questions={!docked} />
            {#if session.doc?.readOnly}<ReadOnlyReply />{:else if session.doc}<Composer mode="reply" />{/if}
          {:else}
            <!-- Another conversation on this screen has the reply box. -->
            <a class="open" href={href({ name: "session", id: session.id })}><Icon name="sessionOut" class="h-4 w-4" />Open to reply</a>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</section>

<style>
  .conversation-part {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    /* Sized from its own width, not the window's: a narrow box reads like a phone. */
    container-type: inline-size;
  }
  .inner {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    --conversation-gutter: 1.5rem;
  }
  @container (max-width: 40rem) {
    .inner {
      --conversation-gutter: 1rem;
    }
  }
  @container (max-width: 26rem) {
    .inner {
      --conversation-gutter: 0.75rem;
    }
  }
  .notices {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    padding: 0.5rem var(--conversation-gutter) 0;
  }
  .notices:empty {
    display: none;
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    outline-offset: -2px;
  }
  .opening {
    padding: 1rem var(--conversation-gutter);
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .dock {
    flex-shrink: 0;
    padding: 0 var(--conversation-gutter) 0.75rem;
  }
  .column {
    max-width: var(--conversation-width);
    margin: 0 auto;
  }
  .open {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    min-height: 2.75rem;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .open:hover {
    background: var(--accent);
    color: var(--foreground);
  }
</style>
