import { randomUUID } from "node:crypto";
import { readFile, open, rename, unlink, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { ModelChoice } from "../../contract/provider-protocol.js";
import { ProviderError } from "./provider-errors.js";

/** Host metadata, not a credential backend. Caller holds the settings-directory ownership lock. */
export async function providerStores(root: string) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const path = join(root, "installation.json");
  let deviceId: string;
  try {
    const value = JSON.parse(await readFile(path, "utf8"));
    if (typeof value.deviceId !== "string" || !/^[a-f0-9-]{36}$/.test(value.deviceId)) throw new ProviderError("provider-storage");
    deviceId = value.deviceId;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new ProviderError("provider-storage");
    deviceId = randomUUID();
    await writeMetadata(path, { deviceId });
  }
  return {
    authPath: join(root, "auth.json"),
    modelsStorePath: join(root, "models-store.json"),
    deviceId,
  };
}
async function writeMetadata(path: string, value: unknown) {
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(value));
    await file.sync();
  } finally {
    await file.close();
  }
}
export function validChoice(value: unknown): value is ModelChoice {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    Object.keys(v).length === 2 &&
    typeof v.provider === "string" &&
    v.provider.length > 0 &&
    v.provider.length <= 128 &&
    typeof v.id === "string" &&
    v.id.length > 0 &&
    v.id.length <= 256
  );
}
/**
 * Which secret each provider's API key comes from: names only, in `providers/secret-keys.json`.
 * The value is read from Secrets when a model runtime is made and given to Pi as a runtime key,
 * kept in memory, never written to Pi's auth.json.
 */
export class SecretKeys {
  value: Record<string, string> = {};
  constructor(private readonly root: string) {}
  private get path() {
    return join(this.root, "secret-keys.json");
  }
  async load() {
    try {
      const data = JSON.parse(await readFile(this.path, "utf8"));
      if (data.version !== 1 || !data.keys || typeof data.keys !== "object") throw new Error();
      this.value = Object.fromEntries(
        Object.entries(data.keys as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(entry[1]),
        ),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new ProviderError("provider-storage");
    }
  }
  async save(next: Record<string, string>) {
    const temporary = join(this.root, `secret-keys-${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, "wx", 0o600);
      try {
        await file.writeFile(JSON.stringify({ version: 1, keys: next }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, this.path);
      this.value = { ...next };
    } catch {
      throw new ProviderError("provider-storage");
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
}
export class ModelDefaults {
  value: ModelChoice | null = null;
  constructor(private readonly root: string) {}
  async load() {
    try {
      const text = await readFile(join(this.root, "settings.json"), "utf8");
      if (text.length > 4096) throw new Error();
      const data = JSON.parse(text);
      if (data.version !== 1 || (data.defaultModel !== null && !validChoice(data.defaultModel))) throw new Error();
      this.value = data.defaultModel;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new ProviderError("provider-storage");
    }
  }
  async save(value: ModelChoice | null) {
    const temporary = join(this.root, `settings-${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, "wx", 0o600);
      try {
        await file.writeFile(JSON.stringify({ version: 1, defaultModel: value }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, join(this.root, "settings.json"));
      this.value = value ? { ...value } : null;
    } catch {
      throw new ProviderError("provider-storage");
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
}
