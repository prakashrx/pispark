import { tmpdir } from "node:os";
import type { Page } from "@playwright/test";

/** A second existing folder on the test host, typed into the folder field in Ask. */
export const otherFolder = tmpdir();
export const otherFolderLabel = `Working folder: ${otherFolder}`;
export const folderButton = (page: Page) => page.getByRole("button", { name: /^Working folder:/ });

/** The folder field's path box, once its button is pressed. */
export const folderPath = (page: Page) => page.getByRole("combobox", { name: "Folder path" });

/** Choose another working folder the way a person would: type its path and, once it is found, press Enter. */
export async function useFolder(page: Page, folder = otherFolder) {
  await folderButton(page).click();
  await folderPath(page).fill(folder);
  await page.getByRole("button", { name: "Use it" }).waitFor();
  await page.keyboard.press("Enter");
}

/** The id of the session on screen, from the address (`#/s/<id>`), or null on another screen. */
export const shownSession = (page: Page) =>
  page.evaluate(() => decodeURIComponent(/^#\/s\/([^/]+)/.exec(location.hash)?.[1] ?? "") || null);

/** Goes to the New session screen the way a person would: the sidebar's New session. */
export async function newSession(page: Page) {
  await page.getByRole("link", { name: "New session", exact: true }).first().click();
  await page.getByRole("textbox", { name: "Ask anything", exact: true }).waitFor();
}
