import { afterEach, expect, test } from "vitest";
import { followOwnLinks, ownLink, setSelf } from "./own-links";
import { onTheComputer, theComputer } from "./where";

const phone = new URL("https://box.tail1234.ts.net/#/s/abc");
afterEach(() => setSelf(undefined));

test("a link to PiSpark's own loopback address opens where the person is", () => {
  setSelf("http://127.0.0.1:3000");
  expect(ownLink("http://127.0.0.1:3000/#/app/notes", phone)).toBe("https://box.tail1234.ts.net/#/app/notes");
  expect(ownLink("http://localhost:3000/assets/x.png?v=1", phone)).toBe("https://box.tail1234.ts.net/assets/x.png?v=1");
  // Another port on the server is another program (a dev server), not PiSpark: left alone.
  expect(ownLink("http://127.0.0.1:5173/", phone)).toBeUndefined();
  expect(ownLink("https://example.com/", phone)).toBeUndefined();
  // On the computer itself, nothing changes.
  expect(ownLink("http://127.0.0.1:3000/#/app/notes", new URL("http://127.0.0.1:3000/"))).toBeUndefined();
  // Through a tunnel on another port, it still opens there.
  expect(ownLink("http://127.0.0.1:3000/#/x", new URL("http://127.0.0.1:3300/"))).toBe("http://127.0.0.1:3300/#/x");
});

test("until the server has said where it is, links are left as they are", () => {
  expect(ownLink("http://127.0.0.1:3000/#/app/notes", phone)).toBeUndefined();
});

test("following a link fixes it on the way out, including inside an extension's shadow root", () => {
  setSelf(`${location.protocol}//127.0.0.1:${location.port || "80"}`);
  const page = document.implementation.createHTMLDocument("t");
  followOwnLinks(page);
  const host = page.createElement("div");
  page.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  const link = page.createElement("a");
  link.href = `${location.protocol}//127.0.0.1:${location.port || "80"}/#/app/notes`;
  root.append(link);
  link.addEventListener("click", (event) => event.preventDefault());
  link.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
  // jsdom's page is at localhost: the link is pointed at this page's own origin.
  expect(link.href).toBe(`${location.origin}/#/app/notes`);
});

test("the computer is named for where the person is", () => {
  expect(onTheComputer(new URL("http://127.0.0.1:3300/"))).toBe(true);
  expect(theComputer(new URL("http://localhost:3000/"))).toBe("this computer");
  expect(theComputer(phone)).toBe("the server");
});

test("another program on the server is offered to open on this device, from another device only", async () => {
  const { serverPort } = await import("./own-links");
  setSelf("http://127.0.0.1:3000");
  expect(serverPort("http://127.0.0.1:5173/src/App.tsx?x=1#top", phone)).toEqual({ port: 5173, rest: "/src/App.tsx?x=1#top" });
  expect(serverPort("http://localhost:8000/", phone)).toEqual({ port: 8000, rest: "/" });
  // PiSpark itself goes the other way (ownLink); the web and the computer itself are left alone.
  expect(serverPort("http://127.0.0.1:3000/#/app/notes", phone)).toBeUndefined();
  expect(serverPort("https://example.com/", phone)).toBeUndefined();
  expect(serverPort("http://127.0.0.1:5173/", new URL("http://127.0.0.1:3000/"))).toBeUndefined();
});
