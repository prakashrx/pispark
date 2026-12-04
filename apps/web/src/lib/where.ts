/**
 * Where the person is, as far as the page can tell: on the computer running PiSpark (a loopback
 * address, an SSH tunnel included), or on another device (a remote address). Words that name the
 * computer follow it: "this computer" there, "the server" from anywhere else.
 */
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function onTheComputer(here: Location | URL = location): boolean {
  return LOOPBACK.has(here.hostname);
}

/** "this computer" on the computer running PiSpark, "the server" from another device. */
export function theComputer(here: Location | URL = location): string {
  return onTheComputer(here) ? "this computer" : "the server";
}
