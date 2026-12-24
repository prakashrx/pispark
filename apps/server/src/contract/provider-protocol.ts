/** Safe browser projections only. Never return SDK provider/model/credential objects. */
import type { ThinkingLevel } from "./agent-protocol.js";
import type { ModelKind } from "./extension.js";

/** What a provider's models do: Pi's own kinds, and those PiSpark provides (`ModelKind`). */
export type Offer = "chat" | "image" | "classifier" | ModelKind;
/** The person's own model servers are providers whose ids start so: none of Pi's does. */
export const SERVER_PREFIX = "server-";
export const isServer = (provider: string) => provider.startsWith(SERVER_PREFIX);
/** The server software PiSpark knows (by the id its logo has). */
export type ServerKind = "ollama" | "lmstudio" | "vllm" | "llamacpp" | "llamaswap";
export interface ModelChoice {
  provider: string;
  id: string;
}
export interface CatalogModel {
  id: string;
  name: string;
  input: string[];
  reasoning: boolean;
  contextWindow: number;
  available: boolean;
  /** The thinking levels it takes (Pi's own list); just `off` for a model that doesn't think. */
  thinking: ThinkingLevel[];
}
/** One of the person's own models: only these are offered when a model is chosen. */
export interface YourModel extends ModelChoice {
  /** The thinking level it starts at, when it has one of its own. */
  thinking?: ThinkingLevel;
}
export interface ProviderInfo {
  id: string;
  name: string;
  /**
   * How it signs in. `keyOnly`: its API-key sign-in asks for the key and nothing else, so the key
   * is kept in Secrets; otherwise Pi's own steps run (a key with an account or region, say).
   */
  methods: { type: "api_key" | "oauth"; label: string; interactive: boolean; keyOnly?: true }[];
  models: CatalogModel[];
  /** What its models do, chat first. */
  offers: Offer[];
  configured: boolean;
  stored: boolean;
  source: "stored" | "host" | "none" | "secret";
  /** The secret its API key comes from (Settings › Secrets), when one is chosen. */
  secret?: string;
  /** The chosen secret isn't there: the provider has no key until it is. */
  secretMissing?: true;
  /** A saved sign-in that no longer works (checked when asked: `GET /api/providers?check`). */
  health?: "expired";
  /** One of the person's own servers (Ollama, LM Studio…): where PiSpark reaches it, and the software it runs when known. */
  server?: { address: string; kind?: ServerKind };
}
export interface ProviderCatalog {
  providers: ProviderInfo[];
  /** Always one of `models` when there are any. */
  defaultModel: ModelChoice | null;
  /** The person's models, in their order (stored as Pi's `enabledModels`). */
  models: YourModel[];
  networkBlocked: boolean;
}
/** Where the person's browser is during a sign-in: on the PiSpark computer, or another device. */
export type SignInWhere = "here" | "elsewhere";
export type AuthPromptView = { id: string; message: string } & (
  | {
      type: "text" | "secret" | "manual_code";
      placeholder?: string;
      /** A question most people answer the same way: shown as `link`, answered with `answer` unless opened. */
      quiet?: { link: string; answer: string };
    }
  | {
      type: "select";
      options: { id: string; label: string; description?: string }[];
      /** The option that suits where the browser is (a choice of sign-in methods); a recommendation only. */
      recommended?: string;
    }
);
export type AuthEventView =
  | {
      type: "info" | "progress";
      message: string;
      links?: { url: string; label?: string }[];
    }
  | { type: "auth_url"; url: string; instructions?: string }
  | {
      type: "device_code";
      userCode: string;
      verificationUri: string;
      expiresInSeconds?: number;
    };
export interface AuthView {
  id: string;
  provider: string;
  method: "api_key" | "oauth";
  where: SignInWhere;
  state: "pending" | "saved" | "saved-sync-failed" | "cancelled" | "failed";
  prompt?: AuthPromptView;
  events: AuthEventView[];
}
export const providerErrorMessages: Record<string, string> = {
  "network-blocked":
    "PiSpark won't reach providers from here: the Node it runs on has a known security problem. Update PiSpark, which brings a safe one. Nothing was sent.",
  "provider-configuration":
    "PiSpark couldn't load its providers and models. Restart PiSpark; if it happens again, its log says why. Until then models can't be chosen.",
  "provider-storage":
    "PiSpark couldn't read or save its settings in its data folder. Check that it can write there. This may not have been saved.",
  "provider-unavailable":
    "This model or provider isn't available. Connect its provider in Settings › Providers & models. Your choice wasn't changed.",
  "no-default-model": "There's no default model yet. Choose your models in Settings › Providers & models.",
  "default-unavailable":
    "Your default model isn't available: its provider may be signed out, or the model is gone. Choose another model, or sign in again in Settings › Providers & models.",
  "agent-model-unavailable":
    "This agent's model isn't available: its provider may be signed out, or the model is gone. Choose another model, or sign in again in Settings › Providers & models.",
  "provider-busy": "Another sign-in or change is still running. Wait for it to finish.",
  "auth-invalid": "This sign-in has ended, or belongs to another window. Close it and start again.",
  "auth-limit": "Too many sign-ins at once, or this one took too long. Close it and try again in a moment.",
  "provider-failed":
    "The sign-in didn't finish. If the provider's page can't come back to PiSpark, choose another way to sign in when one is offered. This may not have been saved.",
  "server-unreachable":
    "PiSpark couldn't reach this server. Check that it's running and that its address works from the computer PiSpark runs on.",
  "server-needs-key": "This server asks for a key. Choose its key from your Secrets.",
  "server-key-refused": "The server refused its key. Choose the right key from your Secrets.",
  "server-no-list": "The server answered, but not with a list of models in the OpenAI format.",
  "server-refused": "The server refused to list its models.",
  "server-address": "That isn't a server address. It looks like http://localhost:11434.",
  "removed-sync-failed":
    "Signed out, but PiSpark couldn't refresh its list. Press Reload status before carrying on. Access you gave at the provider is unchanged.",
};
