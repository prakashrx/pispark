import { randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { ProviderConfig } from "@earendil-works/pi-coding-agent";
import type { AuthInteraction } from "@earendil-works/pi-ai";
import { ProviderError } from "./provider-errors.js";
import { SERVER_PREFIX, type ServerKind } from "../../contract/provider-protocol.js";

/**
 * The person's own model servers: anything that speaks the OpenAI format at an address (Ollama,
 * LM Studio, vLLM, llama.cpp, a LiteLLM gateway). Each is a provider in Pi's own shape, the one
 * `models.json` and `pi.registerProvider` take, registered in code wherever a model runtime is made.
 * The address is reached from the server PiSpark runs on.
 */
export interface ModelServer {
  /** The provider's id: `server-` and the name it was added with (`SERVER_PREFIX`), so it never takes one of Pi's. */
  id: string;
  name: string;
  /** Where its OpenAI-format API is, such as `http://localhost:11434/v1`. */
  address: string;
  /** The software it runs, when PiSpark knows it: its logo. */
  kind?: ServerKind;
  models: ServerModel[];
}
/** A model as the server describes it; what it doesn't say is left out. */
export interface ServerModel {
  id: string;
  contextWindow?: number;
  images?: true;
}

const MAX_MODELS = 512;
/** Pi's own defaults for a model `models.json` says nothing more of. */
const CONTEXT = 128_000;
const OUTPUT = 16_384;
const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** The server as Pi's provider: chat models over the OpenAI format, sent the way every such server takes. */
export function serverProvider(server: ModelServer): ProviderConfig {
  return {
    name: server.name,
    baseUrl: server.address,
    api: "openai-completions",
    // A key chosen from Secrets is given to Pi as a runtime key and wins; a server without one gets
    // this stand-in, as Pi's docs give Ollama, so its models can be used.
    apiKey: "none",
    models: server.models.map((m) => {
      const contextWindow = m.contextWindow ?? CONTEXT;
      return {
        id: m.id,
        name: m.id,
        reasoning: false,
        input: m.images ? ["text", "image"] : ["text"],
        cost: ZERO,
        contextWindow,
        maxTokens: Math.min(OUTPUT, contextWindow),
        // What every such server takes: no `store`, a plain system message, and `max_tokens`.
        compat: { supportsStore: false, supportsDeveloperRole: false, maxTokensField: "max_tokens" as const },
      };
    }),
  };
}

/**
 * The addresses to try for what the person typed: theirs as it is, and with `/v1` when it has no
 * path, since most servers keep the OpenAI format there (`http://localhost:11434` is Ollama's).
 */
export function addressesOf(input: string): string[] {
  const text = input.trim();
  if (!text || text.length > 2048) throw new ProviderError("server-address");
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    throw new ProviderError("server-address");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname)
    throw new ProviderError("server-address");
  url.hash = "";
  url.search = "";
  const base = url.href.replace(/\/+$/, "");
  return url.pathname === "/" ? [`${base}/v1`, base] : [base];
}

/** Why a server's models couldn't be read, in words the person can act on. */
export type ServerTrouble = "unreachable" | "needs-key" | "key-refused" | "no-list" | "refused";
export class ServerError extends ProviderError {
  constructor(
    readonly trouble: ServerTrouble,
    readonly detail = "",
  ) {
    super(`server-${trouble}`);
  }
}

