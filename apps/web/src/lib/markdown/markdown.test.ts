import { beforeEach, expect, test, vi } from "vitest";
import { BlockStream, codeBlock, repairOpenBlock } from "./parse";
import type { FenceRenderer } from "./enhance";
import { MarkdownView, type MarkdownOptions } from "./view";
import type { HostFile } from "./sanitize";

// Updates draw at once instead of on the next animation frame.
beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) => (draw(0), 0));
});

function shown(text: string, options?: MarkdownOptions): HTMLElement {
  const root = document.createElement("div");
  new MarkdownView(root, options).update(text);
  return root;
}

test("code becomes a fenced block that outlasts the backticks inside it", () => {
  expect(codeBlock("let a = 1;", "ts")).toBe("```ts\nlet a = 1;\n```");
  expect(codeBlock("a ```` b", "md")).toBe("`````md\na ```` b\n`````");
});

test("GitHub Markdown keeps what it means: task lists, alignment, footnotes and inline HTML", () => {
  const root = shown(
    [
      "- [x] done\n- [ ] to do",
      "| Name | Count |\n|:--|--:|\n| a | 1 |",
      "H<sub>2</sub>O, x<sup>2</sup>, <kbd>Ctrl</kbd>, <mark>marked</mark>",
      "<details><summary>More</summary>\n\nHidden text\n\n</details>",
      "A claim[^1].\n\n[^1]: The source.",
    ].join("\n\n"),
  );
  const boxes = root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  expect([...boxes].map((box) => box.checked)).toEqual([true, false]);
  expect([...boxes].every((box) => box.disabled)).toBe(true);
  expect(root.querySelectorAll("th")[1]?.getAttribute("align")).toBe("right");
  expect(root.querySelector("sub")?.textContent).toBe("2");
  expect(root.querySelector("kbd")?.textContent).toBe("Ctrl");
  expect(root.querySelector("details summary")?.textContent).toBe("More");
  const ref = root.querySelector<HTMLAnchorElement>("a[data-footnote-ref]")!;
  const note = root.querySelector(ref.getAttribute("href")!);
  expect(note?.textContent).toContain("The source.");
  expect(ref.target).toBe("");
});

