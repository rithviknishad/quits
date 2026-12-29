import type { Browser, Page } from "@playwright/test";
import { expect, fine, group, test } from "./server";

const face = (page: Page, name: string | RegExp) => page.locator("svg.table .face").filter({ hasText: name });
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` }); } };
const spend = async (page: Page, amount: string, what: string) => {
  await page.getByRole("button", { name: "By hand" }).click();
  await page.keyboard.type(amount);
  await page.getByLabel("What for?").fill(what);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: new RegExp(`^${what}`) })).toBeVisible();
};
const phone = async (browser: Browser, link: string, name: string) => {
  const p = await (await browser.newContext()).newPage();
  await p.goto(link);
  await face(p, name).click();
  await p.getByRole("button", { name: `Yes, I'm ${name}` }).click();
  await expect(p.getByRole("link", { name: /All groups/ })).toBeVisible();
  return p;
};

test("deleting a group: what is still open, and back again", async ({ page, browser }) => {
  const { url, link } = await group(page, ["Asha", "Dev"]);
  await page.goto(url);
  await spend(page, "900", "Dinner");
  const asha = await phone(browser, link, "Asha");
  // Asha is no admin, so there's nothing for her to delete.
  await asha.goto(`${url}/about`);
  await expect(asha.getByText("deleting are for admins: Rithvik.")).toBeVisible();
  await expect(asha.getByRole("link", { name: "Delete the group" })).toHaveCount(0);
  await asha.goto(`${url}/delete`);
  await expect(asha.getByText("Only an admin can delete the group. Ask Rithvik.")).toBeVisible();
  await asha.goto(url);

  await page.goto(`${url}/about`);
  await page.getByRole("link", { name: "Delete the group" }).click();
  await expect(page.getByText("₹600 is still not settled.")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Asha owes you" })).toContainText("₹300");
  await expect(page.getByText("you and 1 other person who joined")).toBeVisible();
  const anyway = page.getByRole("button", { name: "Delete Gokarna trip anyway" });
  await expect(anyway).toBeDisabled();
  await fine(page, "deleting");
  await shot(page, "20-delete");
  await page.getByLabel("I know, delete it anyway").check();
  await anyway.click();
  await expect(page.getByText("Recently deleted (1)")).toBeVisible();
  await expect(asha.getByText(/This group isn't there any more/)).toBeVisible({ timeout: 9000 }); // while she had it open
  await page.getByText("Recently deleted (1)").click();
  await expect(page.getByText("Deleted by Rithvik. Gone for good in 30 days.")).toBeVisible();
  await fine(page, "deleted groups");
  await asha.goto("/");
  await asha.getByText("Recently deleted (1)").click();
  await expect(asha.getByRole("button", { name: "Bring back" })).toHaveCount(0);
  await page.getByRole("button", { name: "Bring back" }).click();
  await page.getByRole("link", { name: /Gokarna trip/ }).click();
  await expect(page.locator(".sum")).toHaveText("₹600");
});

test("a group where everybody is quits is deleted without a fuss, or archived", async ({ page }) => {
  const { url } = await group(page, ["Asha"], { name: "Old trip" });
  await page.goto(`${url}/delete`);
  await expect(page.getByText("Everybody is quits, so nothing is left open.")).toBeVisible();
  await page.getByRole("button", { name: "Archive instead" }).click();
  await page.getByText("Archived (1)").click();
  await page.getByRole("link", { name: /Old trip/ }).click();
  await spend(page, "50", "Tea");
  await page.goto("/settings");
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByText(/^Archived/)).toHaveCount(0); // it isn't over after all
  await page.goto(`${url}/delete`);
  await page.getByRole("link", { name: "Settle up first" }).click();
  await page.getByRole("button", { name: "Mark as paid" }).click();
  await expect(page.locator(".sum")).toHaveText("Quits.");
  await page.goto(`${url}/delete`);
  await page.getByRole("button", { name: "Delete Old trip" }).click();
  await expect(page.getByText("Recently deleted (1)")).toBeVisible();
});

test("one profile: a UPI ID, and a code to pay with", async ({ page, browser }) => {
  const { url, link } = await group(page, ["Abhimanyu"]);
  await page.goto(url);
  await spend(page, "1000", "Dinner");
  await page.getByRole("button", { name: "Settle up" }).click();
  await expect(page.getByText("they can scan a code to pay you")).toBeVisible();
  await page.getByLabel("Your UPI ID").fill("not one");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/doesn't look like a UPI ID/)).toBeVisible();
  await page.getByLabel("Your UPI ID").fill("Rithvik@OkAxis");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Show my QR code" }).click();
  const code = page.getByRole("img", { name: "UPI code" });
  await expect(code).toHaveAttribute("data-link", "upi://pay?pa=rithvik@okaxis&pn=Rithvik&am=500.00&cu=INR&tn=Quits%20Gokarna%20trip");
  await fine(page, "the code");
  await shot(page, "21-code");
  await page.getByRole("button", { name: "Close the code" }).click();
  // The other side of it.
  const abhi = await phone(browser, link, "Abhimanyu");
  await abhi.getByRole("button", { name: "Settle up" }).click();
  await expect(abhi.getByText("rithvik@okaxis")).toBeVisible();
  await expect(abhi.getByRole("button", { name: "Copy ID" })).toBeVisible();
  await fine(abhi, "paying");
  await shot(abhi, "22-pay");
  // His own profile is his, whoever is admin.
  await abhi.goto("/settings");
  await abhi.getByLabel("Your UPI ID").fill("abhi@ybl");
  await abhi.getByRole("button", { name: "Save" }).last().click();
  await page.goto(`${url}/about`);
  await page.getByRole("link", { name: /^Abhimanyu/ }).click();
  await expect(page.getByText("From Abhimanyu's profile. Only they can change it.")).toBeVisible();
  await expect(page.getByText("abhi@ybl")).toBeVisible();
  await expect(page.getByLabel("UPI ID of Abhimanyu")).toHaveCount(0);
  await fine(page, "a person");
  await shot(page, "23-person");
  await page.getByRole("button", { name: "Make admin" }).click();
  await expect(page.getByText("Has joined, admin")).toBeVisible();
});

test("the same person in two groups", async ({ page, browser }) => {
  const flat = await group(page, ["Abhimanyu", "Zoya"], { name: "Flat" });
  const trip = await group(page, ["Abhimanyu", "Dev"], { name: "Goa", as: flat.handle });
  await page.goto("/settings");
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByRole("link", { name: /Abhimanyu is in more than one group/ }).click();
  await expect(page.getByLabel(/Abhimanyu.*Flat, Goa/)).toBeChecked();
  await fine(page, "same people");
  await shot(page, "24-same");
  await page.getByRole("button", { name: "Yes, that's one person" }).click();
  await page.goto(`${trip.url}/about`);
  await page.getByRole("link", { name: /^Abhimanyu/ }).click();
  await expect(page.getByText("Also in Flat")).toBeVisible();
  await page.getByLabel("UPI ID of Abhimanyu").fill("abhi@ybl");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("set Abhimanyu's UPI ID")).toHaveCount(0);
  await page.goto(`${flat.url}/about`);
  await expect(page.getByRole("link", { name: /^Abhimanyu.*abhi@ybl/ })).toBeVisible(); // one profile

  // He joins one of them. The other one stays shut until somebody in it says so.
  const abhi = await phone(browser, trip.link, "Abhimanyu");
  await abhi.goto(flat.url);
  await expect(abhi.getByText("That isn't here any more.")).toBeVisible();
  await page.goto(flat.url);
  await expect(page.getByText("Let Abhimanyu in here too?")).toBeVisible();
  await fine(page, "letting somebody in");
  await page.getByRole("button", { name: "Yes, let in" }).click();
  await expect(page.getByText("Let Abhimanyu in here too?")).toHaveCount(0);
  await abhi.goto(flat.url);
  await expect(face(abhi, "You")).toBeVisible();
});

test("a couple counts as two, and nobody is in it twice", async ({ page }) => {
  const { url } = await group(page, ["Asha", "Dev", "Dev K"]);
  await page.goto(url);
  await spend(page, "1200", "Dinner");
  await page.goto(`${url}/about`);
  await page.getByRole("link", { name: /^Dev h/ }).click();
  await page.getByRole("button", { name: "Dev K" }).click();
  await expect(page.getByText("Everything of Dev K becomes Dev's.")).toBeVisible();
  await page.getByRole("button", { name: "Merge them" }).click();
  await expect(page.getByText("owes ₹600")).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByRole("link", { name: /^Asha/ }).click();
  await page.getByRole("button", { name: "Two", exact: true }).click();
  await expect(page.getByRole("button", { name: "Two", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.goto(url);
  await page.getByRole("button", { name: "By hand" }).click();
  await page.keyboard.type("400");
  await expect(page.getByText("Evenly, everyone. Asha counts as 2")).toBeVisible();
  await page.getByRole("button", { name: "Type amounts" }).click();
  await expect(page.getByLabel("Asha pays")).toHaveValue("200");
  await expect(page.getByLabel("Dev pays")).toHaveValue("100");
});
