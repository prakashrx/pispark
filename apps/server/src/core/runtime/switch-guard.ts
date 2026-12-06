import { readFileSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/**
 * Unattended work is the person's to allow (VISION §6): a routine runs on its own and a hold keeps a
 * session awake, so their switches (`routine:<id>`, `hold:<extension>`) in an agent's `agent.json`
 * are turned on by the person, in App info or when an app asks, never by an agent writing the file.
 * A write or an edit through the agent's file tools that would add one is refused with where the
 * person turns it on. A shell command can still change the file: this is a guard, not a sandbox.
 */
const UNATTENDED = /^(routine|hold):/;

/** The switches a definition turns on, from its JSON text; none when it isn't one. */
function switchesOf(text: string | undefined): Set<string> {
  if (text === undefined) return new Set();
  try {
    const on = (JSON.parse(text) as { on?: unknown }).on;
    return new Set(Array.isArray(on) ? on.filter((s): s is string => typeof s === "string" && UNATTENDED.test(s)) : []);
  } catch {
    return new Set();
  }
}

/** What an `edit` would leave in the file, when its replacements apply exactly once each. */
function edited(before: string, input: Record<string, unknown>): string | undefined {
  const edits = Array.isArray(input.edits)
    ? input.edits
    : input.oldText !== undefined
      ? [{ oldText: input.oldText, newText: input.newText }]
      : [];
  let out = before;
  for (const each of edits as { oldText?: unknown; newText?: unknown }[]) {
    if (typeof each?.oldText !== "string" || typeof each.newText !== "string" || !each.oldText) return undefined;
    const at = out.indexOf(each.oldText);
    if (at < 0 || out.indexOf(each.oldText, at + 1) >= 0) return undefined;
    out = out.slice(0, at) + each.newText + out.slice(at + each.oldText.length);
  }
  return out;
}

/** Whether `file` is an agent's or a session layer's definition in PiSpark's data folder `home`. */
function isDefinition(home: string, file: string): boolean {
  if (basename(file) !== "agent.json") return false;
  const rel = relative(resolve(home), resolve(dirname(file)));
  if (rel.startsWith("..")) return false;
  const parts = rel.split(sep);
  return (parts.length === 2 && parts[0] === "agents") || (parts.length === 3 && parts[0] === "sessions" && parts[2] === "agent");
}

export function guardUnattendedSwitches(pi: ExtensionAPI, home: (ctx: ExtensionContext) => string | undefined): void {
  pi.on("tool_call", (event, ctx) => {
    const input = event.input as Record<string, unknown>;
    const root = home(ctx);
    if ((event.toolName !== "write" && event.toolName !== "edit") || typeof input.path !== "string" || !root) return undefined;
    const file = resolve(ctx.cwd, input.path.replace(/^@/, ""));
    if (!isDefinition(root, file)) return undefined;
    let before: string | undefined;
    try {
      before = readFileSync(file, "utf8");
    } catch {
      before = undefined;
    }
    const after =
      event.toolName === "write"
        ? typeof input.content === "string"
          ? input.content
          : undefined
        : before === undefined
          ? undefined
          : edited(before, input);
    if (after === undefined) return undefined;
    const had = switchesOf(before);
    const added = [...switchesOf(after)].filter((s) => !had.has(s));
    if (!added.length) return undefined;
    return {
      block: true,
      reason: `Not saved. ${added.join(", ")} would let it work on its own, which is the person's to turn on: they do it in the app's App info (On its own), or when the app asks. Tell them it's waiting there, and leave the switch out.`,
    };
  });
}
