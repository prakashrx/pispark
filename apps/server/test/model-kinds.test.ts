import assert from "node:assert/strict";
import { test } from "node:test";

import { kindsOf, ModelKinds } from "../src/core/runtime/model-kinds.js";
import type { ProviderSettings } from "../src/core/runtime/provider-settings.js";

/** Providers as ModelKinds sees them: which exist, how each is signed in, and its key. */
function providers(signedIn: Record<string, { key?: string; oauth?: boolean; baseUrl?: string }>, applied = { count: 0 }) {
  const names: Record<string, string> = { openai: "OpenAI", openrouter: "OpenRouter", groq: "Groq", anthropic: "Anthropic" };
  return {
    runtime: {
      getProvider: (id: string) => (names[id] ? { id, name: names[id], baseUrl: signedIn[id]?.baseUrl } : undefined),
      isUsingOAuth: (id: string) => !!signedIn[id]?.oauth,
      getAuth: async (id: string) => (signedIn[id]?.key ? { auth: { apiKey: signedIn[id].key } } : undefined),
    },
    applySecretKeys: async () => void applied.count++,
  } as unknown as ProviderSettings;
}

/** A fetch that records each request and answers from `answer`. */
function service(answer: (url: string, init?: RequestInit) => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const send = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return answer(url, init);
  }) as typeof fetch;
  return { calls, send };
}

const wav = { data: new Uint8Array([82, 73, 70, 70, 1, 2, 3]), type: "audio/wav" };

test("speech to text is offered by OpenAI, Groq and OpenRouter, not by others", () => {
  assert.deepEqual(kindsOf("openai"), ["automatic-speech-recognition"]);
  assert.deepEqual(kindsOf("openrouter"), ["automatic-speech-recognition"]);
  assert.deepEqual(kindsOf("groq"), ["automatic-speech-recognition"]);
  assert.deepEqual(kindsOf("anthropic"), []);
});

test("models of a kind come only from providers connected with a key, OpenRouter's read from its list", async () => {
  const { calls, send } = service((url) => {
    assert.equal(url, "https://openrouter.ai/api/v1/models?output_modalities=transcription");
    return Response.json({ data: [{ id: "microsoft/mai-transcribe-2.5", name: "Microsoft AI: MAI-Transcribe 2.5" }, { bad: true }] });
  });
  // OpenAI signed in with an account (OAuth): its sign-in is for chat, so it offers none.
  const kinds = new ModelKinds(providers({ openrouter: { key: "or-key" }, openai: { oauth: true, key: "token" } }), send);
  const models = await kinds.getAvailableOfType("automatic-speech-recognition");
  assert.deepEqual(models, [
    { provider: "openrouter", providerName: "OpenRouter", id: "microsoft/mai-transcribe-2.5", name: "Microsoft AI: MAI-Transcribe 2.5" },
  ]);
  // The list is kept a while: asking again reads nothing new.
  await kinds.getAvailableOfType("automatic-speech-recognition");
  assert.equal(calls.length, 1);
});

test("keys from Secrets are applied once per call, not once per provider", async () => {
  const applied = { count: 0 };
  const kinds = new ModelKinds(
    providers({ groq: { key: "g" }, openai: { key: "o" } }, applied),
    service(() => Response.json({ text: "" })).send,
  );
  await kinds.getAvailableOfType("automatic-speech-recognition");
  assert.equal(applied.count, 1);
  await kinds.transcribe({ provider: "groq", id: "whisper-large-v3" }, wav);
  assert.equal(applied.count, 2);
});

test("a caller that gives up stops waiting, and the shared list is still read for the others", async () => {
  let answer!: (r: Response) => void;
  const kinds = new ModelKinds(
    providers({ openrouter: { key: "k" } }),
    service(() => new Promise<Response>((r) => (answer = r)) as never).send,
  );
  const stop = new AbortController();
  const gaveUp = kinds.getAvailableOfType("automatic-speech-recognition", stop.signal);
  const waits = kinds.getAvailableOfType("automatic-speech-recognition");
  await new Promise((r) => setTimeout(r, 10));
  stop.abort(new Error("gone"));
  await assert.rejects(gaveUp, /gone/);
  answer(Response.json({ data: [{ id: "x/y", name: "Y" }] }));
  assert.deepEqual(
    (await waits).map((m) => m.id),
    ["x/y"],
  );
});

