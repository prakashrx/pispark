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
    "Provider operations are disabled on this host: install an owner-approved security-patched Node runtime bundling undici >=6.29.1 <7, >=7.30.1 <8, or >=8.12.2. No credentials were requested.",
  "provider-configuration":
    "Native model configuration or catalog restoration failed. Ask the host owner to check its configuration and cache, then refresh or restart. Model selection is disabled; private error details are not returned.",
  "provider-storage":
    "PiSpark could not read or save its private settings. Check host storage permissions; no successful save is confirmed.",
  "provider-unavailable":
    "This model or provider is unavailable. Connect its provider or ask the host owner to review configuration. The saved choice was not replaced.",
  "no-default-model": "There's no default model yet. Choose your models in Settings › Providers & models.",
  "default-unavailable":
    "Your default model isn't available: its provider may be signed out, or the model is gone. Choose another model, or sign in again in Settings › Providers & models.",
  "agent-model-unavailable":
    "This agent's model isn't available: its provider may be signed out, or the model is gone. Choose another model, or sign in again in Settings › Providers & models.",
  "provider-busy": "Another provider operation is still running. Wait for it to finish.",
  "auth-invalid": "This sign-in prompt is no longer current or is owned by another client. Close and start again.",
  "auth-limit": "Sign-in capacity or time limit reached. Close this dialog and try again later.",
  "provider-failed":
    "The native provider operation failed. It may require a host-local browser or callback port; use Pi's manual prompt when offered. No successful save is confirmed.",
  "server-unreachable":
    "PiSpark couldn't reach this server. Check that it's running and that its address works from the computer PiSpark runs on.",
  "server-needs-key": "This server asks for a key. Choose its key from your Secrets.",
  "server-key-refused": "The server refused its key. Choose the right key from your Secrets.",
  "server-no-list": "The server answered, but not with a list of models in the OpenAI format.",
  "server-refused": "The server refused to list its models.",
  "server-address": "That isn't a server address. It looks like http://localhost:11434.",
  "removed-sync-failed":
    "Stored credentials were removed, but local synchronization failed. Reload status before continuing. Provider grants and host configuration are unchanged.",
};
