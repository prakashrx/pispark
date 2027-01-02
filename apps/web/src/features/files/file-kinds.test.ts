import { expect, test } from "vitest";
import { formatBytes as fileSize } from "../../lib/bytes";
import { codeLanguage, fileKind, sessionFile, savedFrom } from "./file-kinds";

test("a file is shown by what its name says it is", () => {
  expect(fileKind("photo.PNG")).toBe("image");
  expect(fileKind("report.pdf")).toBe("pdf");
  expect(fileKind("notes.md")).toBe("markdown");
  expect(fileKind("data.csv")).toBe("text");
  expect(fileKind("archive.zip")).toBe("other");
  expect(fileKind("song.MP3")).toBe("audio");
  expect(fileKind("clip.webm")).toBe("video");
  expect(codeLanguage("app.ts")).toBe("ts");
  expect(codeLanguage("tool.mjs")).toBe("javascript");
  expect(codeLanguage("data.csv")).toBeUndefined();
  expect(codeLanguage("notes.md")).toBeUndefined();
  expect(fileSize(512)).toBe("512 B");
  expect(fileSize(12_800)).toBe("13 KB");
  expect(fileSize(3_500_000)).toBe("3.3 MB");
});

test("a session's file is found however a text names it, and nothing outside its files folder is", () => {
  const found = (href: string, beside?: string) => sessionFile("s1", href, beside);
  expect(found("files/takes/voice 1.mp3")).toEqual({
    path: "takes/voice 1.mp3",
    url: "/api/sessions/s1/attachments/takes/voice%201.mp3",
    kind: "audio",
  });
  expect(found("./files/shot.png")?.kind).toBe("image");
  expect(found("files/clip.webm")?.kind).toBe("video");
  expect(found("files/report.pdf")?.kind).toBe("other");
  expect(found("/home/me/.pispark/sessions/s1/files/a%20b.txt")?.path).toBe("a b.txt");
  expect(found("C:\\Users\\me\\.pispark\\sessions\\s1\\files\\x.png")?.path).toBe("x.png");
  expect(found("/api/sessions/s1/attachments/takes/one.wav")?.path).toBe("takes/one.wav");
  expect(found("50% off.txt", "")?.path).toBe("50% off.txt");
  // Beside a file in a folder: relative to that folder, never above the files folder.
  expect(found("pic.png", "takes")?.path).toBe("takes/pic.png");
  expect(found("../pic.png", "takes")?.path).toBe("pic.png");
  expect(found("../../pic.png", "takes")).toBeUndefined();
  for (const nowhere of [
    "pic.png",
    "docs/notes.md",
    "files/.env",
    "files/../session.json",
    "/home/me/.pispark/sessions/s2/files/x.png",
    "/etc/passwd",
    "https://example.com/files/x.png",
    "//example.com/x.png",
    "#files/x",
    "files/a/b/c/d/e/f/g/h/i.txt",
  ])
    expect(found(nowhere), nowhere).toBeUndefined();
});

test("a picture in the history is saved under its description, a file under its own name", () => {
  const part = "/api/sessions/s1/items/r1/parts/0";
  expect(new URL(savedFrom(part, 'A "bird": dawn/dusk')).searchParams.get("download")).toBe("A bird dawn dusk");
  expect(new URL(savedFrom(part, "???")).searchParams.get("download")).toBe("image");
  const file = "/api/sessions/s1/attachments/bird.png";
  expect(savedFrom(file, "A bird")).toBe(file);
});
