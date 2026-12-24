/**
 * One sign-in runner for every service that signs in through steps: a model provider today, an MCP
 * server next. A flow (Pi's provider login, an MCP OAuth sign-in) runs on the server and talks
 * through Pi's `AuthInteraction`: it shows events (a link, a device code, progress) and asks
 * prompts. The runner keeps the current state for its owner only, words what it shows plainly,
 * answers questions that have an obvious answer quietly, marks the method that suits where the
 * browser is, and cancels a flow when the same service starts another.
 */
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { CredentialSynchronizationError } from "@earendil-works/pi-coding-agent";
import type { AuthEvent, AuthInteraction, AuthPrompt } from "@earendil-works/pi-ai";
import type { AuthView, AuthPromptView, AuthEventView, SignInWhere } from "../../contract/provider-protocol.js";
import { ProviderError } from "../runtime/provider-errors.js";
import { quietAnswer } from "./services.js";

const abort = () => new DOMException("Sign-in cancelled", "AbortError");
function bounded(value: string, max = 2048) {
  if (typeof value !== "string" || value.length > max) throw new ProviderError("auth-limit");
  return value;
}
/** A flow's own words, shown as a sentence: Pi's prompts end in a colon meant for a terminal. */
const plain = (value: string) =>
  bounded(value)
    .trim()
    .replace(/\s*:\s*$/, "");
/** A method's name without the note Pi adds for a terminal: "Copy code login (headless)" is "Copy code login". */
export const methodName = (label: string) => bounded(label, 256).replace(/\s*\([^)]*\)\s*$/, "") || bounded(label, 256);
/**
 * The method that suits where the browser is, among a flow's choice of methods. A method called
 * `browser` sends the browser back to this computer, which only works when the browser is on it;
 * elsewhere, the first other method (a code to copy, a device code) needs nothing back. This only
 * marks a recommendation: the person still sees and picks; an unfamiliar choice is shown as it is.
 */
export function recommended(options: readonly { id: string }[], where: SignInWhere): string | undefined {
  if (!options.some((o) => o.id === "browser")) return undefined;
  return where === "here" ? "browser" : options.find((o) => o.id !== "browser")?.id;
}
export function safeAuthUrl(value: string): string {
  const url = new URL(bounded(value, 4096));
  if (url.protocol !== "https:" || url.username || url.password) throw new ProviderError("provider-failed");
  return url.href;
}
function projectEvent(event: AuthEvent): AuthEventView {
  switch (event.type) {
    case "auth_url":
      return {
        type: event.type,
        url: safeAuthUrl(event.url),
        instructions: event.instructions ? bounded(event.instructions) : undefined,
      };
    case "device_code":
      return {
        type: event.type,
        userCode: bounded(event.userCode, 256),
        verificationUri: safeAuthUrl(event.verificationUri),
        expiresInSeconds: Number.isFinite(event.expiresInSeconds) ? Math.min(event.expiresInSeconds!, 600) : undefined,
      };
    case "info":
      return {
        type: event.type,
        message: plain(event.message),
        links: event.links?.slice(0, 8).map((l) => ({
          url: safeAuthUrl(l.url),
          label: l.label ? bounded(l.label, 256) : undefined,
        })),
      };
    case "progress":
      return { type: event.type, message: plain(event.message) };
  }
}
interface Transaction {
  /** The service it signs in to; a new sign-in to it cancels this one. */
  service: string;
  where: SignInWhere;
  owner: Buffer;
  view: AuthView;
  controller: AbortController;
  lease: number;
  deadline: number;
  settled?: number;
  pending?: {
    id: string;
    resolve: (value: string) => void;
    reject: () => void;
  };
  completion: Promise<void>;
  events: number;
}
/** What a flow is: its service (for the view and quiet answers) and what to run. */
export interface SignInFlow {
  service: string;
  method: AuthView["method"];
  /** Where the browser is: on this computer (`here`) or another device. */
  where: SignInWhere;
  /** Runs the flow; resolves when its credential is saved. */
  run: (interaction: AuthInteraction & { signal: AbortSignal }) => Promise<void>;
  /** Called once when the flow settles, however it ends (releases the service's lock). */
  settled?: () => void;
}

