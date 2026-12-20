import assert from "node:assert/strict";
import { test } from "node:test";

import { ModelKinds } from "../src/core/runtime/model-kinds.js";
import { kindsOf } from "../src/core/models/kinds.js";
import type { ProviderSettings } from "../src/core/runtime/provider-settings.js";

test("kindsOf: what a model is for, from what its list says, in each list's own words", () => {
  const of = (entry: Record<string, unknown>) => kindsOf(entry).join(" ");
  // OpenRouter (real entries): the requests each serves.
  assert.equal(of({ id: "openai/whisper-1", endpoints: ["/api/v1/audio/transcriptions"] }), "automatic-speech-recognition");
  assert.equal(of({ id: "hexgrad/kokoro-82m", endpoints: ["/api/v1/audio/speech"] }), "text-to-speech");
  assert.equal(of({ id: "baai/bge-m3", endpoints: ["/api/v1/embeddings"] }), "feature-extraction");
  assert.equal(of({ id: "cohere/rerank-v3.5", endpoints: ["/api/v1/rerank"] }), "text-ranking");
  assert.equal(of({ id: "x/judge", endpoints: ["/api/alpha/decisions", "/api/alpha/extractions"] }), "decision");
  assert.equal(
    of({ id: "a/chat", endpoints: ["/api/v1/chat/completions", "/api/v1/completions", "/api/v1/messages", "/api/v1/responses"] }),
    "chat",
  );
  assert.equal(of({ id: "a/painter", endpoints: ["/api/v1/images"] }), "");
  assert.equal(of({ id: "p", supported_endpoints: ["/v1/images/generations"] }), "image");
  // LiteLLM.
  assert.equal(of({ id: "e", supported_endpoints: ["/v1/embeddings"] }), "feature-extraction");
  assert.equal(of({ id: "s", mode: "audio_transcription" }), "automatic-speech-recognition");
  assert.equal(of({ id: "t", mode: "audio_speech" }), "text-to-speech");
  assert.equal(of({ id: "r", mode: "rerank" }), "text-ranking");
  // Together, LM Studio, llama-swap, Ollama.
  assert.equal(of({ id: "m", type: "embedding" }), "feature-extraction");
  assert.equal(of({ id: "m", type: "rerank" }), "text-ranking");
  assert.equal(of({ id: "m", type: "llm" }), "chat");
  assert.equal(of({ id: "m", type: "language" }), "chat");
  // A model that says what it is, in words for none of these, is none of them (not chat).
  assert.equal(of({ id: "ocr", meta: { llamaswap: { kind: "image-to-text" } }, architecture: { output_modalities: ["text"] } }), "");
  assert.equal(of({ id: "m", type: "moderation" }), "");
  assert.equal(of({ id: "kokoro", meta: { llamaswap: { kind: "text-to-speech" } } }), "text-to-speech");
  assert.equal(of({ id: "w", meta: { llamaswap: { kind: "speech-to-text" } } }), "automatic-speech-recognition");
  assert.equal(of({ id: "v", meta: { llamaswap: { kind: "vision" } }, architecture: { output_modalities: ["text"] } }), "chat");
  assert.equal(of({ id: "q", capabilities: ["completion", "tools", "vision"] }), "chat");
  assert.equal(of({ id: "n", capabilities: ["embedding"] }), "feature-extraction");
  // Outputs: a decision model that also writes text chats too, as in Pi.
  assert.equal(of({ id: "d", architecture: { output_modalities: ["decisions"] } }), "decision");
  assert.equal(of({ id: "d", architecture: { output_modalities: ["text", "decisions"] } }), "chat decision");
  // Image models: by what they make, by the word for them, or a chat model that also draws.
  assert.equal(of({ id: "i", architecture: { output_modalities: ["image"] } }), "image");
  assert.equal(of({ id: "g", architecture: { output_modalities: ["text", "image"] } }), "chat image");
  assert.equal(of({ id: "sd", meta: { llamaswap: { kind: "image-generation" } } }), "image");
  assert.equal(of({ id: "m", type: "text-to-image" }), "image");
  assert.equal(of({ id: "v", architecture: { output_modalities: ["video"] } }), "");
  // Lists that say nothing (OpenAI, Groq): the name, else chat.
  assert.equal(of({ id: "whisper-1", owned_by: "openai-internal" }), "automatic-speech-recognition");
  assert.equal(of({ id: "gpt-4o-transcribe" }), "automatic-speech-recognition");
  assert.equal(of({ id: "gpt-4o-mini-tts" }), "text-to-speech");
  assert.equal(of({ id: "text-embedding-3-small" }), "feature-extraction");
  assert.equal(of({ id: "gpt-image-1" }), "image");
  assert.equal(of({ id: "dall-e-3" }), "image");
  assert.equal(of({ id: "gpt-4o" }), "chat");
});

