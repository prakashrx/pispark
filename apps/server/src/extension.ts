import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Component } from "svelte";
import { HANDOVER, type Host as HostParts, type PiSpark, type Session } from "./contract/extension.js";

export type * from "./contract/extension.js";
export { sectionSeen } from "./contract/extension.js";

/** What every component gets as `host` (`contract/extension.ts`), with PiSpark's own parts as Svelte components. */
export interface Host extends Omit<HostParts, "Markdown" | "Conversation" | "App"> {
  /** `<host.Markdown text={…} />`: Markdown as PiSpark shows it. */
  Markdown: Component<{ text: string; streaming?: boolean }>;
  /** `<host.Conversation session={…} />`: PiSpark's own conversation and reply box; `reply={false}` leaves the box out. */
  Conversation: Component<{ session?: Session; reply?: boolean }>;
  /** `<host.App agent="…" />`: an app as it shows at its own address; `onstage` hears how it stands. */
  App: Component<{ agent: string; onstage?: (stage: "open" | "none" | "failed" | "opening", problem?: string) => void }>;
}

/**
 * `@pispark/extension`: what an extension imports to use PiSpark, beside Pi.
 *
 *   import { extension } from "@pispark/extension";
 *   export default extension((pi, pispark) => { … });
 *
 * `pi` is Pi's own, untouched; `pispark` is what PiSpark adds (`contract/extension.ts`). A
 * component types what it is given with `Host` and `Session`. The import resolves only in PiSpark,
 * which finds this file through `apps/server/modules/@pispark/extension` when it loads extensions.
 */
export function extension<T>(setup: (pi: ExtensionAPI, pispark: PiSpark) => T): (pi: ExtensionAPI) => T {
  return (pi) => {
    let given: PiSpark | undefined;
    pi.events.emit(HANDOVER, (pispark: PiSpark) => (given = pispark));
    if (!given) throw new Error("This extension needs PiSpark.");
    return setup(pi, given);
  };
}
