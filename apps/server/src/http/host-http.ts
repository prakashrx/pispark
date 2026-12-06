import type { IncomingMessage, ServerResponse } from "node:http";
import { body, sendJson } from "./io.js";
import { validHostAction, type HostStatus } from "../contract/host-protocol.js";
import type { HostLink } from "../core/host-link.js";
import { releaseNotes } from "../core/release-notes.js";
import type { RunningWork } from "../contract/host-protocol.js";

/**
 * `GET /api/host`: this PiSpark's version, where it runs and its updates; `POST /api/host`: check,
 * update, cancel or change update choices (passed to the launcher). `GET /api/host/notes`: what is
 * new in the version that runs. Invoked only inside SessionHttp's local Host/Origin/Fetch-Metadata
 * guard.
 */
export class HostHttp {
  constructor(
    private readonly link: HostLink,
    private readonly data: string,
    private readonly running: () => RunningWork,
    private readonly self: () => string = () => "",
    private readonly name: () => string = () => "PiSpark",
  ) {}
  /** Who this PiSpark is, for a host: its name, its version and a newer one ready to install. */
  identity(): { name: string; version: string; update?: string } {
    const launcher = this.link.launcher();
    const update = launcher?.update.phase === "available" ? launcher.update.version : undefined;
    return { name: this.name(), version: launcher?.version ?? "development", ...(update ? { update } : {}) };
  }
  status(request: IncomingMessage): HostStatus {
    const launcher = this.link.launcher();
    const { version, ...rest } = launcher ?? { version: "development" };
    return {
      managed: this.link.managed,
      version,
      name: this.name(),
      // A loopback Host is plain HTTP; the remote address (Tailscale Serve) is HTTPS.
      address: `${/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(request.headers.host ?? "") ? "http" : "https"}://${request.headers.host}`,
      ...(this.self() ? { self: this.self() } : {}),
      data: this.data,
      ...(launcher ? { launcher: rest as HostStatus["launcher"] } : {}),
      running: this.running(),
    };
  }
  /** What changes in the status, without the per-request address: for the workspace stream. */
  changes(): unknown {
    return { launcher: this.link.launcher(), running: this.running(), name: this.name() };
  }
  /** The notes of the version that runs; of the checkout's own version when it was started from its source. */
  notes(response: ServerResponse) {
    const found = releaseNotes(this.link.launcher()?.version);
    return found ? sendJson(response, 200, found, 256 * 1024) : sendJson(response, 404, { error: "not-found" });
  }
  async handle(request: IncomingMessage, response: ServerResponse) {
    if (request.method === "GET") return sendJson(response, 200, this.status(request), 256 * 1024);
    if (request.method !== "POST") return sendJson(response, 405, { error: "invalid-input" });
    const action = validHostAction(await body(request, 4096));
    if (!action) return sendJson(response, 400, { error: "invalid-input" });
    if (!this.link.managed) return sendJson(response, 409, { error: "not-managed" });
    this.link.act(action);
    sendJson(response, 202, {});
  }
}