/** Providers as ModelKinds sees them: which exist, how each is signed in, its key and its models' address. */
function providers(signedIn: Record<string, { key?: string; oauth?: boolean; base?: string; api?: string }>, applied = { count: 0 }) {
  const names: Record<string, string> = { openai: "OpenAI", openrouter: "OpenRouter", groq: "Groq", anthropic: "Anthropic" };
  const bases: Record<string, string> = {
    openai: "https://api.openai.com/v1",
    openrouter: "https://openrouter.ai/api/v1",
    groq: "https://api.groq.com/openai/v1",
    anthropic: "https://api.anthropic.com",
  };
  const apiOf = (id: string) => signedIn[id]?.api ?? (id === "anthropic" ? "anthropic-messages" : "openai-completions");
  return {
    runtime: {
      getProviders: () => Object.keys(names).map((id) => ({ id, name: names[id] })),
      getProvider: (id: string) => (names[id] ? { id, name: names[id] } : undefined),
      getAllModels: (id: string) => (names[id] ? [{ id: "chat", api: apiOf(id), baseUrl: signedIn[id]?.base ?? bases[id] }] : []),
      isUsingOAuth: (id: string) => !!signedIn[id]?.oauth,
      getProviderAuthStatus: (id: string) => ({ configured: !!signedIn[id]?.key }),
      getAuth: async (id: string) => (signedIn[id]?.key ? { auth: { apiKey: signedIn[id].key } } : undefined),
    },
    servers: undefined,
    applySecretKeys: async () => void applied.count++,
  } as unknown as ProviderSettings;
}

/** A fetch that records each request and answers from `answer`. */
function service(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const send = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return answer(url, init);
  }) as typeof fetch;
  return { calls, send };
}

/** Each provider's list, as it really answers (OpenRouter needs its query to list what isn't text). */
const LISTS: Record<string, unknown> = {
  "https://openrouter.ai/api/v1/models?output_modalities=all": {
    data: [
      { id: "microsoft/mai-transcribe-2.5", name: "Microsoft AI: MAI-Transcribe 2.5", endpoints: ["/api/v1/audio/transcriptions"] },
      { id: "hexgrad/kokoro-82m", name: "Kokoro", endpoints: ["/api/v1/audio/speech"], supported_voices: ["af_heart", "am_adam"] },
      { id: "anthropic/claude", name: "Claude", endpoints: ["/api/v1/chat/completions"] },
    ],
  },
  "https://api.groq.com/openai/v1/models": {
    data: [
      { id: "whisper-large-v3-turbo", object: "model", owned_by: "OpenAI" },
      { id: "llama-3.3-70b-versatile", object: "model", owned_by: "Meta" },
    ],
  },
};
const lists = (url: string) => (LISTS[url] ? Response.json(LISTS[url]) : new Response("", { status: 404 }));

const wav = { data: new Uint8Array([82, 73, 70, 70, 1, 2, 3]), type: "audio/wav" };

