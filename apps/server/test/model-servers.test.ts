import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { addressesOf, forPi, ModelServers, readServer, serverId, serverProvider } from "../src/core/runtime/model-servers.js";
import { ListError, type Listed } from "../src/core/models/listing.js";
import { ProviderAuth } from "../src/core/runtime/provider-auth.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { localProviderSettings } from "./fixtures/provider-settings.js";
import { eventually } from "./fixtures/local-provider.js";

/**
 * A model server that speaks the OpenAI format, as Ollama, LM Studio, vLLM or llama.cpp do: its
 * model list, and a streamed chat reply. `ollama` adds Ollama's own API; `key` makes it ask for one.
 */
async function modelServer(
  t: { after: (fn: () => unknown) => void },
  options: { ollama?: boolean; lmstudio?: boolean; key?: string; root?: boolean } = {},
) {
  const seen: { path: string; authorization?: string; body?: Record<string, unknown> }[] = [];
  let models: Record<string, unknown>[] = [
    {
      id: "small-chat",
      object: "model",
      owned_by: "llamacpp",
      context_length: 8192,
      architecture: { input_modalities: ["text", "image"] },
    },
    { id: "plain", object: "model", owned_by: "llamacpp" },
  ];
  const json = (response: ServerResponse, status: number, value: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(value));
  };
  const server = createServer(async (request: IncomingMessage, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
    const path = new URL(request.url!, "http://x").pathname;
    seen.push({ path, authorization: request.headers.authorization, body });
    const prefix = options.root ? "" : "/v1";
    if (options.key && path.startsWith(prefix) && request.headers.authorization !== `Bearer ${options.key}`)
      return json(response, 401, { error: { message: "no key" } });
    if (path === `${prefix}/models`) return json(response, 200, { object: "list", data: models });
    if (options.ollama && path === "/api/tags")
      return json(response, 200, { models: models.map((m) => ({ name: m.id, model: m.id, digest: "sha256:0" })) });
    // llama-swap answers Ollama's version address too, with its own version.
    if (path === "/api/version") return json(response, 200, { version: "v282" });
    if (options.ollama && path === "/api/ps") return json(response, 200, { models: [{ name: "qwen", context_length: 4096 }] });
    if (options.lmstudio && path === "/api/v1/models")
      return json(response, 200, {
        models: [
          {
            type: "llm",
            key: "gemma",
            max_context_length: 262144,
            loaded_instances: [{ config: { context_length: 8192 } }],
            capabilities: { vision: true },
          },
          { type: "llm", key: "qwen", max_context_length: 131072, loaded_instances: [], capabilities: { vision: false } },
          { type: "embedding", key: "nomic-embed" },
        ],
      });
    if (options.ollama && path === "/api/show") {
      const model = body?.model;
      if (model === "embedder") return json(response, 200, { capabilities: ["embedding"], model_info: {} });
      return json(response, 200, {
        capabilities: model === "seer" ? ["completion", "vision"] : ["completion", "tools"],
        model_info: { "qwen2.context_length": 32768 },
      });
    }
    if (path === `${prefix}/chat/completions`) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (value: unknown) => response.write(`data: ${JSON.stringify(value)}\n\n`);
      const base = { id: "c1", object: "chat.completion.chunk", created: 1, model: body?.model };
      chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Hello from your server" }, finish_reason: null }] });
      chunk({
        ...base,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 },
      });
      response.end("data: [DONE]\n\n");
      return;
    }
    if (path === `${prefix}/images/generations`) return json(response, 200, { created: 1, data: [{ b64_json: "iVBORw0KGgo=" }] });
    json(response, 404, { error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
    set models(next: Record<string, unknown>[]) {
      models = next;
    },
  };
}

