<script lang="ts">
  /**
   * The examples PiSpark ships, under the apps: a row each, with Add. Adding one copies it into the
   * person's own apps, where it is theirs to use, change or remove; the row then opens it. Open
   * while there is no app of the person's own yet; folded to its heading once there is.
   */
  import { exampleIcon, type ExampleSummary } from "../../../../server/src/contract/agent-protocol";
  import Button from "../../lib/ui/Button.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import { go, href } from "../../routes";
  import { attention } from "../../shell/attention.svelte";
  import { requestJson } from "../workspace/transport";
  import { useSessions } from "../workspace/session-client.svelte";

  const client = useSessions();
  const id = $props.id();
  let examples = $state<ExampleSummary[]>([]);
  let adding = $state<string>();
  let shown = $state<boolean>();
  const own = $derived(client.agents.items.some((agent) => agent.valid && agent.home && !agent.example));
  const open = $derived(shown ?? !own);

  const load = async () => {
    examples = (await requestJson<{ examples: ExampleSummary[] }>("/api/examples")).examples;
  };
  $effect(() => {
    // Again when the apps change: a copy removed from Apps can be added again.
    void client.agents.items;
    load().catch(() => (examples = []));
  });

  async function add(example: ExampleSummary) {
    adding = example.id;
    try {
      const { agent } = await requestJson<{ agent: string }>(`/api/examples/${encodeURIComponent(example.id)}/add`, { method: "POST" });
      await client.agents.refresh();
      await load();
      attention.say(`Added ${example.name} to your apps`, { label: "Open", run: () => go({ name: "app", id: agent }) });
    } catch {
      attention.say(`${example.name} could not be added. Try again.`);
    } finally {
      adding = undefined;
    }
  }
</script>

{#if examples.length}
  <section class="examples" aria-labelledby={id}>
    <h2 {id} class="label">
      <button type="button" class="fold" aria-expanded={open} onclick={() => (shown = !open)}>Examples</button>
    </h2>
    {#if open}
      <p class="intro">Add one to try it. It becomes yours: use it, change it, or remove it.</p>
      <ul>
        {#each examples as example (example.id)}
          <li>
            <span class="mark"><IdentityMark name={example.name} size="md" src={exampleIcon(example)} fill /></span>
            <span class="text">
              <span class="name">{example.name}</span>
              {#if example.description}<span class="line">{example.description}</span>{/if}
            </span>
            {#if example.added}
              <a class="ui-button" data-variant="link" href={href({ name: "app", id: example.added })}>
                Open<span class="sr-only"> {example.name}</span>
              </a>
            {:else}
              <Button variant="link" loading={adding === example.id} disabled={!!adding} onclick={() => void add(example)}>
                Add<span class="sr-only"> {example.name}</span>
              </Button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  .examples {
    margin-top: 3rem;
    padding: 0 0.75rem;
  }
  .label {
    padding-bottom: 0.375rem;
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--muted-foreground);
  }
  .fold {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font: inherit;
    color: inherit;
  }
  .fold::after {
    content: "";
    width: 0.375rem;
    height: 0.375rem;
    border-right: 1.5px solid currentColor;
    border-bottom: 1.5px solid currentColor;
    transform: rotate(-45deg);
    transition: transform 0.15s;
  }
  .fold[aria-expanded="true"]::after {
    transform: translateY(-2px) rotate(45deg);
  }
  .fold:hover {
    color: var(--foreground);
  }
  .intro {
    margin-bottom: 0.5rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  li {
    display: flex;
    align-items: center;
    gap: 0.875rem;
    padding: 0.625rem 0;
  }
  .mark :global(.identity) {
    width: 2.25rem;
    height: 2.25rem;
    border-radius: 0.625rem;
    box-shadow: 0 4px 10px -6px rgb(0 0 0 / 0.35);
  }
  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .name {
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .line {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  @media (prefers-reduced-motion: reduce) {
    .fold::after {
      transition: none;
    }
  }
</style>
