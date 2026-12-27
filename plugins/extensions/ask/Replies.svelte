<script lang="ts">
  import type { Session } from "@pispark/extension";
  import { repliesIn } from "./answers.js";

  /** Replies the agent offers at the end of its message: a tap sends one. They go once the person says something. */
  let { data, session }: { data: { code: string }; session: Session } = $props();

  const replies = $derived(repliesIn(data.code));
  /** The newest replies offered, with nothing from the person since. A message PiSpark brought (a job that ended) isn't theirs. */
  const latest = $derived.by(() => {
    const { items } = session;
    const offers = (text: string) => text.includes("```replies");
    const at = items.findLastIndex(
      (item) => item.role === "assistant" && item.parts.some((part) => part.type === "text" && offers(part.text)),
    );
    const mine = items[at]?.parts.some((part) => part.type === "text" && part.text.includes(data.code.trim()));
    return !!mine && !items.some((item, index) => index > at && item.role === "user" && items[index - 1]?.customType !== "pispark:woken");
  });
  const ready = $derived(["idle", "error"].includes(session.doc?.status ?? ""));
</script>

{#if latest}
  <div class="replies" role="group" aria-label="Suggested replies">
    {#each replies as reply (reply)}
      <button type="button" disabled={!ready} onclick={() => session.send(reply)}>{reply}</button>
    {/each}
  </div>
{/if}

<style>
  .replies {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0.75rem 0 0.25rem;
  }
  button {
    padding: 0.375rem 0.875rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-full);
    background: transparent;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-sm);
    line-height: 1.25rem;
    text-align: left;
    cursor: pointer;
    transition:
      background 0.12s,
      border-color 0.12s;
  }
  button:hover:not(:disabled) {
    background: var(--muted);
    border-color: color-mix(in srgb, var(--interactive) 45%, var(--border));
  }
  button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  @media (hover: none) {
    button {
      padding: 0.625rem 1rem;
    }
  }
</style>