test("addressesOf: what the person types becomes the addresses to try, /v1 first when it has no path", () => {
  assert.deepEqual(addressesOf("localhost:11434"), ["http://localhost:11434/v1", "http://localhost:11434"]);
  assert.deepEqual(addressesOf(" https://gateway.example/v1/ "), ["https://gateway.example/v1"]);
  assert.deepEqual(addressesOf("http://10.0.0.2:8000/?x=1#y"), ["http://10.0.0.2:8000/v1", "http://10.0.0.2:8000"]);
  for (const bad of ["", "ftp://host", "http://user:pass@host", "http://"]) assert.throws(() => addressesOf(bad), /server-address/, bad);
});

/** A list's models in brief: id, what each is for, context, images. */
const brief = (models: Listed[]) => models.map((m) => [m.id, m.kinds.join(" "), m.contextWindow ?? 0, !!m.images]);

test("readServer: all the models a server lists and what each is for; Ollama's and LM Studio's own APIs fill in the rest", async (t) => {
  const plain = await modelServer(t);
  const read = await readServer(plain.origin, undefined, AbortSignal.timeout(5000));
  assert.equal(read.address, `${plain.origin}/v1`);
  assert.equal(read.kind, "llamacpp");
  assert.deepEqual(brief(read.models), [
    ["small-chat", "chat", 8192, true],
    ["plain", "chat", 0, false],
  ]);

  // Ollama: the context a running model has, else the one it was made for; what each does.
  const ollama = await modelServer(t, { ollama: true });
  ollama.models = [{ id: "qwen" }, { id: "seer" }, { id: "embedder" }].map((m) => ({ ...m, object: "model", owned_by: "library" }));
  const found = await readServer(`${ollama.origin}/v1`, undefined, AbortSignal.timeout(5000));
  assert.equal(found.kind, "ollama");
  assert.deepEqual(brief(found.models), [
    ["qwen", "chat", 4096, false],
    ["seer", "chat", 32768, true],
    ["embedder", "feature-extraction", 0, false],
  ]);

  // LM Studio: the same from its own API.
  const lmstudio = await modelServer(t, { lmstudio: true });
  lmstudio.models = ["gemma", "qwen", "nomic-embed"].map((id) => ({ id, object: "model", owned_by: "organization_owner" }));
  const studio = await readServer(lmstudio.origin, undefined, AbortSignal.timeout(5000));
  assert.equal(studio.kind, "lmstudio");
  assert.deepEqual(brief(studio.models), [
    ["gemma", "chat", 8192, true],
    ["qwen", "chat", 131072, false],
    ["nomic-embed", "feature-extraction", 0, false],
  ]);

  // llama-swap, as it lists itself (a real one's entries), though it answers Ollama's version address too.
  const swap = await modelServer(t);
  const swapped = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({
    id,
    object: "model",
    owned_by: "llama-swap",
    meta: { llamaswap: { kind, type: "model" } },
    ...extra,
  });
  const text = { input_modalities: ["text"], output_modalities: ["text"] };
  swap.models = [
    swapped("bge-m3", "embeddings", { architecture: text, context_length: 8192 }),
    swapped("bge-reranker-v2-m3", "reranking", { architecture: text, context_length: 8192 }),
    swapped("kokoro", "text-to-speech"),
    swapped("qwen2.5-vl-3b", "vision", {
      architecture: { input_modalities: ["text", "image", "video"], output_modalities: ["text"] },
      context_length: 8192,
    }),
    swapped("whisper-large-v3-turbo", "speech-to-text"),
    { id: "decider", object: "model", architecture: { output_modalities: ["decisions"] } },
    swapped("sdxl-turbo", "image-generation"),
  ];
  const fromSwap = await readServer(swap.origin, undefined, AbortSignal.timeout(5000));
  assert.equal(fromSwap.kind, "llamaswap");
  assert.deepEqual(brief(fromSwap.models), [
    ["bge-m3", "feature-extraction", 8192, false],
    ["bge-reranker-v2-m3", "text-ranking", 8192, false],
    ["kokoro", "text-to-speech", 0, false],
    ["qwen2.5-vl-3b", "chat", 8192, true],
    ["whisper-large-v3-turbo", "automatic-speech-recognition", 0, false],
    ["decider", "decision", 0, false],
    ["sdxl-turbo", "image", 0, false],
  ]);
  // Pi runs the chat, decision and image models; the rest reach extensions by kind.
  assert.deepEqual(
    forPi(fromSwap.models).map((m) => [m.id, m.kinds]),
    [
      ["qwen2.5-vl-3b", ["chat"]],
      ["decider", ["decision"]],
      ["sdxl-turbo", ["image"]],
    ],
  );

  // A server at its root (some gateways) is found when /v1 isn't there.
  const root = await modelServer(t, { root: true });
  assert.equal((await readServer(root.origin, undefined, AbortSignal.timeout(5000))).address, root.origin);
});