type Fetch = typeof fetch;
async function getJson(fetcher: Fetch, url: string, key: string | undefined, signal: AbortSignal, body?: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(url, {
      method: body ? "POST" : "GET",
      headers: {
        accept: "application/json",
        ...(key ? { authorization: `Bearer ${key}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
      redirect: "error",
    });
  } catch (error) {
    if (signal.aborted) throw error;
    const cause = (error as { cause?: { code?: string; message?: string } }).cause;
    throw new ServerError("unreachable", cause?.code ?? cause?.message ?? "");
  }
  if (response.status === 401 || response.status === 403) throw new ServerError(key ? "key-refused" : "needs-key");
  if (response.status === 404 || response.status === 405) throw new ServerError("no-list");
  if (!response.ok) throw new ServerError("refused", String(response.status));
  const text = await response.text();
  if (text.length > 4 * 1024 * 1024) throw new ServerError("refused", "too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new ServerError("no-list");
  }
}

const positive = (value: unknown) => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : undefined);
/**
 * What one entry of a server's model list says, read from the fields servers use: llama.cpp and
 * OpenRouter (`context_length`, `architecture.input_modalities`), vLLM (`max_model_len`).
 */
function modelOf(entry: unknown): ServerModel | undefined {
  if (!entry || typeof entry !== "object") return undefined;
  const e = entry as Record<string, unknown>;
  if (typeof e.id !== "string" || !e.id || e.id.length > 256 || !chats(e)) return undefined;
  const contextWindow = positive(e.context_length) ?? positive(e.max_model_len) ?? positive(e.context_window);
  const inputs = (e.architecture as { input_modalities?: unknown } | undefined)?.input_modalities;
  return {
    id: e.id,
    ...(contextWindow ? { contextWindow } : {}),
    ...(Array.isArray(inputs) && inputs.includes("image") ? { images: true } : {}),
  };
}
/** What a model is for, where its list says something other than chat (embeddings, reranking, speech). */
const NOT_CHAT = /embed|rerank|speech|transcri|audio/i;
/**
 * Whether a listed model chats, by what its entry says of itself: a kind (`type`, llama-swap's
 * `meta.llamaswap.kind`) that names another job, or outputs without text. Saying nothing means chat.
 */
function chats(e: Record<string, unknown>): boolean {
  const said = [e.type, e.kind, (e.meta as { llamaswap?: { kind?: unknown } } | undefined)?.llamaswap?.kind];
  if (said.some((kind) => typeof kind === "string" && NOT_CHAT.test(kind))) return false;
  const outputs = (e.architecture as { output_modalities?: unknown } | undefined)?.output_modalities;
  return !Array.isArray(outputs) || outputs.includes("text");
}

/** The server software PiSpark knows, by its id (the one its logo has), with its name. */
const KINDS: Record<ServerKind, string> = {
  ollama: "Ollama",
  lmstudio: "LM Studio",
  vllm: "vLLM",
  llamacpp: "llama.cpp",
  llamaswap: "llama-swap",
};
/**
 * Which software a server runs: by the owner its model list names, else Ollama by its own list of
 * models (each with a digest; other servers answer Ollama's simpler addresses too, llama-swap its version).
 */
async function kindOf(fetcher: Fetch, origin: string, owner: unknown, signal: AbortSignal): Promise<ServerKind | undefined> {
  if (owner === "llamacpp") return "llamacpp";
  if (owner === "vllm") return "vllm";
  if (owner === "organization_owner") return "lmstudio";
  if (owner === "llama-swap") return "llamaswap";
  try {
    const tags = (await getJson(fetcher, `${origin}/api/tags`, undefined, signal)) as { models?: { digest?: unknown }[] };
    return Array.isArray(tags?.models) && tags.models.every((m) => typeof m?.digest === "string") ? "ollama" : undefined;
  } catch {
    return undefined;
  }
}
/** A context length to use: the one a model runs with now, else the one it was made for. */
const contextOf = (running: unknown, made: unknown) => positive(running) ?? positive(made);
/**
 * What Ollama and LM Studio say of their models in their own APIs, since their OpenAI-format lists
 * give only names: which chat (embedding models are left out), which see images, and the context
 * each runs with. Undefined when the API doesn't answer as expected.
 */
const DETAILS: Partial<
  Record<
    ServerKind,
    (
      fetcher: Fetch,
      origin: string,
      models: ServerModel[],
      key: string | undefined,
      signal: AbortSignal,
    ) => Promise<ServerModel[] | undefined>
  >
> = {
  async ollama(fetcher, origin, models, key, signal) {
    const running = (await getJson(fetcher, `${origin}/api/ps`, key, signal).catch(() => ({}))) as {
      models?: { name?: unknown; context_length?: unknown }[];
    };
    const shown = await Promise.all(
      models.slice(0, 64).map(async (m) => {
        try {
          const show = (await getJson(fetcher, `${origin}/api/show`, key, signal, { model: m.id })) as {
            capabilities?: unknown;
            model_info?: Record<string, unknown>;
          };
          const can = Array.isArray(show.capabilities) ? show.capabilities : [];
          if (can.length && !can.includes("completion")) return undefined;
          const made = Object.entries(show.model_info ?? {}).find(([k]) => k.endsWith(".context_length"))?.[1];
          const now = running.models?.find((r) => r.name === m.id)?.context_length;
          const contextWindow = contextOf(now, made);
          return { ...m, ...(contextWindow ? { contextWindow } : {}), ...(can.includes("vision") ? { images: true as const } : {}) };
        } catch {
          return m;
        }
      }),
    );
    return [...shown.filter((m): m is ServerModel => !!m), ...models.slice(64)];
  },
  async lmstudio(fetcher, origin, models, key, signal) {
    const own = (await getJson(fetcher, `${origin}/api/v1/models`, key, signal)) as {
      models?: {
        key?: unknown;
        type?: unknown;
        max_context_length?: unknown;
        loaded_instances?: { config?: { context_length?: unknown } }[];
        capabilities?: { vision?: unknown };
      }[];
    };
    if (!Array.isArray(own?.models)) return undefined;
    return models.flatMap((m) => {
      const found = own.models!.find((o) => o.key === m.id);
      if (!found) return [m];
      if (typeof found.type === "string" && found.type.startsWith("embedding")) return [];
      const contextWindow = contextOf(found.loaded_instances?.[0]?.config?.context_length, found.max_context_length);
      return [
        { ...m, ...(contextWindow ? { contextWindow } : {}), ...(found.capabilities?.vision === true ? { images: true as const } : {}) },
      ];
    });
  },
};

/** What a server says of itself: its OpenAI-format address, its chat models, and which software it runs. */
export async function readServer(
  input: string,
  key: string | undefined,
  signal: AbortSignal,
  fetcher: Fetch = fetch,
): Promise<{ address: string; models: ServerModel[]; kind?: ServerKind }> {
  let first: ServerError | undefined;
  for (const address of addressesOf(input)) {
    try {
      const list = (await getJson(fetcher, `${address}/models`, key, signal)) as { data?: unknown } | unknown[];
      const entries = Array.isArray(list) ? list : Array.isArray(list?.data) ? list.data : undefined;
      if (!entries) throw new ServerError("no-list");
      const models = entries
        .slice(0, MAX_MODELS)
        .map(modelOf)
        .filter((m): m is ServerModel => !!m);
      const origin = new URL(address).origin;
      const kind = await kindOf(fetcher, origin, (entries[0] as { owned_by?: unknown } | undefined)?.owned_by, signal);
      const detailed = kind && (await DETAILS[kind]?.(fetcher, origin, models, key, signal).catch(() => undefined));
      return { address, models: detailed || models, ...(kind ? { kind } : {}) };
    } catch (error) {
      if (!(error instanceof ServerError)) throw error;
      // A key matters more than a path: the first answer that asks for one is the one to give.
      if (error.trouble === "needs-key" || error.trouble === "key-refused") throw error;
      first ??= error;
    }
  }
  throw first!;
}

/** A provider id for a new server: `server-` and its name, made unique among `taken`. */
export function serverId(name: string, taken: (id: string) => boolean): string {
  const slug =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "server";
  let id = `${SERVER_PREFIX}${slug}`;
  for (let n = 2; taken(id); n++) id = `${SERVER_PREFIX}${slug}-${n}`;
  return id;
}

/** What a trouble means, said while connecting. */
export function troubleWords(error: ServerError, address: string): string {
  switch (error.trouble) {
    case "unreachable":
      return `Nothing answered at ${address} from the computer PiSpark runs on${error.detail ? ` (${error.detail})` : ""}. Is the server running, and is the address right?`;
    case "no-list":
      return `${address} answered, but not with a list of models in the OpenAI format.`;
    case "refused":
      return `${address} refused to list its models${error.detail ? ` (${error.detail})` : ""}.`;
    case "key-refused":
      return "The server refused that key.";
    case "needs-key":
      return "This server asks for a key.";
  }
}

function savedModel(value: unknown): ServerModel | undefined {
  const m = value as Partial<ServerModel> | undefined;
  if (typeof m?.id !== "string" || !m.id || m.id.length > 256) return undefined;
  const contextWindow = positive(m.contextWindow);
  return { id: m.id, ...(contextWindow ? { contextWindow } : {}), ...(m.images === true ? { images: true } : {}) };
}

/** The servers, kept in `providers/servers.json`. */
export class ModelServers {
  list: ModelServer[] = [];
  constructor(private readonly root: string) {}
  private get path() {
    return join(this.root, "servers.json");
  }
  get(id: string) {
    return this.list.find((s) => s.id === id);
  }
  async load() {
    try {
      const text = await readFile(this.path, "utf8");
      if (text.length > 8 * 1024 * 1024) throw new Error();
      const data = JSON.parse(text);
      if (data.version !== 1 || !Array.isArray(data.servers)) throw new Error();
      this.list = (data.servers as unknown[]).flatMap((s) => {
        const v = s as Partial<ModelServer>;
        if (
          typeof v?.id !== "string" ||
          !/^server-[a-z0-9-]{1,48}$/.test(v.id) ||
          typeof v.name !== "string" ||
          typeof v.address !== "string"
        )
          return [];
        if (!Array.isArray(v.models)) return [];
        return [
          {
            id: v.id,
            name: v.name.slice(0, 80),
            address: v.address,
            ...(typeof v.kind === "string" && v.kind in KINDS ? { kind: v.kind } : {}),
            models: v.models.map(savedModel).filter((m): m is ServerModel => !!m),
          },
        ];
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new ProviderError("provider-storage");
    }
  }
  /** Adds the server, or replaces the one with its id. */
  async put(server: ModelServer) {
    await this.save([...this.list.filter((s) => s.id !== server.id), server]);
  }
  async remove(id: string) {
    await this.save(this.list.filter((s) => s.id !== id));
  }
  private async save(next: ModelServer[]) {
    const temporary = join(this.root, `servers-${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, "wx", 0o600);
      try {
        await file.writeFile(JSON.stringify({ version: 1, servers: next }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, this.path);
      this.list = next;
    } catch {
      throw new ProviderError("provider-storage");
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
}

/**
 * Connecting a server, as the steps of a sign-in: its address (asked again until it answers), a
 * key when it asks for one, and a name. Resolves with what to add; nothing is saved here.
 */
export async function askForServer(
  interaction: AuthInteraction & { signal: AbortSignal },
  fetcher: Fetch = fetch,
): Promise<{ name: string; address: string; models: ServerModel[]; kind?: ServerKind; key?: string }> {
  for (;;) {
    const typed = (await interaction.prompt({ type: "text", message: "Server address", placeholder: "http://localhost:11434" })).trim();
    let shown = typed;
    try {
      shown = addressesOf(typed)[0]!;
      interaction.notify({ type: "progress", message: `Asking ${shown} for its models…` });
      let key: string | undefined;
      let found: Awaited<ReturnType<typeof readServer>> | undefined;
      while (!found) {
        try {
          found = await readServer(typed, key, AbortSignal.any([interaction.signal, AbortSignal.timeout(15_000)]), fetcher);
        } catch (error) {
          if (!(error instanceof ServerError) || (error.trouble !== "needs-key" && error.trouble !== "key-refused")) throw error;
          if (error.trouble === "key-refused") interaction.notify({ type: "info", message: troubleWords(error, shown) });
          key = (await interaction.prompt({ type: "secret", message: "This server asks for a key. It's kept in your Secrets." })).trim();
          if (!key) throw new ServerError("needs-key");
        }
      }
      const suggested = found.kind ? KINDS[found.kind] : new URL(found.address).host;
      const count = found.models.length;
      interaction.notify({
        type: "info",
        message: count ? `Found ${count} model${count === 1 ? "" : "s"} at ${found.address}.` : `${found.address} lists no models yet.`,
      });
      const name = (await interaction.prompt({ type: "text", message: "What should PiSpark call it?", placeholder: suggested }))
        .trim()
        .slice(0, 80);
      return {
        name: name || suggested,
        address: found.address,
        models: found.models,
        ...(found.kind ? { kind: found.kind } : {}),
        ...(key ? { key } : {}),
      };
    } catch (error) {
      if (interaction.signal.aborted) throw error;
      if (error instanceof ServerError) interaction.notify({ type: "info", message: troubleWords(error, shown) });
      else if (error instanceof ProviderError && error.code === "server-address")
        interaction.notify({ type: "info", message: "That isn't an address. It looks like http://localhost:11434." });
      else throw error;
    }
  }
}
