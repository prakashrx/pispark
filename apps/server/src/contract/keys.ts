/**
 * An agent's keys: a small private place for what its code must keep but never show, such as the
 * token a sign-in gave it. PiSpark keeps them outside the agent's folder and outside its data, so
 * they are in no copy, version or backup of either, and never sends them to a client. A draft of
 * an app (`draft` in agent.json) uses that app's keys: a sign-in belongs to the app, not to a
 * version of it, so a token the service replaces lands where both read it.
 *
 * It is a place and a rule, not a vault: code that runs as the person can read the file.
 *
 * An extension asks on its session's bus with `KeysMessage`s on `KEYS_CHANNEL`, or uses `keys`
 * below, which `pispark:api` hands it as `api.keys`.
 */
export const KEYS_CHANNEL = "pispark:keys";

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
export interface KeysMessage {
  request: KeysRequest;
  reply: (answer: KeysAnswer) => void;
  /** Set by PiSpark while the event is delivered; nobody took it: not hosted by PiSpark. */
  taken?: boolean;
}

/** The keys as functions over a session's bus (`pi.events`). Each sends one message; a refusal throws. */
export function keys(events: { emit(channel: string, data: unknown): void }) {
  const ask = (request: KeysRequest) =>
    new Promise<KeysAnswer>((resolve, reject) => {
      const message: KeysMessage = {
        request,
        reply: (answer) => (answer.ok ? resolve(answer) : reject(new Error(answer.text ?? "The keys are not available."))),
      };
      events.emit(KEYS_CHANNEL, message);
      if (!message.taken) reject(new Error("Not available here: this session is not hosted by PiSpark."));
    });
  return {
    /** The value, or undefined when there is none. */
    get: async (name: string) => (await ask({ action: "get", name })).value,
    set: async (name: string, value: string) => void (await ask({ action: "set", name, value })),
    delete: async (name: string) => void (await ask({ action: "delete", name })),
    names: async () => (await ask({ action: "names" })).names ?? [],
  };
}
export type Keys = ReturnType<typeof keys>;
