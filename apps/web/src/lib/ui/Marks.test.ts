import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, test } from "vitest";
import IdentityMark, { nameHue } from "./IdentityMark.svelte";
import Menu from "./Menu.svelte";
import SparkMark from "./SparkMark.svelte";
import StatusMark from "./StatusMark.svelte";

afterEach(() => cleanup());

test("a status mark says its state in words, beside it or for screen readers", () => {
  const { container, rerender } = render(StatusMark, { kind: "attention", label: "Needs you" });
  const mark = container.querySelector(".status-mark")!;
  expect(mark.getAttribute("data-kind")).toBe("attention");
  expect(mark.querySelector(".sr-only")?.textContent).toBe("Needs you");
  expect(mark.querySelector('[aria-hidden="true"]')?.textContent).toBe("?");

  rerender({ kind: "busy", label: "Working", words: true, detail: "2m" });
  expect(mark.querySelector(".word")?.textContent).toBe("Working 2m");
  expect(mark.querySelector(".sr-only")).toBeNull();
});

test("an identity mark shows an initial in a hue that stays with the name", () => {
  expect(nameHue("Shop develop")).toBe(nameHue("  shop develop "));
  const hues = new Set(["Coder", "Writer", "Shop", "Notes", "Research", "Ops"].map(nameHue));
  expect(hues.size).toBeGreaterThan(2);

  const { container } = render(IdentityMark, { name: " écrire" });
  const mark = container.querySelector(".identity") as HTMLElement;
  expect(mark.textContent).toBe("É");
  expect(mark.getAttribute("aria-hidden")).toBe("true");
  expect(mark.style.getPropertyValue("--h")).toBe(String(nameHue("écrire")));
});

test("PiSpark's mark is drawn heavier when small, and two marks don't share a gradient", () => {
  const small = render(SparkMark, { size: 24 }).container.querySelector("svg")!;
  const large = render(SparkMark, { size: 48 }).container.querySelector("svg")!;
  expect(small.closest(".spark-mark")?.getAttribute("aria-hidden")).toBe("true");
  expect(small.querySelector("path[stroke]")?.getAttribute("stroke-width")).toBe("14");
  expect(large.querySelector("path[stroke]")?.getAttribute("stroke-width")).toBe("11");
  const fill = (svg: Element) => svg.querySelector("rect")!.getAttribute("fill")!;
  expect(fill(small)).not.toBe(fill(large));
  expect(small.querySelector(`[id="${fill(small).slice(5, -1)}"]`)?.tagName).toBe("linearGradient");
});

test("PiSpark's mark is a status: a count of what waits, a mark for what didn't work, a spark that breathes at work", () => {
  const { container, rerender } = render(SparkMark, { count: 12 });
  const mark = container.querySelector(".spark-mark")!;
  expect(mark.querySelector(".badge")?.textContent).toBe("9+");
  expect(mark.classList.contains("live")).toBe(false);

  rerender({ count: 0, failed: true, live: true });
  expect(mark.querySelector(".badge.failed")?.textContent).toBe("!");
  expect(mark.classList.contains("live")).toBe(true);

  rerender({ count: 2, failed: true });
  expect(mark.querySelector(".badge")?.textContent).toBe("2");
  expect(mark.querySelector(".badge.failed")).toBeNull();

  rerender({ count: 0, failed: false });
  expect(mark.querySelector(".badge")).toBeNull();
});

test("a menu's panel closes from its scrim and keeps its items and title", async () => {
  render(Menu, { label: "Session actions", items: [{ id: "a", label: "Archive", onselect: () => {} }] });
  const trigger = screen.getByRole("button", { name: "Session actions" });
  await fireEvent.click(trigger);
  const menu = screen.getByRole("menu", { name: "Session actions" });
  expect(menu.querySelector(".sheet-title")?.textContent).toBe("Session actions");
  expect(screen.getByRole("menuitem", { name: "Archive" })).toBeTruthy();

  await fireEvent.click(document.querySelector(".sheet-scrim")!);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});
