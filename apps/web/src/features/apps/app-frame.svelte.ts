import type { SessionClient } from "../workspace/session-client.svelte";
import type { Session } from "../workspace/session.svelte";

/** What an app's frame is showing: a page, that there is no app, that it did not open, or that it is opening. */
export type AppStage = "open" | "none" | "failed" | "opening";

/**
 * An app's frame, wherever it is drawn: at the app's own address (AppScreen) or placed by an
 * extension's component (AppPart). Its pages are the views its own session's extensions offer,
 * the home view first; the page shown is the one asked for, or the home page.
 */
export class AppFrame {
  private waited = $state(false);

  constructor(
    private readonly client: SessionClient,
    /** The app's agent, the page asked for, its own session once known, and that it could not be found or made (`why`: the server's own words for it). */
    private readonly of: () => { id: string; asked?: string; session?: Session; failed?: string; why?: string },
  ) {
    // Its session is loaded and no page came: a view may be offered a moment after, so the frame waits a little before saying so.
    $effect(() => {
      if (!this.settled || this.page) return void (this.waited = false);
      const timer = setTimeout(() => (this.waited = true), 3000);
      return () => clearTimeout(timer);
    });
  }

  private readonly session = $derived.by(() => this.of().session);
  private readonly agent = $derived.by(() => this.client.agents.items.find((each) => each.id === this.of().id));
  // Until the agents are read, nothing says whether this is an app.
  private readonly unknown = $derived.by(
    () => !this.agent && !this.session && (this.client.agents.loading || !this.client.agents.items.length),
  );
  readonly name = $derived.by(() => this.agent?.name ?? this.session?.info?.agent.name ?? "App");
  readonly home = $derived.by(() => this.agent?.home ?? this.session?.info?.agent.home);
  readonly pages = $derived.by(() => {
    const offers = this.session?.views ?? [];
    return [...offers.filter((offer) => offer.key === this.home), ...offers.filter((offer) => offer.key !== this.home)];
  });
  readonly page = $derived.by(
    () => this.pages.find((offer) => offer.key === this.of().asked) ?? this.pages.find((offer) => offer.key === this.home),
  );
  private readonly settled = $derived.by(() => !!this.session && !this.session.opening);
  // The server could not load its session again (code that does not load): what it last showed is not the app now.
  private readonly down = $derived.by(() => this.session?.connection === "Unloaded");
  private readonly stopped = $derived.by(
    () => !!this.of().failed || this.down || (this.settled && (!!this.session!.error || !!this.session!.doc?.readOnly || this.waited)),
  );
  readonly stage = $derived.by<AppStage>(() =>
    this.page && !this.down ? "open" : !this.unknown && !this.agent?.home && !this.session ? "none" : this.stopped ? "failed" : "opening",
  );
  /** Why it did not open, when that can be said: the extension that did not load, in the loader's words. */
  readonly problem = $derived.by(() => (this.stage === "failed" ? (this.session?.row?.problem ?? this.of().why) : undefined));
  /** What it raised with the person, which is answered in its session. */
  readonly raised = $derived.by(() => this.session?.info?.raised);
}
