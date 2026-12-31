import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, copyFileSync, mkdirSync, openSync, statSync, truncateSync } from "node:fs";
import { dirname } from "node:path";
import { PORT_IN_USE_EXIT, type LauncherMessage, type ServerMessage } from "../../server/src/contract/host-protocol.ts";
import { system32, windows, type Release } from "./install.ts";
import { portHolder } from "./port.ts";

export type ServerState = "starting" | "running" | "stopping" | "stopped" | "crashed";

export interface SupervisorOptions {
  port: number;
  home?: string;
  /** The server's output goes here (see `trimLog`). */
  logFile: string;
  onMessage: (message: ServerMessage) => void;
  onState: (state: ServerState) => void;
  /** Called once the server is up, to send it the launcher's state. */
  onReady: () => void;
  /** Something went wrong with the server and what is done about it, for the launcher's log. */
  onTrouble: (what: string) => void;
  /** Other waits than `TIMING`, for tests. */
  timing?: Partial<typeof TIMING>;
}

const QUICK_CRASHES = 5;
const CRASH_WINDOW_MS = 120_000;
const PORT_RETRY_MS = 5000;
/** Missed health checks in a row before a running server counts as hung. */
const HUNG_MISSES = 5;
const TIMING = {
  /** After five quick crashes: how long until the next try. */
  slowRetryMs: 5 * 60_000,
  /**
   * A running server is asked for its health this often, and has this long to answer. Together with
   * `HUNG_MISSES` that is about three minutes: restarting ends the replies being written, so a
   * server that is only busy, or a computer short of memory, gets time to recover.
   */
  healthEveryMs: 30_000,
  healthTimeoutMs: 10_000,
};

/**
 * Runs the server as a child: starts it, waits until it answers, restarts it when it crashes or
 * hangs (every few minutes once it has crashed five times quickly), and stops it gracefully over the
 * IPC channel.
 */
export class Supervisor {
  private child?: ChildProcess;
  private crashes: number[] = [];
  private restartTimer?: NodeJS.Timeout;
  private wanted = false;
  private release?: Release;
  /** The current child's watch: true once it answers, false if it ends first. */
  private up: Promise<boolean> = Promise.resolve(false);
  /** Given to each start, so only that server's answer counts as healthy. */
  private instance = "";
  state: ServerState = "stopped";
  /** How the server last ended on its own (a crash), for saying why a version failed. */
  lastExit?: { code: number | null; signal: string | null };
  /** The port answers for another program; the server is tried again every few seconds until it is free. */
  get portInUse() {
    return this.lastExit?.code === PORT_IN_USE_EXIT;
  }
  private readonly timing: typeof TIMING;
  constructor(private readonly options: SupervisorOptions) {
    this.timing = { ...TIMING, ...options.timing };
  }

  get address() {
    return `http://127.0.0.1:${this.options.port}`;
  }
  get runningRelease() {
    return this.release;
  }
  /** Says that the port is taken, and by which program if that can be told. */
  portMessage() {
    return `Port ${this.options.port} is in use by ${portHolder(this.options.port) ?? "another program"}`;
  }

  /**
   * Starts the server from a release. Settles once it answers (true), or false if it ends first;
   * with `withinMs`, also false when it has not answered by then (an update gives up on it). A
   * server that keeps starting is still watched either way, and becomes running when it answers.
   */
  async start(release: Release, withinMs?: number): Promise<boolean> {
    this.release = release;
    this.wanted = true;
    this.lastExit = undefined;
    this.spawn();
    if (withinMs === undefined) return this.up;
    const late = new Promise<false>((done) => setTimeout(() => done(false), withinMs).unref());
    return Promise.race([this.up, late]);
  }

