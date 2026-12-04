/** Whether this computer has a desktop where a browser can open: Windows and macOS do; Linux with a display. */
export function hasDesktop(platform = process.platform, env: NodeJS.ProcessEnv = process.env): boolean {
  if (platform === "win32" || platform === "darwin") return true;
  return !!(env.DISPLAY || env.WAYLAND_DISPLAY);
}
