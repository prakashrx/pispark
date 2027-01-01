<script lang="ts">
  import Label from "./Label.svelte";

  type Host = { call: (name: string, data?: unknown) => Promise<unknown> };
  type Question = { id: string; kind: string; title: string; data?: { by: number } };
  type Session = { doc?: { extensions: { dialogs: Question[] } }; answer(id: string, value: string): Promise<void> };
  let { count, host, session }: { count: number; host: Host; session: Session } = $props();
  const question = $derived(session.doc?.extensions.dialogs.find((dialog) => dialog.kind === "own"));
  let presses = $state(0);
  let message = $state("");

  async function add() {
    presses++;
    message = `Now ${await host.call("add", 1)}`;
  }
  async function jam() {
    try {
      await host.call("jam");
    } catch (error) {
      message = (error as Error).message;
    }
  }

  // An effect that uses `host` runs once, however often the placement is updated.
  let starts = 0;
  let root = $state<HTMLElement>();
  $effect(() => {
    void host.call;
    if (root) root.dataset.starts = String(++starts);
  });
</script>

<div bind:this={root} class="counter">
  <Label text={`Count ${count}`} />
  <button type="button" onclick={add}>Add one</button>
  <button type="button" onclick={jam}>Jam it</button>
  <span class="presses">{presses} pressed here</span>
  {#if question}
    <button type="button" onclick={() => session.answer(question.id, "yes")}>{question.title} By {question.data?.by}</button>
  {/if}
  {#if message}<span class="message">{message}</span>{/if}
</div>

<style>
  .counter {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    color: var(--interactive-text);
  }
</style>
