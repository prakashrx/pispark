import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { Line } from "../contract/extension.js";
import type { SessionRuntime } from "../core/runtime/session-runtime.js";

const PATH = /^\/api\/sessions\/([\w-]+)\/line$/;
/** A line whose other end stopped reading is closed, not kept in memory. */
const MAX_WAITING = 8 * 1024 * 1024;

/** An extension component's open lines (`host.line`), each a WebSocket of its own. */
export class Lines {
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  constructor(private readonly runtime: Pick<SessionRuntime, "line">) {}

  open(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(request.url!, "http://localhost");
    const id = PATH.exec(url.pathname)?.[1];
    const [point, key, name] = ["point", "key", "name"].map((each) => url.searchParams.get(each) ?? "") as [string, string, string];
    if (!id) return void socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
    this.sockets.handleUpgrade(request, socket, head, (web) => {
      const line: Line = {
        send: (message) => {
          if (web.bufferedAmount > MAX_WAITING) return web.terminate();
          web.send(message instanceof Uint8Array ? message : JSON.stringify(message));
        },
        get waiting() {
          return web.bufferedAmount;
        },
        close: () => web.close(),
      };
      web.on("error", () => web.terminate());
      try {
        const ends = this.runtime.line(id, point, key, name, line);
        web.on("close", ends.closed);
        web.on("message", (data, binary) => {
          if (binary) return web.close(1003);
          try {
            ends.heard(JSON.parse(String(data)));
          } catch {
            web.close(1011);
          }
        });
      } catch {
        web.close(1008);
      }
    });
  }

  close(): void {
    for (const web of this.sockets.clients) web.terminate();
  }
}
