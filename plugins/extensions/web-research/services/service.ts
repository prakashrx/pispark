/** A page a search found: what the agent reads of it is its title, its address and a short preview. */
export interface Found {
  title: string;
  url: string;
  text: string;
}

/**
 * One search service. Each lives in its own file, turns a search (and, when it can, reading a
 * page) into the service's own request, and gives back what it found in one shape.
 */
export interface Service {
  /** Its value in the Search with setting: "tavily". */
  id: string;
  /** Its name, as the person reads it: "Tavily". */
  name: string;
  /** The setting holding its key, or the address of one the person runs. */
  setting: string;
  search(query: string, key: string, signal: AbortSignal): Promise<Found[]>;
  /** Passages of one page about a question. A service that only searches has none. */
  read?(url: string, focus: string, key: string, signal: AbortSignal): Promise<string>;
}

/** How long a service is left alone after it failed this way. */
export const REST = {
  /** Busy, or failing for now. */
  busy: 60_000,
  /** The key was refused: not worth trying for a while. */
  refused: 15 * 60_000,
  /** The credit ran out: the same. */
  credit: 15 * 60_000,
} as const;

/** A service's own failure, in words for the agent, and how long to leave the service alone. */
export class ServiceError extends Error {
  constructor(
    message: string,
    readonly rest: keyof typeof REST = "busy",
  ) {
    super(message);
  }
}
