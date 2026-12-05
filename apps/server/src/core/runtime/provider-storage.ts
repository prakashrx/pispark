import { randomUUID } from "node:crypto";
import { readFile, open, rename, unlink, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { ModelChoice } from "../../contract/provider-protocol.js";
import { THINKING_LEVELS, type ThinkingLevel } from "../../contract/agent-protocol.js";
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
/**
 * One of the person's models, in Pi's `enabledModels` form: `provider/id`, or `provider/id:level`
 * when it starts at a thinking level of its own.
 */
export interface YourModel extends ModelChoice {
  thinking?: ThinkingLevel;
}
const LEVEL = new Set<string>(THINKING_LEVELS);
export const modelPattern = (m: YourModel) => `${m.provider}/${m.id}${m.thinking ? `:${m.thinking}` : ""}`;
export function parseModelPattern(pattern: unknown): YourModel | undefined {
  if (typeof pattern !== "string" || pattern.length > 400) return undefined;
  const slash = pattern.indexOf("/");
  if (slash <= 0) return undefined;
  let rest = pattern.slice(slash + 1);
  const colon = rest.lastIndexOf(":");
  let thinking: ThinkingLevel | undefined;
  if (colon > 0 && LEVEL.has(rest.slice(colon + 1))) {
    thinking = rest.slice(colon + 1) as ThinkingLevel;
    rest = rest.slice(0, colon);
  }
  const choice = { provider: pattern.slice(0, slash), id: rest };
  return validChoice(choice) ? { ...choice, ...(thinking ? { thinking } : {}) } : undefined;
}
const same = (a: ModelChoice, b: ModelChoice) => a.provider === b.provider && a.id === b.id;

/**
 * The default model and the person's own short list of models (`providers/settings.json`). There is
 * a default whenever the list has a model: it is always one of them. An older file without a list
 * starts with the default alone.
 */
export class ModelDefaults {
  value: ModelChoice | null = null;
  models: YourModel[] = [];
  constructor(private readonly root: string) {}
  async load() {
    try {
      const text = await readFile(join(this.root, "settings.json"), "utf8");
      if (text.length > 64 * 1024) throw new Error();
      const data = JSON.parse(text);
      if (data.version !== 1 || (data.defaultModel !== null && !validChoice(data.defaultModel))) throw new Error();
      if (data.enabledModels !== undefined && !Array.isArray(data.enabledModels)) throw new Error();
      this.value = data.defaultModel;
      this.models = data.enabledModels
        ? (data.enabledModels as unknown[]).map(parseModelPattern).filter((m): m is YourModel => !!m)
        : this.value
          ? [{ ...this.value }]
          : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new ProviderError("provider-storage");
    }
  }
  /** Pi's `enabledModels`: the patterns for the person's models. */
  get patterns(): string[] {
    return this.models.map(modelPattern);
  }
  /** Sets the default; it joins the list if it isn't there. */
  async save(value: ModelChoice | null) {
    const models = value && !this.models.some((m) => same(m, value)) ? [...this.models, { ...value }] : this.models;
    await this.write(value, value ? models : []);
  }
  /**
   * Sets the list. The default stays when it is still there; otherwise the first model becomes it
   * (the person's choice: no list without a default).
   */
  async saveModels(models: YourModel[]) {
    const unique = models.filter((m, i) => models.findIndex((o) => same(o, m)) === i).slice(0, 64);
    const kept =
      this.value && unique.some((m) => same(m, this.value!))
        ? this.value
        : unique[0]
          ? { provider: unique[0].provider, id: unique[0].id }
          : null;
    await this.write(kept, unique);
  }
  private async write(value: ModelChoice | null, models: YourModel[]) {
    const temporary = join(this.root, `settings-${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, "wx", 0o600);
      try {
        await file.writeFile(JSON.stringify({ version: 1, defaultModel: value, enabledModels: models.map(modelPattern) }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, join(this.root, "settings.json"));
      this.value = value ? { provider: value.provider, id: value.id } : null;
      this.models = models.map((m) => ({ ...m }));
    } catch {
      throw new ProviderError("provider-storage");
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
}
