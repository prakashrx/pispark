import { existsSync, readFileSync } from "node:fs";
import { writeAtomic } from "../files.js";
import type { HostSettings } from "../../contract/protocol.js";
import { deviceName } from "../../contract/remote-protocol.js";
import { RuntimeError } from "./errors.js";

/** PiSpark's own settings, in `<home>/settings.json`. Missing or unreadable values use the defaults. */
const DEFAULT_SETTINGS: HostSettings = { maxRunning: 8, unattendedPaused: false };
export const MAX_RUNNING = 32;

const validRunning = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= MAX_RUNNING;

export function readSettings(path: string): HostSettings {
  if (!existsSync(path)) return { ...DEFAULT_SETTINGS };
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Partial<HostSettings>;
    const name = typeof value.name === "string" ? deviceName(value.name) : undefined;
    return {
      maxRunning: validRunning(value.maxRunning) ? value.maxRunning : DEFAULT_SETTINGS.maxRunning,
      unattendedPaused: value.unattendedPaused === true,
      ...(name ? { name } : {}),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** A change from a client: one or more known keys, values in range. An empty name goes back to the computer's. */
export function validSettings(value: unknown): Partial<HostSettings> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RuntimeError("invalid-input");
  const change = value as Partial<HostSettings>;
  const keys = Object.keys(change);
  if (
    !keys.length ||
    keys.some((key) => key !== "maxRunning" && key !== "unattendedPaused" && key !== "name") ||
    ("maxRunning" in change && !validRunning(change.maxRunning)) ||
    ("unattendedPaused" in change && typeof change.unattendedPaused !== "boolean") ||
    ("name" in change && (typeof change.name !== "string" || (change.name.trim() !== "" && !deviceName(change.name))))
  )
    throw new RuntimeError("invalid-input");
  return {
    ...(change.maxRunning !== undefined ? { maxRunning: change.maxRunning } : {}),
    ...(change.unattendedPaused !== undefined ? { unattendedPaused: change.unattendedPaused } : {}),
    ...(change.name !== undefined ? { name: deviceName(change.name) ?? "" } : {}),
  };
}

export function writeSettings(path: string, settings: HostSettings): void {
  try {
    writeAtomic(path, JSON.stringify(settings, null, 2) + "\n");
  } catch {
    throw new RuntimeError("storage");
  }
}
