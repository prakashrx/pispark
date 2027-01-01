import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, test, vi } from "vitest";
import type { ResolvedSetting } from "../../../../server/src/contract/agent-protocol";
import SettingLines from "./SettingLines.svelte";

afterEach(cleanup);

const agent = { id: "helper", name: "Helper" };
const base = { id: "settings", name: "Settings" };
const wait: ResolvedSetting = { name: "wait", type: "number", value: 30, setBy: agent };
const city: ResolvedSetting = { name: "city", type: "text", value: "Paris", setBy: agent };

/** One setting on an agent; `save` answers with the setting as it stands after the save. */
function line(setting: ResolvedSetting, save: (value: unknown) => ResolvedSetting | Promise<ResolvedSetting>) {
  const onset = vi.fn(async (_name: string, value: unknown) => {
    const next = await save(value);
    await view.rerender({ settings: [next] });
  });
  const view = render(SettingLines, { settings: [setting], here: agent.id, extension: "weather", onset });
  return { onset, box: screen.getByRole("textbox") as HTMLInputElement };
}
const type = async (box: HTMLInputElement, value: string) => {
  await fireEvent.input(box, { target: { value } });
  await fireEvent.change(box);
  await new Promise((done) => setTimeout(done));
};

test("a saved value stays, as it was saved", async () => {
  const { onset, box } = line(wait, (value) => ({ ...wait, value: value as number }));
  await type(box, " 45 ");
  expect(onset).toHaveBeenCalledWith("wait", 45);
  expect(box.value).toBe("45");
});

test("text that isn't a number is not saved: the box goes back and says so until the next change", async () => {
  const { onset, box } = line(wait, (value) => ({ ...wait, value: value as number }));
  await type(box, "30s");
  expect(onset).not.toHaveBeenCalled();
  expect(box.value).toBe("30");
  expect(screen.getByRole("alert").textContent).toBe("Enter a number");
  expect(box.getAttribute("aria-invalid")).toBe("true");
  await type(box, "31");
  expect(box.value).toBe("31");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a save that fails puts the saved value back", async () => {
  // The page shows the error itself, so the save settles with nothing changed.
  const { onset, box } = line(city, () => city);
  await type(box, "Rome");
  expect(onset).toHaveBeenCalledWith("city", "Rome");
  expect(box.value).toBe("Paris");
});

test("emptying an inherited value brings it back", async () => {
  const inherited = { ...city, setBy: base };
  const { onset, box } = line(inherited, () => inherited);
  await type(box, "");
  expect(onset).toHaveBeenCalledWith("city", undefined);
  expect(box.value).toBe("Paris");
});

test("text typed while a save is under way is left alone", async () => {
  let finish = (_: ResolvedSetting) => {};
  const { box } = line(city, () => new Promise((resolve) => (finish = resolve)));
  await type(box, "Rome");
  await fireEvent.input(box, { target: { value: "Oslo" } });
  finish(city);
  await new Promise((done) => setTimeout(done));
  expect(box.value).toBe("Oslo");
});

test("a list shows its lines, each removed on its own, and an agent doesn't remove what Settings set", async () => {
  const sites: ResolvedSetting = { name: "sites", type: "list", label: "Sites", value: ["a.com", "b.com"], setBy: base };
  const onset = vi.fn(async () => {});
  const view = render(SettingLines, { settings: [sites], here: "settings", extension: "browser", onset });
  await fireEvent.click(screen.getByRole("button", { name: "Remove a.com" }));
  expect(onset).toHaveBeenCalledWith("sites", ["b.com"]);
  await view.rerender({ settings: [{ ...sites, value: [] }] });
  expect(screen.getByText("None yet")).toBeTruthy();
  await view.rerender({ settings: [sites], here: agent.id });
  expect(screen.getByText("from Settings")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Remove a.com" })).toBeNull();
});
