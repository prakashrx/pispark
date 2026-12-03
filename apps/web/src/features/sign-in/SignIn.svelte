<script lang="ts">
  /**
   * One sign-in, wherever one is needed (a model provider now, an MCP server next): the service's
   * mark, one line saying what happens, one action. A key goes to Secrets (pasted, or one you
   * have); a sign-in on the service's own page is drawn from the steps its flow sends: a link, a
   * device code, a field to paste back. Other ways are a quiet link away.
   */
  import { onDestroy, untrack } from "svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import SecretPaste from "../secrets/SecretPaste.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import type { SignInFlow } from "./sign-in";

  /** key: one key, kept in Secrets. browser: sign in on the service's page. steps: the service's own questions (a key with an account, say). */
  type Way = "key" | "browser" | "steps";
  let {
    service,
    ways,
    keyName,
    flow,
    onkey,
    onbrowser,
  }: {
    service: string;
    /** In the order to offer them; the first is shown. */
    ways: Way[];
    /** The secret name a pasted key gets when it isn't recognised. */
    keyName: string;
    /** The running sign-in on the service's page, once started. */
    flow?: SignInFlow;
    /** A key was chosen or pasted (saved in Secrets by then). */
    onkey: (secret: string) => void;
    /** Start the service's own sign-in: on its page (`browser`) or by its questions (`steps`). */
    onbrowser: (way: "browser" | "steps") => void;
  } = $props();

  const secrets = useSessions().secrets;
  $effect(() => {
    if (!secrets.loaded) void secrets.refresh();
  });
  // The screen mounts per sign-in; it starts on the first way offered.
  let way = $state<Way>(untrack(() => ways[0] ?? "key"));
  let answer = $state("");
  let copied = $state(false);
  let pulse = $derived(way !== "key" && flow?.view?.state === "pending");
  const view = $derived(flow?.view);
  const link = $derived(view?.events.findLast((e) => e.type === "auth_url"));
  const device = $derived(view?.events.findLast((e) => e.type === "device_code"));
  const notes = $derived(view?.events.filter((e) => e.type === "info" || e.type === "progress").slice(-2) ?? []);
  const prompt = $derived(view?.prompt);
  // A key you already have for this service: the expected name, or one recognised as the service's.
  const have = $derived(
    secrets.list.find((s) => s.name === keyName) ??
      secrets.list.find((s) => s.service && service.toLowerCase().startsWith(s.service.toLowerCase())),
  );
  const lead = $derived(
    way === "key"
      ? `Paste your ${service} API key. It's kept encrypted in your Secrets.`
      : way === "steps"
        ? `${service} asks for a few details. Your answers stay on this computer.`
        : device
          ? `Enter this code on ${service}'s page. This updates by itself.`
          : link
            ? `Finish signing in on ${service}'s page. This updates by itself.`
            : `You'll sign in on ${service}'s own page.`,
  );
  const other = (w: Way) => (w === "browser" ? `Sign in with ${service} instead` : "Use an API key instead");
  // Links are opened only when they are plain HTTPS without a user part.
  function safe(value: string | undefined) {
    try {
      const url = new URL(value ?? "");
      return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
    } catch {
      return undefined;
    }
  }
  async function copyAndOpen(code: string, uri: string) {
    await navigator.clipboard?.writeText(code).catch(() => {});
    copied = true;
    const href = safe(uri);
    if (href) window.open(href, "_blank", "noopener,noreferrer");
  }
  /** Each new question takes focus, as the person is expected to answer it. */
  function focusOnMount(node: HTMLElement) {
    node.focus();
  }
  function focusFirst(node: HTMLElement) {
    node.querySelector("button")?.focus();
  }
  // A question can arrive while the sign-in is still starting: its field stays enabled so it can take focus.
  async function respond(event: SubmitEvent) {
    event.preventDefault();
    if (flow?.busy) return;
    // An empty answer is an answer too ("blank for github.com").
    if (!prompt || !flow) return;
    const value = answer;
    answer = "";
    await flow.respond(prompt.id, value);
  }
  onDestroy(() => (copied = false));
</script>

