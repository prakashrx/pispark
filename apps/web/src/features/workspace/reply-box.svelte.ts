import { untrack } from "svelte";

/**
 * One message box on screen. A session's screen has its reply box; a conversation an extension's
 * component places may have one too. Of everything on screen that asks, one has it: the session
 * screen's own first, then the conversation parts in the order they came. When the one that has it
 * leaves, the next does.
 */
const asking = $state<symbol[]>([]);

export interface ReplyBox {
  /** This one has the reply box now. */
  readonly given: boolean;
  /** It left the screen. */
  release(): void;
}

export function askForReplyBox(first = false): ReplyBox {
  const me = Symbol("reply box");
  // Asking changes who has it for others, not for whoever is asking: it is not something to react to here.
  untrack(() => (first ? asking.unshift(me) : asking.push(me)));
  return {
    get given() {
      return asking[0] === me;
    },
    release: () =>
      untrack(() => {
        const at = asking.indexOf(me);
        if (at >= 0) asking.splice(at, 1);
      }),
  };
}
