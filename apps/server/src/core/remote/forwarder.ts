import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type Server } from "node:http";
import { connect, type Socket } from "node:net";

/**
 * A port on this computer, reached from the person's own devices: Tailscale serves its HTTPS
 * address (`https://<computer>.<tailnet>.ts.net:<port>`) to this forwarder, which passes each request
 * on to `127.0.0.1:<port>` as if it were made on this computer. Dev servers (Vite, Next and the like)
 * refuse requests addressed to a name they don't know, and check where a live-reload connection comes
 * from: the forwarder speaks to them in their own terms, and points their redirects back at the
 * address the person used. It listens on loopback only, and lets in only the owner's devices.
 */
export interface Forwarder {
  /** The loopback port Tailscale forwards to. */
  readonly port: number;
  close(): Promise<void>;
}

/** Headers about the connection itself, which belong to each hop, not to the request. */
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade"]);
/** PiSpark's own device cookie: the app behind the port has no business with it. */
const OWN_COOKIE = /^\s*__Host-pispark-[^=]*=/;

/** The request's headers as the app behind the port expects them, from this computer. */
export function inward(headers: IncomingHttpHeaders, target: number, origin: string, upgrade = false): Record<string, string | string[]> {
  const local = `http://127.0.0.1:${target}`;
  const out: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || name.startsWith("tailscale-")) continue;
    if (HOP.has(name) && !(upgrade && (name === "connection" || name === "upgrade"))) continue;
    out[name] = value;
  }
  out.host = `127.0.0.1:${target}`;
  if (typeof out.origin === "string" && out.origin === origin) out.origin = local;
  if (typeof out.referer === "string" && out.referer.startsWith(origin)) out.referer = local + out.referer.slice(origin.length);
  if (typeof out.cookie === "string") {
    const kept = out.cookie.split(";").filter((part) => !OWN_COOKIE.test(part));
    if (kept.length) out.cookie = kept.join(";").trim();
    else delete out.cookie;
  }
  return out;
}

/** A redirect the app makes to itself (`http://127.0.0.1:<port>/…`) goes to the address the person used. */
export function outward(location: string, target: number, origin: string): string {
  for (const local of [`http://127.0.0.1:${target}`, `http://localhost:${target}`, `http://[::1]:${target}`])
    if (location === local || location.startsWith(`${local}/`) || location.startsWith(`${local}?`))
      return origin + location.slice(local.length);
  return location;
}

const PAGE = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
  `<body style="font:16px system-ui;margin:3rem auto;max-width:28rem;padding:0 1.5rem;line-height:1.5"><h1 style="font-size:1.25rem">${title}</h1><p>${text}</p>`;

/**
 * Starts a forwarder to `target` on loopback. `origin` is the address the person opens
 * (`https://<computer>.ts.net:<port>`); `allowed` says whether a request comes from the owner's
 * device; `used` is called on each request, for the idle limit.
 */
export function startForwarder(
  target: number,
  origin: string,
  allowed: (request: IncomingMessage) => boolean,
  used: () => void,
): Promise<Forwarder> {
  const server: Server = createServer((request, response) => {
    if (!allowed(request)) {
      response.writeHead(401, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return void response.end(
        PAGE(
          "Open PiSpark first",
          "This port is open to your own devices only. Open PiSpark on this device (pair it if you haven't), then try again.",
        ),
      );
    }
    used();
    const upstream = httpRequest(
      { host: "127.0.0.1", port: target, method: request.method, path: request.url, headers: inward(request.headers, target, origin) },
      (answer) => {
        const headers: Record<string, string | string[] | number> = {};
        for (const [name, value] of Object.entries(answer.headers)) if (value !== undefined && !HOP.has(name)) headers[name] = value;
        if (typeof headers.location === "string") headers.location = outward(headers.location, target, origin);
        response.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers);
        answer.pipe(response);
      },
    );
    upstream.on("error", () => {
      if (response.headersSent) return void response.destroy();
      response.writeHead(502, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      response.end(PAGE(`Nothing answers on port ${target}`, "It may have stopped. Start it again on the server, then reload."));
    });
    request.pipe(upstream);
  });
  // Live reload and other WebSockets: the handshake goes on rewritten, then both ways as they are.
  const live = new Set<Socket>();
  server.on("upgrade", (request, socket: Socket, head) => {
    if (!allowed(request)) return void socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    used();
    const upstream = connect(target, "127.0.0.1", () => {
      const lines = [`${request.method} ${request.url} HTTP/1.1`];
      for (const [name, value] of Object.entries(inward(request.headers, target, origin, true)))
        for (const each of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${each}`);
      upstream.write(lines.join("\r\n") + "\r\n\r\n");
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    live.add(socket).add(upstream);
    const end = () => {
      socket.destroy();
      upstream.destroy();
      live.delete(socket);
      live.delete(upstream);
    };
    upstream.on("error", end).on("close", end);
    socket.on("error", end).on("close", end);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        port: typeof address === "object" && address ? address.port : 0,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            for (const socket of live) socket.destroy();
            // A connection that won't let go doesn't hold the closing up for long.
            const late = setTimeout(done, 1000);
            server.close(() => {
              clearTimeout(late);
              done();
            });
          }),
      });
    });
  });
}