test("readServer: a server that wants a key, a wrong key, and nothing there each say so", async (t) => {
  const locked = await modelServer(t, { key: "right" });
  const trouble = (name: string) => (e: unknown) => e instanceof ListError && e.trouble === name;
  await assert.rejects(readServer(locked.origin, undefined, AbortSignal.timeout(5000)), trouble("needs-key"));
  await assert.rejects(readServer(locked.origin, "wrong", AbortSignal.timeout(5000)), trouble("key-refused"));
  assert.equal((await readServer(locked.origin, "right", AbortSignal.timeout(5000))).models.length, 2);
  await assert.rejects(readServer("http://127.0.0.1:1", undefined, AbortSignal.timeout(5000)), trouble("unreachable"));
});

test("serverProvider: Pi takes a server as its own provider: chat models with what the server said, decision models as classifiers", async () => {
  const runtime = await ModelRuntime.create({
    credentials: { read: async () => undefined, list: async () => [], modify: async () => {}, delete: async () => {} } as never,
  });
  const server = {
    id: serverId("My Ollama!", () => false),
    name: "My Ollama!",
    address: "http://127.0.0.1:9/v1",
    models: [
      { id: "a", kinds: ["chat" as const], contextWindow: 4096, images: true as const },
      { id: "b", kinds: ["chat" as const] },
      { id: "judge", kinds: ["decision" as const], contextWindow: 2048 },
    ],
  };
  assert.equal(server.id, "server-my-ollama");
  assert.equal(
    serverId("My Ollama", (id) => id === "server-my-ollama"),
    "server-my-ollama-2",
  );
  runtime.registerProvider(server.id, serverProvider(server));
  await runtime.refresh({ allowNetwork: false });
  const a = runtime.getModel(server.id, "a")!;
  assert.deepEqual([a.input, a.contextWindow, a.maxTokens, a.baseUrl], [["text", "image"], 4096, 4096, "http://127.0.0.1:9/v1"]);
  assert.equal(runtime.getModel(server.id, "b")!.contextWindow, 128_000);
  // No key needed: its models can be used as they are.
  assert.deepEqual(
    (await runtime.getAvailable(server.id)).map((m) => m.id),
    ["a", "b"],
  );
  const judge = runtime.getAllModels(server.id).find((m) => m.id === "judge")!;
  assert.deepEqual([judge.type, judge.api, judge.baseUrl], ["classifier", "typesafe-system-one", "http://127.0.0.1:9/v1"]);
  assert.equal(typeof runtime.getProvider(server.id)?.classify, "function");
});

test("serverProvider: a server's image models are Pi's image models, made over the OpenAI format, not chat", async (t) => {
  const swap = await modelServer(t);
  const runtime = await ModelRuntime.create({
    credentials: { read: async () => undefined, list: async () => [], modify: async () => {}, delete: async () => {} } as never,
  });
  const server = { id: "server-box", name: "Box", address: `${swap.origin}/v1`, models: [{ id: "sdxl", kinds: ["image" as const] }] };
  runtime.registerProvider(server.id, serverProvider(server));
  await runtime.refresh({ allowNetwork: false });
  // Not offered for chat.
  assert.deepEqual(
    (await runtime.getAvailable(server.id)).map((m) => m.id),
    [],
  );
  const sdxl = runtime.getAllModels(server.id).find((m) => m.id === "sdxl")!;
  assert.deepEqual([sdxl.type, sdxl.api], ["image", "openai-images"]);
  const made = await runtime.generateImages(sdxl as never, { input: [{ type: "text", text: "a lighthouse" }] });
  assert.equal(made.stopReason, "stop", made.errorMessage);
  assert.deepEqual(made.output, [{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }]);
  const sent = swap.seen.find((s) => s.path === "/v1/images/generations")!;
  assert.deepEqual([sent.body?.model, sent.body?.prompt, sent.body?.response_format], ["sdxl", "a lighthouse", "b64_json"]);
});

