import { afterEach, expect, test } from "vitest";
import { layout } from "../../shell/layout.svelte";
import { router } from "../../shell/router.svelte";
import { details } from "./details.svelte";

afterEach(() => {
  details.close();
  layout.size = "expanded";
  layout.width = 1440;
  layout.sidebarHidden = false;
});

test("Details start closed, open and close with their button, and stay open from one session to the next", () => {
  router.route = { name: "session", id: "a" };
  expect(details.view("a")).toBeUndefined();
  details.toggle("a");
  expect(details.view("a")).toBe("details");
  expect(details.view("b")).toBe("details");
  details.toggle("a");
  expect(details.view("a")).toBeUndefined();
  expect(localStorage.getItem("pispark.details")).toBeNull();
});

test("a page opened from Details goes back to them, and only for its session", () => {
  router.route = { name: "session", id: "a" };
  details.show("a", "tasks", "p1");
  expect(details.view("a")).toBe("tasks");
  expect(details.focus("a")).toBe("p1");
  expect(details.view("b")).toBeUndefined();
  details.back();
  expect(details.view("a")).toBe("details");
  expect(details.focus("a")).toBeUndefined();
});

test("on compact, Details are a sheet with an address", () => {
  layout.size = "compact";
  layout.width = 390;
  details.show("a", "tasks", "p1");
  expect(window.location.hash).toBe("#/s/a/details/tasks");
  expect(details.focus("a")).toBe("p1");
});
