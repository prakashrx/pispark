/**
 * An agent's keys: a small private place for what its code must keep but never show, such as the
 * token a sign-in gave it. PiSpark keeps them outside the agent's folder and outside its data, so
 * they are in no copy, version or backup of either, and never sends them to a client. A sign-in
 * belongs to the app, not to a version of it: going back to an earlier version keeps it.
 *
 * It is a place and a rule, not a vault: code that runs as the person can read the file.
 *
 * An extension uses them as `pispark.keys` (`contract/extension.ts`).
 */

/** A key's name: letters, digits, `.`, `_` and `-`, at most 64. */
export const KEY_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** The most keys one agent keeps, and the most bytes in one value. */
export const MAX_KEYS = 64;
export const MAX_KEY_BYTES = 64 * 1024;

export type KeysRequest =
  | { action: "get"; name: string }
  /** Replaces the value. */
  | { action: "set"; name: string; value: string }
  | { action: "delete"; name: string }
  /** The names there are, never the values. */
  | { action: "names" };

export interface KeysAnswer {
  ok: boolean;
  /** For `get`: the value, absent when there is none. */
  value?: string;
  /** For `names`. */
  names?: string[];
  /** Why not, in words. */
  text?: string;
}
