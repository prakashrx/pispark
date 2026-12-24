import DOMPurify, { type Config } from "dompurify";

/**
 * A file the host serves for a path the text names: its address, its path as the host knows it, and
 * how it shows where the text embeds it (`![…](path)`): a picture, a player, or a link to it.
 */
export interface HostFile {
  url: string;
  path: string;
  kind: "image" | "audio" | "video" | "other";
}
/** The file the host serves for a path the text names, or nothing. */
export type FileSource = (href: string) => HostFile | undefined;

/**
 * What Markdown may produce: GitHub Markdown's elements, with nothing active. No scripts, styles,
 * classes or event handlers; links and images only to web, data or host-given addresses.
 */
const OPTIONS: Config & { RETURN_DOM_FRAGMENT: true } = {
  ALLOWED_TAGS: [
    "p",
    "br",
    "hr",
    "a",
    "strong",
    "em",
    "del",
    "s",
    "blockquote",
    "pre",
    "code",
    "span",
    "div",
    "ul",
    "ol",
    "li",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "img",
    "input",
    "sub",
    "sup",
    "kbd",
    "mark",
    "details",
    "summary",
    "section",
  ],
  ALLOWED_ATTR: [
    "href",
    "title",
    "start",
    "alt",
    "src",
    "align",
    "type",
    "checked",
    "disabled",
    "open",
    "id",
    "aria-label",
    "data-lang",
    "data-math",
    "data-footnotes",
    "data-footnote-ref",
    "data-footnote-backref",
  ],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  RETURN_DOM_FRAGMENT: true,
};

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  // Links open outside the app; footnote links stay in the text.
  if (node.tagName === "A" && node.hasAttribute("href") && !node.getAttribute("href")!.startsWith("#")) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
  // Only a task list's checkbox, and it can't be changed.
  if (node.tagName === "INPUT") {
    if (node.getAttribute("type") !== "checkbox") node.remove();
    else node.setAttribute("disabled", "");
  }
});

const WEB_IMAGE = /^(?:https?:\/\/|data:image\/(?:png|jpe?g|gif|webp|avif);)/i;
/** Links that lead somewhere as they are: the web, mail, and the app's own pages (`/#/s/…`). */
const OUTWARD = /^(?:https?:|mailto:|tel:|\/#\/)/i;

/** A link that opens outside the app, in a new tab. */
function outward(link: HTMLAnchorElement, href: string): void {
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
}

/**
 * A link to one of the host's files (`md-file`) goes to its address, and the host may open it in its
 * own view (`data-path`); a link to anywhere else that isn't the web or the app leads nowhere, so it
 * is only its text.
 */
function placeLinks(fragment: DocumentFragment, source?: FileSource): void {
  for (const link of fragment.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = link.getAttribute("href")!;
    if (href.startsWith("#") || OUTWARD.test(href)) continue;
    const file = source?.(href);
    if (file) fileLink(link, file);
    else link.replaceWith(...link.childNodes);
  }
}

function fileLink(link: HTMLAnchorElement, file: HostFile): void {
  outward(link, file.url);
  link.className = "md-file";
  link.dataset.path = file.path;
}

/**
 * What the text embeds (`![…](…)`) shows in place: a picture from the web, as data or from the host,
 * as a link to itself (`md-image`) that a host may open in its own viewer; one of the host's sound or
 * video files as a player, named by its text; any other host file as a link to it. Anything else is
 * only its text.
 */
function placeEmbeds(fragment: DocumentFragment, source?: FileSource): void {
  for (const img of fragment.querySelectorAll("img")) {
    const given = img.getAttribute("src") ?? "";
    const file = source?.(given);
    const src = file?.kind === "image" ? file.url : !file && WEB_IMAGE.test(given) ? given : undefined;
    if (file && file.kind !== "image") {
      img.replaceWith(file.kind === "other" ? named(file, img.alt) : player(file, img.alt));
      continue;
    }
    if (!src) {
      img.replaceWith(img.alt ?? "");
      continue;
    }
    img.src = src;
    img.loading = "lazy";
    if (img.closest("a")) continue;
    const link = document.createElement("a");
    outward(link, src);
    link.className = "md-image";
    img.replaceWith(link);
    link.append(img);
  }
}

const nameOf = (file: HostFile) => file.path.split("/").at(-1)!;

function named(file: HostFile, text: string): HTMLAnchorElement {
  const link = document.createElement("a");
  fileLink(link, file);
  link.textContent = text || nameOf(file);
  return link;
}

/** A player for a sound or a video, under its name; the name opens the file. */
function player(file: HostFile, text: string): HTMLElement {
  const media = document.createElement(file.kind === "video" ? "video" : "audio");
  media.src = file.url;
  media.controls = true;
  media.preload = "metadata";
  media.setAttribute("aria-label", text || nameOf(file));
  const shown = document.createElement("span");
  shown.className = `md-media md-${file.kind}`;
  const name = named(file, text);
  name.classList.add("md-media-name");
  shown.append(name, media);
  return shown;
}

/** Footnote ids are made unique to one text, so two texts on a page don't link into each other. */
function scopeIds(fragment: DocumentFragment, scope: string): void {
  for (const element of fragment.querySelectorAll("[id]")) element.id = scope + element.id;
  for (const link of fragment.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'))
    link.setAttribute("href", "#" + scope + link.getAttribute("href")!.slice(1));
}

/** Rendered Markdown as safe DOM. */
export function sanitize(html: string, options: { files?: FileSource; scope: string }): DocumentFragment {
  // null only when the input can't be parsed (XHTML); HTML always parses.
  const fragment = DOMPurify.sanitize(html, OPTIONS) ?? document.createDocumentFragment();
  placeLinks(fragment, options.files);
  placeEmbeds(fragment, options.files);
  scopeIds(fragment, options.scope);
  return fragment;
}
