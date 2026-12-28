import type { Page } from "@playwright/test";
import { expect, fine, fingerprint, group, item, manage, script, shack, test } from "./server";

const FOUR = ["Asha", "Dev", "Meera", "Kiran"];
const face = (page: Page, name: string | RegExp) => page.locator("svg.table .face").filter({ hasText: name });
const bill = { name: "bill.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64") };
const snap = (page: Page) => page.getByLabel("Snap a bill").setInputFiles(bill);
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` }); } };

test("a photo, two questions, a split, and quits", async ({ page }) => {
  const { url } = await group(page, FOUR);
  script({ first: [shack], correct: [{ items: [{ i: 1, who: ["Dev"] }], payer: "", say: "The beer is all Dev's now." }] });
  await page.goto(url);
  await expect(page.getByText("Send them the link")).toBeVisible();
  await fine(page, "an empty group");
  await shot(page, "1-empty");
  await snap(page);
  await expect(page.getByText("Who didn't have the fish thali?")).toBeVisible();
  await expect(page.getByRole("button", { name: "Everyone, ₹248 each" })).toBeVisible();
  await face(page, "Kiran").click();
  await fine(page, "a question");
  await shot(page, "2-question");
  await page.getByRole("button", { name: "Everyone but Kiran, ₹310 each" }).click();
  await expect(page.getByText("Who had the beer?")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tap at least one face" })).toBeDisabled();
  await face(page, "You").click();
  await face(page, "Dev").click();
  await page.getByRole("button", { name: "You and Dev, ₹180 each" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.locator(".sum")).toHaveText("₹691");
  await expect(page.getByText("Fish thali: everyone but Kiran. Beer: You and Dev. The rest is shared.")).toBeVisible();
  await fine(page, "a split");
  await shot(page, "3-split");
  await face(page, "Dev").click();
  await expect(page.getByText("Dev: fish thali ₹310, beer ₹180, prawn fry ₹84, lime soda ₹60, chapati ₹24, tax and charges ₹33.")).toBeVisible();
  await page.getByLabel("Say what's wrong").fill("the beers were both Dev's");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("The beer is all Dev's now.")).toBeVisible();
  await expect(page.locator(".sum")).toHaveText("₹502");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".sum")).toHaveText("₹2,060");
  await fine(page, "the line");
  await shot(page, "4-line");

  await page.getByRole("button", { name: "Settle up" }).click();
  await fine(page, "settling");
  await shot(page, "5-settle");
  for (let i = 4; i > 0; i--) {
    await expect(page.getByRole("button", { name: /pays you/ })).toHaveCount(i);
    await page.getByRole("button", { name: "Mark as paid" }).click();
  }
  await expect(page.locator(".sum")).toHaveText("Quits.");
  await page.waitForTimeout(1500);
  await shot(page, "6-quits");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /pays you/ })).toHaveCount(1);
});

test("the same faces walk from view to view", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await face(page, "Dev").evaluate((e) => (e.id = "the-same-dev"));
  await page.getByLabel("Type it").click();
  await expect(page.locator("#the-same-dev")).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel("Snap a bill")).toBeAttached();
  await expect(page.locator("#the-same-dev")).toBeVisible();
});

test("typing it, changing it, undoing it", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await page.getByLabel("Type it").click();
  const line = page.getByLabel("What was it, and how much?");
  await line.fill("Cab 640, Meera paid");
  await expect(page.getByText("Split evenly between everyone.")).toBeVisible();
  await face(page, "Dev").click();
  await face(page, "Kiran").click();
  await expect(page.getByText("Split evenly between 3.")).toBeVisible();
  await line.fill("Cab 660, Meera paid"); // the taps stay
  const seam = page.getByRole("slider", { name: "Between You and Asha" });
  await seam.focus();
  await page.keyboard.press("ArrowRight");
  await expect(seam).toHaveAttribute("aria-valuetext", "You ₹230, Asha ₹210");
  await fine(page, "typing");
  await shot(page, "7-type");
  await page.getByRole("button", { name: "Save ₹660" }).click();
  await expect(page.locator(".sum")).toHaveText("₹230");

  await page.getByRole("button", { name: /^Cab/ }).click();
  await page.getByRole("button", { name: /Meera paid. Change/ }).click();
  await face(page, "Asha").click();
  await expect(page.getByRole("button", { name: /Asha paid. Change/ })).toBeVisible();
  const box = (await page.getByRole("slider", { name: "Between You and Asha" }).locator(".hit").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2 - 20, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".sum")).not.toHaveText("₹230");
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("What it was, and how much").fill("Taxi 900");
  await page.getByRole("button", { name: "Make it even" }).click();
  await page.getByRole("button", { name: "Save ₹900" }).click();
  await expect(page.getByText(/^Taxi, today/)).toBeVisible();
  await expect(page.locator(".sum")).toHaveText("₹300");
  await page.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Really remove" }).click();
  await expect(page.locator(".sum")).toHaveText("Quits");
  await page.getByRole("button", { name: "Bring back" }).click();
  await expect(page.locator(".sum")).toHaveText("₹300");
});

test("quick changes don't trip over each other", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await page.getByLabel("Type it").click();
  await page.getByLabel("What was it, and how much?").fill("Boat 1000");
  await page.getByRole("button", { name: "Save ₹1,000" }).click();
  // A server far away, and somebody in a hurry.
  await page.route("**/api/v1/expenses/*", async (route) => {
    if (route.request().method() === "PATCH") await new Promise((ok) => setTimeout(ok, 500));
    await route.continue();
  });
  await page.getByRole("button", { name: /^Boat/ }).click();
  const seam = page.getByRole("slider", { name: "Between You and Asha" });
  await seam.focus();
  for (const wanted of ["You ₹210, Asha ₹190", "You ₹220, Asha ₹180", "You ₹230, Asha ₹170"]) {
    await page.keyboard.press("ArrowRight");
    await expect(seam).toHaveAttribute("aria-valuetext", wanted);
  }
  await page.getByRole("button", { name: /You paid. Change/ }).click();
  await face(page, "Meera").click();
  await page.getByRole("button", { name: "Edit" }).click(); // waits for all of it
  await page.getByLabel("What it was, and how much").fill("Ferry 1000");
  await page.getByRole("button", { name: "Save ₹1,000" }).click();
  await expect(page.getByText(/^Ferry, today/)).toBeVisible();
  await expect(page.getByText(/just changed this/)).toHaveCount(0);
  await expect(page.locator(".sum")).toHaveText("₹230");
  await expect(page.getByRole("button", { name: /Meera paid. Change/ })).toBeVisible();
});

test("a sentence with more in it goes to Claude", async ({ page }) => {
  const { url } = await group(page, FOUR);
  script({ understand: [{ kind: "sentence", title: "Lunch", total: "750", payer: "Dev", items: [item("Biryani", 1, 300, "one", ["Rithvik"]), item("Meals", 1, 450, "one", ["Dev"])] }] });
  await page.goto(url);
  await page.getByLabel("Type it").click();
  await page.getByLabel("What was it, and how much?").fill("Lunch 750, I had biryani for 300 and Dev the meals");
  await page.getByRole("button", { name: "Let Claude split it" }).click();
  await expect(page.locator(".sum")).toHaveText("₹300");
  await expect(page.getByText("Biryani: You. Meals: Dev.")).toBeVisible();
});

test("without a connection nothing is lost", async ({ page, context }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await expect(page.getByLabel("Snap a bill")).toBeAttached();
  await context.setOffline(true);
  await page.getByLabel("Type it").click();
  await page.getByLabel("What was it, and how much?").fill("Ferry 500");
  await page.getByRole("button", { name: "Save ₹500" }).click();
  await snap(page);
  await expect(page.getByText("There's no connection right now.")).toBeVisible();
  await page.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("waiting", { exact: true })).toHaveCount(2);
  script({ first: [{ title: "Shop", total: "250", items: [item("Water", 1, 250)] }] });
  await context.setOffline(false);
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await expect(page.locator(".sum")).toHaveText("₹600");
});

test("a photo Claude can't read", async ({ page }) => {
  const { url } = await group(page, FOUR);
  script({ first: ["fail", { kind: "none" }] });
  await page.goto(url);
  await snap(page);
  await expect(page.getByText("Claude is busy. Try again in a minute.")).toBeVisible();
  await fine(page, "a failed read");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(/I can't find an amount in this photo/)).toBeVisible();
  await page.getByRole("button", { name: "Throw away" }).click();
  await expect(page.locator(".sum")).toHaveText("Quits");
});

test("joining by link, and a second phone", async ({ page, browser }) => {
  const { url, link } = await group(page, FOUR);
  const phone = await (await browser.newContext()).newPage();
  await phone.goto(link);
  await fine(phone, "the invitation");
  await shot(phone, "8-join");
  await face(phone, "Dev").click();
  await phone.getByRole("button", { name: "Yes, I'm Dev" }).click();
  await expect(phone.getByText("Snap your first bill")).toBeVisible();
  await expect(face(phone, "You")).toHaveCount(1);

  const second = await (await browser.newContext()).newPage();
  await second.goto(link);
  await face(second, "Dev").click();
  await second.getByRole("button", { name: "It's me, let me in" }).click();
  await expect(second.getByText("Waiting for a yes")).toBeVisible();
  await expect(phone.getByText(/Is this you, on/)).toBeVisible({ timeout: 9000 });
  await fine(phone, "a knock");
  await phone.getByRole("button", { name: "Yes, let in" }).click();
  await expect(second.locator(".sum")).toHaveText("Quits", { timeout: 9000 });

  await page.goto(`${url}/about`);
  await expect(page.getByText("let a new phone in as Dev")).toBeVisible();
  await fine(page, "people");
  await shot(page, "9-about");
  await page.getByLabel("Somebody new").fill("Zoya");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: /Zoya/ })).toBeVisible();
  await second.goto("/");
  await expect(second.getByLabel("Snap a bill")).toBeAttached(); // straight to the last table
});

test("the owner's first minutes", async ({ page, browserName }) => {
  const handle = `o${Date.now()}`;
  await page.goto("/");
  await expect(page.getByText("Open it and tap your name")).toBeVisible();
  await fine(page, "the front page");
  await shot(page, "0-front");
  await page.goto(new URL(manage("create_owner", handle, "--name", "Rithvik")).pathname);
  await page.getByRole("button", { name: "Sign in on this phone" }).click();
  await page.getByLabel("What's it called?").fill("Flat 4B");
  await page.getByLabel("Who's in it?").fill("Asha, Dev");
  await page.getByRole("button", { name: "Add this person" }).click();
  await fine(page, "a new group");
  await page.getByRole("button", { name: "Start Flat 4B" }).click();
  await expect(face(page, "Asha")).toBeVisible();
  await page.getByRole("link", { name: /All groups/ }).click();
  await expect(page.getByRole("link", { name: /Flat 4B/ })).toBeVisible();
  await fine(page, "the groups");
  await page.getByRole("link", { name: "Settings" }).click();
  await fine(page, "settings");
  if (browserName !== "chromium") return; // Safari's engine has no virtual passkeys
  await fingerprint(page);
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByText(/^added/)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("link", { name: /Flat 4B/ })).toBeVisible();
});

test("a crowd still fits", async ({ page }) => {
  const { url } = await group(page, ["Asha", "Dev", "Meera", "Kiran", "Venkataraman Iyer", "Jo", "Fathima", "Christopher", "Li", "Sana", "Gopalakrishnan", "Tom", "Uma"]);
  script({ first: [{ title: "Sadya", total: "7000", items: [item("Sadya", 14, 7000, "one")] }] });
  await page.goto(url);
  await snap(page);
  await expect(page.locator(".sum")).toHaveText("₹500");
  await fine(page, "a plate for fourteen");
  await shot(page, "10-crowd");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("svg.table .face")).toHaveCount(10);
  await shot(page, "11-crowd-line");
});
