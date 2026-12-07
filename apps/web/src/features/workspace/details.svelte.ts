import { tick } from "svelte";
import { go, href, type DetailsView } from "../../routes";
import { layout } from "../../shell/layout.svelte";
import { router } from "../../shell/router.svelte";

/**
 * A session's Details: whether they show, and which page opened from them. They float over the
 * screen (the conversation, or the views beside it) and push nothing aside, so they open only when
 * the person asks. On compact they rise as a sheet with their own address, so this routes there.
 */
class Details {
  /** Details are open: they stay so from one session to the next until closed. */
  private open = $state(false);
  /** A view opened from Details (schedules, output…), for the session it was opened in. */
  private opened = $state<{ sessionId: string; view: Exclude<DetailsView, "details">; focus?: string }>();
  /** The panel has the whole screen for a moment (a long output, the agent editor). */
  expanded = $state(false);
  /** The person opened the panel: it takes focus once it shows. */
  wantsFocus = $state(false);
  /** Compact: the sheet was opened from the session's own screen, so closing it is a step back. */
  private sheetFrom?: string;

  /** What the side panel shows for a session; undefined while it is closed. */
  view(sessionId: string): DetailsView | undefined {
    if (this.opened?.sessionId === sessionId) return this.opened.view;
    return this.open ? "details" : undefined;
  }
  /** What the view opened on: a process, for its output. */
  focus(sessionId: string): string | undefined {
    return this.opened?.sessionId === sessionId ? this.opened.focus : undefined;
  }

  /** The top bar's Details button. */
  toggle(sessionId: string) {
    const shown = this.view(sessionId) !== undefined;
    this.opened = undefined;
    this.expanded = false;
    this.setOpen(!shown);
    if (shown) focusToggle();
    else this.wantsFocus = true;
  }
  /** Opens a session's Details on a page: the sheet on compact, floating over the screen wider. */
  show(sessionId: string, view: DetailsView = "details", focus?: string) {
    this.expanded = false;
    this.opened = view === "details" ? undefined : { sessionId, view, focus };
    if (layout.size === "compact") {
      const route = router.route;
      if (route.name === "session" && route.id === sessionId && !route.panel) this.sheetFrom = sessionId;
      return go({ name: "session", id: sessionId, panel: view });
    }
    if (view === "details") this.setOpen(true);
    this.wantsFocus = true;
    const route = router.route;
    if (route.name !== "session" || route.id !== sessionId) go({ name: "session", id: sessionId });
  }
  /** Compact: closes the sheet, as Back would when it was opened from the session's screen. */
  closeSheet(sessionId: string) {
    if (this.sheetFrom === sessionId) {
      this.sheetFrom = undefined;
      history.back();
      return;
    }
    history.replaceState(history.state, "", href({ name: "session", id: sessionId }));
    router.sync();
  }
  /** The sheet closed some other way (Back): a later close is no longer a step back. */
  forgetSheet(sessionId: string) {
    if (this.sheetFrom === sessionId) this.sheetFrom = undefined;
  }
  /** From a view back to Details. */
  back() {
    this.opened = undefined;
    this.expanded = false;
    this.setOpen(true);
    this.wantsFocus = true;
  }
  /** The panel's Close: the view goes, and Details close too. */
  close() {
    this.opened = undefined;
    this.expanded = false;
    this.setOpen(false);
    focusToggle();
  }

  private setOpen(open: boolean) {
    this.open = open;
  }
}

function focusToggle() {
  void tick().then(() => document.querySelector<HTMLElement>("[data-details-toggle]")?.focus());
}

export const details = new Details();
