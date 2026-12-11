/**
 * The contribution points of a session that this web client draws (`ContributionPoint` in
 * apps/web): all of PiSpark's points (`contract/extension.ts`). The core knows only that a point is
 * an item of the history (`item.tool:<name>`, `item.custom:<type>`) or one its host names.
 */
export { POINTS as WORKSPACE_POINTS } from "../contract/extension.js";
