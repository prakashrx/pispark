import { randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { ProviderConfig } from "@earendil-works/pi-coding-agent";
import type { AuthInteraction } from "@earendil-works/pi-ai";
import { typesafeSystemOneApi } from "@earendil-works/pi-ai/api/typesafe-system-one.lazy";
import { ProviderError } from "./provider-errors.js";
import { SERVER_PREFIX, type ServerKind } from "../../contract/provider-protocol.js";
import { ListError, readList, type Fetch, type Listed } from "../models/listing.js";
import { OPENAI_IMAGES, openAiImagesApi } from "../models/images.js";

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
/** The kinds of model Pi runs: chat, decision (classifier) and image. */
type PiKind = "chat" | "decision" | "image";
const isPiKind = (kind: unknown): kind is PiKind => kind === "chat" || kind === "decision" || kind === "image";
/**
 * One of a server's models Pi runs: a chat, decision or image model, or one that is several. Its
 * other models (speech, embeddings, reranking) reach extensions by kind (`pispark.models`).
 */
export interface ServerModel {
  id: string;
  kinds: PiKind[];
  contextWindow?: number;
  images?: true;
}
/** Pi's own defaults for a model `models.json` says nothing more of. */
const CONTEXT = 128_000;
const OUTPUT = 16_384;
const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/**
 * The server as Pi's provider: its chat models over the OpenAI format, sent the way every such
 * server takes, its decision models through Pi's own System One call (llama.cpp's `/v1/systemone`),
 * and its image models through the OpenAI format's `/images/generations`.
 */
export function serverProvider(server: ModelServer): ProviderConfig {
  const decides = server.models.some((m) => m.kinds.includes("decision"));
  const draws = server.models.some((m) => m.kinds.includes("image"));
  return {
    name: server.name,
    baseUrl: server.address,
    api: "openai-completions",
    // A key chosen from Secrets is given to Pi as a runtime key and wins; a server without one gets
    // this stand-in, as Pi's docs give Ollama, so its models can be used.
    apiKey: "none",
    ...(decides ? { classifiers: { "typesafe-system-one": typesafeSystemOneApi() } } : {}),
    ...(draws ? { images: { [OPENAI_IMAGES]: openAiImagesApi() } } : {}),
    models: server.models.flatMap((m) => {
      const contextWindow = m.contextWindow ?? CONTEXT;
      const input: ("text" | "image")[] = m.images ? ["text", "image"] : ["text"];
      const chat = {
        id: m.id,
        name: m.id,
        input,
        cost: ZERO,
        reasoning: false,
        contextWindow,
        maxTokens: Math.min(OUTPUT, contextWindow),
        // What every such server takes: no `store`, a plain system message, and `max_tokens`.
        compat: { supportsStore: false, supportsDeveloperRole: false, maxTokensField: "max_tokens" as const },
      };
      const decision = { id: m.id, name: m.id, input, cost: ZERO, type: "classifier" as const, api: "typesafe-system-one", contextWindow };
      const image = {
        id: m.id,
        name: m.id,
        input: ["text" as const],
        output: ["image" as const],
        cost: ZERO,
        type: "image" as const,
        api: OPENAI_IMAGES,
      };
      return [
        ...(m.kinds.includes("chat") ? [chat] : []),
        ...(m.kinds.includes("decision") ? [decision] : []),
        ...(m.kinds.includes("image") ? [image] : []),
      ];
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

/** The models of a server Pi runs, from all it lists: its chat, decision and image models. */
export const forPi = (models: Listed[]): ServerModel[] =>
  models.flatMap((m) => {
    const kinds = m.kinds.filter(isPiKind);
    if (!kinds.length) return [];
    return [{ id: m.id, kinds, ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}), ...(m.images ? { images: m.images } : {}) }];
  });

/** The server software PiSpark knows, by its id (the one its logo has), with its name. */
const SOFTWARE: Record<ServerKind, string> = {
  ollama: "Ollama",
  lmstudio: "LM Studio",
  vllm: "vLLM",
  llamacpp: "llama.cpp",
  llamaswap: "llama-swap",
};

/** What a server says of itself: its OpenAI-format address, all its models, and which software it runs. */
export async function readServer(
  input: string,
  key: string | undefined,
  signal: AbortSignal,
  fetcher: Fetch = fetch,
): Promise<{ address: string; models: Listed[]; kind?: ServerKind }> {
  let first: ListError | undefined;
  for (const address of addressesOf(input)) {
    try {
      const { models, software } = await readList(address, key, signal, { server: true, fetcher });
      return { address, models, ...(software ? { kind: software } : {}) };
    } catch (error) {
      if (!(error instanceof ListError)) throw error;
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
export function troubleWords(error: ListError, address: string): string {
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
  const kinds = Array.isArray(m.kinds) ? m.kinds.filter(isPiKind) : ["chat" as const];
  const contextWindow = Number.isSafeInteger(m.contextWindow) && m.contextWindow! > 0 ? m.contextWindow : undefined;
  return { id: m.id, kinds, ...(contextWindow ? { contextWindow } : {}), ...(m.images === true ? { images: true } : {}) };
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
            ...(typeof v.kind === "string" && v.kind in SOFTWARE ? { kind: v.kind } : {}),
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
): Promise<{ name: string; address: string; models: Listed[]; kind?: ServerKind; key?: string }> {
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
          if (!(error instanceof ListError) || (error.trouble !== "needs-key" && error.trouble !== "key-refused")) throw error;
          if (error.trouble === "key-refused") interaction.notify({ type: "info", message: troubleWords(error, shown) });
          key = (await interaction.prompt({ type: "secret", message: "This server asks for a key. It's kept in your Secrets." })).trim();
          if (!key) throw new ListError("needs-key");
        }
      }
      const suggested = found.kind ? SOFTWARE[found.kind] : new URL(found.address).host;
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
      if (error instanceof ListError) interaction.notify({ type: "info", message: troubleWords(error, shown) });
      else if (error instanceof ProviderError && error.code === "server-address")
        interaction.notify({ type: "info", message: "That isn't an address. It looks like http://localhost:11434." });
      else throw error;
    }
  }
}