test("models of a kind come from every provider connected with a key whose models speak the OpenAI format", async () => {
  const { calls, send } = service(lists);
  // OpenAI signed in with an account (OAuth): its sign-in is for chat. Anthropic doesn't speak the format.
  const kinds = new ModelKinds(
    providers({ openrouter: { key: "or" }, groq: { key: "gq" }, openai: { oauth: true, key: "token" }, anthropic: { key: "an" } }),
    send,
  );
  assert.deepEqual(await kinds.getAvailableOfType("automatic-speech-recognition"), [
    { provider: "openrouter", providerName: "OpenRouter", id: "microsoft/mai-transcribe-2.5", name: "Microsoft AI: MAI-Transcribe 2.5" },
    { provider: "groq", providerName: "Groq", id: "whisper-large-v3-turbo", name: "whisper-large-v3-turbo" },
  ]);
  assert.deepEqual(await kinds.getAvailableOfType("text-to-speech"), [
    { provider: "openrouter", providerName: "OpenRouter", id: "hexgrad/kokoro-82m", name: "Kokoro", voices: ["af_heart", "am_adam"] },
  ]);
  assert.deepEqual(await kinds.getAvailableOfType("feature-extraction"), []);
  // Each list is read once and kept a while, for every kind.
  assert.deepEqual(calls.map((c) => c.url).sort(), Object.keys(LISTS).sort());
  // What each offers, for its row on the Providers page; read again once forgotten.
  await kinds.read(1000);
  assert.deepEqual(kinds.offers("openrouter"), ["automatic-speech-recognition", "text-to-speech"]);
  assert.deepEqual(kinds.offers("anthropic"), []);
  kinds.forget("groq");
  assert.deepEqual(kinds.offers("groq"), []);
  await kinds.getAvailableOfType("automatic-speech-recognition");
  assert.equal(calls.length, 3);
});

test("keys from Secrets are applied once per call; a caller that gives up stops waiting; a list that fails offers none", async () => {
  const applied = { count: 0 };
  const kinds = new ModelKinds(providers({ groq: { key: "g" } }, applied), service(lists).send);
  await kinds.getAvailableOfType("automatic-speech-recognition");
  assert.equal(applied.count, 1);

  let answer!: (r: Response) => void;
  const slow = new ModelKinds(providers({ groq: { key: "k" } }), service(() => new Promise<Response>((r) => (answer = r))).send);
  const stop = new AbortController();
  const gaveUp = slow.getAvailableOfType("automatic-speech-recognition", stop.signal);
  const waits = slow.getAvailableOfType("automatic-speech-recognition");
  await new Promise((r) => setTimeout(r, 10));
  stop.abort(new Error("gone"));
  await assert.rejects(gaveUp, /gone/);
  answer(Response.json(LISTS["https://api.groq.com/openai/v1/models"]));
  assert.equal((await waits).length, 1);

  const down = new ModelKinds(
    providers({ groq: { key: "k" }, openrouter: { key: "o" } }),
    service((url) => (url.includes("groq") ? new Response("", { status: 503 }) : lists(url))).send,
  );
  assert.deepEqual(
    (await down.getAvailableOfType("automatic-speech-recognition")).map((m) => m.provider),
    ["openrouter"],
  );
});

test("speech to text: OpenRouter is sent JSON with the audio in base64; others the audio as a file, at their own address", async () => {
  const { calls, send } = service(() => Response.json({ text: "  hello there  " }));
  const kinds = new ModelKinds(
    providers({ openrouter: { key: "or-key" }, groq: { key: "gq-key", base: "https://api.groq.com/openai/v1/" } }),
    send,
  );
  assert.deepEqual(await kinds.transcribe({ provider: "openrouter", id: "microsoft/mai-transcribe-2.5" }, wav), { text: "hello there" });
  assert.equal(calls[0]!.url, "https://openrouter.ai/api/v1/audio/transcriptions");
  assert.equal((calls[0]!.init!.headers as Record<string, string>).authorization, "Bearer or-key");
  assert.deepEqual(JSON.parse(String(calls[0]!.init!.body)), {
    model: "microsoft/mai-transcribe-2.5",
    input_audio: { data: Buffer.from(wav.data).toString("base64"), format: "wav" },
  });
  await kinds.transcribe({ provider: "groq", id: "whisper-large-v3" }, { data: wav.data, type: "audio/webm" });
  assert.equal(calls[1]!.url, "https://api.groq.com/openai/v1/audio/transcriptions");
  const form = calls[1]!.init!.body as FormData;
  assert.equal(form.get("model"), "whisper-large-v3");
  assert.equal((form.get("file") as File).name, "audio.webm");
});

