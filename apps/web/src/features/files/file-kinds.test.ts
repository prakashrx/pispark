import { expect, test } from "vitest";
import { formatBytes as fileSize } from "../../lib/bytes";
import { codeLanguage, fileKind } from "./file-kinds";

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
