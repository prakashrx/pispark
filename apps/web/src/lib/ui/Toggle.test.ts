import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, expect, test } from "vitest";
import Toggle from "./Toggle.svelte";

afterEach(cleanup);

/** A switch that is on, whose saves end when the test says so. */
function switchedOn() {
  const saves: { resolve: () => void; reject: (reason: Error) => void }[] = [];
  const save = () => new Promise<void>((resolve, reject) => saves.push({ resolve, reject })).catch(() => {});
  const view = render(Toggle, { label: "Pause all", checked: true, onchange: save });
  return { view, saves, input: screen.getByRole("switch", { name: "Pause all" }) as HTMLInputElement };
}
/** Lets the promises a settled save woke run. */
const settled = () => new Promise((done) => setTimeout(done));

test("a saved change shows the tap at once and stays", async () => {
  const { view, saves, input } = switchedOn();
  await fireEvent.click(input);
  expect(input.checked).toBe(false);
  await view.rerender({ checked: false });
  saves[0]!.resolve();
  await settled();
  expect(input.checked).toBe(false);
});

test("a refused change shows the tap while it saves, then the real setting; the next tap works", async () => {
  const { view, saves, input } = switchedOn();
  await fireEvent.click(input);
  await tick();
  expect(input.checked).toBe(false);
  saves[0]!.reject(new Error("refused"));
  await settled();
  expect(input.checked).toBe(true);

  await fireEvent.click(input);
  await view.rerender({ checked: false });
  saves[1]!.resolve();
  await settled();
  expect(input.checked).toBe(false);
});

test("a change that only asks first keeps showing the real setting", async () => {
  render(Toggle, { label: "Remote access", checked: true, onchange: () => {} });
  const input = screen.getByRole("switch", { name: "Remote access" }) as HTMLInputElement;
  await fireEvent.click(input);
  await settled();
  expect(input.checked).toBe(true);
});

test("an earlier save that settles late doesn't undo a newer tap", async () => {
  const { saves, input } = switchedOn();
  await fireEvent.click(input);
  await fireEvent.click(input);
  await fireEvent.click(input);
  saves[0]!.resolve();
  await settled();
  expect(input.checked).toBe(false);
  saves[2]!.resolve();
  await settled();
  expect(input.checked).toBe(true);
});
