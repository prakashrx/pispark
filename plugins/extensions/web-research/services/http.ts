import { ServiceError } from "./service.js";

const TIMEOUT = 15_000;
const MAX_RESPONSE_BYTES = 512 * 1024;

/**
 * Asks a search service and gives back its JSON answer: within a time limit and a size limit,
 * never following a redirect, and with its failures said in words.
 */
export async function ask(
  name: string,
  url: string,
  options: { headers?: Record<string, string>; body?: unknown },
  signal: AbortSignal,
): Promise<unknown> {
  const deadline = AbortSignal.timeout(TIMEOUT);
  try {
    const response = await fetch(url, {
      method: options.body === undefined ? "GET" : "POST",
      headers: {
        Accept: "application/json",
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      redirect: "error",
      signal: AbortSignal.any([signal, deadline]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const status = response.status;
      if (status === 401 || status === 403) throw new ServiceError(`${name} refused its key.`, "refused");
      if (status === 402 || status === 432) throw new ServiceError(`${name} is out of credit.`, "refused");
      if (status === 429) throw new ServiceError(`${name} is busy.`, "busy");
      throw new ServiceError(`${name} answered with an error (HTTP ${status}).`);
    }
    return JSON.parse(await limited(response));
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ServiceError) throw error;
    if (deadline.aborted) throw new ServiceError(`${name} took too long.`);
    throw new ServiceError(`${name} couldn't be reached or gave an unreadable answer.`);
  }
}

async function limited(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "null";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error("too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** A field of an answer, when it is a list of objects. */
export function list(value: unknown, ...path: string[]): Record<string, unknown>[] {
  let at = value;
  for (const key of path) at = at && typeof at === "object" ? (at as Record<string, unknown>)[key] : undefined;
  return Array.isArray(at) ? at.filter((item): item is Record<string, unknown> => !!item && typeof item === "object") : [];
}

/** A text field, or "". */
export const str = (value: unknown): string => (typeof value === "string" ? value : "");
