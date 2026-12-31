import { spawnSync } from "node:child_process";
import { system32, windows } from "./install.ts";

/** The program listening on a port, such as `node (process 123)`. Undefined when the system does not say: Linux names only this user's programs. */
export function portHolder(port: number): string | undefined {
  if (!windows) return holderFromSs(output("ss", ["-Hltnp", `sport = :${port}`]));
  const pid = pidFromNetstat(output(system32("netstat.exe"), ["-ano", "-p", "TCP"]), port);
  if (!pid) return;
  const name = /^"([^"]+)"/.exec(output(system32("tasklist.exe"), ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]).trim())?.[1];
  return name ? `${name} (process ${pid})` : `process ${pid}`;
}

/** From `ss -Hltnp`: `LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=123,fd=20))`. */
export function holderFromSs(text: string): string | undefined {
  const found = /users:\(\("([^"]+)",pid=(\d+)/.exec(text);
  return found ? `${found[1]} (process ${found[2]})` : undefined;
}

/** From `netstat -ano`: `TCP 127.0.0.1:3000 0.0.0.0:0 LISTENING 123`. The state's name is translated, so a listener is told by its empty far end. */
export function pidFromNetstat(text: string, port: number): string | undefined {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .find(([, local, remote]) => local?.endsWith(`:${port}`) && remote?.endsWith(":0"))
    ?.at(-1);
}

function output(file: string, args: string[]): string {
  return spawnSync(file, args, { encoding: "utf8", windowsHide: true, timeout: 5000 }).stdout ?? "";
}
