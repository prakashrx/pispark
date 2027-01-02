import type { Session } from "@pispark/extension";
import { SvelteMap } from "svelte/reactivity";

/**
 * For each session whose agent is using the browser now: whether its picture in the conversation is
 * on screen. When it is scrolled away, the line above the reply box shows the page instead, so there
 * is never more than one live picture. `InChat.svelte` is one file for both places, so they share this.
 */
export const onScreen = new SvelteMap<string, boolean>();

export interface Size {
  width: number;
  height: number;
}
export interface Spot {
  x: number;
  y: number;
}
/** Whose turn it is on the page (`turns.ts`). */
export type Turn = "agent" | "person" | "paused";
/** What the Browser view was last given (`pane.ts`): the page as it is now. */
interface Page {
  url: string;
  size: Size;
  frame: number;
  doing?: string;
  turn: Turn;
  asleep: boolean;
  steps: { n: number; picture: number; at?: Spot }[];
}

/** What the browser asks the person, which the conversation shows with the page: to let something be sent, or to do a part themselves. */
export type Asking = { browser: "send"; site: string; fields: Sent[] } | { browser: "hands"; site: string };
/** What goes to a site (`Field` in `sending.ts`). */
export interface Sent {
  name: string;
  value?: string;
  files?: { name: string; picture?: string }[];
}
/** A field of the page that is being typed into. */
export interface Field {
  type: string;
  value: string;
  /** Where in it the next letter goes; none where the page does not say. */
  caret?: number;
  /** It holds several lines. */
  lines: boolean;
  /** It takes one letter and goes on to the next, as the boxes of a code do. */
  letters: boolean;
  box: Spot & Size;
}
/** The question the browser has open in a session. */
export function questionOf(session: Session): { id: string; title: string; asking: Asking } | undefined {
  for (const dialog of session.doc?.extensions.dialogs ?? [])
    if (dialog.kind === "own" && dialog.data && typeof dialog.data === "object" && "browser" in dialog.data)
      return { id: dialog.id, title: dialog.title, asking: dialog.data as unknown as Asking };
  return undefined;
}
/** The page's picture in the conversation, by the session: what asks is there. */
export const blockId = (session: Session) => `browser-${session.id}`;

/** The page the session's browser has, while it has one. */
export const pageOf = (session: Session) => session.views.find((view) => view.key === "browser")?.props as unknown as Page | undefined;
/** A web address as its site's name: "bunnings.com.au". */
export const siteOf = (url: string) => url.replace(/^\w+:\/\/(www\.)?/, "").replace(/[/?#].*$/, "");
