<script lang="ts">
  import { untrack } from "svelte";
  import { Markdown } from "../../lib/markdown";
  import { go } from "../../routes";
  import AppPart from "../apps/AppPart.svelte";
  import ConversationPart from "./ConversationPart.svelte";
  import { contributionsFor, loadView } from "./extension-views";
  import { useSession, useSessions } from "./session-client.svelte";
  import type { Host } from "../../../../server/src/contract/extension";

  /**
   * One of a session's contribution points: draws what extensions contributed here, in the order
   * they did. Every component gets the same things: `session` (the session it is part of: its
   * state, its items as they stream, and send, stop and answer), `data` (what this point draws,
   * when it has something: a tool call, a custom item), `host` (whose `call(name, data)` runs a
   * function its own placement gave it, whose `file(path)` is the address of a file in the
   * folder that placement named, whose `put(path, data)` writes one there when the placement lets
   * it, whose `Markdown` component draws Markdown the way the conversation does
   * (`<host.Markdown text={…} />`), whose `Conversation` is PiSpark's own conversation and reply
   * box for its session or one it started (`<host.Conversation session={…} />`), whose `App` is an
   * app as it shows at its own address (`<host.App agent="…" />`), and whose `openSession(id?)`
   * goes to that session's own screen) and the props its extension sent. PiSpark owns the frame around
   * them. `only` draws just the contribution with that key: the one view that shows. `bar` is where
   * a view may put its own controls (`<div use:host.bar>`): the bar of the panel or screen it is shown in.
   */
  let { point, data, only, bar }: { point: string; data?: unknown; only?: string; bar?: () => HTMLElement | undefined } = $props();
  const session = useSession();
  const client = useSessions();
  const contributions = $derived(
    contributionsFor(session.doc?.extensions, point).filter((contribution) => only === undefined || contribution.key === only),
  );
  // One host per placement: it can reach only that placement's functions. It stays the same while its
  // placement and data are updated, and a call is not something an effect depends on, so a component's
  // effect that calls its extension does not start again with each update.
  const hostFor = (key: string): Host => ({
    call: (name: string, payload?: unknown) => untrack(() => session.call(point, key, name, payload)),
    line: (name, on) => untrack(() => session.line(point, key, name, on)),
    file: (path: string) => session.fileUrl(point, key, path),
    put: (path: string, data: Blob | BufferSource | string) => session.putFile(point, key, path, data),
    Markdown,
    Conversation: ConversationPart,
    App: AppPart,
    openSession,
    ...(bar ? { bar: intoBar } : {}),
  });
  /**
   * Goes to a session's own screen: this one's, one it started, or a conversation its agent started
   * for the person. From an app, Back there returns to the app.
   */
  async function openSession(id: string = session.id) {
    const agent = session.info?.agent.id;
    const reachable = () => {
      if (id === session.id || client.sessions.some((each) => each.id === id && !!agent && each.from?.id === agent)) return true;
      try {
        return !!session.open(id);
      } catch {
        return false;
      }
    };
    if (typeof id !== "string") throw new Error("This session did not start that one.");
    // One it just started reaches the list a moment after its id does.
    for (let tries = 0; !reachable() && tries < 40; tries++) await new Promise((settle) => setTimeout(settle, 50));
    if (!reachable()) throw new Error("This session did not start that one.");
    go({ name: "session", id });
  }
  /** Moves an element of the view into the bar, for as long as both are there. Without a bar it stays where it is. */
  function intoBar(node: Element) {
    $effect(() => {
      const target = bar?.();
      if (!target) return;
      target.append(node);
      return () => node.remove();
    });
  }
  const propsOf = (props: unknown): Record<string, unknown> =>
    props && typeof props === "object" && !Array.isArray(props) ? (props as Record<string, unknown>) : props === undefined ? {} : { props };
</script>

{#each contributions as contribution (contribution.key)}
  {@const key = contribution.key}
  {@const host = hostFor(key)}
  <div class="extension-view" data-point={point}>
    {#await loadView(contribution.url) then View}
      <!-- Its error goes to the console, where whoever builds the view (a person, an agent's browser) looks. -->
      <svelte:boundary onerror={(error) => console.error(`${contribution.key || point} stopped working:`, error)}>
        <View {...propsOf(contribution.props)} {data} {session} {host} />
        {#snippet failed()}<span class="extension-view-failed" role="status">This extension view stopped working.</span>{/snippet}
      </svelte:boundary>
    {:catch}
      <span class="extension-view-failed" role="status">This extension view could not load.</span>
    {/await}
  </div>
{/each}

<style>
  .extension-view {
    min-width: 0;
  }
  /* A component that draws nothing for now takes no room either. */
  .extension-view:empty {
    display: none;
  }
  /* A whole view fills the session's area and grows past it; what is inside is the extension's. */
  .extension-view[data-point="session.view"] {
    flex: 1 0 auto;
    display: flex;
    flex-direction: column;
  }
  /*
   * A view has the whole width of its area. Without this, a page centred the usual way (a max-width
   * and `margin: auto`) would shrink to its content here, since auto margins undo a flex item's stretch.
   */
  .extension-view[data-point="session.view"] > :global(*) {
    box-sizing: border-box;
    width: 100%;
  }
  /* Small things in a row: chips beside the session title, actions beside Send. */
  .extension-view[data-point="session.title"],
  .extension-view[data-point="session.input.actions"] {
    display: inline-flex;
    align-items: center;
    max-width: 100%;
    overflow: hidden;
  }
  /* Around the reply box, the same spacing as widgets there; the first one clears the dock's fade. */
  .extension-view[data-point="session.input.above"] {
    padding: 0 0.5rem;
    margin-bottom: 0.625rem;
  }
  .extension-view[data-point="session.input.above"]:first-child {
    padding-top: 1rem;
  }
  .extension-view[data-point="session.input.below"] {
    padding: 0 0.5rem;
    margin-top: 0.5rem;
  }
  .extension-view[data-point="session.status"] {
    font-size: 0.75rem;
    color: var(--muted-foreground);
  }
  .extension-view-failed {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--muted-foreground);
  }
</style>
