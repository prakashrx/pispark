import { switchName } from "../../contract/agent-protocol.js";
import { resolveSetup, unattendedOf } from "../agents/resolve.js";
import { validateId, type SessionMetadata } from "./storage.js";
import type { Session } from "./session.js";
import { extensionName } from "../agents/resources.js";
import { RuntimeError, runtimeError } from "./errors.js";
import { targetOf, type SessionAccess } from "./session-access.js";

/**
 * An extension keeping its session loaded while no one watches (`hold:<extension>`): asked by the
 * extension, allowed by the agent or the person, let go by either. Paused with all unattended work.
 */
export class Holds {
  constructor(
    private readonly sessions: SessionAccess,
    private readonly paused: () => boolean,
  ) {}

  /** Whether a session is kept loaded now: held, and not while unattended work is paused. */
  holding(metadata: SessionMetadata): boolean {
    return !!metadata.held && !this.paused();
  }

  /**
   * An extension asks to keep its session loaded (or lets go). Allowed by the agent, it is held at
   * once; otherwise the person is asked in the session (`holdAsked`) and the extension told so.
   */
  request(session: Session, request: { extension: string; hold: boolean; reason: string; reply?: Session["holdReply"] }) {
    const { storage } = this.sessions;
    const metadata = session.metadata;
    if (!request.hold) {
      if (session.holdAsked?.extension === request.extension) {
        session.holdAsked = undefined;
        session.holdReply = undefined;
      }
      if (metadata.held?.extension === request.extension) {
        delete metadata.held;
        storage.write(metadata);
      }
      session.changed();
      return { state: "released" as const, text: "Released: the session unloads when it is idle." };
    }
    if (!this.extensionsOf(metadata).includes(request.extension))
      return { state: "refused" as const, text: `This session has no extension called "${request.extension}".` };
    if (metadata.held && metadata.held.extension !== request.extension)
      return { state: "refused" as const, text: `"${metadata.held.extension}" already keeps this session loaded.` };
    if (!this.allowed(metadata, request.extension)) {
      session.holdAsked = { extension: request.extension, reason: request.reason };
      session.holdReply = request.reply;
      session.changed();
      return {
        state: "asked" as const,
        text: "The person is asked to allow it; until then the session unloads when idle. Your reply is called again with their answer.",
      };
    }
    session.holdAsked = undefined;
    session.holdReply = undefined;
    metadata.held = { extension: request.extension, reason: request.reason };
    storage.write(metadata);
    session.changed();
    return { state: "held" as const, text: "Held: the session stays loaded while no one watches, and is loaded again after a restart." };
  }

  /**
   * The person answers a hold request: allowing it switches `hold:<extension>` on in the agent
   * (so its other sessions may hold too) and holds this session; "Not now" forgets the request.
   * The extension that asked is told either way.
   */
  answer(id: string, allow: unknown): void {
    if (typeof allow !== "boolean") throw new RuntimeError("invalid-input");
    const session = this.sessions.get(id);
    const asked = session.holdAsked;
    if (!asked) throw new RuntimeError("not-found");
    const reply = session.holdReply;
    session.holdAsked = undefined;
    session.holdReply = undefined;
    if (allow) {
      this.sessions.agents.setSwitch(session.metadata.agent, switchName("hold", asked.extension), true);
      session.metadata.held = { ...asked };
      this.sessions.storage.write(session.metadata);
    }
    session.changed();
    try {
      reply?.(
        allow
          ? { state: "held", text: "Allowed: the session stays loaded while no one watches, and is loaded again after a restart." }
          : { state: "denied", text: "The person said not now: the session unloads when idle." },
      );
    } catch {
      /* The extension's own reply failed: the answer stands. */
    }
  }

  /**
   * A request still waiting for the person whose agent now allows it (switched on elsewhere: App
   * info, or the ask in the conversation an app is built in) is held, and its extension told.
   */
  grantAllowed(sessions: Iterable<Session>): void {
    for (const session of sessions) {
      const asked = session.holdAsked;
      if (!asked || !this.allowed(session.metadata, asked.extension)) continue;
      const reply = session.holdReply;
      session.holdAsked = undefined;
      session.holdReply = undefined;
      session.metadata.held = { ...asked };
      this.sessions.storage.write(session.metadata);
      session.changed();
      try {
        reply?.({ state: "held", text: "Allowed: the session stays loaded while no one watches, and is loaded again after a restart." });
      } catch {
        /* The extension's own reply failed: the hold stands. */
      }
    }
  }

  /** The person lets go of a hold: the session unloads when idle. The agent still allows it. */
  release(id: string): void {
    validateId(id);
    const session = this.sessions.live(id);
    const metadata = session?.metadata ?? this.sessions.storage.read(id);
    if (!metadata.held) return;
    delete metadata.held;
    this.sessions.storage.write(metadata);
    session?.changed();
  }

  /**
   * Held sessions as they should be: loaded (after a restart, or when Pause all ends), unloaded while
   * paused, and let go once their agent no longer allows it.
   */
  async keep(): Promise<void> {
    const { storage, accepting, live, stop, ensure, logger } = this.sessions;
    for (const metadata of storage.list()) {
      if (!metadata.held || metadata.archived || !accepting()) continue;
      const session = live(metadata.id);
      if (!this.allowed(metadata, metadata.held.extension)) {
        const { held: _held, ...kept } = session?.metadata ?? metadata;
        if (session) delete session.metadata.held;
        storage.write(session?.metadata ?? kept);
        session?.changed();
        continue;
      }
      try {
        if (this.paused()) {
          if (session?.settled && session.observers.size === 0) await stop(metadata.id);
        } else if (!session) await ensure(metadata.id);
      } catch (error) {
        logger.event("wake.failure", {
          sessionId: metadata.id,
          outcome: "failed",
          code: runtimeError(error, "execution").code,
          cause: error,
        });
      }
    }
  }

  /** The extension names a session's agent loads. */
  private extensionsOf(metadata: SessionMetadata): string[] {
    try {
      return resolveSetup(this.sessions.agents, targetOf(this.sessions.agents, metadata)).extensionPaths.map(extensionName);
    } catch {
      return [];
    }
  }

  /** Whether the session's agent allows the extension to hold (`hold:<extension>`). */
  private allowed(metadata: SessionMetadata, extension: string): boolean {
    try {
      return unattendedOf(this.sessions.agents, targetOf(this.sessions.agents, metadata)).holds.includes(extension);
    } catch {
      return false;
    }
  }
}
