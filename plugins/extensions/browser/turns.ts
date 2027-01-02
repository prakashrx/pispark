/** How long after the person's last touch the page is the agent's again, and how long once they are in a field, where people stop to think. */
export const QUIET_MS = 3_000;
export const TYPING_MS = 10_000;

/** Whose turn it is on the page. */
export type Turn = "agent" | "person" | "paused";

/**
 * The person and the agent share one page, and the person comes first. A touch makes it theirs until
 * they have been quiet for a while; paused, it waits until they let the agent carry on. The agent
 * waits for its turn (`free`) before each thing it does, and finishes what it is in the middle of.
 */
export class Turns {
  /** Told when it is another's turn. */
  onChange?: () => void;
  private paused = false;
  /** A finger or a button is down. It may only be scrolling, so it is not their turn yet, but the agent waits. */
  private held = false;
  private quiet?: NodeJS.Timeout;
  private waiting: (() => void)[] = [];

  get now(): Turn {
    return this.paused ? "paused" : this.quiet ? "person" : "agent";
  }

  hold(): void {
    this.held = true;
  }
  /** What was down is up, and it was no use of the page: a scroll. */
  release(): void {
    this.held = false;
    this.changed();
  }
  /** The person used the page: it is theirs for this long after. */
  used(ms = QUIET_MS): void {
    this.held = false;
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.leave(), ms);
    this.quiet.unref();
    this.changed();
  }
  /** They are done with it, or no longer look at it. */
  leave(): void {
    this.held = false;
    clearTimeout(this.quiet);
    this.quiet = undefined;
    this.changed();
  }
  pause(on: boolean): void {
    this.paused = on;
    if (on) this.changed();
    else this.leave();
  }

  /** Resolves when the agent may use the page. */
  async free(): Promise<void> {
    while (this.held || this.now !== "agent") await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private last: Turn = "agent";
  private changed(): void {
    for (const resolve of this.waiting.splice(0)) resolve();
    if (this.last === this.now) return;
    this.last = this.now;
    this.onChange?.();
  }
}
