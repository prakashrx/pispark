import { expect, test } from "vitest";
import { href, parseRoute, settingsSections, type Route } from "./routes";

test("every screen's address reads back as the same screen", () => {
  const screens: Route[] = [
    { name: "home" },
    { name: "new" },
    { name: "session", id: "a1/b c" },
    { name: "session", id: "a1", panel: "details" },
    { name: "session", id: "a1", panel: "tasks" },
    { name: "session", id: "a1", view: "memory" },
    { name: "session", id: "a1", view: "my board" },
    { name: "app", id: "ai feed" },
    { name: "app", id: "feed", view: "saved items" },
    { name: "app", id: "feed", info: true },
    { name: "apps" },
    { name: "archived" },
    { name: "agents" },
    { name: "agents", id: "shop dev" },
    { name: "settings" },
    ...Object.keys(settingsSections).map((section) => ({ name: "settings", section }) as Route),
  ];
  for (const route of screens) expect(parseRoute(href(route))).toEqual(route);
});

test("an unknown or partial address goes home, never to an inherited name", () => {
  for (const hash of ["", "#", "#/", "#/missing", "#/toString", "#/__proto__", "#/s", "#/s/"])
    expect(parseRoute(hash)).toEqual({ name: "home" });
  expect(parseRoute("#/settings/toString")).toEqual({ name: "settings" });
  expect(parseRoute("#/settings/nope")).toEqual({ name: "settings" });
  expect(parseRoute("#agents")).toEqual({ name: "agents" });
  // Background moved into Settings: its old address lands there.
  expect(parseRoute("#/background")).toEqual({ name: "settings", section: "background" });
  expect(parseRoute("#/s/a1/details/nope")).toEqual({ name: "session", id: "a1", panel: "details" });
  // A view needs its key; without one the address is the session.
  expect(parseRoute("#/s/a1/view")).toEqual({ name: "session", id: "a1" });
  expect(parseRoute("#/s/a1/other")).toEqual({ name: "session", id: "a1" });
  // An app's address names the app; a page needs its key.
  expect(parseRoute("#/app")).toEqual({ name: "home" });
  expect(parseRoute("#/app/feed/view")).toEqual({ name: "app", id: "feed" });
  expect(parseRoute("#/app/feed/other")).toEqual({ name: "app", id: "feed" });
});
