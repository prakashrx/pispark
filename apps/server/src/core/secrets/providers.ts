import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FIELD_NAME, MAX_SECRETS, SECRET_NAME, type SecretInfo, type SecretProviderId } from "../../contract/secrets.js";
import { writeAtomic } from "../files.js";
import { RuntimeError } from "../runtime/errors.js";

/**
 * Where secrets live. A provider lists names and fields, reads one secret's values on the server,
 * and, when it can, writes and removes them. Everything else asks for "the secret called X" and
 * never knows which provider holds it. PiSpark's own store and the server's environment are the
 * two there are; a service such as Doppler or 1Password would be one more.
 */
export interface SecretProvider {
  readonly id: SecretProviderId;
  list(): SecretInfo[];
  read(name: string): Record<string, string> | undefined;
  write?(name: string, fields: Record<string, string>, service?: string): void;
  remove?(name: string): void;
}

interface Stored {
  fields: Record<string, string>;
  service?: string;
  changed: string;
}

/**
 * PiSpark's own secrets: one file, encrypted with AES-256-GCM, beside a key file only the person's
 * account can read. That protects copies and backups of the data folder; it does not protect against
 * code running as the person on the same computer, which can read the key too. Read from disk every
 * time, so what one request wrote the next one sees.
 */
export class PisparkSecrets implements SecretProvider {
  readonly id = "pispark" as const;
  private readonly vault: string;
  private readonly keyFile: string;

  constructor(private readonly dir: string) {
    this.vault = join(dir, "vault.json");
    this.keyFile = join(dir, "vault.key");
  }

  /** The 32-byte key, kept as hex text; made the first time a secret is written. */
  private key(create: boolean): Buffer | undefined {
    try {
      const key = Buffer.from(readFileSync(this.keyFile, "utf8").trim(), "hex");
      if (key.length !== 32) throw new RuntimeError("storage", "The secrets key is not readable.");
      return key;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (!create) return undefined;
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const key = randomBytes(32);
      writeAtomic(this.keyFile, key.toString("hex") + "\n");
      chmodSync(this.keyFile, 0o600);
      return key;
    }
  }

  private load(): Record<string, Stored> {
    let source: string;
    try {
      source = readFileSync(this.vault, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
    const key = this.key(false);
    if (!key) throw new RuntimeError("storage", "The secrets key is missing.");
    const { iv, tag, data } = JSON.parse(source) as { iv: string; tag: string; data: string };
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    const plain = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
    return JSON.parse(plain) as Record<string, Stored>;
  }

  private save(all: Record<string, Stored>): void {
    const key = this.key(true)!;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(all), "utf8"), cipher.final()]);
    const record = { v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeAtomic(this.vault, JSON.stringify(record) + "\n");
  }

  list(): SecretInfo[] {
    return Object.entries(this.load())
      .map(([name, s]) => ({
        name,
        provider: this.id,
        fields: Object.keys(s.fields),
        ...(s.service ? { service: s.service } : {}),
        changed: s.changed,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  read(name: string): Record<string, string> | undefined {
    return this.load()[name]?.fields;
  }
  write(name: string, fields: Record<string, string>, service?: string): void {
    const all = this.load();
    if (!Object.hasOwn(all, name) && Object.keys(all).length >= MAX_SECRETS) throw new RuntimeError("limit");
    all[name] = { fields, ...(service ? { service } : {}), changed: new Date().toISOString() };
    this.save(all);
  }
  remove(name: string): void {
    const all = this.load();
    if (!Object.hasOwn(all, name)) return;
    delete all[name];
    this.save(all);
  }
}

/** Names in the server's environment that hold something to keep hidden. Others (PATH, HOME) are never listed. */
const SECRET_LIKE = /_(KEY|TOKEN|SECRET|PASSWORD)$/;

/** The server's environment variables, read-only: what was set before PiSpark started keeps working. */
export class EnvironmentSecrets implements SecretProvider {
  readonly id = "env" as const;
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}
  private names(): string[] {
    return Object.keys(this.env).filter((name) => SECRET_NAME.test(name) && SECRET_LIKE.test(name) && !!this.env[name]);
  }
  list(): SecretInfo[] {
    return this.names()
      .sort()
      .map((name) => ({ name, provider: this.id, fields: ["value"] }));
  }
  read(name: string): Record<string, string> | undefined {
    return this.names().includes(name) ? { value: this.env[name]! } : undefined;
  }
}

export const validFields = (fields: unknown): fields is Record<string, string> =>
  !!fields && typeof fields === "object" && !Array.isArray(fields) && Object.keys(fields).every((k) => FIELD_NAME.test(k));
