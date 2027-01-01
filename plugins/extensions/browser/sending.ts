import { copyFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import type { ElementHandle, Locator, Page } from "playwright-core";
import { POINT, inPage, middle, present, type Request } from "./act.js";

/** One thing that goes to a site: what its form calls it, and what was filled in, or the files chosen. */
export interface Field {
  name: string;
  value?: string;
  /** `picture` is a copy in the extension's folder for the session, to show it by. */
  files?: { name: string; picture?: string }[];
}
/** What goes to a site, and what the site calls itself. */
export interface Sending {
  site: string;
  who: string;
  fields: Field[];
}

const PICTURES = [".jpg", ".jpeg", ".png", ".gif", ".webp"];

/**
 * What a click on an element, or Enter in it, would send: the fields of its form that have something
 * in them. Nothing when it sends nothing of the person's: a link, a search, a form the page itself
 * would not let go yet. A button outside a form counts when its words say it sends, in English only.
 * Runs in the page, so it is text (see `LAYOUT` in look.ts).
 */
const SENDS = `(element, key) => {
  const words = (text) => (text ?? "").replace(/\\s+/g, " ").replace(/[*:\\s]+$/, "").trim().slice(0, 80);
  const pressed = element.closest("button, input, a, [role=button]");
  const button = pressed && !pressed.matches("a[href]") && (pressed.matches("button, [role=button]") || /^(submit|image|button)$/.test(pressed.type)) ? pressed : undefined;
  if (key && !button && !element.matches("input")) return null;
  if (!key && !button) return null;
  const form = (button ?? element).form ?? element.closest("form");
  const submits = form && (button ? /^(submit|image)$/.test(button.type) : true);
  const says = words(button?.getAttribute("aria-label") || button?.innerText || button?.value);
  const pays = /^(pay( now|ment)?|buy now|place (my |your )?(order|booking)|(complete|confirm) (and pay|(my |your )?(order|purchase|booking|payment)))\\b/i.test(says);
  const sends = pays || /\\b(send|submit|post|publish|reply|comment|apply|register|sign up|subscribe|request|enquire|book)\\b/i.test(says);
  if (!submits && !(button && sends)) return null;
  if (submits && !form.noValidate && !button?.formNoValidate && !form.checkValidity()) return null;

  const SKIP = /^(hidden|submit|image|button|reset)$/;
  const named = (field) => {
    const by = field.getAttribute("aria-labelledby")?.split(/\\s+/).map((id) => document.getElementById(id)?.textContent).join(" ");
    const label = field.labels?.[0]?.cloneNode(true);
    label?.querySelectorAll("input, select, textarea, button").forEach((inner) => inner.remove());
    return words(by) || words(label?.textContent) || words(field.getAttribute("aria-label")) || words(field.placeholder) || words(field.name) || "Text";
  };
  const read = (field) => {
    if (field.disabled || SKIP.test(field.type)) return [];
    if (field.type === "file") return field.files.length ? [{ name: named(field), files: [...field.files].map((file) => ({ name: file.name })), entered: true }] : [];
    if (field.type === "checkbox" || field.type === "radio") {
      if (!field.checked) return [];
      const group = field.type === "radio" && words(field.closest("fieldset")?.querySelector("legend")?.textContent || field.closest("[role=radiogroup]")?.getAttribute("aria-label"));
      return [group ? { name: group, value: named(field) } : { name: named(field), value: "Yes" }];
    }
    if (!field.getClientRects().length) return [];
    if (field.tagName === "SELECT") return field.value ? [{ name: named(field), value: [...field.selectedOptions].map((each) => words(each.textContent)).join(", ") }] : [];
    const value = "value" in field ? field.value : field.innerText;
    if (!value?.trim()) return [];
    const search = field.type === "search" || /^(searchbox|combobox)$/.test(field.getAttribute("role") ?? "") || /search|^q(uery)?$/i.test(field.name || field.id || "") || /\\b(search|find)\\b/i.test(named(field));
    return [{ name: named(field), value: field.type === "password" ? "••••••••" : value.trim().slice(0, 1000), entered: !search && !/^(number|range|color)$/.test(field.type) }];
  };
  const within = (place) => [...place.querySelectorAll("input, select, textarea, [contenteditable=true], [contenteditable='']")].flatMap(read);
  let fields = form ? [...form.elements].filter((each) => each.matches("input, select, textarea")).concat([...form.querySelectorAll("[contenteditable=true]")]).flatMap(read) : [];
  // Without a form: the nearest part of the page around the button that has something filled in.
  for (let place = button?.parentElement; !form && place && !fields.some((field) => field.entered); place = place.parentElement) fields = within(place);
  const asks = form?.getAttribute("method")?.toLowerCase() === "get" || element.closest("[role=search], search");
  if (!pays && (asks || !fields.some((field) => field.entered))) return null;
  return fields.slice(0, 60).map(({ entered, ...field }) => field);
}`;

/** What a site calls itself, or its address's name. */
const WHO = `() => document.querySelector('meta[property="og:site_name"]')?.content?.trim().slice(0, 60)`;

/** Whether an action gives the site files, which a page may send on as soon as they are chosen. */
export const givesFiles = (request: Request) => request.action === "upload";

/** What the action would do it to, where it could send something: a click, or Enter. */
async function pressed(page: Page, request: Request): Promise<Locator | ElementHandle | undefined> {
  const { action, target, value } = request;
  if (action === "click" && POINT.test(target?.trim() ?? "")) {
    const at = await middle(page, target);
    return (await page.evaluateHandle(`document.elementFromPoint(${at!.x}, ${at!.y})`)).asElement() ?? undefined;
  }
  const enters =
    (action === "press" && /^(Enter|NumpadEnter|Space| )$/.test(value ?? "")) || (action === "type" && /[\r\n]/.test(value ?? ""));
  if (action !== "click" && !enters) return undefined;
  if (target) return present(page, target);
  const focused = page.locator(":focus");
  return (await focused.count()) ? focused : undefined;
}

/**
 * What an action would send to the site the page is on, or nothing. Files are named from `from`;
 * copies of pictures among them go to `kept`, and `pictures` remembers them for the form they go with.
 */
export async function sending(
  page: Page,
  request: Request,
  { from, kept, pictures }: { from: string; kept: string; pictures: Map<string, string> },
): Promise<Sending | undefined> {
  let fields: Field[] | null = null;
  if (givesFiles(request)) {
    const files = (request.value ?? "").split("\n").flatMap((file) => (file.trim() ? [resolve(from, file.trim())] : []));
    fields = [{ name: files.length > 1 ? "Files" : "File", files: await Promise.all(files.map((file) => shown(file, kept, pictures))) }];
  } else {
    const element = await pressed(page, request);
    // An element that is gone or can't be read is for the action itself to say.
    fields = element
      ? await (element as Locator).evaluate(inPage<Field[] | null, boolean>(SENDS), request.action !== "click").catch(() => null)
      : null;
    for (const file of fields?.flatMap((field) => field.files ?? []) ?? []) {
      const picture = pictures.get(file.name);
      if (picture) file.picture = picture;
    }
  }
  if (!fields) return undefined;
  const site = new URL(page.url()).hostname.replace(/^www\./, "");
  return { site, who: (await page.evaluate<string | undefined>(`(${WHO})()`).catch(() => undefined)) || site, fields };
}

async function shown(file: string, kept: string, pictures: Map<string, string>): Promise<{ name: string; picture?: string }> {
  const name = basename(file);
  if (!PICTURES.includes(extname(file).toLowerCase())) return { name };
  const picture = `sent-${Date.now().toString(36)}-${pictures.size}${extname(file).toLowerCase()}`;
  return copyFile(file, join(kept, picture)).then(
    () => (pictures.set(name, picture), { name, picture }),
    () => ({ name }),
  );
}
