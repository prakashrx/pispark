<script lang="ts">
  import { theComputer } from "../../lib/where";
  /**
   * One sign-in, wherever one is needed (a model provider now, an MCP server next): the service's
   * mark, one line saying what happens, one action, other ways a quiet link away. It draws what the
   * server's sign-in runner sends, the same way for every service:
   *  - a choice of methods: the one that suits where the browser is is the main action, marked
   *    "recommended here"; the service's other methods keep their own names, a link away
   *  - a question with an obvious answer: carried on with it, the question a quiet link away
   *  - a link: "Continue with X ↗"; from another device the field for what comes back is there at
   *    once and goes on as soon as a paste holds a code
   *  - a device code: one line with Copy, and one button that copies it and opens the page
   * A key goes to Secrets (pasted, or one you have), with "Get a key ↗" when the page is known.
   */
  import { onDestroy, untrack } from "svelte";
  import SecretPaste from "../secrets/SecretPaste.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import ServiceMark from "./ServiceMark.svelte";
  import { keyPageOf } from "./services";
  import type { SignInFlow } from "./sign-in";

  /** key: one key, kept in Secrets. browser: the service's own sign-in. steps: its own questions (a key with an account, say). */
  type Way = "key" | "browser" | "steps";
  let {
    id,
    service,
    ways,
    keyName,
    flow,
    title,
    lead: ownLead,
    onkey,
    onstart,
    oncancel,
  }: {
    /** The service's id, for its mark and key page. */
    id: string;
    service: string;
    /** In the order to offer them; the first is shown. */
    ways: Way[];
    /** The secret name a pasted key gets when it isn't recognised. */
    keyName: string;
    /** The running sign-in, once started. */
    flow?: SignInFlow;
    /** Its own heading and line, when it isn't signing in to a service (connecting a server). */
    title?: string;
    lead?: string;
    /** A key was chosen or pasted (saved in Secrets by then). */
    onkey: (secret: string) => void;
    /** Start the service's own sign-in, or its questions. */
    onstart: (way: "browser" | "steps") => void;
    /** Leave a running sign-in (another way was chosen). */
    oncancel: () => void;
  } = $props();

  const secrets = useSessions().secrets;
  $effect(() => {
    if (!secrets.loaded) void secrets.refresh();
  });
  // The screen mounts per sign-in; it starts on the first way offered.
  let way = $state<Way>(untrack(() => ways[0] ?? "key"));
  // The service's own sign-in starts at once: its first step (a choice, a question, a link) is what shows.
  $effect(() => {
    if (way !== "key" && !untrack(() => flow)) untrack(() => onstart(way === "steps" ? "steps" : "browser"));
  });

  const view = $derived(flow?.view);
  const elsewhere = $derived(view?.where === "elsewhere");
  const link = $derived(view?.events.findLast((e) => e.type === "auth_url"));
  const device = $derived(view?.events.findLast((e) => e.type === "device_code"));
  const notes = $derived(view?.events.filter((e) => e.type === "info" || e.type === "progress").slice(-1) ?? []);
  const prompt = $derived(view?.prompt);
  const choice = $derived(prompt?.type === "select" && prompt.recommended ? prompt : undefined);
  const quiet = $derived(prompt && prompt.type !== "select" && prompt.quiet ? prompt : undefined);
  /** Pi asks for what comes back (a code or an address) beside a link: shown at once from another device. */
  const carryBack = $derived(prompt?.type === "manual_code" && !!link && !device ? prompt : undefined);
  const have = $derived(
    secrets.list.find((s) => s.name === keyName) ??
      secrets.list.find((s) => s.service && service.toLowerCase().startsWith(s.service.toLowerCase())),
  );
  const keyPage = $derived(keyPageOf(id));
  let answer = $state("");
  let asking = $state(false);
  let copied = $state(false);
  let pasteInstead = $state(false);

  const lead = $derived(
    ownLead ??
      (way === "key"
        ? `Paste your ${service} API key.`
        : way === "steps"
          ? `${service} asks for a few details. They stay on ${theComputer()}.`
          : device
            ? `Enter this code on ${service}'s page. This finishes by itself.`
            : carryBack && (elsewhere || pasteInstead)
              ? /code/i.test(carryBack.message) && !/redirect|address|url/i.test(carryBack.message)
                ? `Sign in on ${service}'s page, then paste the code it shows.`
                : `Sign in on ${service}'s page. The page it sends you back to won't load here; that's expected: paste its address.`
              : link
                ? `Finish signing in on ${service}'s page. This finishes by itself.`
                : `You'll sign in on ${service}'s own page.`),
  );
  const other = (w: Way) => (w === "browser" ? `Sign in with ${service} instead` : "Use an API key instead");
  function go(w: Way) {
    if (flow) oncancel();
    way = w;
    asking = pasteInstead = copied = false;
  }

  // A tab opened on the click, before the flow's link exists, so the browser doesn't block it.
  // Once it has been sent to the service its address is the service's, so it is never read: `sent` says so.
  let tab: Window | null = null;
  let sent = $state(false);
  function openTab() {
    tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    sent = false;
  }
  function safe(value: string | undefined) {
    try {
      const url = new URL(value ?? "");
      return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
    } catch {
      return undefined;
    }
  }
  $effect(() => {
    const target = safe(device?.verificationUri ?? link?.url);
    if (target && tab && !sent && !tab.closed) {
      tab.location.href = target;
      sent = true;
    }
  });
  onDestroy(() => {
    if (tab && !sent && !tab.closed) tab.close();
  });

  async function respond(value: string, open = false) {
    if (!prompt || !flow || flow.busy) return;
    if (open) openTab();
    answer = "";
    await flow.respond(prompt.id, value);
  }
  function submit(event: SubmitEvent) {
    event.preventDefault();
    void respond(answer);
  }
  /** A paste that holds a code (the code itself, or the whole address) goes on at once. */
  function pasted(event: ClipboardEvent) {
    const text = event.clipboardData?.getData("text")?.trim() ?? "";
    if (!text) return;
    event.preventDefault();
    answer = text;
    void respond(text);
  }
  async function copyCode(code: string) {
    await navigator.clipboard?.writeText(code).catch(() => {});
    copied = true;
  }
  function focus(node: HTMLElement) {
    node.focus();
  }
  function focusFirst(node: HTMLElement) {
    node.querySelector("button")?.focus();
  }
