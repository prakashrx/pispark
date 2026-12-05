import { expect, test } from "vitest";

/** Every Svelte file of the app's features and shell; the libraries (lib/) define the looks. */
const sources = import.meta.glob<string>(["../../features/**/*.svelte", "../../shell/**/*.svelte"], {
  query: "?raw",
  import: "default",
  eager: true,
});

test("every text box takes the one look: Input, Textarea, InputFrame, or the ui-input class", () => {
  expect(Object.keys(sources).length).toBeGreaterThan(50);
  const strays: string[] = [];
  for (const [file, source] of Object.entries(sources)) {
    for (const match of source.matchAll(/<(input|textarea)\b((?:=>|[^>])*)>/g)) {
      const attributes = match[2]!;
      if (/type="(checkbox|radio|file|range|color|hidden)"/.test(attributes) || /\shidden(\s|$)/.test(attributes)) continue;
      if (/class="[^"]*\bui-input\b/.test(attributes)) continue;
      strays.push(`${file.replace("../../", "")}: <${match[1]}${attributes.slice(0, 60)}…`);
    }
  }
  expect(strays).toEqual([]);
});
