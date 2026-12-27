/**
 * Secrets: anything that must not be shared — an API key, a token, a password, a username and a
 * password together. A secret is a name and one or more hidden fields. Settings, provider keys and
 * environment variables point to one by name, `${NAME}` or `${NAME.field}`, never to where it lives.
 *
 * A client sees names, fields and when they changed; a value never leaves the server.
 */

const NAME = "[A-Z][A-Z0-9_]{0,63}";
const FIELD = "[a-z][a-z0-9_]{0,31}";
/** A secret's name: upper-case letters, digits and `_`, starting with a letter. The form environment variables use. */
export const SECRET_NAME = new RegExp(`^${NAME}$`);
/** A field's name, inside a secret: `value` for a secret with one field. */
export const FIELD_NAME = new RegExp(`^${FIELD}$`);
export const MAX_FIELDS = 8;
export const MAX_VALUE_BYTES = 16 * 1024;
export const MAX_SECRETS = 500;
/** What a short label (the service a secret is for) may hold. */
export const MAX_SERVICE = 64;

/** Where secrets live. PiSpark's own store can be written; the server's environment is read-only. */
export type SecretProviderId = "pispark" | "env";

export interface SecretInfo {
  name: string;
  provider: SecretProviderId;
  /** The field names, `["value"]` for a plain secret. */
  fields: string[];
  /** What it is for, as recognised or named when it was added ("GitHub"). */
  service?: string;
  /** When it was last written (ISO); absent for read-only providers. */
  changed?: string;
}

export interface SecretsList {
  secrets: SecretInfo[];
}

/** `PUT /api/secrets/:name`: replaces the secret. A plain secret sends `{ value }`. */
export interface SecretWrite {
  fields: Record<string, string>;
  service?: string;
}

/** `${NAME}` or `${NAME.field}`: which secret, and which field (`value` when none is named). */
export const SECRET_REFERENCE = new RegExp(`\\$\\{(${NAME})(?:\\.(${FIELD}))?\\}`, "g");
