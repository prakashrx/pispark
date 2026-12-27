<script lang="ts">
  /**
   * An agent's environment for its shell commands, written the way people already write it:
   * `NAME=value` lines. Inherited lines come first, quieter, with where they come from; a line set
   * here can be changed or removed. Pasting a `.env` adds every line at once. A value that looks
   * like a key is kept as a secret instead: commands never see secrets.
   */
  import Icon from "../../lib/ui/Icon.svelte";
  import { attention } from "../../shell/attention.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import { recognise, secretName } from "../secrets/recognise";
  import type { AgentPage } from "./agent-page.svelte";

  let { page }: { page: AgentPage } = $props();
  const secrets = useSessions().secrets;
  const lines = $derived(page.view?.env ?? []);
  const disabled = $derived(page.readOnly || page.client.busy);
  let draft = $state("");
  let error = $state("");

  const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
  type Line = { name: string; value: string };
  function parse(text: string): Line[] {
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const at = line.indexOf("=");
        return {
          name: line
            .slice(0, at)
            .replace(/^export\s+/, "")
            .trim(),
          value: line
            .slice(at + 1)
            .trim()
            .replace(/^(["'])(.*)\1$/, "$2"),
        };
      });
  }
  /** Sets (or with undefined, removes) variables in this agent's own layer. */
  function write(changes: Record<string, string | undefined>) {
    return page.client.updateDefinition((definition) => {
      const env = { ...definition.env };
      for (const [name, value] of Object.entries(changes)) {
        if (value === undefined) delete env[name];
        else env[name] = value;
      }
      const { env: _old, ...rest } = definition;
      return Object.keys(env).length ? { ...rest, env } : rest;
    });
  }
  async function add(text: string) {
    error = "";
    const parsed = parse(text);
    if (!parsed.length) return (error = "Write it as NAME=value.");
    const bad = parsed.find((line) => !NAME.test(line.name));
    if (bad) return (error = `“${bad.name}” isn't a name a shell takes: letters, digits and _.`);
    if (parsed.some((line) => /\$\{[A-Za-z_][\w.]*\}/.test(line.value)))
      return (error = "Commands never see secrets, so a value can't point to one. An extension's settings can.");
    const plain = parsed.filter((line) => !recognise(line.value));
    if (plain.length && !(await write(Object.fromEntries(plain.map((line) => [line.name, line.value]))))) return;
    const keys = parsed.filter((line) => recognise(line.value));
    if (keys.length) await keep(keys);
    if (!error) draft = "";
  }
  /** Keys go to Secrets, not to commands. Says which were kept, which replaced one, and which weren't saved. */
  async function keep(keys: Line[]) {
    await secrets.refresh();
    if (secrets.error) return (error = `${keys.map((key) => key.name).join(", ")} not saved. ${secrets.error}`);
    const kept: string[] = [];
    const replaced: string[] = [];
    const failed: string[] = [];
    for (const key of keys) {
      const name = secretName(key.name);
      const had = secrets.get(name)?.provider === "pispark";
      try {
        await secrets.save(name, { fields: { value: key.value }, service: recognise(key.value)!.service });
        kept.push(name);
        if (had) replaced.push(name);
      } catch (e) {
        failed.push(`${key.name}: ${(e as Error).message}`);
      }
    }
    error = failed.join(" ");
    if (!kept.length) return;
    const said = `${kept.join(", ")} looked like ${kept.length === 1 ? "a key" : "keys"}: kept in Secrets, not given to commands.`;
    attention.say(replaced.length ? `${said} Replaced the ${replaced.join(", ")} you had.` : said);
  }
  function onpaste(event: ClipboardEvent) {
    const text = event.clipboardData?.getData("text") ?? "";
    if (!text.includes("\n")) return;
    event.preventDefault();
    void add(text);
  }
</script>

<section class="env" aria-labelledby="env-title">
  <div class="head">
    <h2 id="env-title" class="title">Environment</h2>
    <p class="sub">Variables for this agent's shell commands. Secrets stay out of commands.</p>
  </div>
  <ul class="lines">
    {#each lines as line (line.name)}
      {@const own = line.setBy.id === page.agent}
      <li class="line" data-inherited={!own || undefined}>
        <code class="name">{line.name}</code>
        <span class="eq" aria-hidden="true">=</span>
        {#if own && !page.readOnly}
          <input
            class="value ui-input"
            data-appearance="inline"
            aria-label={`Value of ${line.name}`}
            value={line.value}
            spellcheck="false"
            {disabled}
            onchange={(e) => void write({ [line.name]: e.currentTarget.value })}
            onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <button
            type="button"
            class="x"
            aria-label={`Remove ${line.name}`}
            title="Remove"
            {disabled}
            onclick={() => void write({ [line.name]: undefined })}
          >
            <Icon name="close" class="h-3.5 w-3.5" />
          </button>
        {:else}
          <span class="value static">{line.value}</span>
          <span class="from">from {line.setBy.name}</span>
        {/if}
      </li>
    {/each}
    {#if !page.readOnly}
      <li class="line adding">
        <input
          class="value new ui-input"
          data-appearance="inline"
          aria-label="Add a variable"
          placeholder="NAME=value, or paste a .env"
          spellcheck="false"
          bind:value={draft}
          {disabled}
          {onpaste}
          onkeydown={(e) => e.key === "Enter" && void add(draft)}
        />
      </li>
    {/if}
  </ul>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  .env {
    padding: 1.125rem 1.5rem;
    border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }
  .title {
    font-size: var(--text-md);
    font-weight: 500;
  }
  .sub {
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .lines {
    max-width: 44rem;
    margin-top: 0.625rem;
    font-family: var(--font-mono);
    font-size: var(--text-sm);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    min-height: 2.25rem;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 55%, transparent);
  }
  .line.adding {
    border-bottom: 0;
  }
  .name {
    flex-shrink: 0;
    min-width: 7.5rem;
  }
  [data-inherited] .name,
  [data-inherited] .value {
    color: var(--muted-foreground);
  }
  .eq {
    color: var(--subtle-foreground);
  }
  .value {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  input.value {
    height: 1.875rem;
    padding-block: 0;
    font: inherit;
  }
  .new {
    padding-left: 0;
  }
  .new::placeholder {
    color: var(--subtle-foreground);
  }
  .from {
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
    white-space: nowrap;
  }
  .x {
    display: grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: var(--radius-sm);
    color: var(--subtle-foreground);
    opacity: 0;
  }
  .line:hover .x,
  .x:focus-visible {
    opacity: 1;
  }
  @media (hover: none) {
    .x {
      opacity: 1;
    }
  }
  .error {
    margin-top: 0.375rem;
    font-size: var(--text-xs);
    color: var(--danger-foreground);
  }
  @container agent (max-width: 47.5rem) {
    .env {
      padding: 1rem 0;
    }
    .line {
      flex-wrap: wrap;
      padding: 0.25rem 0;
    }
    .name {
      min-width: 0;
    }
  }
</style>
