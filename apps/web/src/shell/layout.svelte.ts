import { tick } from "svelte";

/** Size classes (design language §7): compact < 600 px, medium 600–1023, expanded ≥ 1024. */
export type Size = "compact" | "medium" | "expanded";

const COMPACT = "(max-width: 599.98px)";
const EXPANDED = "(min-width: 1024px)";
/** The side panel's width as a column: 380 px unless the person drags it (360–480). */
const PANEL = 380;
export const PANEL_MIN = 360;
export const PANEL_MAX = 480;
const PANEL_KEY = "pispark.panel-width";
const clampPanel = (value: number) => Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, value)));
/** A wide panel (a page, a preview) takes a share of the room beside the sidebar: half unless the person drags it. */
const SHARE = 0.5;
const SHARE_KEY = "pispark.panel-share";
/** What the screen beside a panel keeps: 30 rem. */
const SCREEN_MIN = 480;
const SIDEBAR = 272;

/**
 * How the window is laid out: its size class, and where the sidebar is. Expanded keeps the
 * sidebar beside the screen (hideable with Ctrl+B); medium shows it as a drawer; compact makes
 * the session list the first screen.
 */
class Layout {
  size = $state<Size>("expanded");
  /** Expanded only: the person hid the sidebar. */
  sidebarHidden = $state(false);
  /** Medium only: the sidebar is open as a drawer. */
  drawerOpen = $state(false);
  /** The sidebar shows Now, what is for you, in place of the sessions: PiSpark's mark was pressed. */
  now = $state(false);
  /** The window's width, for whether a side panel fits beside the screen. */
  width = $state(1440);
  /** The side panel's width where it sits beside the screen. */
  panelWidth = $state(PANEL);
  /** A wide panel's share of the room beside the sidebar. */
  panelShare = $state(SHARE);

  constructor() {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const compact = window.matchMedia(COMPACT);
    const expanded = window.matchMedia(EXPANDED);
    const update = () => {
      this.size = compact.matches ? "compact" : expanded.matches ? "expanded" : "medium";
      if (this.size !== "medium") this.drawerOpen = false;
    };
    update();
    this.width = window.innerWidth;
    try {
      const saved = Number(localStorage.getItem(PANEL_KEY));
      if (saved) this.panelWidth = clampPanel(saved);
      const share = Number(localStorage.getItem(SHARE_KEY));
      if (share > 0 && share < 1) this.panelShare = share;
    } catch {
      /* The default width when browser storage is unavailable. */
    }
    window.addEventListener("resize", () => (this.width = window.innerWidth));
    // On a phone Now has an entry of its own in the history, so Back closes it and coming back reopens it.
    window.addEventListener("popstate", (event) => {
      if (this.size === "compact") this.now = !!(event.state as { now?: boolean } | null)?.now;
    });
    compact.addEventListener("change", update);
    expanded.addEventListener("change", update);
  }

  get sidebarShown(): boolean {
    return this.size === "expanded" && !this.sidebarHidden;
  }
  /** A screen offers ☰ where the sidebar isn't on screen and isn't the screen itself. */
  get menuShown(): boolean {
    return this.size === "medium" || (this.size === "expanded" && this.sidebarHidden);
  }
  /**
   * A side panel (its width, 380 px unless resized) sits beside the screen when the screen keeps at least 30 rem: desktops
   * and landscape tablets. Otherwise it lays over the screen.
   */
  get panelFits(): boolean {
    return this.size !== "compact" && this.room - this.panelWidth >= SCREEN_MIN;
  }
  /** The room beside the sidebar: the screen's, and a side panel's when one shows. */
  private get room(): number {
    return this.width - (this.sidebarShown ? SIDEBAR : 0);
  }
  /** The widest a wide panel gets: the screen beside it keeps its 30 rem. */
  get wideMax(): number {
    return Math.max(PANEL_MIN, this.room - SCREEN_MIN);
  }
  /** A wide panel's width: its share of the room, within what fits. */
  get wideWidth(): number {
    return Math.round(Math.min(this.wideMax, Math.max(PANEL_MIN, this.room * this.panelShare)));
  }
  /** A wide panel sits beside the screen when both keep their least width. */
  get wideFits(): boolean {
    return this.size !== "compact" && this.room >= PANEL_MIN + SCREEN_MIN;
  }
  /** The person resized a wide panel; its share of the room is remembered, so it follows the window. */
  resizeWide(width: number) {
    this.panelShare = Math.min(this.wideMax, Math.max(PANEL_MIN, width)) / this.room;
    try {
      localStorage.setItem(SHARE_KEY, this.panelShare.toFixed(3));
    } catch {
      /* Kept for this visit only. */
    }
  }
  /** The views' "Split evenly": half the room each, remembered as a resize is. */
  evenSplit() {
    this.resizeWide(this.room / 2);
  }
  /** The person resized the side panel; the width is remembered. */
  resizePanel(width: number) {
    this.panelWidth = clampPanel(width);
    try {
      localStorage.setItem(PANEL_KEY, String(this.panelWidth));
    } catch {
      /* Kept for this visit only. */
    }
  }
  /** PiSpark's mark: Now in place of the sessions, and back. */
  toggleNow() {
    if (this.size !== "compact") return void (this.now = !this.now);
    if (!this.now) {
      history.pushState({ now: true }, "");
      this.now = true;
    } else if ((history.state as { now?: boolean } | null)?.now) history.back();
    else this.now = false;
  }
  /** ☰, Hide sidebar and Ctrl+B. Focus stays on the control that brings it back (or hides it). */
  toggleSidebar() {
    if (this.size === "medium") this.drawerOpen = !this.drawerOpen;
    else if (this.size === "expanded") {
      this.sidebarHidden = !this.sidebarHidden;
      const target = this.sidebarHidden ? "[data-sidebar-toggle]" : '[aria-label="Hide sidebar"]';
      void tick().then(() => document.querySelector<HTMLElement>(target)?.focus());
    }
  }
}

export const layout = new Layout();
