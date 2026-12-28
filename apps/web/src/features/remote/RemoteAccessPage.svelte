<script lang="ts">
  import { tick } from "svelte";
  import Card from "../../lib/ui/Card.svelte";
  import CardRow from "../../lib/ui/CardRow.svelte";
  import Toggle from "../../lib/ui/Toggle.svelte";
  import Button from "../../lib/ui/Button.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import Input from "../../lib/ui/Input.svelte";
  import InlineEdit from "../../lib/ui/InlineEdit.svelte";
  import Modal from "../../lib/ui/Modal.svelte";
  import ConfirmDialog from "../../lib/ui/ConfirmDialog.svelte";
  import Qr from "./Qr.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import { copyText } from "../../lib/clipboard";
  import { onTheComputer, theComputer } from "../../lib/where";
  import { ownAddress, proxyLines, type RemoteAction, type RemoteDevice } from "../../../../server/src/contract/remote-protocol";
  import { useNow } from "../../lib/clock.svelte";
  /**
   * Settings → Remote access (set 6): serve this PiSpark to your own devices, through Tailscale or your
   * own address behind nginx or Caddy, and pair them. Every paired device is yours: it manages this as
   * the computer does. Pairing opens inside the Devices card (QR, code, countdown, Cancel), not a dialog.
   */
  const sessions = useSessions();
  const remote = sessions.remote;
  /** The session that opened a port, by its title. */
  const opener = (id: string | undefined) => (id ? sessions.sessions.find((s) => s.id === id)?.title : undefined);
  const status = $derived(remote.status);
  const tailscale = $derived(status?.tailscale);
  const computer = theComputer();
  const local = onTheComputer();
  let error = $state("");
  let acting = $state<RemoteAction["action"]>();
  let copied = $state("");
  let adding = $state("");
  let addError = $state("");
  let renaming = $state<string>();
  /** This PiSpark's own name is being edited. */
  let naming = $state(false);
  const serverName = $derived(sessions.host.status?.name ?? "");
  /** Names this PiSpark; an empty name goes back to the computer's. */
  async function nameServer(name: string) {
    await sessions.saveSettings({ name });
    await sessions.host.refresh().catch(() => {});
  }
  /** The proxy lines are open for this address. */
  let showing = $state<string>();
  /** A change that would cut a device off, waiting to be confirmed; `then` is where focus goes after. */
  let asked = $state<{ action: RemoteAction; title: string; text: string; label: string; then?: string }>();
  const time = useNow();

  $effect(() => {
    void load();
  });
  // While a code is showing, look every two seconds for the device that uses it.
  $effect(() => {
    if (!status?.pairing) return;
    const timer = setInterval(() => void remote.refresh().catch(() => {}), 2000);
    return () => clearInterval(timer);
  });
  const left = $derived(status?.pairing ? Math.max(0, Date.parse(status.pairing.expiresAt) - time.now) : 0);
  $effect(() => {
    if (status?.pairing && left === 0) void remote.refresh().catch(() => {});
  });
  /** Devices can pair while some address accepts them: Tailscale on, or an own address. */
  const open = $derived(!!status && (status.on || status.own.length > 0));
  const pairingAt = $derived(status?.pairing ? new URL(status.pairing.url).host : "");

  async function load() {
    error = "";
    try {
      await remote.refresh();
    } catch {
      error = "PiSpark couldn’t read remote access. Try again.";
    }
  }
  async function act(action: RemoteAction) {
    error = "";
    acting = action.action;
    try {
      await remote.act(action);
    } catch {
      error =
        action.action === "on" ? "Turning on didn’t finish. Check Tailscale is running, then try again." : "That didn’t work. Try again.";
    } finally {
      acting = undefined;
    }
  }
  /** Acts, then puts focus where the person goes next, since the control they used goes away. */
  async function actAndFocus(action: RemoteAction, target: string) {
    await act(action);
    await tick();
    document.getElementById(target)?.focus();
  }
  /** This device reaches PiSpark at this address: changing it cuts the device off. */
  const here = (address: string | undefined) => !!address && new URL(address).host === location.host;
  async function turnTailscale(on: boolean) {
    if (!on && here(status?.address))
      asked = {
        action: { action: "off" },
        title: "Turn off Tailscale access?",
        text: `This device reaches PiSpark through Tailscale, so it’s disconnected too. To turn it back on, run pispark remote on on ${computer}.`,
        label: "Turn off",
      };
    else await act({ action: on ? "on" : "off" });
  }
  function drop(address: string) {
    if (here(address))
      asked = {
        action: { action: "drop", address },
        title: "Remove this address?",
        text: "This device reaches PiSpark at this address, so it’s disconnected too.",
        label: "Remove address",
      };
    else void act({ action: "drop", address });
  }
  function removeDevice(device: RemoteDevice) {
    asked = {
      action: { action: "remove", device: device.id },
      title: `Remove ${device.name}?`,
      text:
        device.id === status?.self
          ? "This device is signed out at once. To use PiSpark here again, pair it again."
          : "It's signed out at once, and can't open PiSpark until it's paired again.",
      label: "Remove device",
      then: "devices-card",
    };
  }
  async function add(event: SubmitEvent) {
    event.preventDefault();
    addError = "";
    const address = ownAddress(adding.includes("://") ? adding : `https://${adding}`);
    if (!address) return void (addError = "An https:// address with a host name, such as https://pi.example.com.");
    await act({ action: "add", address });
    if (!error) adding = "";
  }
  async function rename(device: RemoteDevice, name: string) {
    await remote.act({ action: "rename", device: device.id, name });
  }
  async function copy(text: string, what = "Copied") {
    copied = (await copyText(text)) ? what : "";
    setTimeout(() => (copied = ""), 3000);
  }
  function when(at: string) {
    const date = new Date(at);
    const today = new Date(time.now).toDateString() === date.toDateString();
    return today ? `today at ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : date.toLocaleDateString();
  }
  function ago(at: string) {
    const minutes = Math.max(0, Math.round((time.now - Date.parse(at)) / 60_000));
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
    const hours = Math.round(minutes / 60);
    return hours < 24 ? `${hours} hour${hours === 1 ? "" : "s"} ago` : new Date(at).toLocaleDateString();
  }
  const used = (device: RemoteDevice) =>
    `Paired ${when(device.pairedAt)}${device.lastUsed ? ` · last used ${ago(device.lastUsed)}` : " · not used yet"}`;
  const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;
  const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;
</script>

{#snippet setup(title: string, text: string, steps?: boolean)}
  <CardRow>
    <div class="notice" role="status">
      <p class="flex items-center gap-2"><Icon name="alert" class="w-4 h-4 shrink-0" /><strong>{title}</strong></p>
      {#if steps}<ol class="steps">
          <li>
            Install Tailscale on {computer} and on your phone:
            <a class="link" href="https://tailscale.com/download" target="_blank" rel="noreferrer"> tailscale.com/download </a>
          </li>
          <li>Sign both in to the same account.</li>
        </ol>{:else}<p class="mt-1">{text}</p>{/if}
      <div class="mt-3"><Button size="compact" onclick={() => void load()}>Check again</Button></div>
    </div>
  </CardRow>
{/snippet}

<span class="sr-only" role="status">{copied}</span>

<Card title="Name">
  <div class="device">
    {#if naming}
      <InlineEdit
        value={sessions.settings?.name ?? serverName}
        label="Name for this PiSpark"
        maxlength={60}
        onsave={nameServer}
        ondone={() => (naming = false)}
        class="flex-1"
      />
    {:else}
      <div class="min-w-0 flex-1">
        <p class="font-medium truncate" data-purpose="server-name">{serverName}</p>
        <p class="text-xs text-muted-foreground">
          Tells your servers apart when you pair a device and in the PiSpark app.{sessions.settings?.name
            ? ""
            : " This computer’s name until you give it one."}
        </p>
      </div>
      <button type="button" class="text-action" aria-label="Rename this PiSpark" onclick={() => (naming = true)}>Rename</button>
    {/if}
  </div>
</Card>

{#if status}
  <Card title="Devices" count={String(status.devices.length + 1)}>
    {#if open && status.pairing}
      <div class="pair" id="pairing" tabindex="-1" role="group" aria-labelledby="pair-title">
        <Qr text={status.pairing.url} label="Pairing link as a QR code" />
        <div class="grow-line">
          <p id="pair-title" class="text-sm font-medium">Scan with the device’s camera</p>
          <p class="text-xs text-muted-foreground mt-0.5">
            Or open <span class="mono">{pairingAt}</span> on the device and type the code.
          </p>
          <p class="code mt-2" aria-label={`Code ${status.pairing.code.split("").join(" ")}`}>{spaced(status.pairing.code)}</p>
          <p class="text-xs text-muted-foreground mt-1">Waiting for the device · works once · expires in {clock(left)}</p>
          <div class="mt-2">
            <Button size="compact" disabled={!!acting} onclick={() => void actAndFocus({ action: "cancel-pairing" }, "pair-device")}>
              Cancel
            </Button>
          </div>
        </div>
      </div>
    {/if}
    <div class="device" id="devices-card" tabindex="-1">
      <Icon name="laptop" class="w-4 h-4 text-muted-foreground shrink-0" />
      <div class="min-w-0 flex-1">
        <p class="font-medium">{local ? "This computer" : "The server itself"}</p>
        <p class="text-xs text-muted-foreground">Always allowed{local ? " · you’re here" : ""}</p>
      </div>
    </div>
    {#each status.devices as device (device.id)}
      <div class="device">
        <Icon name="phone" class="w-4 h-4 text-muted-foreground shrink-0" />
        {#if renaming === device.id}
          <InlineEdit
            value={device.name}
            label={`Name for ${device.name}`}
            maxlength={60}
            onsave={(name) => rename(device, name)}
            ondone={() => (renaming = undefined)}
            class="flex-1"
          />
        {:else}
          <div class="min-w-0 flex-1">
            <p class="font-medium truncate">{device.name}</p>
            <p class="text-xs text-muted-foreground truncate">
              {device.id === status.self ? "This device · " : ""}{used(device)}
            </p>
          </div>
          <button type="button" class="text-action" aria-label={`Rename ${device.name}`} onclick={() => (renaming = device.id)}>
            Rename
          </button>
          <button
            type="button"
            class="text-action"
            aria-label={`Remove ${device.name}`}
            disabled={!!acting}
            onclick={() => removeDevice(device)}
          >
            Remove
          </button>
        {/if}
      </div>
    {/each}
    {#if open && !status.pairing}
      <CardRow>
        <Button
          id="pair-device"
          size="compact"
          variant="ghost"
          loading={acting === "pair"}
          disabled={!!acting}
          onclick={() => void actAndFocus({ action: "pair" }, "pairing")}
        >
          Pair a device
        </Button>
      </CardRow>
    {:else if !open}
      <CardRow>
        <span class="text-muted-foreground">To pair a phone or laptop, turn on Tailscale or add an address of your own below.</span>
      </CardRow>
    {/if}
  </Card>
{/if}

<Card title="Tailscale">
  {#snippet action()}
    {#if status && tailscale?.state === "ready" && status.address}<Toggle
        label="Remote access through Tailscale"
        checked={status.on}
        disabled={!!acting}
        onchange={(event) => turnTailscale((event.currentTarget as HTMLInputElement).checked)}
      />{/if}
  {/snippet}
  {#if !status || !tailscale}
    <CardRow>
      {#if error}<p class="flex items-center gap-2 text-sm" role="alert">
          <Icon name="alert" class="w-4 h-4 shrink-0" /><span class="flex-1">{error}</span>
          <Button size="compact" variant="ghost" onclick={() => void load()}>Try again</Button>
        </p>{:else}<p class="text-sm text-muted-foreground" role="status">Checking Tailscale…</p>{/if}
    </CardRow>
  {:else if tailscale.state === "missing"}
    {@render setup(`Tailscale isn’t installed on ${computer}`, "", true)}
  {:else if tailscale.state === "stopped"}
    {@render setup("Tailscale isn’t running or signed in", `Open Tailscale on ${computer} and sign in, then check again.`)}
  {:else if !status.address}
    {@render setup(`Tailscale has no name for ${computer}`, "Switch on MagicDNS in your Tailscale admin (DNS page), then check again.")}
  {:else}
    <CardRow label="Address">
      <span class="mono flex-1">{status.address}</span>
      <button type="button" class="icon" aria-label="Copy address" title="Copy" onclick={() => void copy(status.address!)}>
        <Icon name="copy" class="w-4 h-4" />
      </button>
    </CardRow>
    <CardRow label="Signed in">
      <span class="text-muted-foreground">
        {tailscale.account || "Yes"} · {local ? "this computer" : "the server"} is “{tailscale.machine}”
      </span>
    </CardRow>
    {#if status.enableUrl && !status.on}
      <CardRow>
        <div class="notice" role="alert">
          <p class="flex items-center gap-2">
            <Icon name="alert" class="w-4 h-4 shrink-0" /><strong>Your tailnet doesn’t allow Serve yet</strong>
          </p>
          <p class="mt-1">
            Tailscale needs Serve (and HTTPS certificates) switched on once for your tailnet. It opens in your Tailscale admin; come back
            here when it’s done.
          </p>
          <div class="flex flex-wrap gap-2 mt-3">
            <a class="ui-button" data-variant="primary" data-size="compact" href={status.enableUrl} target="_blank" rel="noreferrer">
              Open Tailscale admin
            </a>
            <Button size="compact" variant="ghost" loading={acting === "on"} disabled={!!acting} onclick={() => void act({ action: "on" })}>
              Try again
            </Button>
          </div>
        </div>
      </CardRow>
    {:else if !status.on}
      <CardRow><p class="text-muted-foreground">Off.</p></CardRow>
    {/if}
    {#if status.error}<CardRow><p role="alert" class="text-[var(--danger-foreground)]">{status.error}</p></CardRow>{/if}
  {/if}
</Card>

{#if status && tailscale?.state === "ready" && status.address}
  <Card title="Open ports" count={status.forwards.length ? String(status.forwards.length) : undefined}>
    {#snippet action()}<Toggle
        label="Open ports when you say yes"
        checked={status.forwarding}
        disabled={!!acting}
        onchange={(event) => act({ action: "forwarding", on: (event.currentTarget as HTMLInputElement).checked })}
      />{/snippet}
    {#each status.forwards as open (open.port)}
      <div class="line">
        <div class="min-w-0 flex-1">
          <a class="mono link" href={open.address} target="_blank" rel="noreferrer">{open.address.replace(/^https:\/\//, "")}</a>
          <p class="text-xs text-muted-foreground truncate">
            Port {open.port}{opener(open.session) ? ` · for “${opener(open.session)}”` : ""} · since {when(open.since)}
          </p>
        </div>
        <button
          type="button"
          class="text-action"
          aria-label={`Close port ${open.port}`}
          disabled={!!acting}
          onclick={() => void act({ action: "unforward", port: open.port })}
        >
          Close
        </button>
      </div>
    {:else}
      <CardRow>
        <p class="text-sm text-muted-foreground">
          {status.forwarding
            ? "None open. When an agent runs something to try in your own browser, it asks you here first."
            : "Off: agents can’t open ports to your devices."}
        </p>
      </CardRow>
    {/each}
  </Card>
{/if}

{#if status}
  <Card title="Your own address">
    {#each status.own as address (address)}
      {@const checked = status.checked?.address === address ? status.checked : undefined}
      <div class="line">
        <div class="min-w-0 flex-1">
          <p class="mono">{address}</p>
          {#if checked?.ok}<p class="text-xs text-muted-foreground mt-0.5 flex items-center gap-1">
              <Icon name="check" class="w-3.5 h-3.5" />Reaches PiSpark
            </p>{:else if checked}<p class="text-xs mt-0.5 text-[var(--danger-foreground)]" role="alert">{checked.problem}</p>{/if}
        </div>
        <button type="button" class="text-action" aria-label={`Proxy settings for ${address}`} onclick={() => (showing = address)}>
          Proxy
        </button>
        <button
          type="button"
          class="text-action"
          aria-label={`Check ${address}`}
          disabled={!!acting}
          onclick={() => void act({ action: "check", address })}
        >
          {acting === "check" ? "Checking…" : "Check"}
        </button>
        <button type="button" class="text-action" aria-label={`Remove ${address}`} disabled={!!acting} onclick={() => drop(address)}>
          Remove
        </button>
      </div>
    {/each}
    <CardRow>
      <form class="add" onsubmit={add} novalidate>
        <Input
          label={status.own.length ? "Another address" : "Address"}
          placeholder="https://pi.example.com"
          density="compact"
          bind:value={adding}
          autocomplete="off"
          inputmode="url"
          class="flex-1"
        />
        <Button type="submit" size="compact" loading={acting === "add"} disabled={!!acting || !adding.trim()}>Add</Button>
      </form>
      <p class="text-xs text-muted-foreground mt-1.5">
        {addError || "Your own domain, behind nginx or Caddy on " + computer + ". PiSpark accepts it from now on, and checks it."}
      </p>
    </CardRow>
    {#if error && !status.error}<CardRow><p role="alert" class="text-[var(--danger-foreground)]">{error}</p></CardRow>{/if}
  </Card>
{/if}

{#if showing && status}
  {@const lines = proxyLines(showing, status.port)}
  <Modal label="Proxy settings" title="Proxy settings" size="wide" onclose={() => (showing = undefined)}>
    <div class="space-y-3 text-sm">
      <p class="text-muted-foreground">
        Your proxy on {computer} forwards <span class="mono">{showing}</span> to PiSpark. In nginx, inside the address’s server block:
      </p>
      <div class="snippet">
        <pre>{lines.nginx}</pre>
        <button type="button" class="icon" aria-label="Copy nginx settings" title="Copy" onclick={() => void copy(lines.nginx)}>
          <Icon name="copy" class="w-4 h-4" />
        </button>
      </div>
      <p class="text-muted-foreground">Or Caddy, which gets the certificate itself:</p>
      <div class="snippet">
        <pre>{lines.caddy}</pre>
        <button type="button" class="icon" aria-label="Copy Caddy settings" title="Copy" onclick={() => void copy(lines.caddy)}>
          <Icon name="copy" class="w-4 h-4" />
        </button>
      </div>
      <p class="text-muted-foreground">
        Then press Check: PiSpark asks the address, through your proxy, and says what to change if it doesn’t reach.
      </p>
    </div>
  </Modal>
{/if}

{#if asked}
  <ConfirmDialog
    title={asked.title}
    text={asked.text}
    action={asked.label}
    busy={!!acting}
    onconfirm={() => {
      const { action, then } = asked!;
      asked = undefined;
      void (then ? actAndFocus(action, then) : act(action));
    }}
    oncancel={() => (asked = undefined)}
  />
{/if}

<style>
  .notice {
    padding: 0.25rem 0;
    font-size: var(--text-sm);
  }
  .grow-line {
    flex: 1 1 12rem;
    min-width: 0;
  }
  .mono {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }
  .steps {
    margin: 0.25rem 0 0;
    padding-left: 1.25rem;
    list-style: decimal;
    line-height: 1.7;
  }
  .link {
    color: var(--interactive-text);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    flex-shrink: 0;
    border-radius: var(--radius-sm);
    color: var(--muted-foreground);
  }
  .icon:hover {
    background: var(--accent);
    color: var(--foreground);
  }
  .text-action {
    flex-shrink: 0;
    min-height: 2rem;
    padding: 0 0.375rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .text-action:hover:not(:disabled) {
    color: var(--foreground);
    background: var(--accent);
  }
  .text-action:disabled {
    opacity: 0.5;
  }
  .device,
  .line {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0.375rem 0;
    font-size: var(--text-sm);
  }
  .device:focus,
  .pair:focus {
    outline: none;
  }
  .add {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
    width: 100%;
  }
  .snippet {
    position: relative;
    display: flex;
    gap: 0.25rem;
    align-items: flex-start;
    border-radius: var(--radius-sm);
    background: var(--muted);
  }
  .snippet pre {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: 0.625rem 0.75rem;
    overflow-x: auto;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: var(--text-xs);
    line-height: 1.6;
  }
  .pair {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
    align-items: flex-start;
    padding: 1rem;
    border-radius: var(--radius-md);
    background: var(--muted);
  }
  .code {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 1.375rem;
    font-weight: 600;
    letter-spacing: 0.15em;
  }
</style>
