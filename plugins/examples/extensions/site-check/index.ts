import { extension, type Placed } from "@pispark/extension";
import { Type } from "typebox";

/**
 * Settings and work that runs on its own. What the extension needs from the person are Pi flags,
 * declared in package.json under `pispark.settings` so the agent's page asks for them (a secret is
 * picked from their Secrets and never reaches the conversation). A timer checks the site while the
 * session is open, stops with `pispark.signal`, says how it went in the agent's log, and shows the
 * result as a chip in the status line.
 */
export default extension((pi, pispark) => {
  pi.registerFlag("site-address", { type: "string", description: "The page to check" });
  pi.registerFlag("site-minutes", { type: "string", description: "Minutes between checks", default: "15" });
  pi.registerFlag("site-token", { type: "string", description: "A bearer token, for a page behind a sign-in" });

  let chip: Placed | undefined;

  /** One check. Flags are read each time: they are filled in after the extension loads, and can change. */
  async function check() {
    const address = String(pi.getFlag("site-address") ?? "");
    if (!/^https?:\/\//.test(address)) return { up: false, text: "Set the address to check on the agent's page." };
    const token = pi.getFlag("site-token");
    const started = Date.now();
    try {
      const response = await fetch(address, {
        method: "HEAD",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.any([pispark.signal, AbortSignal.timeout(10_000)]),
      });
      const result = { up: response.ok, text: `${response.status} in ${Date.now() - started} ms` };
      pispark.log(response.ok ? "info" : "warn", `${address}: ${result.text}`); // never the token
      return result;
    } catch (error) {
      pispark.log("error", `${address} did not answer`, { error: (error as Error).message });
      return { up: false, text: "No answer" };
    }
  }

  pi.registerTool({
    name: "site_check",
    label: "Check the site",
    description: "Check whether the configured web page answers, and how fast.",
    parameters: Type.Object({}),
    async execute() {
      const result = await check();
      chip?.update({ props: result });
      return { content: [{ type: "text", text: `${result.up ? "Up" : "Down"}: ${result.text}` }], details: result };
    },
  });

  pi.on("session_start", () => {
    chip = pispark.ui.place("session.status", {
      key: "site-check",
      component: new URL("./Status.svelte", import.meta.url),
      props: { up: false, text: "Checking…" },
    });
    const run = async () => chip?.update({ props: await check() });
    void run();
    const timer = setInterval(run, Math.max(1, Number(pi.getFlag("site-minutes")) || 15) * 60_000);
    // The copy of the session closes at a reload, a change or a restart: stop with it.
    pispark.signal.addEventListener("abort", () => clearInterval(timer));
  });
});
