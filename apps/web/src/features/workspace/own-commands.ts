/**
 * PiSpark's own commands, typed in a session's reply box. They act on the session itself, so they
 * never go to the agent, and they win over an extension's command of the same name.
 */
export const OWN_COMMANDS = [
  { name: "compact", description: "Summarize the earlier conversation. Words after it say what to keep." },
  { name: "clear", description: "Start fresh: a new session with the same setup. This one stays." },
] as const;

export type OwnCommand = { name: "compact"; focus: string } | { name: "clear" };

/** The command a reply is, when it is one of PiSpark's own: `/compact`, `/compact <what to keep>` or `/clear`. */
export function ownCommand(text: string): OwnCommand | undefined {
  const match = /^\/(compact|clear)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return undefined;
  const words = match[2]?.trim() ?? "";
  if (match[1] === "clear") return words ? undefined : { name: "clear" };
  return { name: "compact", focus: words };
}
