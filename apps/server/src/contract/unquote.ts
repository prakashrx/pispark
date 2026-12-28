/** A front-matter value without its quotes, and with what the quotes had escaped as it was meant. */
export function unquote(value: string): string {
  if (/^'.*'$/.test(value)) return value.slice(1, -1).replaceAll("''", "'");
  if (!/^".*"$/.test(value)) return value;
  try {
    return JSON.parse(value) as string; // the agent page writes them with JSON.stringify
  } catch {
    return value.slice(1, -1); // written by hand, with escapes JSON doesn't have
  }
}
