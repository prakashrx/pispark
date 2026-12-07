import { expect, type Page } from "@playwright/test";

/** A session's Details, opened from the top bar when they aren't already showing. */
export async function openDetails(page: Page) {
  const details = page.getByRole("complementary", { name: "Details" });
  if (!(await details.isVisible())) await page.locator("[data-details-toggle]").click();
  await expect(details).toBeVisible();
  return details;
}

/** One of a session's views, by its tab: the Views button opens the split first when it is closed. */
export async function openView(page: Page, name: string) {
  const tab = page.getByRole("tab", { name: new RegExp(`^${name}`) });
  if (!(await tab.isVisible())) await page.locator("[data-views-toggle]").click();
  await tab.click();
}