test("a server's image model that fails says why in words, by the server's own name", async () => {
  const server = { id: "server-box", name: "Box", address: "http://box/v1", models: [{ id: "sd", kinds: ["image" as const] }] };
  const { generateImages } = serverProvider(server).images!["openai-images"]!;
  const model = { id: "sd", provider: server.id, api: "openai-images", baseUrl: server.address };
  const draw = async (send: () => Promise<Response>, signal?: AbortSignal) => {
    const made = await generateImages(model as never, { input: [{ type: "text", text: "a lighthouse" }] }, {
      fetch: send,
      ...(signal ? { signal } : {}),
    } as never);
    return [made.stopReason, made.errorMessage];
  };
  const answers = (status: number, body: string) => draw(async () => new Response(body, { status }));
  const throws = (error: unknown) =>
    draw(async () => {
      throw error;
    });
  assert.deepEqual(await answers(500, "<html><title>500</title></html>"), ["error", "Box couldn't do that with sd (500). Try again."]);
  assert.deepEqual(await answers(401, "{}"), ["error", "Box refused the key: check it in Settings › Providers & models."]);
  assert.deepEqual(await answers(404, "{}"), ["error", "Box doesn't have sd: choose another model."]);
  assert.deepEqual(await answers(200, "<html>hi"), ["error", "Box gave an answer PiSpark couldn't read. Try again."]);
  assert.deepEqual(await answers(200, '{"data":[]}'), ["error", "Box returned no image."]);
  assert.deepEqual(await throws(new TypeError("fetch failed")), ["error", "Box couldn't be reached. Try again."]);
  // Our own limit, and the one `fetch` has.
  const late = ["error", "Box didn't answer in time. Try again."];
  assert.deepEqual(await throws(new DOMException("timed out", "TimeoutError")), late);
  const headers = Object.assign(new Error("Headers Timeout Error"), { name: "HeadersTimeoutError" });
  assert.deepEqual(await throws(new TypeError("fetch failed", { cause: headers })), late);
  // Stopped by the person: not a failure of the server.
  const stop = new AbortController();
  const [reason] = await draw(async () => {
    stop.abort();
    throw stop.signal.reason;
  }, stop.signal);
  assert.equal(reason, "aborted");
});

test("an image gets five minutes, where other requests get one", async (t) => {
  const limits: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    limits.push(ms);
    return new AbortController().signal;
  });
  const server = { id: "server-box", name: "Box", address: "http://box/v1", models: [{ id: "sd", kinds: ["image" as const] }] };
  const { generateImages } = serverProvider(server).images!["openai-images"]!;
  const model = { id: "sd", provider: server.id, api: "openai-images", baseUrl: server.address };
  await generateImages(model as never, { input: [{ type: "text", text: "a lighthouse" }] }, {
    fetch: async () => Response.json({ data: [] }),
  } as never);
  assert.deepEqual(limits, [300_000]);
});

async function settingsFixture(t: { after: (fn: () => unknown) => void }) {
  const root = await mkdtemp(join(tmpdir(), "pispark-servers-"));
  const f = await localProviderSettings(root);
  const auth = new ProviderAuth(f.settings);
  const owned: (() => Promise<void>)[] = [];
  t.after(async () => {
    for (const cleanup of owned) await cleanup();
    await auth.shutdown();
    await f.settings.close();
    await rm(root, { recursive: true, force: true });
  });
  return { ...f, auth, owned };
}
/** Answers each step of connecting a server in turn: the question it asks, what to say. */
async function connect(auth: ProviderAuth, answers: [RegExp, string][]) {
  const c = await auth.startServer();
  for (const [question, answer] of answers) {
    await eventually(() => !!auth.observe(c.id, c.token).prompt && question.test(auth.observe(c.id, c.token).prompt!.message));
    auth.respond(c.id, c.token, auth.observe(c.id, c.token).prompt!.id, answer);
  }
  await eventually(() => auth.observe(c.id, c.token).state !== "pending");
  return auth.observe(c.id, c.token);
}

