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
  await expect(page.getByRole("button", { name: /4 × Fish thali Everyone but Kiran ₹1,240/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /2 × Beer You and Dev ₹360/ })).toBeVisible();
  await fine(page, "a split");
  await shot(page, "3-split");
  await face(page, "Dev").click();
  const had = page.getByRole("list", { name: "What Dev had" });
  await expect(had.getByText(/^Beer/).locator("..")).toContainText("₹360 ÷ 2₹180");
  await expect(had.getByText("Tax and charges").locator("..")).toContainText("₹33");
  await page.getByLabel("Or say what's wrong").fill("the beers were both Dev's");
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
  await page.getByRole("button", { name: "By hand" }).click();
  await expect(page.locator("#the-same-dev")).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel("Snap a bill")).toBeAttached();
  await expect(page.locator("#the-same-dev")).toBeVisible();
});

// ---- everything without Claude ----

test("by hand: how much, what for, save", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await page.getByRole("button", { name: "By hand" }).click();
  await expect(page.getByLabel("How much?")).toBeFocused(); // straight to the number
  await page.keyboard.type("1000");
  await page.getByLabel("What for?").fill("Dinner");
  await fine(page, "by hand");
  await shot(page, "7-hand");
  await page.keyboard.press("Enter");
  await expect(page.locator(".sum")).toHaveText("₹800");
  // Next time the name is one tap, and leaving somebody out is another.
  await page.getByRole("button", { name: "By hand" }).click();
  await page.keyboard.type("300");
  await page.getByRole("button", { name: "Dinner" }).click();
  await face(page, "Kiran").click();
  await expect(page.getByText("Evenly, everyone but Kiran")).toBeVisible();
  await page.getByRole("button", { name: "Save ₹300" }).click();
  await expect(page.locator(".sum")).toHaveText("₹1,025");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".sum")).toHaveText("₹800");
});

test("by hand: exact amounts, another payer, another day", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await page.getByRole("button", { name: "By hand" }).click();
  await page.getByLabel("How much?").fill("1000");
  await page.getByLabel("What for?").fill("Petrol");
  await page.getByRole("button", { name: "Type amounts" }).click();
  await page.getByLabel("Asha pays").fill("400");
  await expect(page.getByLabel("Dev pays")).toHaveValue("150"); // the others share the rest
  await page.getByLabel("Dev pays").fill("99.50");
  await expect(page.getByLabel("Kiran pays")).toHaveValue("166.83");
  await page.getByRole("checkbox", { name: "Kiran" }).click();
  await page.getByRole("checkbox", { name: "Meera" }).click();
  await fine(page, "typing amounts");
  await shot(page, "12-amounts");
  await page.getByLabel("You pays").fill("300");
  await expect(page.getByText("₹200.50 isn't anybody's yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save ₹1,000" })).toBeDisabled();
  await page.getByRole("button", { name: "Let You share the rest" }).click();
  await expect(page.getByLabel("You pays")).toHaveValue("500.50");
  await page.getByRole("button", { name: /You paid. Change/ }).click();
  await face(page, "Asha").click();
  await page.getByLabel(/^The day/).fill("2026-03-05");
  await page.getByRole("button", { name: "Save ₹1,000" }).click();
  await expect(page.locator(".sum")).toHaveText("₹500.50");
  await page.getByRole("button", { name: /^Petrol/ }).click();
  await expect(page.getByLabel(/^The day, 5 Mar/)).toBeAttached();

  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("How much?").fill("900");
  await page.getByLabel("What for?").fill("Diesel");
  await page.getByLabel("Dev pays").fill("0");
  await page.getByLabel("Asha pays").fill("450");
  await page.getByRole("button", { name: "Save ₹900" }).click();
  await expect(page.getByRole("list", { name: "Who pays what" })).toContainText("You₹450Asha₹450");
  await page.getByRole("button", { name: "Undo" }).click(); // everything as it was
  await expect(page.getByRole("list", { name: "Who pays what" })).toContainText("You₹500.50Asha₹400Dev₹99.50");
  await page.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Really remove" }).click();
  await expect(page.locator(".sum")).toHaveText("Quits");
  await page.getByRole("button", { name: "Bring back" }).click();
  await expect(page.locator(".sum")).toHaveText("₹500.50");
});

