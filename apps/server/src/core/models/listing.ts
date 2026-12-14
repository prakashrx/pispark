import { ProviderError } from "../runtime/provider-errors.js";
import type { ServerKind } from "../../contract/provider-protocol.js";
import { kindsOf, type Kind } from "./kinds.js";

/**
 * Reading a provider's list of models (`GET <address>/models`, the OpenAI format) and what each is
 * for. One request per provider, plus the few details Ollama and LM Studio keep in their own APIs;
 * a model is never called to find out.
 */

/** A model as its provider lists it; what the list doesn't say is left out. */
export interface Listed {
  id: string;
  name: string;
  kinds: Kind[];
  contextWindow?: number;
  images?: true;
  /** Voices it speaks with (text to speech), where the list names them. */
  voices?: string[];
}

/** Why a list couldn't be read, in words the person can act on. */
export type ListTrouble = "unreachable" | "needs-key" | "key-refused" | "no-list" | "refused";
export class ListError extends ProviderError {
  constructor(
    readonly trouble: ListTrouble,
    readonly detail = "",
  ) {
    super(`server-${trouble}`);
  }
}

export type Fetch = typeof fetch;
const MAX_MODELS = 1024;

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
    throw new ListError("unreachable", cause?.code ?? cause?.message ?? "");
  }
  if (response.status === 401 || response.status === 403) throw new ListError(key ? "key-refused" : "needs-key");
  if (response.status === 404 || response.status === 405) throw new ListError("no-list");
  if (!response.ok) throw new ListError("refused", String(response.status));
  const text = await response.text();
  if (text.length > 8 * 1024 * 1024) throw new ListError("refused", "too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new ListError("no-list");
  }
}

const positive = (value: unknown) => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : undefined);
type Entry = Record<string, unknown>;

/**
 * Which software serves a list, where PiSpark knows it: by the owner its models name, else Ollama
 * by its own list of models (each with a digest; other servers answer Ollama's simpler addresses
 * too, llama-swap its version).
 */
async function softwareOf(fetcher: Fetch, origin: string, owner: unknown, signal: AbortSignal): Promise<ServerKind | undefined> {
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

/**
 * What Ollama and LM Studio say of their models in their own APIs, since their OpenAI-format lists
 * give only names: what each is for, whether it sees images, and the context it runs with (else
 * the one it was made for), added to its entry in the words other lists use.
 */
const DETAILS: Partial<
  Record<ServerKind, (fetcher: Fetch, origin: string, entries: Entry[], key: string | undefined, signal: AbortSignal) => Promise<Entry[]>>
> = {
  async ollama(fetcher, origin, entries, key, signal) {
    const running = (await getJson(fetcher, `${origin}/api/ps`, key, signal).catch(() => ({}))) as {
      models?: { name?: unknown; context_length?: unknown }[];
    };
    return Promise.all(
      entries.map(async (e, index) => {
        if (index >= 64) return e;
        try {
          const show = (await getJson(fetcher, `${origin}/api/show`, key, signal, { model: e.id })) as {
            capabilities?: unknown;
            model_info?: Record<string, unknown>;
          };
          const made = Object.entries(show.model_info ?? {}).find(([k]) => k.endsWith(".context_length"))?.[1];
          const now = running.models?.find((r) => r.name === e.id)?.context_length;
          return { ...e, capabilities: show.capabilities, context_length: positive(now) ?? positive(made) };
        } catch {
          return e;
        }
      }),
    );
  },
  async lmstudio(fetcher, origin, entries, key, signal) {
    const own = (await getJson(fetcher, `${origin}/api/v1/models`, key, signal)) as {
      models?: {
        key?: unknown;
        type?: unknown;
        max_context_length?: unknown;
        loaded_instances?: { config?: { context_length?: unknown } }[];
        capabilities?: { vision?: unknown };
      }[];
    };
    if (!Array.isArray(own?.models)) return entries;
    return entries.map((e) => {
      const found = own.models!.find((o) => o.key === e.id);
      if (!found) return e;
      const context = positive(found.loaded_instances?.[0]?.config?.context_length) ?? positive(found.max_context_length);
      return { ...e, type: found.type, context_length: context, ...(found.capabilities?.vision === true ? { vision: true } : {}) };
    });
  },
};

/** One entry of a list as a model, read from the fields lists use. */
function listed(e: Entry): Listed | undefined {
  if (typeof e.id !== "string" || !e.id || e.id.length > 256) return undefined;
  const contextWindow = positive(e.context_length) ?? positive(e.max_model_len) ?? positive(e.context_window);
  const inputs = (e.architecture as { input_modalities?: unknown } | undefined)?.input_modalities;
  const capabilities = e.capabilities;
  const images =
    (Array.isArray(inputs) && inputs.includes("image")) ||
    e.vision === true ||
    (Array.isArray(capabilities) && capabilities.includes("vision"));
  const voices = Array.isArray(e.supported_voices)
    ? e.supported_voices.filter((v): v is string => typeof v === "string").slice(0, 256)
    : [];
  return {
    id: e.id,
    name: typeof e.name === "string" && e.name ? e.name.slice(0, 200) : e.id,
    kinds: kindsOf(e),
    ...(contextWindow ? { contextWindow } : {}),
    ...(images ? { images: true as const } : {}),
    ...(voices.length ? { voices } : {}),
  };
}

/**
 * A provider's models and what each is for, from its list at `address` (`<address>/models`, with
 * `query` where the provider needs one to list them all). For one of the person's own servers
 * (`server`), which software serves it too, and what that software keeps in its own API.
 */
export async function readList(
  address: string,
  key: string | undefined,
  signal: AbortSignal,
  { query = "", server = false, fetcher = fetch }: { query?: string; server?: boolean; fetcher?: Fetch } = {},
): Promise<{ models: Listed[]; software?: ServerKind }> {
  const list = (await getJson(fetcher, `${address}/models${query}`, key, signal)) as { data?: unknown } | unknown[];
  const raw = Array.isArray(list) ? list : Array.isArray(list?.data) ? list.data : undefined;
  if (!raw) throw new ListError("no-list");
  let entries = raw.slice(0, MAX_MODELS).filter((e): e is Entry => !!e && typeof e === "object");
  const origin = new URL(address).origin;
  const software = server ? await softwareOf(fetcher, origin, entries[0]?.owned_by, signal) : undefined;
  if (software && DETAILS[software]) entries = await DETAILS[software]!(fetcher, origin, entries, key, signal).catch(() => entries);
  return { models: entries.map(listed).filter((m): m is Listed => !!m), ...(software ? { software } : {}) };
}
