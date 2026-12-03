import { readFileSync } from "node:fs";
import type { ExtensionSettingValue } from "../../contract/agent-protocol.js";
import { writeAtomic } from "../files.js";
import { FLAG_NAME, validExtensionSettings } from "./extension-settings.js";
import { validItemName } from "./format.js";

export type ExtensionValueMap = Record<string, Record<string, ExtensionSettingValue>>;

/**
 * The values extension settings start from, set once in Settings › Extensions & MCP for every
 * agent: `<home>/extension-settings.json`. Agents override them in their own `agent.json`
 * (`extensionSettings`); the nearest value wins, setting by setting.
 */
export class ExtensionValues {
  private cache?: ExtensionValueMap;
  constructor(private readonly file: string) {}

  /** Whether the file exists yet: before it does, values set on Default move here once. */
  get started(): boolean {
    return this.read() !== undefined;
  }
  all(): ExtensionValueMap {
    return this.read() ?? {};
  }
  /** Sets (or, with undefined, clears) one value. Type checks against the declaration are the caller's. */
  set(extension: string, name: string, value: ExtensionSettingValue | undefined): ExtensionValueMap {
    if (!validItemName(extension) || !FLAG_NAME.test(name)) throw new Error("invalid-setting");
    const all = structuredClone(this.all());
    const own = { ...all[extension] };
    if (value === undefined) delete own[name];
    else own[name] = value;
    if (Object.keys(own).length) all[extension] = own;
    else delete all[extension];
    return this.write(all);
  }
  write(values: ExtensionValueMap): ExtensionValueMap {
    if (!validExtensionSettings(values) || !Object.keys(values).every(validItemName)) throw new Error("invalid-setting");
    writeAtomic(this.file, JSON.stringify({ version: 1, values }, null, 2) + "\n");
    this.cache = values;
    return values;
  }
  private read(): ExtensionValueMap | undefined {
    if (this.cache) return this.cache;
    try {
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as { values?: unknown };
      this.cache = validExtensionSettings(parsed.values) ? (parsed.values as ExtensionValueMap) : {};
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      // A damaged file starts empty rather than stopping every agent.
      this.cache = {};
    }
    return this.cache;
  }
}
