/**
 * Links to PiSpark's own loopback address (`http://127.0.0.1:3000/#/app/notes`) open where the person
 * is. Agents and extensions on the server know PiSpark by the address it reaches itself at, and pass
 * it on in replies and views (the browser view's "Open in my own browser", say); from a phone or
 * another computer that address leads nowhere. One rule for the whole page, however the link was
 * made: on the way out, it is pointed at the address this page was opened at.
 */
let self: URL | undefined;

/** Where the server reaches itself, as `/api/host` says. */
export function setSelf(address: string | undefined) {
  try {
    self = address ? new URL(address) : undefined;
  } catch {
    self = undefined;
  }
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The address to open instead of `href`, when it points at PiSpark itself from somewhere else; else undefined. */
export function ownLink(href: string, here: Location | URL = location): string | undefined {
  if (!self) return;
  let url: URL;
  try {
    url = new URL(href, here.href);
  } catch {
    return;
  }
  if (!LOOPBACK.has(url.hostname) || url.port !== self.port || url.protocol !== self.protocol) return;
  // Already here (this page is the server's own address): nothing to change.
  if (url.origin === here.origin) return;
  return `${here.origin}${url.pathname}${url.search}${url.hash}`;
}

/**
 * Another program on the server, linked by its loopback address (`http://127.0.0.1:5173/`, a dev
 * server an agent started): its port and the rest of the address, when the link is followed from
 * another device, where loopback is the device itself; else undefined.
 */
export function serverPort(href: string, here: Location | URL = location): { port: number; rest: string } | undefined {
  if (LOOPBACK.has(here.hostname)) return;
  let url: URL;
  try {
    url = new URL(href, here.href);
  } catch {
    return;
  }
  if (!LOOPBACK.has(url.hostname) || url.protocol !== "http:" || !url.port) return;
  if (self && url.port === self.port) return;
  return { port: Number(url.port), rest: `${url.pathname}${url.search}${url.hash}` };
}

/** What the page does with a link to another program on the server: asks whether to open its port (`OpenPort`). */
let opener: ((port: number, rest: string) => void) | undefined;
export function onServerPort(open: ((port: number, rest: string) => void) | undefined) {
  opener = open;
}

/** Points links at PiSpark itself to this page's address as they are followed (click, middle click, keyboard). */
export function followOwnLinks(target: Document = document) {
  const fix = (event: Event) => {
    for (const node of event.composedPath()) {
      if (!(node instanceof HTMLAnchorElement) || !node.href) continue;
      const instead = ownLink(node.href);
      if (instead) node.href = instead;
      // A dev server on the server: offered to open on this device, on a plain click.
      const other = !instead && event.type !== "contextmenu" ? serverPort(node.href) : undefined;
      if (other && opener) {
        event.preventDefault();
        opener(other.port, other.rest);
      }
      return;
    }
  };
  target.addEventListener("click", fix, true);
  target.addEventListener("auxclick", fix, true);
  // A link opened from its context menu, or copied, is pointed there too.
  target.addEventListener("contextmenu", fix, true);
}
