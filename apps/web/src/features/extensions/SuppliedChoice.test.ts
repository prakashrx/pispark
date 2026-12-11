import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, test, vi } from "vitest";
import SuppliedChoice from "./SuppliedChoice.svelte";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

test("asks the agent's extension for its options, shows the kept one by its label, and chooses another", async () => {
  const fetch = vi.fn(async () =>
    answer(200, {
      choices: [
        { value: "openrouter/a", label: "A", group: "OpenRouter" },
        { value: "groq/b", label: "B", group: "Groq" },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const onchoose = vi.fn();
  render(SuppliedChoice, { extension: "voice", setting: "model", agent: "helper", label: "Model", value: "openrouter/a", onchoose });
  const trigger = await screen.findByRole("button", { name: "Model: A" });
  expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe("/api/extensions/voice/choices/model?agent=helper");
  await fireEvent.click(trigger);
  await fireEvent.click(await screen.findByRole("option", { name: /B/ }));
  expect(onchoose).toHaveBeenCalledWith("groq/b");
});

test("says when the options can't be loaded, even with a value kept, and asks again on Try again", async () => {
  const fetch = vi.fn(async () => answer(502, { error: "choices-failed" }));
  vi.stubGlobal("fetch", fetch);
  render(SuppliedChoice, { extension: "voice", setting: "model", label: "Model", value: "openrouter/a", onchoose: () => {} });
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Couldn't load the choices");
  // Settings' own list: no agent in the address.
  expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe("/api/extensions/voice/choices/model");
  fetch.mockImplementation(async () => answer(200, { choices: [{ value: "openrouter/a", label: "A" }] }));
  await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "Model: A" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