<section class="sign-in" aria-label={`Sign in to ${service}`}>
  <span class="mark" class:pulse><IdentityMark name={service} size="lg" /></span>
  <h3 class="title">Sign in to {service}</h3>
  <p class="lead">{lead}</p>

  {#if way === "key"}
    <div class="wide">
      <SecretPaste client={secrets} expect={{ service, name: keyName }} placeholder={`${service} API key`} autofocus onsaved={onkey} />
    </div>
    {#if have}<button type="button" class="link" onclick={() => onkey(have.name)}>
        Use <span class="mono">{have.name}</span>, the key you already have
      </button>{/if}
  {:else if !view}
    <button
      type="button"
      class="ui-button go"
      data-variant="primary"
      disabled={flow?.busy}
      onclick={() => onbrowser(way === "steps" ? "steps" : "browser")}
    >
      {way === "steps" ? "Continue" : `Continue with ${service} ↗`}
    </button>
  {:else if view.state === "pending"}
    {#if device}
      <p class="code" aria-label={`Code ${device.userCode}`}>
        {#each [...device.userCode] as ch, i (i)}{#if ch === "-"}<span class="dash">–</span>{:else}<span class="cell">
              {ch}
            </span>{/if}{/each}
      </p>
      <button
        type="button"
        class="ui-button go"
        data-variant="primary"
        onclick={() => void copyAndOpen(device.userCode, device.verificationUri)}
      >
        {copied ? `Open ${service} again ↗` : `Copy code and open ${service} ↗`}
      </button>
    {:else if link}
      <a class="ui-button go" data-variant="primary" href={safe(link.url)} target="_blank" rel="noopener noreferrer">
        Continue with {service} ↗
      </a>
      {#if link.instructions}<p class="note">{link.instructions}</p>{/if}
    {/if}
    {#each notes as n, i (i)}{#if n.type === "info" || n.type === "progress"}<p class="note">{n.message}</p>{/if}{/each}
    {#if prompt}
      {#key prompt.id}
        {#if prompt.type === "select"}
          <p class="note">{prompt.message}</p>
          <div class="choices" role="group" aria-label={prompt.message} use:focusFirst>
            {#each prompt.options as option (option.id)}<button
                type="button"
                class="choice"
                onclick={() => !flow?.busy && void flow?.respond(prompt.id, option.id)}
              >
                {option.label}{#if option.description}<span class="note"> · {option.description}</span>{/if}
              </button>{/each}
          </div>
        {:else}
          <form class="wide answer" onsubmit={respond}>
            <label class="ask" for="sign-in-answer">{prompt.message}</label>
            <input
              id="sign-in-answer"
              use:focusOnMount
              class="field"
              type={prompt.type === "secret" ? "password" : "text"}
              placeholder={prompt.placeholder ?? ""}
              autocomplete="off"
              spellcheck="false"
              maxlength="8192"
              bind:value={answer}
            />
            <button type="submit" class="ui-button" data-size="compact">Continue</button>
          </form>
        {/if}
      {/key}
    {:else}
      <p class="status" role="status">
        <span class="dot" aria-hidden="true"></span>{copied ? "Code copied · waiting" : `Waiting for ${service}`}
      </p>
    {/if}
  {:else if view.state === "saved"}
    <p class="status" role="status">✓ Signed in</p>
  {:else}
    <p class="note" role="alert">
      {view.state === "cancelled" ? "The sign-in was cancelled or ran out of time." : `${service} didn't finish the sign-in.`}
    </p>
    <button type="button" class="link" onclick={() => onbrowser(way === "steps" ? "steps" : "browser")}>Try again</button>
  {/if}
  {#if flow?.error}<p class="note error" role="alert">{flow.error}</p>{/if}

  {#if ways.length > 1}
    <div class="others">
      {#each ways.filter((w) => w !== way) as w (w)}<button type="button" class="link" onclick={() => (way = w)}>{other(w)}</button>{/each}
    </div>
  {/if}
</section>

<style>
  .sign-in {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 0.625rem;
    padding: 1.5rem 0.5rem 0.5rem;
  }
  .mark {
    border-radius: 0.875rem;
  }
  .pulse {
    animation: pulse 1.8s ease-in-out infinite;
  }
  @keyframes pulse {
    0%,
    100% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--interactive) 28%, transparent);
    }
    50% {
      box-shadow: 0 0 0 0.625rem color-mix(in srgb, var(--interactive) 0%, transparent);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .pulse,
    .dot {
      animation: none;
    }
  }
  .title {
    margin-top: 0.375rem;
    font-size: var(--text-lg);
    font-weight: 600;
  }
  .lead {
    max-width: 26rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
    text-wrap: balance;
  }
  .wide {
    width: 100%;
    max-width: 26rem;
    margin-top: 0.5rem;
    text-align: left;
  }
  .go {
    margin-top: 0.75rem;
    min-width: 14rem;
  }
  .code {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    margin: 0.75rem 0 0.25rem;
  }
  .cell {
    display: grid;
    place-items: center;
    width: 2.25rem;
    height: 2.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-size: 1.25rem;
    font-weight: 600;
  }
  .dash {
    color: var(--subtle-foreground);
    padding: 0 0.125rem;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.75rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--interactive);
    animation: blink 1.2s ease-in-out infinite;
  }
  @keyframes blink {
    50% {
      opacity: 0.25;
    }
  }
  .note {
    max-width: 26rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    overflow-wrap: anywhere;
  }
  .error {
    color: var(--danger-foreground);
  }
  .link {
    font-size: var(--text-xs);
    color: var(--interactive-text);
  }
  .link:hover {
    text-decoration: underline;
  }
  .mono {
    font-family: var(--font-mono);
  }
  .choices {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 26rem;
  }
  .choice {
    padding: 0.625rem 0.75rem;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
    text-align: left;
    font-size: var(--text-sm);
  }
  .choice:hover {
    background: var(--muted);
  }
  .answer {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.375rem 0.5rem;
    align-items: center;
  }
  .ask {
    grid-column: 1 / -1;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .field {
    width: 100%;
    height: 2.5rem;
    padding: 0 0.75rem;
    border: 1px solid var(--input);
    border-radius: var(--radius-md);
    background: var(--background);
    font-size: var(--text-sm);
  }
  .others {
    display: flex;
    gap: 1rem;
    justify-content: center;
    width: 100%;
    max-width: 26rem;
    margin-top: 1.25rem;
    padding-top: 0.875rem;
    border-top: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }
</style>
