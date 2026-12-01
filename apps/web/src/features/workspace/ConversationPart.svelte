<script lang="ts">
  /**
   * The conversation as a part: PiSpark's own conversation and reply box, placed by an extension's
   * component in its own screen (`<host.Conversation session={…} />`). It is the same conversation a
   * session's screen shows, not a second one, for the session the component names: its own (when
   * none is named) or one its session started (`session.open(id)`).
   *
   * The component owns the box and what is around it; PiSpark owns what is in it. The part fills
   * the height it is given and scrolls inside it.
   */
  import ConversationBox from "./ConversationBox.svelte";
  import { Session } from "./session.svelte";
  import { useSession } from "./session-client.svelte";

  let {
    session: named,
    reply = true,
  }: {
    /** The session to show: the component's own, or one from `session.open(id)`. */
    session?: Session;
    /** False shows the conversation without a reply box. */
    reply?: boolean;
  } = $props();
  const own = useSession();
  // Only a session is shown: its own, or one it opened. Anything else is the component's own session.
  const session = $derived(named instanceof Session ? named : own);
</script>

<!-- Another session is another conversation: its reading position, its draft, its place in the reply-box order. -->
{#key session.id}<ConversationBox {session} {reply} />{/key}
