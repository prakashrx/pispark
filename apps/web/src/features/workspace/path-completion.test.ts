import { expect, test } from "vitest";
import { completions, folderPart, hostPath, isAbsolutePath, splitPath, trimSeparator } from "./path-completion";

test("a typed path is read in the host's style: on Windows a / is a \\", () => {
  expect(hostPath("D:/dev/pi", "\\")).toBe("D:\\dev\\pi");
  expect(hostPath("/srv/app", "/")).toBe("/srv/app");
});

test("the folder to list is the part before the last separator; ~ alone is home", () => {
  expect(splitPath("D:\\dev\\pisp", "\\")).toEqual({ dir: "D:\\dev\\", rest: "pisp" });
  expect(splitPath("D:/dev/", "\\")).toEqual({ dir: "D:\\dev\\", rest: "" });
  expect(splitPath("/srv/ap", "/")).toEqual({ dir: "/srv/", rest: "ap" });
  expect(splitPath("~", "/")).toEqual({ dir: "~/", rest: "" });
  expect(splitPath("projects", "/")).toEqual({ rest: "projects" });
});

test("completions start with what is typed, without case on Windows; dot-entries only when asked for", () => {
  const names = ["pispark", "PiSpark-design", ".git", "notes"];
  expect(completions(names, "pis", "\\")).toEqual(["pispark", "PiSpark-design"]);
  expect(completions(names, "pis", "/")).toEqual(["pispark"]);
  expect(completions(names, "", "/")).toEqual(["pispark", "PiSpark-design", "notes"]);
  expect(completions(names, ".", "/")).toEqual([".git"]);
});

test("@ paths: a drive, a root or ~ is a path of its own; ./ and ../ and names are the session folder's", () => {
  expect(isAbsolutePath("D:\\", "\\")).toBe(true);
  expect(isAbsolutePath("d:/dev", "\\")).toBe(true);
  expect(isAbsolutePath("~\\notes", "\\")).toBe(true);
  expect(isAbsolutePath("/srv", "/")).toBe(true);
  expect(isAbsolutePath("..\\test", "\\")).toBe(false);
  expect(isAbsolutePath("./src", "/")).toBe(false);
  expect(isAbsolutePath("src", "/")).toBe(false);
  expect(folderPart("..\\te", "\\")).toBe("..\\");
  expect(folderPart("D:\\dev/pi", "\\")).toBe("D:\\dev/");
  expect(folderPart("a\\b", "/")).toBe("");
  expect(folderPart("g", "\\")).toBe("");
});

test("a chosen folder loses its last separator, unless it is a root", () => {
  expect(trimSeparator("D:\\dev\\", "\\")).toBe("D:\\dev");
  expect(trimSeparator("C:\\", "\\")).toBe("C:\\");
  expect(trimSeparator("/", "/")).toBe("/");
  expect(trimSeparator("/srv/", "/")).toBe("/srv");
});
