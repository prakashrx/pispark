import { REST, ServiceError, type Service } from "./services/service.js";

/** A service that was tried and failed, and why, in words. */
export interface Skipped {
  service: string;
  why: string;
}

/** What a service did, which service did it, and any tried before it that failed. */
export interface Done<T> {
  value: T;
  service: Service;
  skipped: Skipped[];
}

/**
 * Chooses the service for each search or page read: the chosen one first, then the others the
 * person set up, in their order. One that fails is skipped for the next and left alone for a
 * minute (a quarter of an hour when it refused its key or ran out of credit), so a long piece of
 * research doesn't keep trying it.
 */
export class Chooser {
  private readonly resting = new Map<string, number>();

  constructor(
    private readonly services: readonly Service[],
    /** A service's key (or address), when the person gave one. */
    private readonly keyOf: (service: Service) => string | undefined,
    /** The service chosen in settings; anything else is Auto. */
    private readonly chosen: () => string | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** The services that can do it and are set up, the chosen one first. */
  ready(reads: boolean): Service[] {
    const chosen = this.chosen();
    return this.services
      .filter((s) => (!reads || s.read) && this.keyOf(s))
      .sort((a, b) => Number(b.id === chosen) - Number(a.id === chosen));
  }

  async run<T>(reads: boolean, task: (service: Service, key: string) => Promise<T>, signal: AbortSignal): Promise<Done<T>> {
    const ready = this.ready(reads);
    if (!ready.length) throw new Error(reads ? NO_READER : NO_SERVICE);
    const awake = ready.filter((s) => (this.resting.get(s.id) ?? 0) <= this.now());
    // When every one is resting, trying them beats giving up.
    const order = awake.length ? awake : ready;
    const skipped: Skipped[] = [];
    for (const service of order) {
      try {
        const value = await task(service, this.keyOf(service)!);
        this.resting.delete(service.id);
        return { value, service, skipped };
      } catch (error) {
        signal.throwIfAborted();
        const failure = error instanceof ServiceError ? error : new ServiceError(`${service.name} failed.`);
        this.resting.set(service.id, this.now() + REST[failure.rest]);
        skipped.push({ service: service.name, why: failure.message });
      }
    }
    throw new Error(skipped.map((s) => s.why).join(" "));
  }
}

const WHERE = "Settings › Extensions & MCP › web-research";
export const NO_SERVICE = `Web search needs a search service: add a key for one in ${WHERE}, then try again.`;
export const NO_READER = `Reading a page needs a service that reads pages (Tavily, Exa or Parallel): add a key for one in ${WHERE}, then try again.`;
