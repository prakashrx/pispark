<script lang="ts">
  /**
   * Above the reply box: the page the agent is using, in one line, while its picture in the
   * conversation is scrolled away. It also tells the extension how large the person's screen is, each
   * time they send something from it, so a page opens to fit the device they are at.
   */
  import type { Host, Session } from "@pispark/extension";
  import Picture from "./Picture.svelte";
  import { blockId, onScreen, pageOf, questionOf } from "./shown.svelte";

  let { host, session }: { host: Host; session: Session } = $props();
  const page = $derived(pageOf(session));
  const away = $derived(onScreen.get(session.id) === false && session.shownView !== "browser");
  /** What it asks is answered in the conversation, so the line goes there. */
  const question = $derived(questionOf(session));
  const go = () =>
    question
      ? document.getElementById(blockId(session))?.scrollIntoView({ block: "center", behavior: "smooth" })
      : session.showView("browser");
  const sent = $derived(session.items.findLast((item) => item.role === "user")?.key);

  $effect(() => {
    void sent;
    if (document.hasFocus()) void host.call("screen", { width: innerWidth, height: innerHeight }).catch(() => {});
  });
</script>

{#if away && page}
  <button type="button" title={question ? "Show the question" : "Show the page"} onclick={go}>
    <span class="small" class:upright={page.size.height > page.size.width}>
      <Picture src={page.frame ? host.file(`page-${page.frame}.jpg`) : undefined} size={page.size} />
    </span>
    <span class="doing">{question?.title ?? page.doing}</span>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <path d="m9 18 6-6-6-6" />
    </svg>
  </button>
{/if}

<style>
  button {
    display: flex;
    align-items: center;
    gap: 0.6875rem;
    width: 100%;
    min-height: 2.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: inherit;
    font: inherit;
    font-size: 0.875rem;
    text-align: left;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  .small {
    flex: none;
    width: 4rem;
    height: 2.5rem;
    border-radius: 0.375rem;
    box-shadow: 0 0 0 1px var(--border);
  }
  .small.upright {
    width: 2rem;
    height: 2.625rem;
  }
  .doing {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  svg {
    flex: none;
    width: 0.875rem;
    height: 0.875rem;
    color: var(--subtle-foreground);
  }
</style>
