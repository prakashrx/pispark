import { describe, expect, it } from "vitest";
import { ownCommand } from "./own-commands";

describe("ownCommand", () => {
  it("reads /compact with or without words on what to keep, and /clear alone", () => {
    expect(ownCommand("/compact")).toEqual({ name: "compact", focus: "" });
    expect(ownCommand("  /compact keep the API decisions\nand the port ")).toEqual({
      name: "compact",
      focus: "keep the API decisions\nand the port",
    });
    expect(ownCommand("/clear")).toEqual({ name: "clear" });
  });
  it("leaves everything else to the agent", () => {
    expect(ownCommand("/clear the cache please")).toBeUndefined();
    expect(ownCommand("/compacted")).toBeUndefined();
    expect(ownCommand("please /compact")).toBeUndefined();
    expect(ownCommand("/review")).toBeUndefined();
  });
});
