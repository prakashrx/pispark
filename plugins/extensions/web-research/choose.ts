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

/** Every service that could have done it failed: why each did, and how to fix it when only the person can. */
export class AllFailed extends Error {
  /** None will work until the person acts: each refused its key or is out of credit. */
  readonly lasting: boolean;

  constructor(
    readonly services: readonly Service[],
    failures: readonly ServiceError[],
  ) {
    const lasting = failures.every((f) => f.rest !== "busy");
    const fix = failures.some((f) => f.rest === "credit") ? ADD_CREDIT : REPLACE_KEY;
    super([...failures.map((f) => f.message), ...(lasting ? [fix] : [])].join(" "));
    this.lasting = lasting;
  }
}

/**
 * Chooses the service for each search or page read: the chosen one first, then the others the
 * person set up, in their order. One that fails is skipped for the next and left alone for a
 * minute (a quarter of an hour when it refused its key or ran out of credit), so a long piece of
 * research doesn't keep trying it.
 */
export class Chooser {
  /** Each service that failed last time: how, and until when it is left alone. */
  private readonly resting = new Map<string, { failure: ServiceError; until: number }>();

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
    const awake = ready.filter((s) => (this.resting.get(s.id)?.until ?? 0) <= this.now());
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
        this.resting.set(service.id, { failure, until: this.now() + REST[failure.rest] });
        skipped.push({ service: service.name, why: failure.message });
      }
    }
    // Those still resting count too: they are why the others had to be tried.
    throw new AllFailed(
      ready,
      ready.flatMap((s) => this.resting.get(s.id)?.failure ?? []),
    );
  }
}

const WHERE = "Settings › Extensions & MCP › web-research";
const ADD_CREDIT = `Add credit, or another service's key, in ${WHERE}.`;
const REPLACE_KEY = `Replace the key, or add another service's, in ${WHERE}.`;
export const NO_SERVICE = `Web search needs a search service: add a key for one in ${WHERE}, then try again.`;
export const NO_READER = `Reading a page needs a service that reads pages (Tavily, Exa or Parallel): add a key for one in ${WHERE}, then try again.`;