</script>

<section class="sign-in" aria-label={title ?? `Sign in to ${service}`}>
  <span
    class="mark"
    class:pulse={way !== "key" &&
      view?.state === "pending" &&
      (!!device || (!!link && !carryBack) || (!!link && !elsewhere && !pasteInstead))}
  >
    <ServiceMark {id} name={service} size="lg" />
  </span>
  <h3 class="title">{title ?? `Sign in to ${service}`}</h3>
  <p class="lead">{lead}</p>

  {#if way === "key"}
    <div class="wide">
      <SecretPaste client={secrets} expect={{ service, name: keyName }} placeholder={`${service} API key`} autofocus onsaved={onkey} />
    </div>
    {#if have || keyPage}
      <p class="meta">
        {#if have}<button type="button" class="link" onclick={() => onkey(have.name)}>
            Use <span class="mono">{have.name}</span>
          </button>{/if}
        {#if have && keyPage}<span aria-hidden="true"> · </span>{/if}
        {#if keyPage}<a class="link" href={keyPage} target="_blank" rel="noopener noreferrer">Get a key ↗</a>{/if}
      </p>
    {/if}
  {:else if !view || (view.state === "pending" && !prompt && !link && !device)}
    <p class="status" role="status"><span class="dot" aria-hidden="true"></span>Starting…</p>
  {:else if view.state === "pending"}
    {#if choice}
      {@const best = choice.options.find((o) => o.id === choice.recommended)!}
      <button type="button" class="ui-button go" data-variant="primary" disabled={flow?.busy} onclick={() => void respond(best.id, true)}>
        Continue with {service} ↗
      </button>
      <p class="meta">{best.label} · recommended here</p>
    {:else if quiet}
      {#if asking}
        <form class="wide answer" onsubmit={submit}>
          <label class="ask" for="sign-in-answer">{quiet.message}</label>
          <input
            id="sign-in-answer"
            class="field ui-input"
            use:focus
            placeholder={quiet.placeholder ?? ""}
            autocomplete="off"
            spellcheck="false"
            bind:value={answer}
          />
          <button type="submit" class="ui-button" data-size="compact">Continue</button>
        </form>
      {:else}
        <button
          type="button"
          class="ui-button go"
          data-variant="primary"
          disabled={flow?.busy}
          onclick={() => void respond(quiet.quiet!.answer, true)}
        >
          Continue with {service} ↗
        </button>
        <button type="button" class="link" onclick={() => (asking = true)}>{quiet.quiet!.link}</button>
      {/if}
    {:else if device}
      <p class="code" aria-label={`Code ${device.userCode}`}>
        <span class="mono">{device.userCode}</span>
        <button type="button" class="link" onclick={() => void copyCode(device.userCode)}>{copied ? "Copied" : "Copy"}</button>
      </p>
      <a
        class="ui-button go"
        data-variant="primary"
        href={safe(device.verificationUri)}
        target="_blank"
        rel="noopener noreferrer"
        onclick={() => void copyCode(device.userCode)}
      >
        {copied || sent ? `Open ${service} again ↗` : `Copy code and open ${service} ↗`}
      </a>
      <p class="status" role="status"><span class="dot" aria-hidden="true"></span>Waiting for {service}</p>
    {:else if link}
      <a
        class="ui-button go"
        data-variant={carryBack && (elsewhere || pasteInstead) ? "secondary" : "primary"}
        href={safe(link.url)}
        target="_blank"
        rel="noopener noreferrer"
      >
        {sent ? `Open ${service} again ↗` : `Continue with ${service} ↗`}
      </a>
      {#if carryBack && (elsewhere || pasteInstead)}
        <form class="wide" onsubmit={submit}>
          <input
            class="field ui-input"
            aria-label={carryBack.message}
            placeholder={carryBack.placeholder ?? "Paste here"}
            autocomplete="off"
            spellcheck="false"
            bind:value={answer}
            onpaste={pasted}
          />
        </form>
      {:else}
        <p class="status" role="status"><span class="dot" aria-hidden="true"></span>Waiting for {service}</p>
        {#if carryBack}<button type="button" class="link" onclick={() => (pasteInstead = true)}>Paste the address instead</button>{/if}
      {/if}
    {/if}
    {#if prompt && !choice && !quiet && !carryBack && prompt.type === "select"}
      <p class="meta">{prompt.message}</p>
      <div class="choices" role="group" aria-label={prompt.message} use:focusFirst>
        {#each prompt.options as option (option.id)}<button type="button" class="choice" onclick={() => void respond(option.id, true)}>
            {option.label}{#if option.description}<span class="meta"> · {option.description}</span>{/if}
          </button>{/each}
      </div>
    {:else if prompt && prompt.type !== "select" && !quiet && !carryBack}
      {#key prompt.id}
        <form class="wide answer" onsubmit={submit}>
          <label class="ask" for="sign-in-answer">{prompt.message}</label>
          <input
            id="sign-in-answer"
            class="field ui-input"
            use:focus
            type={prompt.type === "secret" ? "password" : "text"}
            placeholder={prompt.placeholder ?? ""}
            autocomplete="off"
            spellcheck="false"
            maxlength="8192"
            bind:value={answer}
          />
          <button type="submit" class="ui-button" data-size="compact">Continue</button>
        </form>
      {/key}
    {/if}
    {#each notes as n, i (i)}{#if n.type === "info" || n.type === "progress"}<p class="meta">{n.message}</p>{/if}{/each}
    {#if choice}
      <div class="methods">
        {#each choice.options.filter((o) => o.id !== choice.recommended) as o (o.id)}<button
            type="button"
            class="link"
            onclick={() => void respond(o.id, true)}
          >
            {o.label}
          </button>{/each}
      </div>
    {/if}
  {:else if view.state !== "saved" && view.state !== "saved-sync-failed"}
    <p class="meta" role="alert">
      {view.state === "cancelled" ? "The sign-in was cancelled or ran out of time." : `${service} didn't finish the sign-in.`}
    </p>
    <button type="button" class="link" onclick={() => onstart(way === "steps" ? "steps" : "browser")}>Try again</button>
  {/if}
  {#if flow?.error}<p class="meta error" role="alert">{flow.error}</p>{/if}

  {#if ways.length > 1 || (elsewhere && way === "browser")}
    <div class="others">
      {#each ways.filter((w) => w !== way) as w (w)}<button type="button" class="link" onclick={() => go(w)}>{other(w)}</button>{/each}
      {#if elsewhere && way === "browser"}<span class="where">You're signing in from another device</span>{/if}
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
    align-items: baseline;
    gap: 0.75rem;
    margin: 0.75rem 0 0.25rem;
  }
  .code .mono {
    font-size: 1.75rem;
    font-weight: 600;
    letter-spacing: 0.12em;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.5rem;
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
  .meta {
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
  .methods {
    display: flex;
    gap: 1rem;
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
    height: 2.5rem;
    padding-block: 0;
  }
  .others {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
    justify-content: center;
    width: 100%;
    max-width: 26rem;
    margin-top: 1.25rem;
    padding-top: 0.875rem;
    border-top: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }
  .where {
    flex-basis: 100%;
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
  }
</style>
