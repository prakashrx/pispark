import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExtensionSetting, ExtensionSettingValue } from "../../contract/agent-protocol.js";
import { SECRET_NAME } from "../../contract/secrets.js";
import { isFolderExtension } from "./resources.js";

/** A Pi flag's name, as `pi.registerFlag` takes it and `package.json` keys it. */
export const FLAG_NAME = /^[a-z][a-z0-9-]{0,63}$/;
const TYPES = new Set(["secret", "text", "number", "boolean", "choice", "list"]);
const MAX_SETTINGS = 32;
const MAX_TEXT = 4096;
const MAX_LINES = 500;

const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const short = (value: unknown, max: number) => typeof value === "string" && value.length <= max && !/[\r\n]/.test(value);

/** A list's lines: each once, none empty. */
const lines = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= MAX_LINES &&
  new Set(value).size === value.length &&
  value.every((line) => short(line, 512) && !!(line as string).trim());

/**
 * The settings an extension folder declares in its `package.json`, under `pispark.settings`. What
 * can't be read or doesn't fit is left out: a mistake in an extension's manifest never stops its agent.
 */
export function declaredSettings(location: string): ExtensionSetting[] {
  // A single-file extension has no package.json of its own.
  if (!isFolderExtension(location)) return [];
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(join(dirname(location), "package.json"), "utf8"));
  } catch {
    return [];
  }
  const declared = plain(manifest) && plain(manifest.pispark) ? manifest.pispark.settings : undefined;
  if (!plain(declared)) return [];
  const settings: ExtensionSetting[] = [];
  for (const [name, raw] of Object.entries(declared).slice(0, MAX_SETTINGS)) {
    if (!FLAG_NAME.test(name) || !plain(raw) || !TYPES.has(raw.type as string)) continue;
    const type = raw.type as ExtensionSetting["type"];
    // A choice declared without options is one the extension fills in itself (`pispark.settings.choices`).
    const supplied = type === "choice" && raw.options === undefined;
    const options = type === "choice" && Array.isArray(raw.options) ? raw.options.filter((o) => short(o, 128)).slice(0, 32) : undefined;
    if (type === "choice" && !supplied && !options?.length) continue;
    const setting: ExtensionSetting = { name, type };
    if (supplied) setting.supplied = true;
    if (short(raw.label, 120)) setting.label = raw.label as string;
    if (short(raw.help, 300)) setting.help = raw.help as string;
    if (raw.required === true) setting.required = true;
    if (options) setting.options = options as string[];
    if (raw.default !== undefined && type !== "secret" && fits({ ...setting }, raw.default))
      setting.default = raw.default as ExtensionSettingValue;
    settings.push(setting);
  }
  return settings;
}

/** Whether a value suits a setting's type. A secret's value is a secret's name. */
export function fits(setting: ExtensionSetting, value: unknown): value is ExtensionSettingValue {
  switch (setting.type) {
    case "boolean":
      return typeof value === "boolean";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "choice":
      return typeof value === "string" && (setting.supplied ? short(value, 512) : !!setting.options?.includes(value));
    case "list":
      return lines(value);
    case "secret":
      return typeof value === "string" && SECRET_NAME.test(value);
    default:
      return typeof value === "string" && value.length <= MAX_TEXT;
  }
}

/** The shape `agent.json` may hold for `extensionSettings`; types are checked against declarations when used. */
export function validExtensionSettings(value: unknown): boolean {
  return (
    plain(value) &&
    Object.keys(value).length <= 64 &&
    Object.values(value).every(
      (values) =>
        plain(values) &&
        Object.keys(values).length <= MAX_SETTINGS &&
        Object.entries(values).every(
          ([name, v]) =>
            FLAG_NAME.test(name) &&
            (typeof v === "boolean" ||
              (typeof v === "number" && Number.isFinite(v)) ||
              (typeof v === "string" && v.length <= MAX_TEXT) ||
              lines(v)),
        ),
    )
  );
}

/** A value as Pi's flags take it: yes/no stays a boolean; anything else is text. */
export const flagValue = (value: ExtensionSettingValue): string | boolean => (typeof value === "boolean" ? value : String(value));
