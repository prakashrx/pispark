<script lang="ts">
  import Button from "../../lib/ui/Button.svelte";
  import Input from "../../lib/ui/Input.svelte";
  import SparkMark from "../../lib/ui/SparkMark.svelte";
  import { PAIRING_CODE, deviceName } from "../../../../server/src/contract/remote-protocol";
  /**
   * What a device at the remote address sees until it pairs: the code (filled in when it came from
   * the QR code) and a name for the device. Pairing sets the device's cookie and opens PiSpark.
   */
  // The QR code's link carries the code and the server's name after `#` (`#code=123456&name=Hydrogen`);
  // a link from before carries the code alone (`#123456`).
  const fragment = new URLSearchParams(location.hash.slice(1));
  const scanned =
    /^#(\d{6})$/.exec(location.hash)?.[1] ?? (PAIRING_CODE.test(fragment.get("code") ?? "") ? fragment.get("code")! : undefined);
  const server = deviceName(fragment.get("name") ?? "");
  let code = $state(scanned ?? "");
  let codeShown = $state(!scanned);
  let name = $state(guessName());
  let error = $state("");
  let pairing = $state(false);
  /** The code was refused: say where a new one comes from. */
  let expired = $state(false);
  // The code stays out of the address bar and history once read.
  if (scanned) history.replaceState(null, "", location.pathname);

  function guessName() {
    const agent = navigator.userAgent;
    if (/iPhone/.test(agent)) return "iPhone";
    if (/iPad/.test(agent)) return "iPad";
    if (/Android/.test(agent)) return /Mobile/.test(agent) ? "Android phone" : "Android tablet";
    return /Mac/.test(agent) ? "Mac" : /Windows/.test(agent) ? "Windows computer" : "Computer";
  }
  const digits = $derived(code.replace(/\s/g, ""));
  async function pair(event: SubmitEvent) {
    event.preventDefault();
    error = "";
    const clean = deviceName(name);
    if (!PAIRING_CODE.test(digits)) return void (error = "Enter the 6-digit code.");
    if (!clean) return void (error = "Give this device a name, up to 60 characters.");
    pairing = true;
    try {
      const response = await fetch("/api/remote/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: digits, name: clean }),
      });
      if (response.ok) {
        location.replace("/");
        return;
      }
      const { error: reason } = (await response.json().catch(() => ({}))) as { error?: string };
      codeShown = true;
      error =
        reason === "limit"
          ? "PiSpark has as many paired devices as it allows. Remove one from a paired device first."
          : reason === "forbidden"
            ? "Remote access is off for this address."
            : "That code didn’t work. Codes last 5 minutes and work once.";
      expired = reason !== "limit" && reason !== "forbidden";
    } catch {
      error = "Couldn’t reach PiSpark. Check this device is online (and on your Tailscale, if that is how you reach it).";
    } finally {
      pairing = false;
    }
  }
</script>

<svelte:head><title>PiSpark — Pair this device</title></svelte:head>
<main class="pair-page" aria-labelledby="pair-heading">
  <form class="card" onsubmit={pair} novalidate>
    <SparkMark size={48} />
    <div>
      <h1 id="pair-heading">
        Pair this device{#if server}<span class="server"> with {server}</span>{/if}
      </h1>
      <p class="text-sm text-muted-foreground mt-1">
        {#if codeShown}Type the 6-digit code, or scan its QR code with this device’s camera.{:else}The code came with the QR code. Give this
          device a name so you can recognise it in PiSpark.{/if}
      </p>
    </div>
    {#if codeShown}
      <label class="field">
        <span>Code</span>
        <Input
          bind:value={code}
          monospace
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength={7}
          placeholder="6 digits"
          class="code"
          aria-describedby={error ? "pair-error" : undefined}
        />
      </label>
    {/if}
    <label class="field">
      <span>Device name</span>
      <Input bind:value={name} maxlength={60} autocomplete="off" />
    </label>
    {#if error}<p id="pair-error" role="alert" class="text-sm text-[var(--danger-foreground)]">{error}</p>{/if}
    {#if codeShown}
      <div class="where text-sm" class:attention={expired}>
        <p class="font-medium">{expired ? "Get a new code" : "Where codes come from"}</p>
        <ul>
          <li>On a device that’s already paired: Settings → Remote access → <strong>Pair a device</strong></li>
          <li>On the computer running PiSpark, in its terminal: <code>pispark pair</code></li>
        </ul>
      </div>
    {/if}
    <Button type="submit" variant="primary" class="big" loading={pairing}>Pair</Button>
    <p class="text-[0.8125rem] text-muted-foreground">Pairing lets this device use and manage PiSpark until you remove it.</p>
  </form>
</main>

<style>
  .where {
    color: var(--muted-foreground);
  }
  .where.attention {
    color: var(--foreground);
  }
  .where ul {
    margin: 0.25rem 0 0;
    padding-left: 1.1rem;
    list-style: disc;
    line-height: 1.6;
  }
  .where code {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: var(--text-xs);
  }
  .pair-page {
    min-height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: max(2rem, env(safe-area-inset-top)) 1.5rem max(2rem, env(safe-area-inset-bottom));
    background: var(--background);
    color: var(--foreground);
  }
  .card {
    width: 100%;
    max-width: 22rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  h1 {
    font-size: 1.375rem;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    font-size: 0.875rem;
  }
  .field :global(.code) {
    letter-spacing: 0.2em;
    font-size: 1.125rem;
  }
  .card :global(.big) {
    min-height: 2.75rem;
    width: 100%;
    justify-content: center;
  }
</style>
