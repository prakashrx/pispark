import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { validAgentId } from "./format.js";

/**
 * Apps used to be built in a draft: a second agent, `"draft": "<app>"` in its agent.json, with a
 * data folder of its own, published into the app by a button. Apps now change in place, so a data
 * folder that still has drafts has them folded into their apps once, at start:
 *
 * - **A draft of an app that exists** goes: the app stays as it is. The draft's folder and its data
 *   are moved to `backups/drafts/`, so nothing that was not published is lost.
 * - **A draft of an app that never came to be** becomes that app: its folder takes the app's id,
 *   without the mark, and its data folder the app's, when the app has none.
 *
 * Sessions are not touched here; the runtime moves them along with what is returned.
 */
export interface Fold {
  /** The draft's agent id. */
  draft: string;
  /** The app it was a draft of. */
  app: string;
  /** The draft became the app (there was none); else it was put away and the app kept. */
  became: boolean;
  /** Where the draft was put away, when it was. */
  kept?: string;
}

export function foldDrafts(paths: { agents: string; apps: string; root: string }, now = new Date()): Fold[] {
  let ids: string[];
  try {
    ids = readdirSync(paths.agents);
  } catch {
    return [];
  }
  const folds: Fold[] = [];
  for (const draft of ids) {
    const file = join(paths.agents, draft, "agent.json");
    let definition: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      definition = value as Record<string, unknown>;
    } catch {
      continue;
    }
    const app = definition.draft;
    if (typeof app !== "string" || !validAgentId(app) || app === draft || !validAgentId(draft)) continue;
    const rest = { ...definition };
    delete rest.draft;
    try {
      if (existsSync(join(paths.agents, app, "agent.json"))) {
        const kept = keptFor(paths, draft, now);
        renameSync(join(paths.agents, draft), join(kept, "agent"));
        if (existsSync(join(paths.apps, draft))) renameSync(join(paths.apps, draft), join(kept, "data"));
        folds.push({ draft, app, became: false, kept });
      } else {
        // The folder moves first: should that fail, it is still a draft, and tried again at the next start.
        renameSync(join(paths.agents, draft), join(paths.agents, app));
        writeFileSync(join(paths.agents, app, "agent.json"), JSON.stringify(rest, null, 2) + "\n");
        if (existsSync(join(paths.apps, draft)))
          renameSync(
            join(paths.apps, draft),
            existsSync(join(paths.apps, app)) ? join(keptFor(paths, draft, now), "data") : join(paths.apps, app),
          );
        folds.push({ draft, app, became: true });
      }
    } catch {
      /* Left as it is (a folder in use, say): tried again at the next start. */
    }
  }
  return folds;
}

/** Where a draft is put away: `backups/drafts/<draft>-<time>/`, made when first asked for. */
function keptFor(paths: { root: string }, draft: string, now: Date): string {
  const kept = join(paths.root, "backups", "drafts", `${draft}-${now.toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(kept, { recursive: true, mode: 0o700 });
  return kept;
}
