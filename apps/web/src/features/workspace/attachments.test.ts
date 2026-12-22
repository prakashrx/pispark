import { expect, test, vi } from "vitest";
import { ATTACHMENT_MAX_BYTES, Attachments, BLOCKED } from "./attachments.svelte";

test("an attachment's problem is a value; its words are drawn from it", () => {
  const attachments = new Attachments();
  const big = new File([], "huge.bin");
  Object.defineProperty(big, "size", { value: ATTACHMENT_MAX_BYTES + 1 });
  const [id] = attachments.add([big]);
  expect(attachments.items[id!]?.problem).toBe("too-big");
  expect(attachments.tokens[id!]?.detail).toBe("over 100 MB");
  expect(attachments.blocked).toBe("failed");
  expect(BLOCKED[attachments.blocked!]).toBe("Remove the attachment that could not be added.");
  attachments.remove(id!);
  expect(attachments.blocked).toBeUndefined();
});

/** An upload the server answers with `status`, or that never reaches it (0). */
function answering(status: number, body = '{"name":"/files/a.png"}') {
  return class {
    status = 0;
    responseText = "";
    upload = {};
    onload?: () => void;
    onerror?: () => void;
    open() {}
    setRequestHeader() {}
    abort() {}
    send() {
      queueMicrotask(() => {
        if (status === 0) return this.onerror?.();
        this.status = status;
        this.responseText = body;
        this.onload?.();
      });
    }
  };
}

test("a failed upload says why, in words, and the new session's error names it", async () => {
  const cases: [number, string][] = [
    [0, "no connection"],
    [503, "server busy, try again"],
    [429, "server busy, try again"],
    [401, "signed out"],
    [403, "signed out"],
    [404, "session not found"],
    [413, "over 100 MB"],
    [500, "server error (500)"],
    [502, "server error (502)"],
  ];
  for (const [status, words] of cases) {
    vi.stubGlobal("XMLHttpRequest", answering(status));
    const attachments = new Attachments();
    const ids = attachments.add([new File(["x"], "a.png")]);
    expect(await attachments.uploadAll(ids, "s1")).toBe(false);
    expect(attachments.tokens[ids[0]!]?.detail).toBe(words);
    expect(attachments.tokens[ids[0]!]?.description).toBe(`a.png, 1 B: ${words}`);
    expect(attachments.why(ids)).toBe(words);
  }
  // A retry that works forgets the reason.
  vi.stubGlobal("XMLHttpRequest", answering(503));
  const attachments = new Attachments();
  const ids = attachments.add([new File(["x"], "a.png")]);
  await attachments.uploadAll(ids, "s1");
  vi.stubGlobal("XMLHttpRequest", answering(201));
  expect(await attachments.uploadAll(ids, "s1")).toBe(true);
  expect(attachments.items[ids[0]!]).toMatchObject({ state: "done", name: "/files/a.png", problem: undefined, status: undefined });
  expect(attachments.why(ids)).toBeUndefined();
  // An answer that says it worked but names no file is the server's fault.
  vi.stubGlobal("XMLHttpRequest", answering(201, "not json"));
  const broken = new Attachments();
  const [one] = broken.add([new File(["x"], "b.txt")]);
  await broken.uploadAll([one!], "s1");
  expect(broken.why([one!])).toBe("server error");
  vi.unstubAllGlobals();
});
