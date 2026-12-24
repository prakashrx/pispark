import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { isAbsolute, join, parse, relative, resolve } from "node:path";
import { RELEASE_CHANNELS, type ReleaseChannel } from "../../server/src/contract/host-protocol.ts";
import { callControl, type ControlStatus } from "./control.ts";
import { Daemon } from "./daemon.ts";
import {
  addStartMenu,
  autostartEnabled,
  disableAutostart,
  enableAutostart,
  installCommand,
  openWindow,
  removeCommand,
  removeStartMenu,
  systemd,
  writeStartScript,
} from "./desktop.ts";
import { Install, NAME, ensureWindowless, identity, ownRelease, system32, windows, type Release } from "./install.ts";
import { pair, remote, setUp, terminal } from "./remote.ts";

const HELP = `pispark: runs PiSpark in the background and keeps it up to date.

  pispark start       start PiSpark if it is not running, and open it
  pispark open        open PiSpark's window
  pispark status      whether it is running, its version and address
  pispark stop        stop PiSpark
  pispark restart     restart PiSpark's server
  pispark update      check for an update and install it now
  pispark install <version>
                      install that version (older or newer, any channel) and keep it there;
                      resume updates in Settings › About
  pispark logs        where the logs are, and the end of the server log
  pispark remote      remote access: Tailscale, your own addresses and the paired devices
                      (numbered). With nothing set up, asks how you want to reach PiSpark.
  pispark remote on | off
                      Tailscale access on or off
  pispark remote add <https://address> | drop <https://address> | check
                      your own domain behind nginx or Caddy: accept it (and check it), stop
  pispark remote rename <n> <name> | remove <n>
                      a paired device, by its number in the list
  pispark pair        pair a phone or laptop: shows a code and a QR code, and waits
  pispark uninstall   remove PiSpark (keeps your data; --purge removes it too, after asking;
                      --purge --yes without asking)

  pispark setup       used by the installer: --channel stable|latest --port <n> [--home <folder>]
                      [--name <name>] [--keep] [--no-autostart] [--no-start] [--no-open]

A named install (setup --name dev) sits beside the main one with its own program folder, data
folder (~/.pispark-dev), port, login entry, service and command (pispark-dev).`;

function flag(args: string[], name: string) {
  return args.includes(`--${name}`);
}
function option(args: string[], name: string) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

function located(): { release: Release; install: Install } {
  const release = ownRelease();
  const install = release && Install.of(release);
  if (!release || !install) {
    console.error("This copy of the launcher is not part of an installed release (versions/<version>/).");
    process.exit(2);
  }
  return { release, install };
}

async function status(install: Install) {
  return callControl<ControlStatus>(install.root, { cmd: "status" });
}

/** How long to wait for a launcher that does not answer at all, and at most for a server still starting. */
const LAUNCHER_MS = 40_000;
const STARTING_MS = 10 * 60_000;

/**
 * Starts the launcher in the background (detached, without a window) and waits until PiSpark runs.
 * It waits as long as the server is starting (the first start on a new computer can take minutes)
 * and stops waiting once it stopped, so only a server that really did not start is a failure.
 */
