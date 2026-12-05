<script lang="ts">
  import ConfirmDialog from "../../lib/ui/ConfirmDialog.svelte";
  import { onServerPort } from "../../lib/own-links";
  import type { RemoteStatus } from "../../../../server/src/contract/remote-protocol";
  /**
   * "Open on this device": a link to another program on the server (a dev server an agent started,
   * `http://127.0.0.1:5173/`) leads nowhere from a phone or another computer. Following one asks
   * whether to open that port to the person's devices; their yes opens it, and the page there.
   */
  let asked = $state<{ port: number; rest: string }>();
  let busy = $state(false);
  let failed = $state("");
  /** Ports this page opened or found open: followed again, they open at once. */
  const open = new Map<number, string>();

  $effect(() => {
    onServerPort((port, rest) => {
      const address = open.get(port);
      if (address) return void window.open(address + rest, "_blank", "noopener");
      failed = "";
      asked = { port, rest };
    });
    return () => onServerPort(undefined);
  });

  async function yes() {
    if (!asked) return;
    const { port, rest } = asked;
    // Opened now, while the tap still counts as one: browsers block a window opened later.
    const tab = window.open("about:blank", "_blank");
    busy = true;
    try {
      const response = await fetch("/api/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "forward", port }),
      });
      const body = (await response.json().catch(() => ({}))) as Partial<RemoteStatus> & { detail?: string };
      const address = body.forwards?.find((each) => each.port === port)?.address;
      if (!response.ok || !address) throw new Error(body.detail || "PiSpark couldn’t open it.");
      open.set(port, address);
      if (tab) tab.location.href = address + rest;
      else window.open(address + rest, "_blank", "noopener");
      asked = undefined;
    } catch (error) {
      tab?.close();
      failed = (error as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

{#if asked}
  <ConfirmDialog
    title={`Open port ${asked.port} on this device?`}
    text={failed ||
      `Something on the server listens on port ${asked.port}. Opening it lets your own devices reach it in their browser, until it stops, you close it in Settings → Remote access, or it goes unused for two hours.`}
    action={failed ? "Try again" : "Open"}
    {busy}
    tone="primary"
    onconfirm={() => void yes()}
    oncancel={() => (asked = undefined)}
  />
{/if}
