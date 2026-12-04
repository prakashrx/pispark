/**
 * What the sign-in screen knows about particular services, as data: how to say what you can sign in
 * with, and where a key comes from. A service missing here gets the plain words.
 */
const OFFERS: Record<string, string> = {
  anthropic: "Claude subscription or API key",
  openai: "API key",
  "openai-codex": "ChatGPT subscription",
  "github-copilot": "Copilot subscription",
  openrouter: "OpenRouter account or API key",
  xai: "xAI account or API key",
};
const KEY_PAGES: Record<string, string> = {
  anthropic: "https://console.anthropic.com/settings/keys",
  openai: "https://platform.openai.com/api-keys",
  google: "https://aistudio.google.com/apikey",
  mistral: "https://console.mistral.ai/api-keys",
  openrouter: "https://openrouter.ai/keys",
  groq: "https://console.groq.com/keys",
  xai: "https://console.x.ai",
  deepseek: "https://platform.deepseek.com/api_keys",
  opencode: "https://opencode.ai/auth",
  together: "https://api.together.ai/settings/api-keys",
  fireworks: "https://fireworks.ai/account/api-keys",
  cerebras: "https://cloud.cerebras.ai",
  huggingface: "https://huggingface.co/settings/tokens",
};

/** What a provider row says you can sign in with: known services in plain words, others from their methods. */
export function offerOf(id: string, methods: { type: "api_key" | "oauth"; interactive: boolean }[]): string {
  if (OFFERS[id]) return OFFERS[id];
  const key = methods.some((m) => m.type === "api_key" && m.interactive);
  const account = methods.some((m) => m.type === "oauth" && m.interactive);
  return account && key ? "Account or API key" : account ? "Sign in with your account" : key ? "API key" : "Set up on the computer";
}

/** Where the service hands out API keys, when known. */
export const keyPageOf = (id: string): string | undefined => KEY_PAGES[id];
