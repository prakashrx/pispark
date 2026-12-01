import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KEY_NAME, MAX_KEYS, MAX_KEY_BYTES, type KeysAnswer } from "../../contract/keys.js";
import { validAgentId } from "../agents/format.js";

/**
 * Each agent's keys (`contract/keys.ts`): one small file per agent in `<home>/keys/`, readable by
 * the person only. Read from disk every time, so two sessions of an agent, or an app and its
 * draft, always see what the other last wrote.
 */
export class KeyStore {
  constructor(private readonly dir: string) {}

  private file(owner: string): string {
    if (!validAgentId(owner)) throw new Error("invalid-input");
    return join(this.dir, `${owner}.json`);
  }
  private read(owner: string): Record<string, string> {
    let source: string;
    try {
      source = readFileSync(this.file(owner), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
    const parsed = JSON.parse(source) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("unreadable");
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] => KEY_NAME.test(entry[0]) && typeof entry[1] === "string",
      ),
    );
  }
  private write(owner: string, values: Record<string, string>): void {
    const file = this.file(owner);
    if (!Object.keys(values).length) return rmSync(file, { force: true });
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(values, null, 2) + "\n", { mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, file);
  }

  /** Answers one request about `owner`'s keys. Never throws: what went wrong is said in words, without any value. */
  answer(owner: string, request: unknown): KeysAnswer {
    const r = request as { action?: unknown; name?: unknown; value?: unknown } | undefined;
    if (!r || typeof r !== "object") return { ok: false, text: "That request is not well formed." };
    if (r.action !== "names" && (typeof r.name !== "string" || !KEY_NAME.test(r.name)))
      return { ok: false, text: "A key's name is letters, digits, '.', '_' and '-', at most 64." };
    const name = r.name as string;
    try {
      const values = this.read(owner);
      switch (r.action) {
        case "names":
          return { ok: true, names: Object.keys(values).sort() };
        case "get":
          return { ok: true, ...(Object.hasOwn(values, name) ? { value: values[name] } : {}) };
        case "delete":
          if (Object.hasOwn(values, name)) {
            delete values[name];
            this.write(owner, values);
          }
          return { ok: true };
        case "set":
          if (typeof r.value !== "string" || Buffer.byteLength(r.value) > MAX_KEY_BYTES)
            return { ok: false, text: "A key's value is text, at most 64 KiB." };
          if (!Object.hasOwn(values, name) && Object.keys(values).length >= MAX_KEYS)
            return { ok: false, text: `An agent keeps at most ${MAX_KEYS} keys. Delete one first.` };
          values[name] = r.value;
          this.write(owner, values);
          return { ok: true };
        default:
          return { ok: false, text: "That request is not well formed." };
      }
    } catch {
      return { ok: false, text: "The keys could not be read or written." };
    }
  }

  /** The agent was removed: its keys go with it. */
  remove(owner: string): void {
    try {
      rmSync(this.file(owner), { force: true });
    } catch {
      /* Nothing to remove. */
    }
  }
}