/** Owner-only current state, not SSE/session replay. No submitted value is retained. */
export class SignIns {
  private transactions = new Map<string, Transaction>();
  private timer: ReturnType<typeof setInterval>;
  private closed = false;
  constructor(
    private readonly limits = {
      lease: 30_000,
      deadline: 600_000,
      retention: 60_000,
      capacity: 8,
    },
  ) {
    this.timer = setInterval(() => this.sweep(), Math.min(1000, limits.lease));
    this.timer.unref();
  }
  private sweep() {
    const now = Date.now();
    for (const [id, t] of this.transactions) {
      if (t.settled !== undefined) {
        if (now - t.settled >= this.limits.retention) this.transactions.delete(id);
      } else if (now >= t.lease || now >= t.deadline) this.abort(t);
    }
  }
  private abort(t: Transaction) {
    t.controller.abort();
    t.pending?.reject();
    t.view.prompt = undefined;
    t.view.events = []; // Device codes/authorization URLs must not outlive the flow.
    // Keep provider lock/capacity until the native flow actually settles (cooperative cancellation).
  }
  private owner(id: string, token: string): Transaction {
    this.sweep();
    const t = this.transactions.get(id);
    const bytes = Buffer.from(typeof token === "string" ? token : "");
    if (!t || bytes.length !== t.owner.length || !timingSafeEqual(bytes, t.owner)) throw new ProviderError("auth-invalid");
    return t;
  }
  /** Flows still running for a service: a new sign-in to it ends them first. */
  async cancelService(service: string, wait = 3000) {
    const running = [...this.transactions.values()].filter((t) => t.service === service && t.settled === undefined);
    for (const t of running) this.abort(t);
    await Promise.race([Promise.all(running.map((t) => t.completion)), new Promise((resolve) => setTimeout(resolve, wait))]);
  }
  start(flow: SignInFlow) {
    this.sweep();
    if (this.closed || this.transactions.size >= this.limits.capacity) {
      flow.settled?.();
      throw new ProviderError("auth-limit");
    }
    const id = randomUUID();
    const token = randomBytes(32).toString("base64url");
    const t: Transaction = {
      service: flow.service,
      where: flow.where,
      owner: Buffer.from(token),
      view: { id, provider: flow.service, method: flow.method, where: flow.where, state: "pending", events: [] },
      controller: new AbortController(),
      lease: Date.now() + this.limits.lease,
      deadline: Date.now() + this.limits.deadline,
      events: 0,
      completion: Promise.resolve(),
    };
    this.transactions.set(id, t);
    t.completion = (async () => {
      try {
        await flow.run({
          signal: t.controller.signal,
          prompt: (p) => this.prompt(t, p),
          notify: (event) => {
            t.controller.signal.throwIfAborted();
            if (++t.events > 64) {
              this.abort(t);
              throw new ProviderError("auth-limit");
            }
            t.view.events = [...t.view.events.slice(-7), projectEvent(event)];
          },
        });
        t.view.state = "saved";
      } catch (error) {
        t.view.state =
          error instanceof CredentialSynchronizationError ? "saved-sync-failed" : t.controller.signal.aborted ? "cancelled" : "failed";
      } finally {
        t.pending?.reject();
        t.view.prompt = undefined;
        t.view.events = [];
        t.settled = Date.now();
        flow.settled?.();
      }
    })();
    return { id, token };
  }
  private prompt(t: Transaction, p: AuthPrompt): Promise<string> {
    t.controller.signal.throwIfAborted();
    p.signal?.throwIfAborted();
    if (t.pending || ++t.events > 64) {
      this.abort(t);
      throw new ProviderError("auth-limit");
    }
    const id = randomUUID();
    const base = { id, message: plain(p.message) };
    let view: AuthPromptView;
    if (p.type === "select") {
      if (
        !p.options.length ||
        p.options.some((o) => !o.id) ||
        p.options.length > 32 ||
        new Set(p.options.map((o) => o.id)).size !== p.options.length
      )
        throw new ProviderError("auth-limit");
      view = {
        ...base,
        type: p.type,
        options: p.options.map((o) => ({
          id: bounded(o.id, 256),
          label: methodName(o.label),
          description: o.description ? bounded(o.description) : undefined,
        })),
        recommended: recommended(p.options, t.where),
      };
    } else {
      // A question most people answer the same way: answered unless the person opens it.
      const quiet = p.type === "text" ? quietAnswer(t.service, p.message) : undefined;
      view = {
        ...base,
        type: p.type,
        placeholder: p.placeholder ? bounded(p.placeholder, 256) : undefined,
        ...(quiet ? { quiet } : {}),
      };
    }
    t.view.prompt = view;
    return new Promise<string>((resolve, reject) => {
      const cleanup = () => {
        t.controller.signal.removeEventListener("abort", cancelled);
        p.signal?.removeEventListener("abort", cancelled);
        if (t.pending?.id === id) {
          t.pending = undefined;
          t.view.prompt = undefined;
        }
      };
      const cancelled = () => {
        cleanup();
        reject(abort());
      };
      t.pending = {
        id,
        resolve: (value) => {
          cleanup();
          resolve(value);
        },
        reject: cancelled,
      };
      t.controller.signal.addEventListener("abort", cancelled, { once: true });
      p.signal?.addEventListener("abort", cancelled, { once: true });
      if (t.controller.signal.aborted || p.signal?.aborted) cancelled();
    });
  }
  observe(id: string, token: string): AuthView {
    const t = this.owner(id, token);
    if (!t.controller.signal.aborted) t.lease = Date.now() + this.limits.lease;
    return structuredClone(t.view);
  }
  respond(id: string, token: string, promptId: string, value: string) {
    const t = this.owner(id, token);
    const p = t.view.prompt;
    if (
      t.controller.signal.aborted ||
      !p ||
      !t.pending ||
      p.id !== promptId ||
      typeof value !== "string" ||
      Buffer.byteLength(value) > 8192 ||
      (p.type === "select" && !p.options.some((o) => o.id === value))
    )
      throw new ProviderError("auth-invalid");
    t.pending.resolve(value);
    // Do not put response text in receipts, retained state, logs or error objects.
  }
  cancel(id: string, token: string) {
    this.abort(this.owner(id, token));
  }
  async shutdown() {
    this.closed = true;
    clearInterval(this.timer);
    for (const t of this.transactions.values()) this.abort(t);
    await Promise.all([...this.transactions.values()].map((t) => t.completion));
    this.transactions.clear();
  }
}