test("active content stays inert while links open outside the app", () => {
  const root = shown(
    [
      "**important** [docs](https://example.org/guide)",
      '<svg onload="alert(1)"></svg><img src=x onerror="alert(1)">',
      '[unsafe](javascript:alert%281%29) <a href="&#106;avascript:alert(1)">encoded</a>',
      '<div class="fixed inset-0" style="color:red" onclick="alert(1)">styled</div>',
      '<input type="text" value="x">',
      "```html\n<script>alert(1)</script>\n```",
    ].join("\n\n"),
  );
  expect(root.querySelector("pre code")?.textContent).toContain("<script>alert(1)</script>");
  expect([...root.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"))).toEqual(["https://example.org/guide"]);
  expect(root.querySelector("script, svg, [onload], [onerror], [onclick], [style], [class*=fixed], input")).toBeNull();
  const link = root.querySelector("a[href]")!;
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
});

/** The host serves `files/…`: pictures, sounds, videos and anything else, by what the name says. */
const files = (href: string): HostFile | undefined => {
  if (!href.startsWith("files/")) return undefined;
  const path = href.slice(6);
  const kind = /\.png$/.test(path) ? "image" : /\.mp3$/.test(path) ? "audio" : /\.mp4$/.test(path) ? "video" : "other";
  return { path, kind, url: `/api/sessions/a/attachments/${path}` };
};

test("images show from the web and from the host's own files; anything else is just its alt text", () => {
  const root = shown(["![Chart](https://example.org/chart.png)", "![Shot](files/shot.png)", "![Other](ftp://x/y.png)"].join("\n\n"), {
    files,
  });
  const sources = [...root.querySelectorAll("img")].map((img) => img.getAttribute("src"));
  expect(sources).toEqual(["https://example.org/chart.png", "/api/sessions/a/attachments/shot.png"]);
  expect(root.querySelector("img")?.closest("a")?.getAttribute("href")).toBe("https://example.org/chart.png");
  expect(root.textContent).toContain("Other");
});

test("the host's sounds and videos embed as players under their name; any other file as a link to it", () => {
  const root = shown(["![Take 1](files/takes/one.mp3)", "![](files/clip.mp4)", "![The report](files/report.pdf)"].join("\n\n"), { files });
  const audio = root.querySelector("audio")!;
  expect(audio.getAttribute("src")).toBe("/api/sessions/a/attachments/takes/one.mp3");
  expect(audio.controls).toBe(true);
  expect(audio.closest(".md-media")?.querySelector("a.md-media-name")?.textContent).toBe("Take 1");
  expect(root.querySelector("video")?.getAttribute("aria-label")).toBe("clip.mp4");
  const names = [...root.querySelectorAll<HTMLAnchorElement>("a.md-file")].map((a) => [a.textContent, a.dataset.path]);
  expect(names).toEqual([
    ["Take 1", "takes/one.mp3"],
    ["clip.mp4", "clip.mp4"],
    ["The report", "report.pdf"],
  ]);
});

test("a link to a host file opens it with the host; one that leads nowhere is only its text", () => {
  const opened: string[] = [];
  const root = shown(
    "[the story](files/story.mp3), [notes](docs/notes.md), [a session](/#/s/abc), [site](https://example.org), [mail](mailto:a@b.c)",
    { files, openFile: (path) => opened.push(path) },
  );
  const links = [...root.querySelectorAll<HTMLAnchorElement>("a[href]")].map((a) => a.getAttribute("href"));
  expect(links).toEqual(["/api/sessions/a/attachments/story.mp3", "/#/s/abc", "https://example.org", "mailto:a@b.c"]);
  expect(root.textContent).toContain("notes");
  const story = root.querySelector<HTMLAnchorElement>("a.md-file")!;
  story.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  expect(opened).toEqual(["story.mp3"]);
  // A modified click is left to the browser: a new tab.
  story.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
  expect(opened).toEqual(["story.mp3"]);
});

test("math, code languages and known diagrams are marked for their renderers; prices stay text", () => {
  const root = shown(
    ["Energy $E = mc^2$ and \\(a+b\\); it costs $5 and $10.", "$$\n\\int_0^1 x\\,dx\n$$", "```ts\nconst a = 1;\n```"].join("\n\n"),
  );
  expect([...root.querySelectorAll("[data-math]")].map((m) => m.getAttribute("data-math"))).toEqual(["inline", "inline", "block"]);
  expect(root.textContent).toContain("costs $5 and $10");
  expect(root.querySelector("pre")?.dataset.lang).toBe("ts");
  expect(root.querySelector(".code-copy")?.getAttribute("aria-label")).toBe("Copy code");
});

test("typed text keeps its line breaks", () => {
  expect(shown("first line\nsecond line", { flavor: "typed" }).querySelector("br")).not.toBeNull();
  expect(shown("first line\nsecond line").querySelector("br")).toBeNull();
});

test("while text streams, finished blocks are parsed once and their elements never change", () => {
  const root = document.createElement("div");
  const view = new MarkdownView(root);
  view.update("# Title\n\nFirst paragraph.\n\nSecond", true);
  const [title, first, open] = root.children;
  const text = open!.querySelector("p")!.firstChild!;
  view.update("# Title\n\nFirst paragraph.\n\nSecond grows **bo", true);
  expect(root.children[0]).toBe(title);
  expect(root.children[1]).toBe(first);
  expect(root.children[2]).toBe(open);
  // The open block is patched: its text node grows in place.
  expect(open!.querySelector("p")!.firstChild).toBe(text);
  expect(open!.querySelector("strong")?.textContent).toBe("bo");
  view.update("# Title\n\nFirst paragraph.\n\nSecond grows **bold**.\n\n| a |\n|---|\n| 1", true);
  expect(root.children[3]?.getAttribute("role")).toBe("region");
  // Finished, it reads exactly as one parse of the whole text, in the same elements.
  view.update("# Title\n\nFirst paragraph.\n\nSecond grows **bold**.", false);
  expect(root.children[1]).toBe(first);
  expect(root.children).toHaveLength(3);
});

test("finished blocks are kept as parsed; only the last block is open", () => {
  const stream = new BlockStream("prose");
  const first = stream.update("one\n\ntwo\n\nthr", true);
  const blocks = stream.update("one\n\ntwo\n\nthree", true);
  expect(blocks[0]).toBe(first[0]);
  expect(blocks.map((block) => [block.start, block.kind, !!block.open])).toEqual([
    [0, "paragraph", false],
    [5, "paragraph", false],
    [10, "paragraph", true],
  ]);
});

test("a fenced block is drawn by a renderer for its language, and falls back to code when it fails", async () => {
  const drawn: string[] = [];
  const renderers: Record<string, FenceRenderer> = {
    chart(target, code) {
      drawn.push(code);
      target.textContent = "chart!";
    },
    broken: () => Promise.reject(new Error("no")),
  };
  const fences = (language: string) => renderers[language];
  const root = shown("```chart\nbars: 3\n```\n\n```broken\nx\n```", { fences });
  expect(drawn).toEqual(["bars: 3"]);
  expect(root.querySelector('.markdown-fence[data-lang="chart"]')?.textContent).toBe("chart!");
  await Promise.resolve();
  await Promise.resolve();
  expect(root.querySelector('pre[data-lang="broken"]')?.textContent).toContain("x");
});

test("a renderer that comes after the text draws its blocks, and leaves the others as they are", () => {
  const renderers: Record<string, FenceRenderer> = {};
  const root = document.createElement("div");
  const view = new MarkdownView(root, { fences: (language) => renderers[language] });
  const text = "```chart\nbars: 3\n```\n\n```ts\nconst a = 1;\n```";
  view.update(text);
  const code = root.querySelector('pre[data-lang="ts"]');
  expect(root.querySelector('pre[data-lang="chart"]')).not.toBeNull();

  const drawn: string[] = [];
  renderers.chart = (_target, source) => void drawn.push(source.trim());
  view.update(text);
  view.update(text);
  expect(drawn).toEqual(["bars: 3"]);
  expect(root.querySelector('pre[data-lang="chart"]')).toBeNull();
  expect(root.querySelector('pre[data-lang="ts"]')).toBe(code);
});

test("half-written Markdown reads as intended: open fences, spans, emphasis and links", () => {
  expect(repairOpenBlock("```ts\nconst a = `1")).toBe("```ts\nconst a = `1");
  expect(repairOpenBlock("use `reduce")).toBe("use `reduce`");
  expect(repairOpenBlock("a **bold claim")).toBe("a **bold claim**");
  expect(repairOpenBlock("a *soft")).toBe("a *soft*");
  expect(repairOpenBlock("- item\n- another")).toBe("- item\n- another");
  expect(repairOpenBlock("see [the docs")).toBe("see \\[the docs");
  expect(repairOpenBlock("see [docs](https://exam")).toBe("see [docs](https://exam)");
  expect(repairOpenBlock("**done** and `code` and [x](y)")).toBe("**done** and `code` and [x](y)");
});

test("half-written Markdown: strikethrough, underscores, images, math and a line that would make a heading", () => {
  expect(repairOpenBlock("was ~~wrong")).toBe("was ~~wrong~~");
  expect(repairOpenBlock("an _aside")).toBe("an _aside_");
  expect(repairOpenBlock("a __strong point")).toBe("a __strong point__");
  // Underscores inside words are names, not emphasis.
  expect(repairOpenBlock("call snake_case_name and max_tokens")).toBe("call snake_case_name and max_tokens");
  expect(repairOpenBlock("see _this_ and my_var")).toBe("see _this_ and my_var");
  // Nested and trailing space: closed innermost first, before the space.
  expect(repairOpenBlock("**bold _and ")).toBe("**bold _and_** ");
  // An image shows once its address is whole.
  expect(repairOpenBlock("look: ![a cha")).toBe("look: ");
  expect(repairOpenBlock("look: ![chart](https://exa")).toBe("look: ");
  expect(repairOpenBlock("look: ![chart](a.png)")).toBe("look: ![chart](a.png)");
  // Math being written is closed, so it shows as math.
  expect(repairOpenBlock("$$\nx^2 +")).toBe("$$\nx^2 +\n$$");
  expect(repairOpenBlock("$$\nx^2\n$$")).toBe("$$\nx^2\n$$");
  expect(repairOpenBlock("\\[\na +")).toBe("\\[\na +\n\\]");
  // A line of - or = under text would turn it into a heading before the line is finished.
  expect(repairOpenBlock("Results so far\n---")).toBe("Results so far");
  expect(repairOpenBlock("Results\n=")).toBe("Results");
  expect(repairOpenBlock("- one\n- two")).toBe("- one\n- two");
});

test("math being written renders as math, not as dollar signs", () => {
  const root = shown("$$\nx^2 +");
  expect(root.querySelector('[data-math="block"]')).toBeNull();
  const live = document.createElement("div");
  new MarkdownView(live).update("$$\nx^2 +", true);
  expect(live.querySelector('[data-math="block"]')?.textContent).toBe("x^2 +");
  expect(live.textContent).not.toContain("$$");
});

test("a selection in the text being written survives it growing", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const view = new MarkdownView(root);
  view.update("The sea is a vast", true);
  const text = root.querySelector("p")!.firstChild!;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 7);
  getSelection()!.removeAllRanges();
  getSelection()!.addRange(range);
  view.update("The sea is a vast body of water", true);
  expect(getSelection()!.toString()).toBe("The sea");
  root.remove();
});
