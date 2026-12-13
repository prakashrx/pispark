/**
 * Providers' logos, as SVG files from LobeHub's icons (github.com/lobehub/lobe-icons, MIT): in the
 * brand's colours where it has them, otherwise drawn in the text colour. A provider without one
 * shows its initial.
 */
import type { ServerKind } from "../../../../server/src/contract/provider-protocol";

const files = import.meta.glob<string>("./logos/*.svg", { query: "?raw", import: "default", eager: true });
const svg = (name: string) => files[`./logos/${name}.svg`]!;

/** By Pi's provider id. */
export const LOGOS: Record<string, string> = {
  "amazon-bedrock": svg("bedrock-color"),
  "ant-ling": svg("ling-color"),
  anthropic: svg("anthropic"),
  azure: svg("azure-color"),
  baseten: svg("baseten"),
  cerebras: svg("cerebras-color"),
  "cloudflare-ai-gateway": svg("cloudflare-color"),
  "cloudflare-workers-ai": svg("cloudflare-color"),
  deepseek: svg("deepseek-color"),
  fireworks: svg("fireworks-color"),
  "github-copilot": svg("githubcopilot"),
  "google-vertex": svg("vertexai-color"),
  google: svg("google-color"),
  groq: svg("groq"),
  huggingface: svg("huggingface-color"),
  "kimi-coding": svg("kimi-color"),
  meta: svg("meta-color"),
  minimax: svg("minimax-color"),
  "minimax-cn": svg("minimax-color"),
  mistral: svg("mistral-color"),
  moonshotai: svg("moonshot"),
  "moonshotai-cn": svg("moonshot"),
  nvidia: svg("nvidia-color"),
  "openai-codex": svg("codex-color"),
  openai: svg("openai"),
  opencode: svg("opencode"),
  "opencode-go": svg("opencode"),
  openrouter: svg("openrouter-color"),
  "qwen-token-plan": svg("qwen-color"),
  "qwen-token-plan-cn": svg("qwen-color"),
  "qwen-token-plan-individual": svg("qwen-color"),
  "qwen-token-plan-individual-cn": svg("qwen-color"),
  together: svg("together-color"),
  "vercel-ai-gateway": svg("vercel"),
  xai: svg("xai"),
  xiaomi: svg("xiaomimimo"),
  "xiaomi-token-plan-ams": svg("xiaomimimo"),
  "xiaomi-token-plan-cn": svg("xiaomimimo"),
  "xiaomi-token-plan-sgp": svg("xiaomimimo"),
  zai: svg("zai"),
  "zai-coding-cn": svg("zai"),
};

/** Your own servers' logos, by the software they run (those LobeHub has). */
export const SERVER_LOGOS: Partial<Record<ServerKind, string>> = {
  ollama: svg("ollama"),
  lmstudio: svg("lmstudio"),
  vllm: svg("vllm-color"),
};
