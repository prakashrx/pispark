<script lang="ts">
  /**
   * An app as a part: an app as it shows at its own address, placed by an extension's component in
   * its own screen (`<host.App agent="…" />`). It is the app itself, not a copy: its own session,
   * its pages, the question its code asks. The sibling of the conversation part.
   *
   * The component owns the box and what is around it; PiSpark owns what is in it. The part fills
   * the box it is given and lays out for that box, not the window: a narrow box shows the app as a
   * phone does, with its pages in a bar at the bottom.
   */
  import { useSessions } from "../workspace/session-client.svelte";
  import type { Session } from "../workspace/session.svelte";
  import AppBox from "./AppBox.svelte";

  import type { AppStage } from "./app-frame.svelte";

  let {
    agent,
    onstage,
  }: {
    /** The app's agent, by its id. */
    agent: string;
    /** Told how the app stands whenever that changes: it shows a page, is opening, did not open (and why), or is no app. */
    onstage?: (stage: AppStage, problem?: string) => void;
  } = $props();
  const client = useSessions();
  // The app's own session, once the server has said which it is, or why there is none.
  let found = $state.raw<{ agent: string; session?: Session; failed?: string; why?: string }>();
  $effect(() => {
    const id = agent;
    let left = false;
    found = { agent: id };
    if (typeof id !== "string" || !id) {
      found = { agent: "", failed: "No app was named." };
      return;
    }
    client.appSession(id).then(
      (session) => {
        if (!left) found = { agent: id, session: client.session(session) };
      },
      (error: unknown) => {
        const why = (error as { detail?: string }).detail;
        if (!left) found = { agent: id, failed: (error as Error).message || "It could not be opened.", ...(why ? { why } : {}) };
      },
    );
    return () => {
      left = true;
    };
  });
</script>

<!-- Another app, or another session of it, is another frame: its own page, its own questions. -->
{#if found}
  {#key `${found.agent}/${found.session?.id ?? ""}`}<AppBox
      id={found.agent}
      session={found.session}
      failed={found.failed}
      why={found.why}
      {onstage}
    />{/key}
{/if}
