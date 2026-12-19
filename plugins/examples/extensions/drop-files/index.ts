import { extension, type Placed } from "@pispark/extension";
import { mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";

/**
 * Bytes from the browser: the view offers a folder with `writable: true`, the component writes a
 * dropped file there with `host.put` (up to 100 MB, where `host.call` carries only 64 KiB of JSON),
 * then tells the extension with `host.call`. The agent finds the files with a tool and reads them
 * with Pi's own `read`. The folder is the session's own, so nothing leaks to another session.
 */
export default extension((pi, pispark) => {
  let folder = "";
  let view: Placed | undefined;

  const list = () =>
    folder
      ? readdirSync(folder)
          .filter((name) => statSync(join(folder, name)).isFile())
          .map((name) => ({ name, size: statSync(join(folder, name)).size }))
      : [];

  pi.registerTool({
    name: "dropped_files",
    label: "Dropped files",
    description: "List the files the person dropped into this session, with their full paths, to read them.",
    parameters: Type.Object({}),
    async execute() {
      const files = list();
      const text = files.length ? files.map((file) => `${join(folder, file.name)} (${file.size} bytes)`).join("\n") : "No files yet.";
      return { content: [{ type: "text", text }], details: { files } };
    },
  });

  pi.on("session_start", (_event, ctx) => {
    folder = join(ctx.sessionManager.getSessionDir(), "extensions", "drop-files");
    mkdirSync(folder, { recursive: true });
    view = pispark.ui.place("session.view", {
      key: "drop-files",
      title: "Files",
      component: new URL("./Drop.svelte", import.meta.url),
      props: { files: list() },
      files: folder,
      writable: true,
      badge: list().length,
      calls: {
        dropped: () => {
          const files = list();
          view?.update({ props: { files }, badge: files.length });
          return files.length;
        },
      },
    });
  });
});
