/**
 * What a pasted key looks like: the service it is for and the name it gets. Patterns follow the
 * shapes gitleaks' MIT-licensed rules know. A key that matches none is simply named by the person.
 */
const SHAPES: { test: RegExp; service: string; name: string }[] = [
  { test: /^sk-ant-/, service: "Anthropic", name: "ANTHROPIC_API_KEY" },
  { test: /^sk-or-/, service: "OpenRouter", name: "OPENROUTER_API_KEY" },
  { test: /^sk-(proj-)?[A-Za-z0-9_-]{20,}/, service: "OpenAI", name: "OPENAI_API_KEY" },
  { test: /^tvly-/, service: "Tavily", name: "TAVILY_API_KEY" },
  { test: /^(gh[pousr]_|github_pat_)/, service: "GitHub", name: "GITHUB_TOKEN" },
  { test: /^glpat-/, service: "GitLab", name: "GITLAB_TOKEN" },
  { test: /^xox[abpr]-/, service: "Slack", name: "SLACK_TOKEN" },
  { test: /^\d{6,}:[A-Za-z0-9_-]{30,}$/, service: "Telegram", name: "TELEGRAM_BOT_TOKEN" },
  { test: /^(sk|rk)_(live|test)_/, service: "Stripe", name: "STRIPE_KEY" },
  { test: /^AIza[0-9A-Za-z_-]{30,}/, service: "Google", name: "GOOGLE_API_KEY" },
  { test: /^gsk_/, service: "Groq", name: "GROQ_API_KEY" },
  { test: /^xai-/, service: "xAI", name: "XAI_API_KEY" },
  { test: /^hf_/, service: "Hugging Face", name: "HF_TOKEN" },
  { test: /^npm_/, service: "npm", name: "NPM_TOKEN" },
];

export const recognise = (value: string) => SHAPES.find((s) => s.test.test(value.trim()));

/** A name as secrets take it: upper case, letters, digits and `_`. */
export const secretName = (text: string) =>
  text
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .replace(/^[^A-Z]+/, "");
