import { expect, test } from "vitest";
import { LOGOS } from "./logos";

test("every provider's logo is a bundled SVG that is there", () => {
  for (const [provider, svg] of Object.entries(LOGOS)) {
    expect(svg, provider).toMatch(/^<svg[\s\S]*<\/svg>\s*$/);
  }
});
