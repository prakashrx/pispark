import type { RemoteAction, RemoteStatus } from "../../../../server/src/contract/remote-protocol";
import type { Transport } from "../workspace/transport";

/**
 * Remote access as the server reports it (`/api/remote`): Tailscale, the owner's own addresses,
 * pairing and the paired devices. The computer running PiSpark and every paired device manage it.
 */
export class RemoteClient {
  status = $state<RemoteStatus>();
  constructor(private readonly transport: Transport) {}

  async refresh(): Promise<void> {
    this.status = await this.transport.json<RemoteStatus>("/api/remote");
  }

  async act(action: RemoteAction): Promise<void> {
    this.status = await this.transport.json<RemoteStatus>("/api/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action),
    });
  }
}
