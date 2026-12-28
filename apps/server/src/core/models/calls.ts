import type { ProviderHeaders } from "@earendil-works/pi-ai";
import { providerHeadersToRecord } from "@earendil-works/pi-ai/utils/headers";
import type { Audio } from "../../contract/extension.js";
import type { Fetch } from "./listing.js";

/**
 * Using a model of PiSpark's kinds: one request each, in the OpenAI format, at the provider's own
 * address with its key. What fails is said in words naming the provider.
 */

/** Where a provider takes these requests: its OpenAI-format address and its key, if it needs one. */
export interface Target {
  provider: string;
  name: string;
  base: string;
  key?: string;
  /** Headers of its own, over the usual ones; `null` leaves one out, as in Pi. */
  headers?: ProviderHeaders;
  /** It takes speech to text as JSON with the audio in base64, not as a file (OpenRouter). */
  audioAsJson?: boolean;
}
type Model = { provider: string; id: string };

const TIMEOUT = 60_000;
const MAX_AUDIO = 25 * 1024 * 1024;
const MAX_TEXTS = 2048;
/** The audio types speech to text takes, and the format name each service knows them by. */
const FORMATS: Record<string, string> = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
};

/** A request to a provider, its failures said in words. */
export async function post(
  send: Fetch,
  target: Target,
  model: Model,
  path: string,
  body: BodyInit,
  signal?: AbortSignal,
  timeout = TIMEOUT,
): Promise<Response> {
  const usual = {
    authorization: target.key ? `Bearer ${target.key}` : null,
    "content-type": typeof body === "string" ? "application/json" : null,
  };
  const headers = providerHeadersToRecord(usual, target.headers) ?? {};
  let response: Response;
  try {
    response = await send(`${target.base}${path}`, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(timeout)]),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw troubleOf(target, error);
  }
  if (response.status === 401 || response.status === 403)
    throw new Error(`${target.name} refused the key: check it in Settings › Providers & models.`);
  if (response.status === 402) throw new Error(`${target.name} is out of credit for now.`);
  if (response.status === 404) throw new Error(`${target.name} doesn't have ${model.id}: choose another model.`);
  if (response.status === 429) throw new Error(`${target.name} is busy: try again in a moment.`);
  if (!response.ok) throw new Error(`${target.name} couldn't do that with ${model.id} (${response.status}). Try again.`);
  return response;
}
/** Too long without an answer: our own limit, or `fetch`'s, which it gives as the cause. */
const SLOW = new Set(["TimeoutError", "AbortError", "HeadersTimeoutError", "BodyTimeoutError"]);
function troubleOf(target: Target, error: unknown): Error {
  if (error instanceof Error && (SLOW.has(error.name) || (error.cause instanceof Error && SLOW.has(error.cause.name))))
    return new Error(`${target.name} didn't answer in time. Try again.`);
  if (error instanceof SyntaxError) return unreadable(target);
  return new Error(`${target.name} couldn't be reached. Try again.`);
}
const unreadable = (target: Target) => new Error(`${target.name} gave an answer PiSpark couldn't read. Try again.`);
export async function json(target: Target, response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw troubleOf(target, error);
  }
}
function texts(values: unknown, what: string): string[] {
  if (!Array.isArray(values) || !values.length || values.length > MAX_TEXTS || values.some((t) => typeof t !== "string"))
    throw new Error(`Give ${what} as a list of 1 to ${MAX_TEXTS} texts.`);
  return values as string[];
}

/** Speech to text: the audio as a file, or as JSON where the provider takes it so. */
export async function transcribe(send: Fetch, target: Target, model: Model, audio: Audio, signal?: AbortSignal): Promise<{ text: string }> {
  const format = FORMATS[audio?.type];
  if (!format || !(audio.data instanceof Uint8Array) || !audio.data.length)
    throw new Error("Unsupported audio: send wav, webm, mp3, ogg or m4a.");
  if (audio.data.length > MAX_AUDIO) throw new Error("That recording is too long: at most 25 MB.");
  let body: BodyInit;
  if (target.audioAsJson)
    body = JSON.stringify({ model: model.id, input_audio: { data: Buffer.from(audio.data).toString("base64"), format } });
  else {
    const form = new FormData();
    form.append("model", model.id);
    form.append("file", new Blob([Buffer.from(audio.data)], { type: audio.type }), `audio.${format}`);
    body = form;
  }
  const answer = (await json(target, await post(send, target, model, "/audio/transcriptions", body, signal))) as { text?: unknown };
  return { text: typeof answer?.text === "string" ? answer.text.trim() : "" };
}

/** Text to speech: the audio the provider sends back, in the type it says. */
export async function speak(send: Fetch, target: Target, model: Model, text: string, voice?: string, signal?: AbortSignal): Promise<Audio> {
  if (typeof text !== "string" || !text.trim() || text.length > 100_000)
    throw new Error("Give the text to speak (at most 100,000 characters).");
  if (voice !== undefined && (typeof voice !== "string" || voice.length > 200)) throw new Error("That isn't a voice name.");
  const body = JSON.stringify({ model: model.id, input: text, ...(voice ? { voice } : {}) });
  const response = await post(send, target, model, "/audio/speech", body, signal);
  const type = response.headers.get("content-type")?.split(";")[0]?.trim() || "audio/mpeg";
  if (!type.startsWith("audio/")) throw new Error(`${target.name} sent something other than audio. Try again.`);
  try {
    return { data: new Uint8Array(await response.arrayBuffer()), type };
  } catch (error) {
    throw troubleOf(target, error);
  }
}

/** Embeddings: one vector per text, in the texts' order. */
export async function embed(
  send: Fetch,
  target: Target,
  model: Model,
  values: string[],
  signal?: AbortSignal,
): Promise<{ vectors: number[][] }> {
  const body = JSON.stringify({ model: model.id, input: texts(values, "the texts to embed") });
  const answer = (await json(target, await post(send, target, model, "/embeddings", body, signal))) as {
    data?: { index?: unknown; embedding?: unknown }[];
  };
  const rows = Array.isArray(answer?.data) ? answer.data : [];
  const vectors = values.map((_, i) => (rows.find((r) => r.index === i) ?? rows[i])?.embedding);
  if (!vectors.every((v) => Array.isArray(v) && v.every((n) => typeof n === "number"))) throw unreadable(target);
  return { vectors: vectors as number[][] };
}

/** Reranking: each document's score for the query, in the documents' order (higher is better). */
export async function rerank(
  send: Fetch,
  target: Target,
  model: Model,
  query: string,
  documents: string[],
  signal?: AbortSignal,
): Promise<{ scores: number[] }> {
  if (typeof query !== "string" || !query.trim()) throw new Error("Give the query to rank the documents by.");
  const body = JSON.stringify({ model: model.id, query, documents: texts(documents, "the documents to rank") });
  const answer = (await json(target, await post(send, target, model, "/rerank", body, signal))) as {
    results?: { index?: unknown; relevance_score?: unknown; score?: unknown }[];
  };
  const scores = documents.map(() => Number.NaN);
  for (const r of Array.isArray(answer?.results) ? answer.results : []) {
    const score = typeof r.relevance_score === "number" ? r.relevance_score : r.score;
    if (typeof r.index === "number" && Number.isInteger(r.index) && r.index >= 0 && r.index < scores.length && typeof score === "number")
      scores[r.index] = score;
  }
  if (scores.some(Number.isNaN)) throw unreadable(target);
  return { scores };
}
