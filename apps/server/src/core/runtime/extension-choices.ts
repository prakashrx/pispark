import { createEventBus } from "@earendil-works/pi-coding-agent";
import { HANDOVER, type Choice } from "../../contract/extension.js";
import { extensionIdentity } from "../agents/resolve.js";
import type { ModelKinds } from "./model-kinds.js";
import { loadExplicitExtensions } from "./pi-boundary.js";
import { withoutSession, type ChoiceLists } from "./without-session.js";

/** Loading an extension and asking for its list, together. */
const TIMEOUT = 15_000;
const MAX_CHOICES = 1000;
const KEPT = 32;

/**
 * The options an extension gives a choice setting of its own (`pispark.settings.choices`). The
 * extension is loaded on its own, without a session, and kept until its files change; its list is
 * asked for each time, since what it lists (a person's providers, say) changes on its own.
 */
export class ExtensionChoices {
  private readonly loaded = new Map<string, { identity: string; lists: Promise<ChoiceLists> }>();

  constructor(
    private readonly cwd: string,
    private readonly models?: ModelKinds,
  ) {}

  /** Throws, in words, when the extension doesn't load, gives no list for `setting`, or takes too long. */
  async choices(location: string, setting: string, signal?: AbortSignal): Promise<Choice[]> {
    const deadline = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(TIMEOUT)]);
    const list = (await abortable(this.lists(location), deadline)).get(setting);
    if (!list) throw new Error(`The extension gives no options for ${setting}.`);
    const given = await abortable(
      Promise.resolve().then(() => list({ signal: deadline })),
      deadline,
    );
    if (!Array.isArray(given)) throw new Error(`The extension's options for ${setting} aren't a list.`);
    return given
      .filter((c): c is Choice => !!c && typeof c.value === "string" && typeof c.label === "string" && c.value.length <= 512)
      .slice(0, MAX_CHOICES)
      .map((c) => ({
        value: c.value,
        label: c.label.slice(0, 200),
        ...(typeof c.group === "string" ? { group: c.group.slice(0, 120) } : {}),
      }));
  }

  private lists(location: string): Promise<ChoiceLists> {
    const identity = extensionIdentity(location);
    const kept = this.loaded.get(location);
    if (kept?.identity === identity) return kept.lists;
    const lists = this.load(location);
    if (!kept && this.loaded.size >= KEPT) this.loaded.delete(this.loaded.keys().next().value!);
    const entry = { identity, lists };
    this.loaded.set(location, entry);
    lists.catch(() => this.loaded.get(location) === entry && this.loaded.delete(location));
    return lists;
  }

  private async load(location: string): Promise<ChoiceLists> {
    const lists: ChoiceLists = new Map();
    const bus = createEventBus();
    bus.on(HANDOVER, (take) => typeof take === "function" && take(withoutSession(this.models, lists)));
    // Only the extension: PiSpark's own tools have nothing to offer here.
    const loaded = await loadExplicitExtensions(() => {}, [location], this.cwd, bus);
    const failed = loaded.errors.find((error) => error.path === location);
    if (failed) throw new Error(`The extension didn't load: ${failed.error}`);
    return lists;
  }
}

/** A promise that gives up when `signal` aborts, saying so in words. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("The extension took too long to give its options."));
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Error("The extension took too long to give its options."));
    signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}
