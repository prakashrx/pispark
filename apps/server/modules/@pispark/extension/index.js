// `@pispark/extension` for extensions PiSpark loads: the running PiSpark's own entry, built
// (dist/extension.js, a release) or its source (src/extension.ts, development). Types come from the
// source, through each tsconfig's `paths`. PiSpark puts this folder's parent on Node's search path
// when it loads extensions (core/runtime/pi-boundary.ts).
import { existsSync } from "node:fs";

const built = new URL("../../../dist/extension.js", import.meta.url);
const { extension, sectionSeen } = await import(
  existsSync(built) ? built.href : new URL("../../../src/extension.ts", import.meta.url).href
);

export { extension, sectionSeen };
