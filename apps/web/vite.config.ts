import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { svelteTesting } from "@testing-library/svelte/vite";

/**
 * Copies that can't be one: Mermaid's own parts need other major versions, and arrive only with a diagram.
 * marked 16 (Mermaid's) beside 18 (the app's); d3-array 2, d3-path 1, d3-shape 1 (Sankey diagrams); cose-base 2
 * and layout-base 2 (fCoSE layout).
 */
const KNOWN_COPIES = new Set(["marked", "d3-array", "d3-path", "d3-shape", "cose-base", "layout-base"]);

/**
 * Fails the build when the app would ship two copies of one package (as KaTeX once did, one for math
 * and one under Mermaid): each copy is downloaded, and two Sveltes or two stores don't share state.
 * Add `resolve.dedupe` for the package, or move its users to one version.
 */
function oneCopyEach(): Plugin {
  return {
    name: "pispark:one-copy-each",
    apply: "build",
    generateBundle() {
      const copies = new Map<string, Set<string>>();
      for (const id of this.getModuleIds()) {
        const path = id.replace(/^\0/, "").replace(/\\/g, "/");
        const at = path.lastIndexOf("/node_modules/");
        if (at < 0) continue;
        const rest = path.slice(at + "/node_modules/".length).split("/");
        const name = rest[0]!.startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0]!;
        const root = path.slice(0, at + "/node_modules/".length) + name;
        copies.set(name, (copies.get(name) ?? new Set()).add(root));
      }
      const twice = [...copies].filter(([name, roots]) => roots.size > 1 && !KNOWN_COPIES.has(name));
      if (twice.length)
        this.error(
          `The app would ship more than one copy of: ${twice.map(([name, roots]) => `${name} (${[...roots].join(", ")})`).join("; ")}`,
        );
    },
  };
}

/**
 * Writes a Brotli and a gzip copy beside each built file worth compressing, so the server sends the
 * smaller one without compressing on every request (about a third of the size over a slow link).
 */
function compressedCopies(): Plugin {
  let outDir = "dist";
  return {
    name: "pispark:compressed-copies",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const walk = (folder: string): string[] =>
        readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
          entry.isDirectory() ? walk(join(folder, entry.name)) : [join(folder, entry.name)],
        );
      for (const file of walk(outDir)) {
        if (!/\.(js|css|html|svg|json|webmanifest|txt)$/.test(file)) continue;
        const body = readFileSync(file);
        if (body.length < 1024) continue;
        writeFileSync(`${file}.br`, brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
        writeFileSync(`${file}.gz`, gzipSync(body, { level: 9 }));
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [svelte(), oneCopyEach(), compressedCopies(), ...(mode === "test" ? [svelteTesting()] : [])],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.PISPARK_API_TARGET ?? "http://127.0.0.1:3000",
        changeOrigin: true,
      },
    },
  },
  // One KaTeX for math and for diagrams (both ask for 0.18): npm keeps a copy under each.
  resolve: { dedupe: ["katex"] },
  // CSS is minified like the code: a few colours become 8-digit hex, an alpha change under 1/255.
  test: { environment: "jsdom", include: ["src/**/*.test.ts"], setupFiles: ["src/test-setup.ts"] },
}));
