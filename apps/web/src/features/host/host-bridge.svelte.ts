/**
 * The page's side of the host contract (`contract/host-bridge.ts`): when a native shell hosts this
 * page (the phone app) it gives it one object, `pisparkHost`, on this server's own origin only. The
 * page says hello, then tells the host this server's name, Now and the screen on view, again when
 * they change and at most once a second; the host may ask it to open an address, and offers its own
 * list of servers when the person presses the server's name. In a browser there is no host and
 * nothing here runs.
 */
import { attentionOf } from "../../../../server/src/contract/attention";
import { fromHost, HOST_CONTRACT, nowSummary, type HostCapability, type ToHost } from "../../../../server/src/contract/host-bridge";
import { go, href, parseRoute } from "../../routes";
import { router } from "../../shell/router.svelte";
import { sourcesOf } from "../started/work";
import type { SessionClient } from "../workspace/session-client.svelte";

/** What the host puts on the page: Android's `addWebMessageListener` object, or one like it. */
interface HostPort {
  postMessage(message: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

class HostBridge {
  /** Who hosts this page and what it offers, once it answered; undefined in a browser. */
  host = $state<{ name: string; version: string; can: HostCapability[] }>();
  private port?: HostPort;

  can(capability: HostCapability): boolean {
    return !!this.host?.can.includes(capability);
  }
  /** The person pressed the server's name: the host shows its servers. */
  places() {
    if (this.can("places")) this.send({ v: 1, type: "places" });
  }
  send(message: ToHost) {
    this.port?.postMessage(JSON.stringify(message));
  }

  /** Starts talking to the host, when there is one; returns how to stop. */
  follow(client: SessionClient, version: () => string | undefined): () => void {
    const port = (window as { pisparkHost?: HostPort }).pisparkHost;
    if (!port || typeof port.postMessage !== "function") return () => {};
    this.port = port;
    port.onmessage = (event) => {
      const message = fromHost(event.data);
      if (message?.type === "host") this.host = { name: message.name, version: message.version, can: message.can };
      // Only an address the page itself would make; anything else is ignored.
      else if (message?.type === "open" && href(parseRoute(message.route)) === message.route) go(parseRoute(message.route));
    };
    this.send({ v: HOST_CONTRACT, type: "hello", app: "pispark", version: version() ?? "" });

    // Each kind of message goes when it changes, at most once a second, and only once the host answered.
    const sent = new Map<string, string>();
    const queued = new Map<string, ToHost>();
    const waits = new Map<string, ReturnType<typeof setTimeout>>();
    const flush = (type: string) => {
      const message = queued.get(type);
      queued.delete(type);
      if (!message) return;
      const text = JSON.stringify(message);
      if (sent.get(type) === text) return;
      sent.set(type, text);
      this.send(message);
      waits.set(
        type,
        setTimeout(() => {
          waits.delete(type);
          flush(type);
        }, 1000),
      );
    };
    const later = (message: ToHost) => {
      queued.set(message.type, message);
      if (!waits.has(message.type)) flush(message.type);
    };
    const stop = $effect.root(() => {
      $effect(() => {
        if (!this.host) return;
        const status = client.host.status;
        if (status)
          later({
            v: 1,
            type: "identity",
            name: status.name,
            version: status.version,
            ...(client.host.available ? { update: client.host.available } : {}),
          });
      });
      $effect(() => {
        if (!this.host) return;
        later({ v: 1, type: "now", ...nowSummary(attentionOf(sourcesOf(client), Date.now())) });
      });
      $effect(() => {
        if (!this.host) return;
        const route = href(router.route);
        // The tab's title says what is on view ("PiSpark — Release notes"); it is set as the screen shows.
        const timer = setTimeout(() => later({ v: 1, type: "where", route, title: document.title.replace(/^PiSpark — /, "") }), 50);
        return () => clearTimeout(timer);
      });
    });
    return () => {
      stop();
      for (const wait of waits.values()) clearTimeout(wait);
      port.onmessage = null;
      this.port = undefined;
      this.host = undefined;
    };
  }
}

export const hostBridge = new HostBridge();
