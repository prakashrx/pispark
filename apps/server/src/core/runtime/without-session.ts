import type { Choice, PiSpark } from "../../contract/extension.js";
import { modelsOf, type ModelKinds } from "./model-kinds.js";

/** What an extension fills its choice settings with (`pispark.settings.choices`), by setting. */
export type ChoiceLists = Map<string, (options: { signal: AbortSignal }) => Promise<Choice[]> | Choice[]>;

const notHere = (): never => {
  throw new Error("Not in a session: PiSpark loaded this extension only to read what it offers.");
};

/**
 * `pispark` for an extension loaded without a session, to list its tools or its choices: models
 * work, a choice list is kept in `lists`, what it places goes nowhere, and what needs a session refuses.
 */
export function withoutSession(models: ModelKinds | undefined, lists?: ChoiceLists): PiSpark {
  const refused = { state: "refused" as const, text: "Not in a session." };
  return {
    models: modelsOf(models),
    settings: {
      choices: (setting, list) => {
        if (typeof setting === "string" && typeof list === "function") lists?.set(setting, list);
      },
      list: () => ({ lines: () => [], add: notHere, remove: notHere }),
    },
    ui: { place: () => ({ update() {}, ask() {}, remove() {} }), ask: notHere },
    sessions: { start: notHere, startForPerson: notHere, get: notHere, find: notHere },
    processes: { start: notHere, get: notHere },
    schedules: { add: notHere, get: notHere },
    wait: notHere,
    raise: notHere,
    note: notHere,
    self: {
      info: notHere,
      started: notHere,
      reload: notHere,
      keepAwake: () => refused,
      letSleep: () => refused,
      setResult() {},
      onArrival: () => () => {},
    },
    keys: { get: () => undefined, set: notHere, delete: notHere, names: () => [] },
    log() {},
    apps: { status: notHere },
    place: { address: "", home: "" },
    signal: AbortSignal.abort(),
  };
}
