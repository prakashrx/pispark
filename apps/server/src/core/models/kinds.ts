import type { ModelKind } from "../../contract/extension.js";

/**
 * What a model is for: Pi's chat and decision models, or one of the kinds PiSpark provides
 * (`MODEL_KINDS`). A kind is the request a model answers, in the OpenAI format nearly every service
 * follows (reranking as llama.cpp, vLLM and OpenRouter serve it).
 */
export type Kind = "chat" | "decision" | ModelKind;

/** Each kind by the end of the request's path, and by the words model lists use for it. */
const KINDS: { kind: Kind; path: RegExp; words: RegExp }[] = [
  {
    kind: "chat",
    path: /\/(chat\/completions|completions|messages|responses)$/,
    words: /^(chat|completion|text|vision|llm|vlm|text-generation)$/,
  },
  { kind: "decision", path: /\/decisions$/, words: /decision/ },
  { kind: "automatic-speech-recognition", path: /\/audio\/transcriptions$/, words: /speech-to-text|transcri|automatic-speech|^asr$|^stt$/ },
  { kind: "text-to-speech", path: /\/audio\/speech$/, words: /text-to-speech|^tts$|audio_speech|^speech$/ },
  { kind: "feature-extraction", path: /\/embeddings$/, words: /embed|feature-extraction/ },
  { kind: "text-ranking", path: /\/rerank$/, words: /rerank|text-ranking/ },
];
/** Words in a model's name, for a list that says nothing of what its models are for (OpenAI's, Groq's). */
const NAMED: [Kind, RegExp][] = [
  ["automatic-speech-recognition", /whisper|transcribe/i],
  ["text-to-speech", /\btts\b/i],
  ["feature-extraction", /embed/i],
  ["text-ranking", /rerank/i],
];

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : typeof value === "string" ? [value] : [];

/**
 * What a model is for, from its entry in a provider's list of models, without ever calling it:
 * 1. the requests it serves (OpenRouter's `endpoints`, LiteLLM's `supported_endpoints`);
 * 2. else what it says it is: `type` (Together, LM Studio), `kind`, `mode` (LiteLLM), llama-swap's
 *    `meta.llamaswap.kind`, `capabilities` (Ollama), its outputs (`architecture.output_modalities`);
 * 3. else its name; else chat. A model may serve several; one that serves none of these (images,
 *    video) has no kind here.
 */
export function kindsOf(entry: Record<string, unknown>): Kind[] {
  const served = [...strings(entry.endpoints), ...strings(entry.supported_endpoints)];
  if (served.length) return KINDS.filter((k) => served.some((path) => k.path.test(path))).map((k) => k.kind);

  const architecture = entry.architecture as { output_modalities?: unknown } | undefined;
  const meta = entry.meta as { llamaswap?: { kind?: unknown } } | undefined;
  const said = [entry.type, entry.kind, entry.mode, meta?.llamaswap?.kind, entry.capabilities, architecture?.output_modalities]
    .flatMap(strings)
    .map((word) => word.toLowerCase());
  const named = KINDS.filter((k) => said.some((word) => k.words.test(word))).map((k) => k.kind);
  // A kind of PiSpark's wins over chat named beside it; a decision model that also writes text
  // chats too, as in Pi.
  if (named.some((k) => k !== "chat" && k !== "decision")) return named.filter((k) => k !== "chat");
  if (named.length) return named;
  if (said.length && architecture?.output_modalities) return [];

  const id = String(entry.id ?? "");
  return [NAMED.find(([, words]) => words.test(id))?.[0] ?? "chat"];
}