test("by hand: somebody had something extra", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await page.getByRole("button", { name: "By hand" }).click();
  await page.getByLabel("How much?").fill("2000");
  await page.getByLabel("What for?").fill("Dinner");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /^Dinner/ }).click();
  await page.getByRole("button", { name: "Something only some of you had" }).click();
  await page.keyboard.type("600");
  await page.getByLabel("What was it?").fill("Beer");
  await face(page, "You").click();
  await face(page, "Dev").click();
  await fine(page, "one dish");
  await shot(page, "13-dish");
  await page.getByRole("button", { name: "You and Dev, ₹300 each" }).click();
  await expect(page.locator(".sum")).toHaveText("₹580");
  await expect(page.getByRole("button", { name: /Everything else Everyone ₹1,400/ })).toBeVisible();
  await fine(page, "dishes");
  await shot(page, "14-dishes");
  // Three taps: the dish, a face, done.
  await page.getByRole("button", { name: /^Beer/ }).click();
  await face(page, "Asha").click();
  await page.getByRole("button", { name: "You, Asha and Dev, ₹200 each" }).click();
  await expect(page.locator(".sum")).toHaveText("₹480");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".sum")).toHaveText("₹580");
  await page.getByRole("button", { name: /^Beer/ }).click();
  await page.getByRole("button", { name: "Take it off" }).click();
  await expect(page.locator(".sum")).toHaveText("₹400");
});

test("a bill Claude read, put right by hand", async ({ page }) => {
  const { url } = await group(page, FOUR);
  script({ first: [shack] });
  await page.goto(url);
  await snap(page);
  await page.getByRole("button", { name: "I'll do it myself" }).click(); // no more questions
  await expect(page.getByRole("button", { name: /2 × Beer Everyone ₹360/ })).toBeVisible();
  await page.getByRole("button", { name: /2 × Beer/ }).click();
  await page.getByRole("button", { name: "Everyone", exact: true }).click();
  await face(page, "Dev").click();
  await page.getByLabel("How much was it?").fill("400");
  await expect(page.getByText("The total becomes ₹2,602.")).toBeVisible();
  await page.getByRole("button", { name: "Only Dev" }).click();
  await expect(page.locator("svg.table .mid")).toHaveText("₹2,602");
  await page.getByRole("button", { name: /GST 5%/ }).click();
  await page.getByRole("button", { name: "Take it off" }).click();
  await expect(page.locator("svg.table .mid")).toHaveText("₹2,480");
  await expect(page.locator(".sum")).toHaveText("₹416");
  await expect(page.getByRole("slider")).toHaveCount(0); // nothing to drag by accident
});

test("a photo Claude can't read, filled in by hand", async ({ page }) => {
  const { url } = await group(page, FOUR);
  script({ first: ["fail"] });
  await page.goto(url);
  await snap(page);
  await page.getByRole("button", { name: "Do it by hand" }).click();
  await expect(page.getByRole("button", { name: "Show the photo" })).toBeVisible();
  await page.getByLabel("How much?").fill("500");
  await page.keyboard.press("Enter"); // on to the name
  await expect(page.getByLabel("What for?")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sum")).toHaveText("₹400");
  await expect(page.getByText("not read yet")).toHaveCount(0);
  await page.getByRole("button", { name: /^Something/ }).click();
  await page.getByRole("button", { name: "Show the bill" }).click();
  await expect(page.getByRole("img", { name: "The bill" })).toBeVisible();
});

test("without Claude at all", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto("/settings");
  await page.getByRole("switch", { name: "Let Claude read bills" }).click();
  await page.goto(url);
  await expect(page.getByLabel("Snap a bill")).toHaveCount(0);
  await page.getByRole("button", { name: "Add an expense" }).click();
  await page.keyboard.type("50");
  await page.getByLabel("What for?").evaluate((e: HTMLInputElement) => { e.form!.requestSubmit(); e.form!.requestSubmit(); }); // twice at once
  await expect(page.locator(".sum")).toHaveText("₹40");
  await page.getByRole("button", { name: /^Something/ }).click();
  await expect(page.getByLabel("Or say what's wrong")).toHaveCount(0);
});

