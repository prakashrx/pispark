import {
  FIELD_NAME,
  MAX_FIELDS,
  MAX_SERVICE,
  MAX_VALUE_BYTES,
  SECRET_NAME,
  SECRET_REFERENCE,
  type SecretInfo,
  type SecretWrite,
} from "../../contract/secrets.js";
import { RuntimeError } from "../runtime/errors.js";
import { EnvironmentSecrets, PisparkSecrets, type SecretProvider } from "./providers.js";

/**
 * All secrets, from every provider, by name. PiSpark's own store comes first: a name set there
 * wins over the same name in the server's environment. Values are read here, on the server, and
 * go only where a setting points to them.
 */
export class Secrets {
  private readonly providers: SecretProvider[];
  private readonly own: PisparkSecrets;

  constructor(dir: string, env: NodeJS.ProcessEnv = process.env) {
    this.own = new PisparkSecrets(dir);
    this.providers = [this.own, new EnvironmentSecrets(env)];
  }

  /** Every secret's name and fields, never a value. A name in two providers is listed once, from the first. */
  list(): SecretInfo[] {
    const seen = new Set<string>();
    return this.providers.flatMap((p) => p.list()).filter((s) => !seen.has(s.name) && seen.add(s.name));
  }

  read(name: string): Record<string, string> | undefined {
    for (const p of this.providers) {
      const fields = p.read(name);
      if (fields) return fields;
    }
    return undefined;
  }

  /** One field of a secret: `value`, or the only field when there is one. */
  field(name: string, field?: string): string | undefined {
    const fields = this.read(name);
    if (!fields) return undefined;
    if (field) return Object.hasOwn(fields, field) ? fields[field] : undefined;
    return fields.value ?? (Object.keys(fields).length === 1 ? Object.values(fields)[0] : undefined);
  }

  /** Writes to PiSpark's own store, after checking every part of it. */
  write(name: string, input: SecretWrite): void {
    if (!SECRET_NAME.test(name)) throw new RuntimeError("invalid-input");
    const entries = Object.entries(input.fields ?? {});
    if (
      !entries.length ||
      entries.length > MAX_FIELDS ||
      entries.some(([k, v]) => !FIELD_NAME.test(k) || typeof v !== "string" || !v || Buffer.byteLength(v) > MAX_VALUE_BYTES)
    )
      throw new RuntimeError("invalid-input");
    const service = input.service?.trim();
    if (service !== undefined && (service.length > MAX_SERVICE || /[\r\n]/.test(service))) throw new RuntimeError("invalid-input");
    this.own.write(name, Object.fromEntries(entries), service || undefined);
  }

  remove(name: string): void {
    if (!SECRET_NAME.test(name)) throw new RuntimeError("invalid-input");
    if (!this.own.remove(name)) throw new RuntimeError("not-found");
  }

  /** `text` with each `${NAME}` / `${NAME.field}` put in, and the names that could not be. */
  resolve(text: string): { text: string; missing: string[] } {
    const missing: string[] = [];
    const out = text.replace(SECRET_REFERENCE, (whole, name: string, field?: string) => {
      const value = this.field(name, field);
      if (value === undefined) {
        missing.push(field ? `${name}.${field}` : name);
        return whole;
      }
      return value;
    });
    return { text: out, missing };
  }
}
