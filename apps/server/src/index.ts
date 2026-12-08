import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { PORT_IN_USE_EXIT } from "./contract/host-protocol.js";
import { SafeLogger } from "./core/logger.js";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAppServer } from "./http/server.js";
import { hostConfiguration } from "./http/host-configuration.js";
import { lockHome, prepareHome } from "./core/home.js";
import { catchStrayErrors } from "./core/stray-errors.js";
import { AppLogs } from "./core/app-logs.js";
import { SessionRuntime } from "./core/runtime/session-runtime.js";
import { SessionHttp } from "./http/session-http.js";
import { ProviderSettings } from "./core/runtime/provider-settings.js";
import { ProviderHttp } from "./http/provider-http.js";
import { HostHttp } from "./http/host-http.js";
import { HostLink } from "./core/host-link.js";
import { RemoteAccess } from "./core/remote/remote-access.js";

const configuration = hostConfiguration();
const host = process.env.HOST ?? "127.0.0.1";
if (!["127.0.0.1", "::1"].includes(host))
  throw new Error("HOST must be literal loopback; remote unauthenticated hosting is not supported.");
const portInput = process.env.PORT ?? "3000";
if (!/^\d+$/.test(portInput) || Number(portInput) > 65535) {
  console.error("PORT must be an integer between 0 and 65535.");
  process.exit(1);
}
const webRoot = fileURLToPath(new URL("../../web/dist/", import.meta.url));
// First start creates the folders (and the Default agent, via the runtime).
const paths = prepareHome(configuration.home);
const releaseHome = lockHome(paths);
process.on("exit", releaseHome);
const developmentOrigin = process.env.PISPARK_DEV_ORIGIN ?? (process.argv.includes("--dev") ? "http://127.0.0.1:5173" : undefined);
// A development run also logs what a failure said; an installed build never does.
const logger = new SafeLogger({ directory: paths.logs, details: developmentOrigin !== undefined });
// An extension's error that nothing caught is logged, and every other session and app keeps running.
catchStrayErrors(
  { app: fileURLToPath(new URL("../../../", import.meta.url)), data: paths.root },
  logger,
  new AppLogs(join(paths.logs, "apps")),
);
if (developmentOrigin && !/^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/.test(developmentOrigin))
  throw new Error("PISPARK_DEV_ORIGIN must be an explicit loopback HTTP origin.");
const providers = await ProviderSettings.create(configuration);
const runtime = new SessionRuntime(configuration, providers, logger);
// The launcher (when it started this server) asks for a graceful shutdown over its channel.
const link = new HostLink(
  () => runtime.runningWork(),
  () => shutdown(),
);
const remote = new RemoteAccess(paths.remote);
// Agents open ports to the person's devices through remote access (`pispark_forward`).
runtime.forwarding = remote;
const sessions = new SessionHttp(
  runtime,
  developmentOrigin,
  new ProviderHttp(providers, logger),
  logger,
  new HostHttp(
    link,
    paths.root,
    () => runtime.runningWork(),
    () => runtime.address,
    () => runtime.serverName(),
  ),
  remote,
);
// The launcher gives each start its own; `npm start` and dev make one.
const instance = process.env.PISPARK_INSTANCE || randomUUID();
const server = createAppServer({ webRoot, sessions, logger, instance });
server.maxConnections = 64;
// A whole request may take up to 5 minutes (an attachment of up to 100 MB over a slow tunnel); headers must
// arrive within 10 s, and JSON bodies within 5 s (`body`).
server.requestTimeout = 300_000;
server.headersTimeout = 10_000;
server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") portInUse();
  logger.event("http.failure", { outcome: "failed", code: "configuration" }, "error");
  process.exitCode = 1;
});
server.listen(Number(portInput), host, () => {
  const address = server.address();
  const port = address && typeof address !== "string" ? address.port : portInput;
  void answersItself(port).then((ok) => ok || portInUse());
  console.log(`PiSpark listening at http://${host}:${port}`);
  runtime.address = developmentOrigin ?? `http://${host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host}:${port}`;
  console.log(`Data folder: ${paths.root}`);
  void remote.listening(Number(port));
  logger.event("host.start", { outcome: "completed" });
  if (!existsSync(new URL("../../web/dist/index.html", import.meta.url))) {
    console.log("Frontend not built. Use the Vite dev URL, or run npm run build from the repository root.");
  }
});

/** Whether this server, not another program on the same port, answers there. Unsure (no answer) counts as yes. */
async function answersItself(port: number | string): Promise<boolean> {
  try {
    const response = await fetch(`http://${host === "::1" ? "[::1]" : host}:${port}/api/health`, {
      signal: AbortSignal.timeout(5000),
    });
    const body = (await response.json().catch(() => ({}))) as { instance?: unknown };
    return body.instance === instance;
  } catch {
    return true;
  }
}

function portInUse(): never {
  console.error(`Port ${portInput} is in use by another program. Stop it, or start PiSpark with another PORT.`);
  logger.event("http.failure", { outcome: "failed", code: "configuration" }, "error");
  logger.close();
  process.exit(PORT_IN_USE_EXIT);
}

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.event("host.stop", { outcome: "completed" });
  void remote
    .closeAll()
    .catch(() => {})
    .then(() => sessions.shutdown())
    .catch(() => {
      logger.event("session.failure", { outcome: "failed", code: "shutdown" }, "error");
      process.exitCode = 1;
    })
    .finally(() => {
      logger.close();
      link.close();
    });
  const timeout = setTimeout(() => server.closeAllConnections(), 5000);
  timeout.unref();
  server.close((error) => {
    clearTimeout(timeout);
    if (error) {
      logger.event("http.failure", { outcome: "failed", code: "shutdown" }, "error");
      process.exitCode = 1;
    }
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