test("a payment that isn't on the list", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await page.getByRole("button", { name: "By hand" }).click();
  await page.keyboard.type("1000");
  await page.getByRole("button", { name: "Save ₹1,000" }).click();
  await page.getByRole("button", { name: "Settle up" }).click();
  await page.getByRole("button", { name: "Another payment" }).click();
  await expect(page.getByText("Who paid?")).toBeVisible();
  await face(page, "Dev").click();
  await expect(page.getByText("Who did Dev pay?")).toBeVisible();
  await face(page, "Asha").click();
  await page.getByLabel("How much was paid?").fill("150");
  await fine(page, "another payment");
  await shot(page, "15-pay");
  await page.getByRole("button", { name: "Save ₹150" }).click();
  await expect(page.getByRole("button", { name: /Dev paid Asha/ })).toBeVisible();
  await face(page, "Dev").click();
  await expect(page.locator(".sum")).toHaveText("₹50");
});

test("quick changes don't trip over each other", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await page.getByRole("button", { name: "By hand" }).click();
  await page.keyboard.type("1000");
  await page.getByLabel("What for?").fill("Boat");
  await page.keyboard.press("Enter");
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
  await page.getByLabel("What for?").fill("Ferry");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Ferry", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/just changed this/)).toHaveCount(0);
  await expect(page.locator(".sum")).toHaveText("₹230");
  await expect(page.getByRole("button", { name: /Meera paid. Change/ })).toBeVisible();
});

test("dragging a slice", async ({ page }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await page.getByRole("button", { name: "By hand" }).click();
  await page.keyboard.type("1000");
  const box = (await page.getByRole("slider", { name: "Between You and Asha" }).locator(".hit").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2 - 20, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByText("Not evenly")).toBeVisible();
  await page.getByRole("button", { name: "Type amounts" }).click();
  await expect(page.getByLabel("Dev pays")).toHaveValue("200"); // only the two neighbours moved
  const [you, asha] = [Number(await page.getByLabel("You pays").inputValue()), Number(await page.getByLabel("Asha pays").inputValue())];
  expect([you + asha, you < 200]).toEqual([400, true]);
});

// ---- the rest ----

test("a sentence with more in it goes to Claude", async ({ page }) => {
  const { url } = await group(page, FOUR);
  script({ understand: [{ kind: "sentence", title: "Lunch", total: "750", payer: "Dev", items: [item("Biryani", 1, 300, "one", ["Rithvik"]), item("Meals", 1, 450, "one", ["Dev"])] }] });
  await page.goto(url);
  await page.getByRole("button", { name: "By hand" }).click();
  await page.getByLabel("What for?").fill("Cab 640, Meera paid");
  await expect(page.getByRole("button", { name: "Let Claude read it" })).toHaveCount(0); // that much a phone understands
  await page.getByRole("button", { name: "Use ₹640, Meera paid" }).click();
  await expect(page.getByLabel("How much?")).toHaveValue("640");
  await expect(page.getByLabel("What for?")).toHaveValue("Cab");
  await page.getByLabel("What for?").fill("Lunch 750, I had biryani for 300 and Dev the meals");
  await page.getByRole("button", { name: "Let Claude read it" }).click();
  await expect(page.locator(".sum")).toHaveText("₹300");
  await expect(page.getByRole("button", { name: /Biryani You ₹300/ })).toBeVisible();
});

