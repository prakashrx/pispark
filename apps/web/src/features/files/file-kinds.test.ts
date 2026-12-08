import { expect, test } from "vitest";
import { formatBytes as fileSize } from "../../lib/bytes";
import { besideFile, codeLanguage, fileKind } from "./file-kinds";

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

test("a Markdown file's image named beside it is read from beside it, and nothing else is", () => {
  const file = "/api/sessions/s1/attachments/note.md";
  expect(besideFile(file, "pic.png")).toBe("/api/sessions/s1/attachments/pic.png");
  expect(besideFile(file, "./my%20pic.png")).toBe("/api/sessions/s1/attachments/my%20pic.png");
  expect(besideFile(file, "../other/pic.png")).toBeUndefined();
  expect(besideFile(file, "/etc/pic.png")).toBeUndefined();
  expect(besideFile(file, "https://example.com/pic.png")).toBeUndefined();
  expect(besideFile(file, "notes.txt")).toBeUndefined();
});