async function startBackground(install: Install, release: Release): Promise<ControlStatus | undefined> {
  if (underSystemdInstalled(install)) systemd(install, "start");
  else spawn(release.windowless, [release.launcher, "run"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  const began = Date.now();
  let told = false;
  for (;;) {
    const s = await status(install);
    const waited = Date.now() - began;
    if (s?.server === "running" || (s ? s.server !== "starting" || waited > STARTING_MS : waited > LAUNCHER_MS)) return s;
    if (s && !told && waited > 15_000) {
      told = true;
      console.log("Still starting. The first start on a new computer can take a few minutes.");
    }
    await new Promise((done) => setTimeout(done, 500));
  }
}

/** Says PiSpark did not start, with the end of its server log, which usually says why. */
function notStarted(install: Install, s: ControlStatus | undefined): never {
  const log = join(install.logs, "server.log");
  console.error(s?.server === "starting" ? `PiSpark has not answered in ${STARTING_MS / 60_000} minutes.` : "PiSpark did not start.");
  const tail = existsSync(log) ? readFileSync(log, "utf8").trimEnd().split(/\r?\n/).slice(-12).join("\n") : "";
  if (tail) console.error(tail);
  console.error(`See ${log}`);
  process.exit(1);
}

/** Linux with the systemd service set up: systemd starts and stops PiSpark. */
function underSystemdInstalled(install: Install) {
  return !windows && autostartEnabled(install);
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

async function setup(args: string[]) {
  const { release, install } = located();
  const channelInput = option(args, "channel") ?? release.info.channel;
  if (!RELEASE_CHANNELS.includes(channelInput as ReleaseChannel)) throw new Error("--channel must be stable or latest");
  // Repair or reinstall: stop what runs first.
  if (await status(install)) {
    await callControl(install.root, { cmd: "stop" });
    await new Promise((done) => setTimeout(done, 1500));
  }
  let port = Number(option(args, "port") ?? install.choices().port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("--port must be a number from 1 to 65535");
  if (!option(args, "port")) while (!(await portFree(port)) && port < 65535) port++;
  const name = option(args, "name") ?? install.choices().name;
  if (name !== undefined && !NAME.test(name)) throw new Error("--name: lowercase letters, digits and dashes, up to 20 (e.g. dev)");
  // A named install keeps its data apart from the main one unless told otherwise.
  const home = option(args, "home") ?? install.choices().home ?? (name ? join(homedir(), `.pispark-${name}`) : undefined);
  const releases = process.env.PISPARK_RELEASES_URL;
  install.choose({
    channel: channelInput as ReleaseChannel,
    port,
    ...(home ? { home } : {}),
    ...(releases ? { releases } : {}),
    ...(name ? { name } : {}),
    // Installed as a specific version: kept there until updates are resumed.
    kept: flag(args, "keep") ? release.info.version : undefined,
  });
  ensureWindowless(release);
  install.point(release.info.version);
  const bin = installCommand(install);
  if (!flag(args, "no-autostart")) {
    try {
      enableAutostart(install);
    } catch (error) {
      if (windows) throw error;
      // No systemd user manager (a container, or WSL without systemd): no start at login.
      writeStartScript(install);
      console.log(
        `Could not set up the systemd user service (${(error as Error).message}). PiSpark will not start at login; start it with: pispark start`,
      );
    }
    addStartMenu(install);
  } else if (!windows) writeStartScript(install);
  console.log(`${identity(name).label} ${release.info.version} installed in ${install.root}`);
  console.log(`  channel ${channelInput}, address http://127.0.0.1:${port}`);
  console.log(`  data folder ${home ?? join(homedir(), ".pispark")}`);
  console.log(`  the ${identity(name).command} command: ${bin}`);
  if (flag(args, "no-start")) return;
  const s = await startBackground(install, release);
  if (s?.server !== "running") notStarted(install, s);
  if (flag(args, "no-open")) return void console.log(`PiSpark is running at ${s.address}`);
  if (openWindow(s.address)) return void console.log(`PiSpark is running at ${s.address}`);
  // No desktop: a server. Reach it from the person's own devices instead.
  await serverWelcome(s.address, identity(name).command);
}

/**
 * The end of setup on a computer without a desktop: keep PiSpark running after logout, then reach it
 * from the person's devices. With Tailscale ready, it is turned on and the first device paired; else
 * the person is asked how (Tailscale, their own domain, or only this computer for now). Needs no admin
 * rights; what does (setting up Tailscale) is shown, not run.
 */
async function serverWelcome(address: string, command: string) {
  const lingering = linger();
  console.log();
  console.log(
    lingering
      ? `PiSpark is running, and keeps running after you log out.`
      : `PiSpark is running. To keep it running after you log out, run once: sudo loginctl enable-linger $USER`,
  );
  console.log();
  const io = { say: (line = "") => console.log(line), ask: terminal() };
  try {
    const on = await remote(address, command, ["on"], { say: () => {} }).catch(() => undefined);
    const open = on ?? (await remote(address, command, [], { say: () => {} }));
    // Installed again (a repair or an update by hand): its devices are already paired.
    if (open?.devices.length) {
      await remote(address, command, [], io);
      return;
    }
    if (open) await pair(address, command, io);
    else await setUp(address, command, io);
  } catch (error) {
    console.log(`Remote access: ${(error as Error).message}. See: ${command} remote`);
  }
}

/** Keeps this user's services (PiSpark) running after logout. Allowed without admin rights on systemd. */
function linger(): boolean {
  const user = process.env.USER || process.env.LOGNAME;
  if (windows || !user) return true;
  const on = () => spawnSync("loginctl", ["show-user", user, "-p", "Linger", "--value"], { encoding: "utf8" }).stdout?.trim() === "yes";
  if (on()) return true;
  spawnSync("loginctl", ["enable-linger", user], { stdio: "ignore" });
  return on();
}

/** The running PiSpark's address, for the commands that talk to it. */
async function running(install: Install, command: string): Promise<string> {
  const s = await status(install);
  if (s?.server !== "running") throw new Error(`PiSpark is not running. Start it with: ${command} start`);
  return s.address;
}

/** The data folder `--purge` may delete: an absolute folder that is not a drive root and does not hold the home folder. */
function purgeable(folder: string): string {
  const data = resolve(folder);
  const toHome = relative(data, homedir());
  const holdsHome = !toHome || (!toHome.startsWith("..") && !isAbsolute(toHome));
  if (!isAbsolute(folder) || data === parse(data).root || holdsHome)
    throw new Error(`Refusing to delete the data folder ${folder}: it must be a folder of its own`);
  return data;
}

/** Whether to delete the data folder too: asked in the terminal, or said with --yes where there is none to ask in. */
async function purgeAgreed(data: string, args: string[]): Promise<boolean> {
  if (flag(args, "yes")) return true;
  const ask = terminal();
  if (!ask) throw new Error("Deleting your data needs a yes: run it in a terminal, or add --yes");
  const answer = await ask(`Delete your data in ${data} too: every session, agent, app, sign-in and key? This can't be undone. [y/N] `);
  return /^y(es)?$/i.test(answer?.trim() ?? "");
}

async function uninstall(args: string[]) {
  const { install } = located();
  const data = flag(args, "purge") ? purgeable(install.choices().home ?? join(homedir(), ".pispark")) : undefined;
  if (data && !(await purgeAgreed(data, args))) {
    console.log("Nothing removed.");
    return;
  }
  // Remote access first, while PiSpark still runs: otherwise Tailscale keeps serving an address with nothing behind it.
  const now = await status(install);
  if (now?.server === "running") {
    const off = await remote(now.address, identity(install.choices().name).command, ["off"], { say: () => {} }).catch(() => undefined);
    if (!off) console.log("Remote access may still be on in Tailscale; check with: tailscale serve status");
  }
  if (underSystemdInstalled(install)) systemd(install, "stop");
  if (await status(install)) {
    await callControl(install.root, { cmd: "stop" });
    await new Promise((done) => setTimeout(done, 2000));
  }
  disableAutostart(install);
  removeStartMenu(install);
  removeCommand(install);
  console.log(`Removing ${install.root}`);
  if (data) {
    console.log(`Removing your data in ${data}`);
    rmSync(data, { recursive: true, force: true });
  } else console.log("Your data (sessions, agents, settings) is kept.");
  if (windows) {
    // This program runs from the folder being removed: remove it once it has exited.
    const cmd = system32("cmd.exe");
    spawn(cmd, ["/d", "/c", `ping -n 3 127.0.0.1 >nul & rmdir /s /q "${install.root}"`], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }).unref();
  } else rmSync(install.root, { recursive: true, force: true });
}

async function main(args: string[]) {
  const [command = "help", ...rest] = args;
  switch (command) {
    case "run": {
      const { release, install } = located();
      await new Daemon(install, release).run();
      return;
    }
    case "start": {
      const { release, install } = located();
      const s = (await status(install)) ?? (await startBackground(install, release));
      if (!s) {
        console.error(`PiSpark did not start. See ${join(install.logs, "launcher.log")}`);
        process.exit(1);
      }
      if (!flag(rest, "no-open") && !openWindow(s.address)) console.log(`PiSpark is running at ${s.address}`);
      return;
    }
    case "open": {
      const { install } = located();
      if (!(await callControl(install.root, { cmd: "open" }))) {
        console.error("PiSpark is not running. Start it with: pispark start");
        process.exit(1);
      }
      return;
    }
    case "status": {
      const { release, install } = located();
      const s = await status(install);
      if (!s) {
        console.log(`${identity(install.choices().name).label} ${release.info.version} is not running. (${install.root})`);
        process.exit(3);
      }
      console.log(
        `${identity(install.choices().name).label} ${s.version}: ${s.server} at ${s.address} (launcher pid ${s.pid}, channel ${install.choices().channel})`,
      );
      return;
    }
    case "stop": {
      const { install } = located();
      if (underSystemdInstalled(install) && systemd(install, "stop")) return void console.log("Stopped.");
      if (!(await callControl(install.root, { cmd: "stop" }))) return void console.log("PiSpark is not running.");
      console.log("Stopping.");
      return;
    }
    case "restart": {
      const { install } = located();
      if (!(await callControl(install.root, { cmd: "restart" }))) return void console.log("PiSpark is not running.");
      console.log("Restarting the server.");
      return;
    }
    case "update": {
      const { install } = located();
      const result = await callControl<{ phase: string; version?: string; message?: string }>(install.root, { cmd: "update" }, 20 * 60_000);
      if (!result) return void console.log("PiSpark is not running. Start it with: pispark start");
      if (result.phase === "current") console.log("PiSpark is up to date.");
      else if (result.phase === "error") console.log(`Update failed: ${result.message}`);
      else console.log(`Update: ${result.phase}${result.version ? ` ${result.version}` : ""}`);
      return;
    }
    case "install": {
      const { install } = located();
      const version = rest[0]?.replace(/^v/, "");
      if (!version) return void console.log("Which version? pispark install <version>, e.g. pispark install 0.2.0");
      console.log(`Installing PiSpark ${version}…`);
      const result = await callControl<{ phase: string; version?: string; reason?: string; message?: string; kept?: string }>(
        install.root,
        { cmd: "install", version },
        30 * 60_000,
      );
      if (!result) return void console.log("PiSpark is not running, or it restarted into another launcher. Check with: pispark status");
      if (result.kept) console.log(`PiSpark ${result.kept} is running and kept there. Resume updates in Settings › About.`);
      else if (result.phase === "failed")
        console.log(`${version} did not start (${result.reason}). PiSpark went back to the version before.`);
      else console.log(`Install: ${result.phase}${result.message ? ` (${result.message})` : ""}`);
      return;
    }
    case "logs": {
      const { install } = located();
      console.log(`Logs: ${install.logs}`);
      const file = join(install.logs, "server.log");
      if (existsSync(file)) console.log(readFileSync(file, "utf8").split(/\r?\n/).slice(-40).join("\n"));
      return;
    }
    case "remote": {
      const { install } = located();
      const command = identity(install.choices().name).command;
      const io = { say: (line = "") => console.log(line), ask: terminal() };
      await remote(await running(install, command), command, rest, io);
      return;
    }
    case "pair": {
      const { install } = located();
      const command = identity(install.choices().name).command;
      if (!(await pair(await running(install, command), command, { say: (line = "") => console.log(line), ask: terminal() })))
        process.exitCode = 1;
      return;
    }
    case "setup":
      return setup(rest);
    case "uninstall":
      return uninstall(rest);
    default:
      console.log(HELP);
  }
}

main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
