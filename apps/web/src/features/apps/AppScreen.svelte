<script lang="ts">
  /**
   * An app as itself (an agent with a home view), at its own address. The app has the whole area
   * and draws all of it: its name, its navigation, its colours and type. Its pages are the views its
   * own session's extensions offer; it goes from one to another through its session
   * (`session.showView`), and the address follows.
   *
   * PiSpark draws only what an app cannot do for itself:
   * - a way out where the sidebar is not beside it: one small round control over the top-left
   *   corner (Back to Home on compact, the sessions menu on medium or with the sidebar hidden);
   * - a question the app's code asks, or something it raised, over the app's foot while it is open;
   * - the states where there is no app to draw: it is opening, or it did not open.
   */
  import { setContext } from "svelte";
  import { href } from "../../routes";
  import Icon from "../../lib/ui/Icon.svelte";
  import { layout } from "../../shell/layout.svelte";
  import type { Session } from "../workspace/session.svelte";
  import { provideSession, useSessions } from "../workspace/session-client.svelte";
  import AppBody from "./AppBody.svelte";
  import { AppFrame } from "./app-frame.svelte";

  let {
    id,
    view: asked,
    session,
    failed,
    why,
  }: {
    /** The app's agent. */
    id: string;
    /** The page the address names; without one, the home page. */
    view?: string;
    /** The app's own session, once it is known. The screen is made again for another. */
    session?: Session;
    /** That the app's session could not be found or made, and the server's own words for why. */
    failed?: string;
    why?: string;
  } = $props();
  // svelte-ignore state_referenced_locally
  if (session) provideSession(session);
  // The screen shows its own session's waiting question at its foot: a conversation the app places for that session does not show it again.
  // svelte-ignore state_referenced_locally
  setContext("questions-docked", session?.id);
  const client = useSessions();
  const frame = new AppFrame(client, () => ({ id, asked, session, failed, why }));
  const name = $derived(frame.name);
  const compact = $derived(layout.size === "compact");

  // Looking at the app reads it, as looking at a session does.
  let visible = $state(typeof document === "undefined" || document.visibilityState === "visible");
  $effect(() => {
    const foreground = () => (visible = document.visibilityState === "visible");
    document.addEventListener("visibilitychange", foreground);
    return () => document.removeEventListener("visibilitychange", foreground);
  });
  $effect(() => {
    if (session && (session.info?.unread || session.info?.notes) && visible) void client.seen(session.id);
  });
</script>

<main id="main" class="app-screen" aria-label={name} tabindex="-1">
  <h1 class="hidden-name">{name}</h1>
  <div class="scroll"><AppBody {frame} {session} {failed} /></div>
  <!-- The way out: PiSpark's one control on an app, small and over its corner, only where the sidebar is not beside it. -->
  {#if compact}
    <a class="corner" href={href({ name: "apps" })} aria-label="Back to Apps" title="Back to Apps">
      <span class="dot"><Icon name="back" class="h-4 w-4" /></span>
    </a>
  {:else if layout.menuShown}
    <button
      type="button"
      class="corner"
      data-sidebar-toggle
      aria-label={layout.size === "medium" ? "Open sessions" : "Show sidebar"}
      title={layout.size === "medium" ? "Open sessions" : "Show sidebar"}
      onclick={() => layout.toggleSidebar()}
    >
      <span class="dot"><Icon name="menu" class="h-4 w-4" /></span>
    </button>
  {/if}
</main>

<style>
  .app-screen {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    height: 100%;
    overflow: hidden;
    outline: none;
  }
  /* The app's name, for the page's outline and screen readers; the app shows its own. */
  .hidden-name {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .scroll {
    height: 100%;
    overflow: auto;
    display: flex;
    flex-direction: column;
  }
  /*
   * Small and see-through, so it sits quietly on any app's own colours, dark or light: a 2rem
   * dot of tinted glass, inside a 2.5rem target that is easy to tap.
   */
  .corner {
    position: absolute;
    top: max(0.375rem, env(safe-area-inset-top));
    left: 0.375rem;
    z-index: 6;
    display: grid;
    place-items: center;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: var(--radius-full);
    color: #fff;
    outline: none;
  }
  .dot {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: var(--radius-full);
    border: 1px solid rgb(255 255 255 / 0.18);
    background: rgb(0 0 0 / 0.28);
    backdrop-filter: blur(8px) saturate(1.4);
    -webkit-backdrop-filter: blur(8px) saturate(1.4);
    transition: background-color 120ms ease;
  }
  .corner:hover .dot {
    background: rgb(0 0 0 / 0.45);
  }
  .corner:focus-visible .dot {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
</style>
