import { brave } from "./brave.js";
import { exa } from "./exa.js";
import { parallel } from "./parallel.js";
import { searxng } from "./searxng.js";
import { serper } from "./serper.js";
import { tavily } from "./tavily.js";

export type { Found, Service } from "./service.js";

/**
 * Every service, in the order Auto tries them: by how widely used, how good and how cheap they
 * are. Adding one is a file of its own, a line here and its setting in package.json.
 */
export const SERVICES = [tavily, exa, brave, parallel, serper, searxng];
