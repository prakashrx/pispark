import { statSync } from "node:fs";
import { join } from "node:path";

/** Icon files, first found wins, and the most one may be. */
const ICON_FILES: readonly [string, string][] = [
  ["icon.svg", "image/svg+xml"],
  ["icon.png", "image/png"],
];
const ICON_MAX = 256 * 1024;

/** A folder's own icon. `version` changes whenever the file does, so a client can keep it until then. */
export interface Icon {
  file: string;
  type: string;
  version: string;
}

/** The icon in a folder: `icon.svg`, else `icon.png`, at most 256 KB; an agent's or an extension's. */
export function iconIn(dir: string): Icon | undefined {
  for (const [name, type] of ICON_FILES) {
    const file = join(dir, name);
    try {
      const stat = statSync(file);
      if (stat.isFile() && stat.size > 0 && stat.size <= ICON_MAX)
        return { file, type, version: `${stat.size.toString(36)}${Math.round(stat.mtimeMs).toString(36)}` };
    } catch {
      /* Not this one. */
    }
  }
  return undefined;
}