test("without a connection nothing is lost", async ({ page, context }) => {
  const { url } = await group(page, FOUR);
  await page.goto(url);
  await expect(page.getByLabel("Snap a bill")).toBeAttached();
  await context.setOffline(true);
  await page.getByRole("button", { name: "By hand" }).click();
  await page.keyboard.type("500");
  await page.getByLabel("What for?").fill("Ferry");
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
  await expect(page.getByRole("link", { name: /Zoya/ })).toBeVisible();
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
  await page.getByRole("link", { name: "Your profile" }).click();
  await fine(page, "my profile");
  if (browserName !== "chromium") return; // Safari's engine has no virtual passkeys
  await fingerprint(page);
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByText(/^added/)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("link", { name: /Flat 4B/ })).toBeVisible();
});

test("a big group: the few who were out", async ({ page }) => {
  const { url } = await group(page, ["Asha", "Dev", "Meera", "Kiran", "Venkataraman Iyer", "Jo", "Fathima", "Christopher", "Li", "Sana", "Gopalakrishnan", "Tom", "Uma"]);
  await page.goto(url);
  const chip = (name: string) => page.getByRole("listitem").getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: "By hand" }).click();
  await page.keyboard.type("900");
  await expect(page.getByText("All for you")).toBeVisible(); // never assumes all fourteen
  await page.getByLabel("What for?").fill("Lunch");
  await chip("Asha").click();
  await chip("Fathima").click();
  await expect(page.getByText("Evenly, you, Asha and Fathima")).toBeVisible();
  await fine(page, "a big group by hand");
  await shot(page, "16-chips");
  await page.getByRole("button", { name: "Save ₹900" }).click();
  await expect(page.locator(".sum")).toHaveText("₹600");
  // The next one starts with the same people.
  await page.getByRole("button", { name: "By hand" }).click();
  await page.keyboard.type("300");
  await expect(page.getByText("Evenly, you, Asha and Fathima")).toBeVisible();
  await page.getByRole("button", { name: "Everyone", exact: true }).click();
  await expect(page.getByText("Evenly, everyone")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  // And a photo asks, with them lit up.
  script({ first: [{ title: "Dinner", total: "1200", items: [item("Biryani", 3, 1200, "one")] }] });
  await snap(page);
  await expect(page.getByText("Who was there?")).toBeVisible();
  await fine(page, "who was there");
  await shot(page, "17-there");
  await page.getByRole("button", { name: "You, Asha and Fathima", exact: true }).last().click();
  await expect(page.locator(".sum")).toHaveText("₹400"); // three biryanis, three people: no more questions
  await page.getByRole("button", { name: "Done" }).click();
  await page.goto(`${url}/all`);
  await page.getByLabel("Find an expense").fill("lun");
  await expect(page.getByRole("button", { name: /^Lunch/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Dinner/ })).toHaveCount(0);
  await fine(page, "finding something");
});

test("a crowd still fits", async ({ page }) => {
  const { url } = await group(page, ["Asha", "Dev", "Meera", "Kiran", "Venkataraman Iyer", "Jo", "Fathima", "Christopher", "Li", "Sana", "Gopalakrishnan", "Tom", "Uma"]);
  script({ first: [{ title: "Sadya", total: "7000", items: [item("Sadya", 14, 7000, "one")] }] });
  await page.goto(url);
  await snap(page);
  await page.getByRole("button", { name: "Everyone", exact: true }).click();
  await page.getByRole("button", { name: "Everyone", exact: true }).last().click();
  await expect(page.locator(".sum")).toHaveText("₹500");
  await fine(page, "a plate for fourteen");
  await shot(page, "10-crowd");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("svg.table .face")).toHaveCount(10);
  await shot(page, "11-crowd-line");
});
