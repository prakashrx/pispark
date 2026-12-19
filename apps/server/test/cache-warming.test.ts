import { test } from "node:test";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { testHome } from "./fixtures/home.js";
import { eventually } from "./fixtures/local-provider.js";

// Pi asks extensions whether to warm the prompt cache each time a refresh is due: hearing it proves Pi still keeps it.
const PROBE = `
export default (pi) => {
  pi.on("cache_warming_decision", (event) => void (globalThis.__warmingDecisions ??= []).push(event.action));
};
`;
const decisions = () => ((globalThis as { __warmingDecisions?: string[] }).__warmingDecisions ??= []);
const call = (name: string, args: object) => `tool:${name}:${JSON.stringify(args)}`;

test("between messages Pi keeps the prompt cache warm: memory's reminder and PiSpark's own hooks don't stop it", async () => {
  const h = await testHome("pispark-warming-");
  h.provider.automatic = true;
  // A cache that lives 11 seconds: Pi's first refresh is due one second after a request.
  h.provider.promptCache = { short: 11 };
  const runtime = new SessionRuntime(h.configuration);
  try {
    await h.agent(
      "keeper",
      { name: "Keeper", resources: { extensions: ["bundled:memory", "local:probe"] } },
      { "extensions/probe/index.mjs": PROBE },
    );
    const folder = await h.folder("shop");
    const session = await runtime.create({ folder, agent: "keeper" });
    // A run that does work ends with memory's reminder, a custom message the model answers in the same run.
    await runtime.start(session.id, call("write", { path: `${folder}/stock.md`, content: "3 apples\n" })).completion;
    await runtime.start(session.id, "and now?").completion;
    decisions().length = 0;
    await eventually(() => decisions().length > 0, 5000);
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});
