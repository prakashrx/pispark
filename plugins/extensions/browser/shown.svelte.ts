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
/** What the Browser view was last given (`pane.ts`): the page as it is now. */
interface Page {
  url: string;
  size: Size;
  frame: number;
  doing?: string;
  steps: { n: number; picture: number; at?: Spot }[];
}

/** The page the session's browser has, while it has one. */
export const pageOf = (session: Session) => session.views.find((view) => view.key === "browser")?.props as unknown as Page | undefined;
/** A web address as its site's name: "bunnings.com.au". */
export const siteOf = (url: string) => url.replace(/^\w+:\/\/(www\.)?/, "").replace(/[/?#].*$/, "");