  /** Stops the server: asks it to shut down, and ends its process tree if it has not after `graceMs`. */
  async stop(graceMs = 10_000): Promise<void> {
    this.wanted = false;
    clearTimeout(this.restartTimer);
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      this.setState("stopped");
      return;
    }
    this.setState("stopping");
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    try {
      if (child.connected) child.send({ type: "shutdown" } satisfies LauncherMessage);
      else if (!windows) child.kill("SIGTERM");
    } catch {
      /* Already gone. */
    }
    const timer = new Promise<"late">((done) => setTimeout(() => done("late"), graceMs).unref());
    if ((await Promise.race([exited, timer])) === "late") {
      killTree(child.pid);
      await exited;
    }
    this.setState("stopped");
  }

  send(message: LauncherMessage) {
    try {
      if (this.child?.connected) this.child.send(message);
    } catch {
      /* The server is restarting; it gets the state again when it is ready. */
    }
  }

  /** Until this child answers `/api/health` (true: running, and told so) or ends (false). */
  private async watch(child: ChildProcess): Promise<boolean> {
    while (this.watching(child)) {
      if ((await this.healthy(1000)) && this.watching(child)) {
        this.lastExit = undefined;
        this.setState("running");
        this.options.onReady();
        void this.endIfHung(child);
        return true;
      }
      await sleep(300);
    }
    return false;
  }

  /** While this child runs: ends it once it has stopped answering, so it is restarted like after a crash. */
  private async endIfHung(child: ChildProcess) {
    let misses = 0;
    while (misses < HUNG_MISSES) {
      await sleep(this.timing.healthEveryMs);
      if (!this.watching(child)) return;
      misses = (await this.healthy(this.timing.healthTimeoutMs)) ? 0 : misses + 1;
      if (!this.watching(child)) return;
    }
    this.options.onTrouble(`server missed ${HUNG_MISSES} health checks in a row; ending it`);
    killTree(child.pid);
  }

  /** This child is the current server, still wanted and still running. */
  private watching(child: ChildProcess) {
    return this.child === child && this.wanted && child.exitCode === null && child.signalCode === null;
  }

  /** The current server answers `/api/health`, and not another program on its port. */
  private async healthy(timeoutMs: number): Promise<boolean> {
    try {
      const response = await fetch(`${this.address}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
      const body = response.ok ? ((await response.json()) as { service?: string; instance?: string }) : {};
      return body.service === "pispark" && body.instance === this.instance;
    } catch {
      return false;
    }
  }

  private spawn() {
    const release = this.release!;
    this.setState("starting");
    const log = openLog(this.options.logFile);
    this.instance = randomUUID();
    const child = spawn(release.node, [release.server], {
      cwd: dirname(release.server),
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(this.options.port),
        PISPARK_LAUNCHER: "1",
        PISPARK_INSTANCE: this.instance,
        ...(this.options.home ? { PISPARK_HOME: this.options.home } : {}),
      },
      stdio: ["ignore", log, log, "ipc"],
      windowsHide: true,
      // Its own process group on Linux, so a forced stop ends what it started too.
      detached: !windows,
    });
    closeSync(log);
    this.child = child;
    this.up = this.watch(child);
    child.on("message", (message) => this.options.onMessage(message as ServerMessage));
    child.on("error", () => {
      /* Reported through exit. */
    });
    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      if (!this.wanted) return;
      const waitingForPort = this.portInUse;
      this.lastExit = { code, signal };
      if (this.portInUse) {
        if (!waitingForPort) this.options.onTrouble(`${this.portMessage()}; waiting for it`);
        // Not a crash: wait for the port, however long that takes.
        this.setState("starting");
        this.restartTimer = setTimeout(() => this.spawn(), PORT_RETRY_MS);
        return;
      }
      // Not asked to stop: a crash.
      const now = Date.now();
      this.crashes = [...this.crashes.filter((t) => now - t < CRASH_WINDOW_MS), now];
      const often = this.crashes.length >= QUICK_CRASHES;
      const delay = often ? this.timing.slowRetryMs : Math.min(1000 * 2 ** (this.crashes.length - 1), 15_000);
      this.options.onTrouble(`server ended (${signal ?? `exit code ${code}`}); starting it again in ${delay / 1000} s`);
      this.setState(often ? "crashed" : "starting");
      this.restartTimer = setTimeout(() => this.spawn(), delay);
    });
  }

  /** Restarts it now, without waiting for the next try (Restart in the tray, `pispark restart`). */
  async restart(): Promise<boolean> {
    await this.stop();
    this.crashes = [];
    return this.release ? this.start(this.release) : false;
  }

  private setState(state: ServerState) {
    if (this.state === state) return;
    this.state = state;
    this.options.onState(state);
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Ends a process and everything it started. */
export function killTree(pid: number | undefined) {
  if (!pid) return;
  if (windows) {
    spawnSync(system32("taskkill.exe"), ["/PID", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* Gone. */
    }
  }
}

/** A log keeps its newest 5 MB, then one older file. */
const LOG_LIMIT = 5 * 1024 * 1024;

/** Opens a log for appending, moving it aside first when it has grown past the limit. */
export function openLog(file: string): number {
  mkdirSync(dirname(file), { recursive: true });
  trimLog(file);
  return openSync(file, "a");
}

/**
 * Moves a log that has grown past the limit to `<file>.1`. It is copied, then emptied in place, so a
 * process still appending to it (the server writes its output straight to `server.log`) carries on
 * at the start of the emptied file.
 */
export function trimLog(file: string): void {
  try {
    if (statSync(file).size <= LOG_LIMIT) return;
    copyFileSync(file, `${file}.1`);
    truncateSync(file);
  } catch {
    /* Missing, or busy: keep appending. */
  }
}
