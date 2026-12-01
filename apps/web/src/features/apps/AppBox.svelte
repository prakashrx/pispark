<script lang="ts">
  /**
   * One app in a box (see AppPart): the page it shows, and at its foot a question its code asks.
   * The app draws all of its page, its own name and navigation included, laid out for the box's
   * size instead of the window's.
   */
  import { setContext, untrack } from "svelte";
  import type { Session } from "../workspace/session.svelte";
  import { provideSession, useSessions } from "../workspace/session-client.svelte";
  import AppBody from "./AppBody.svelte";
  import { AppFrame, type AppStage } from "./app-frame.svelte";

  let {
    id,
    session,
    failed,
    why,
    onstage,
  }: { id: string; session?: Session; failed?: string; why?: string; onstage?: (stage: AppStage, problem?: string) => void } = $props();
  // Everything inside draws the app's own session, whichever session the screen around it is.
  // svelte-ignore state_referenced_locally
  if (session) provideSession(session);
  // svelte-ignore state_referenced_locally
  setContext("questions-docked", session?.id);
  const client = useSessions();
  // Its page is kept here: a placed app has no address of its own to name one.
  let asked = $state<string>();
  const frame = new AppFrame(client, () => ({ id, asked, session, failed, why }));
  const name = $derived(frame.name);
  // The component that placed it hears how it stands, to say more around it than the box does.
  $effect(() => {
    const stage = frame.stage;
    const problem = frame.problem;
    untrack(() => onstage?.(stage, problem));
  });
  // Followed as on its own screen for as long as it is drawn here, and its pages change here.
  $effect(() => session?.attend());
  $effect(() => {
    if (!session) return;
    return client.place(session.id, { view: () => frame.page?.key, show: (key) => (asked = key) });
  });
</script>

<section class="app-part" aria-label={name}>
  <AppBody {frame} {session} {failed} placed />
</section>

<style>
  .app-part {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    background: var(--background);
    /* Sized from its own box, not the window's: a narrow box shows the app as a phone does. */
    container-type: size;
    position: relative;
  }
</style>