test("ProviderSettings: a server is connected in steps, its models join the picker, and a session runs on one", async (t) => {
  const f = await settingsFixture(t);
  const server = await modelServer(t);
  // Nothing there first: the step says why and asks again.
  const c = await f.auth.startServer();
  await eventually(() => f.auth.observe(c.id, c.token).prompt?.message === "Server address");
  f.auth.respond(c.id, c.token, f.auth.observe(c.id, c.token).prompt!.id, "http://127.0.0.1:1");
  await eventually(() => f.auth.observe(c.id, c.token).events.some((e) => e.type === "info" && /Nothing answered/.test(e.message)));
  await eventually(() => f.auth.observe(c.id, c.token).prompt?.message === "Server address");
  f.auth.respond(c.id, c.token, f.auth.observe(c.id, c.token).prompt!.id, server.origin);
  await eventually(() => /call it/.test(f.auth.observe(c.id, c.token).prompt?.message ?? ""));
  const naming = f.auth.observe(c.id, c.token);
  assert.equal(naming.prompt?.type === "text" && naming.prompt.placeholder, "llama.cpp");
  assert.ok(naming.events.some((e) => e.type === "info" && e.message === `Found 2 models at ${server.origin}/v1.`));
  f.auth.respond(c.id, c.token, naming.prompt!.id, "");
  await eventually(() => f.auth.observe(c.id, c.token).state === "saved");

  const info = (await f.settings.catalog()).providers.find((p) => p.id === "server-llama-cpp")!;
  assert.equal(info.name, "llama.cpp");
  assert.deepEqual(info.server, { address: `${server.origin}/v1`, kind: "llamacpp" });
  assert.deepEqual(info.offers, ["chat"]);
  assert.deepEqual(
    info.models.map((m) => [m.id, m.available, m.input, m.contextWindow]),
    [
      ["small-chat", true, ["text", "image"], 8192],
      ["plain", true, ["text"], 128000],
    ],
  );
  const saved = JSON.parse(await readFile(join(f.root, "servers.json"), "utf8"));
  assert.equal(saved.servers[0].address, `${server.origin}/v1`);

  // Chosen as the default, a new session runs on it against the server.
  await f.settings.setDefault({ provider: "server-llama-cpp", id: "small-chat" });
  const sessions = new SessionRuntime({ home: join(f.root, "pispark") }, f.settings);
  f.owned.push(() => sessions.shutdown());
  const session = await sessions.create({ folder: f.root });
  await sessions.start(session.id, "hello").completion;
  const reply = sessions.items(session.id, {}).items.findLast((item) => item.role === "assistant")!;
  assert.equal(reply.parts.map((p) => ("text" in p ? p.text : "")).join(""), "Hello from your server");
  const sent = server.seen.find((s) => s.path === "/v1/chat/completions")!;
  assert.equal(sent.body?.model, "small-chat");
  assert.equal(sent.body?.store, undefined);
  assert.ok("max_tokens" in sent.body!);
});

