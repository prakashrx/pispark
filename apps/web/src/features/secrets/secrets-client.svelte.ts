import type { SecretInfo, SecretWrite, SecretsList } from "../../../../server/src/contract/secrets";
import { RequestFailed, requestJson } from "../workspace/transport";

/** The secrets there are, by name: never a value. Writing sends a value once; it never comes back. */
export class SecretsClient {
  list = $state<SecretInfo[]>([]);
  loaded = $state(false);
  error = $state("");

  has(name: string): boolean {
    return this.list.some((s) => s.name === name);
  }
  get(name: string): SecretInfo | undefined {
    return this.list.find((s) => s.name === name);
  }

  async refresh() {
    try {
      this.list = (await requestJson<SecretsList>("/api/secrets")).secrets;
      this.error = "";
    } catch {
      this.error = "Your secrets could not be read. Try again in a moment.";
    } finally {
      this.loaded = true;
    }
  }
  private async send(method: "PUT" | "DELETE", name: string, value?: SecretWrite) {
    try {
      await requestJson(`/api/secrets/${encodeURIComponent(name)}`, {
        method,
        ...(value ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) } : {}),
      });
    } catch (error) {
      throw new Error(
        error instanceof RequestFailed && error.code === "limit"
          ? "There are too many secrets. Delete one first."
          : error instanceof RequestFailed && error.code === "invalid-input"
            ? "That secret could not be saved: check its name and fields."
            : "That could not be saved. Try again in a moment.",
      );
    } finally {
      await this.refresh();
    }
  }
  save(name: string, value: SecretWrite) {
    return this.send("PUT", name, value);
  }
  remove(name: string) {
    return this.send("DELETE", name);
  }
}