test("a provider whose list can't be read offers none, and the others still do", async () => {
  const { send } = service(() => new Response("down", { status: 503 }));
  const kinds = new ModelKinds(providers({ openrouter: { key: "or-key" }, groq: { key: "gq-key" } }), send);
  const models = await kinds.getAvailableOfType("automatic-speech-recognition");
  assert.deepEqual(
    models.map((m) => `${m.provider}/${m.id}`),
    ["groq/whisper-large-v3-turbo", "groq/whisper-large-v3"],
  );
});

test("OpenRouter is sent JSON with the audio in base64, with the provider's key", async () => {
  const { calls, send } = service(() => Response.json({ text: "  hello there  " }));
  const kinds = new ModelKinds(providers({ openrouter: { key: "or-key" } }), send);
  const answer = await kinds.transcribe({ provider: "openrouter", id: "microsoft/mai-transcribe-2.5" }, wav);
  assert.deepEqual(answer, { text: "hello there" });
  assert.equal(calls[0]!.url, "https://openrouter.ai/api/v1/audio/transcriptions");
  const headers = calls[0]!.init!.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer or-key");
  assert.deepEqual(JSON.parse(String(calls[0]!.init!.body)), {
    model: "microsoft/mai-transcribe-2.5",
    input_audio: { data: Buffer.from(wav.data).toString("base64"), format: "wav" },
  });
});

test("OpenAI and Groq are sent the audio as a file, at the provider's own address", async () => {
  const { calls, send } = service(() => Response.json({ text: "hi" }));
  const kinds = new ModelKinds(providers({ groq: { key: "gq-key", baseUrl: "https://api.groq.com/openai/v1/" } }), send);
  await kinds.transcribe({ provider: "groq", id: "whisper-large-v3" }, { data: wav.data, type: "audio/webm" });
  assert.equal(calls[0]!.url, "https://api.groq.com/openai/v1/audio/transcriptions");
  const form = calls[0]!.init!.body as FormData;
  assert.equal(form.get("model"), "whisper-large-v3");
  assert.equal((form.get("file") as File).name, "audio.webm");
});

test("transcribing says plainly what went wrong", async () => {
  const kinds = (status: number) =>
    new ModelKinds(providers({ openrouter: { key: "k" } }), service(() => new Response("", { status })).send);
  const model = { provider: "openrouter", id: "m" };
  await assert.rejects(kinds(401).transcribe(model, wav), /OpenRouter refused the key/);
  await assert.rejects(kinds(402).transcribe(model, wav), /out of credit/);
  await assert.rejects(kinds(404).transcribe(model, wav), /doesn't have m/);
  await assert.rejects(kinds(500).transcribe(model, wav), /couldn't turn that into text/);
  // A failure on the way, a timeout or an answer that isn't JSON: also in words.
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
    }) as never).transcribe(model, wav),
    /OpenRouter didn't answer in time/,
  );
  await assert.rejects(failing((async () => new Response("<html>")) as never).transcribe(model, wav), /answer PiSpark couldn't read/);
  // Not connected with a key, an unknown provider, or audio it can't take: refused before anything is sent.
  const none = new ModelKinds(providers({}), service(() => assert.fail("nothing is sent")).send);
  await assert.rejects(none.transcribe(model, wav), /Connect OpenRouter with an API key/);
  await assert.rejects(none.transcribe({ provider: "anthropic", id: "x" }, wav), /isn't a speech-to-text model/);
  await assert.rejects(none.transcribe(model, { data: wav.data, type: "video/mp4" }), /Unsupported audio/);
});