test("ProviderSettings: a server's key is kept in Secrets; refreshing reads its models again; removing it leaves the secret", async (t) => {
  const f = await settingsFixture(t);
  const server = await modelServer(t, { key: "gateway-key" });
  const done = await connect(f.auth, [
    [/^Server address$/, server.origin],
    [/asks for a key/, "wrong-key"],
    [/asks for a key/, "gateway-key"],
    [/call it/, "My Gateway"],
  ]);
  assert.equal(done.state, "saved");
  assert.equal(f.secrets.field("MY_GATEWAY_API_KEY"), "gateway-key");
  let info = (await f.settings.catalog()).providers.find((p) => p.id === "server-my-gateway")!;
  assert.equal(info.secret, "MY_GATEWAY_API_KEY");
  assert.equal(info.source, "secret");
  assert.ok(!JSON.stringify(info).includes("gateway-key"));

  // Chosen, then gone from the server: refreshing takes it out of the person's list.
  await f.settings.setModels([{ provider: "server-my-gateway", id: "plain" }]);
  server.models = [{ id: "newer", object: "model" }];
  await f.settings.refresh("server-my-gateway");
  assert.deepEqual((await f.settings.catalog()).models, []);
  info = (await f.settings.catalog()).providers.find((p) => p.id === "server-my-gateway")!;
  assert.deepEqual(
    info.models.map((m) => m.id),
    ["newer"],
  );
  assert.equal(server.seen.findLast((s) => s.path === "/v1/models")?.authorization, "Bearer gateway-key");

  await f.settings.setModels([{ provider: "server-my-gateway", id: "newer" }]);
  await f.settings.logout("server-my-gateway");
  const after = await f.settings.catalog();
  assert.equal(
    after.providers.find((p) => p.id === "server-my-gateway"),
    undefined,
  );
  assert.deepEqual(after.models, []);
  assert.equal(f.secrets.field("MY_GATEWAY_API_KEY"), "gateway-key");
  assert.deepEqual(new ModelServers(f.root).list, []);
});

test("SessionRuntime: an open session switches to a server added after it opened, with its key from Secrets", async (t) => {
  const f = await settingsFixture(t);
  f.control.automatic = true;
  f.secrets.write("LOCAL_KEY", { fields: { value: "secret-test-key" } });
  await f.settings.setSecretKey("pispark-local-test", "LOCAL_KEY");
  await f.settings.setDefault({ provider: "pispark-local-test", id: "deterministic" });
  const sessions = new SessionRuntime({ home: join(f.root, "pispark") }, f.settings);
  f.owned.push(() => sessions.shutdown());
  const session = await sessions.create({ folder: f.root });
  await sessions.start(session.id, "first").completion;

  const server = await modelServer(t, { key: "box-key" });
  assert.equal(
    (
      await connect(f.auth, [
        [/^Server address$/, server.origin],
        [/asks for a key/, "box-key"],
        [/call it/, "Box"],
      ])
    ).state,
    "saved",
  );
  await sessions.configure(session.id, { model: { provider: "server-box", id: "plain" } });
  await sessions.start(session.id, "second").completion;
  const reply = sessions.items(session.id, {}).items.findLast((item) => item.role === "assistant")!;
  assert.equal(reply.parts.map((p) => ("text" in p ? p.text : "")).join(""), "Hello from your server");
  assert.equal(server.seen.findLast((s) => s.path === "/v1/chat/completions")?.authorization, "Bearer box-key");
});

test("ProviderSettings: a server with no chat models offers its others to extensions by kind", async (t) => {
  const f = await settingsFixture(t);
  const server = await modelServer(t);
  server.models = [
    { id: "ears", object: "model", owned_by: "llama-swap", meta: { llamaswap: { kind: "speech-to-text" } } },
    { id: "voice", object: "model", owned_by: "llama-swap", meta: { llamaswap: { kind: "text-to-speech" } } },
  ];
  assert.equal(
    (
      await connect(f.auth, [
        [/^Server address$/, server.origin],
        [/call it/, "Ears"],
      ])
    ).state,
    "saved",
  );
  const info = (await f.settings.catalog()).providers.find((p) => p.id === "server-ears")!;
  assert.deepEqual(info.models, []);
  assert.deepEqual(info.offers, ["automatic-speech-recognition", "text-to-speech"]);
  assert.deepEqual(
    (await f.settings.kinds.getAvailableOfType("automatic-speech-recognition")).map((m) => `${m.provider}/${m.id}`),
    ["server-ears/ears"],
  );
});