test("text to speech, embeddings and reranking: one request each in the OpenAI format", async () => {
  const { calls, send } = service((url) => {
    if (url.endsWith("/audio/speech")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });
    if (url.endsWith("/embeddings"))
      return Response.json({
        data: [
          { index: 1, embedding: [0.3, 0.4] },
          { index: 0, embedding: [0.1, 0.2] },
        ],
      });
    return Response.json({
      results: [
        { index: 1, relevance_score: 0.9 },
        { index: 0, relevance_score: -1.2 },
      ],
    });
  });
  const kinds = new ModelKinds(providers({ groq: { key: "k" } }), send);
  const model = { provider: "groq", id: "m" };
  const spoken = await kinds.speak(model, "Hello", "af_heart");
  assert.deepEqual([...spoken.data], [1, 2, 3]);
  assert.equal(spoken.type, "audio/mpeg");
  assert.deepEqual(JSON.parse(String(calls[0]!.init!.body)), { model: "m", input: "Hello", voice: "af_heart" });
  assert.deepEqual(await kinds.embed(model, ["a", "b"]), {
    vectors: [
      [0.1, 0.2],
      [0.3, 0.4],
    ],
  });
  assert.deepEqual(JSON.parse(String(calls[1]!.init!.body)), { model: "m", input: ["a", "b"] });
  assert.deepEqual(await kinds.rerank(model, "cat", ["a car", "a cat"]), { scores: [-1.2, 0.9] });
  assert.equal(calls[2]!.url, "https://api.groq.com/openai/v1/rerank");
  assert.deepEqual(JSON.parse(String(calls[2]!.init!.body)), { model: "m", query: "cat", documents: ["a car", "a cat"] });
});

test("each says plainly what went wrong", async () => {
  const kinds = (status: number) =>
    new ModelKinds(providers({ openrouter: { key: "k" } }), service(() => new Response("", { status })).send);
  const model = { provider: "openrouter", id: "m" };
  await assert.rejects(kinds(401).transcribe(model, wav), /OpenRouter refused the key/);
  await assert.rejects(kinds(402).speak(model, "hi"), /out of credit/);
  await assert.rejects(kinds(404).embed(model, ["x"]), /doesn't have m/);
  await assert.rejects(kinds(500).rerank(model, "q", ["d"]), /couldn't do that with m/);
  const failing = (send: typeof fetch) => new ModelKinds(providers({ openrouter: { key: "k" } }), send);
  await assert.rejects(
    failing((async () => {
      throw new TypeError("fetch failed");
    }) as never).transcribe(model, wav),
    /OpenRouter couldn't be reached/,
  );
  await assert.rejects(
    failing((async () => {
      throw new DOMException("timed out", "TimeoutError");
    }) as never).embed(model, ["x"]),
    /OpenRouter didn't answer in time/,
  );
  await assert.rejects(failing((async () => new Response("<html>")) as never).embed(model, ["x"]), /answer PiSpark couldn't read/);
  await assert.rejects(failing((async () => Response.json({ results: [] })) as never).rerank(model, "q", ["d"]), /couldn't read/);
  // Not connected with a key, a provider that doesn't speak the format, or input it can't take: refused before anything is sent.
  const none = new ModelKinds(
    providers({ anthropic: { key: "a" }, groq: { key: "g" } }),
    service(() => assert.fail("nothing is sent")).send,
  );
  await assert.rejects(none.transcribe(model, wav), /Connect OpenRouter with an API key/);
  await assert.rejects(none.embed({ provider: "anthropic", id: "x" }, ["t"]), /Connect Anthropic/);
  await assert.rejects(none.transcribe({ provider: "groq", id: "w" }, { data: wav.data, type: "video/mp4" }), /Unsupported audio/);
  await assert.rejects(none.embed({ provider: "groq", id: "e" }, []), /list of 1 to/);
  await assert.rejects(none.rerank({ provider: "groq", id: "r" }, "", ["d"]), /Give the query/);
  await assert.rejects(none.speak({ provider: "groq", id: "s" }, " "), /Give the text to speak/);
});
