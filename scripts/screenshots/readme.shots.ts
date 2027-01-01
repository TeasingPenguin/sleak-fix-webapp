import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { enterPin, mapReady, openListOnPhone, openPinGate, PASSCODE, PASSWORD, tickTerms } from "../../tests/e2e/support/fixtures";
import { tellStory, type Opening, type Person, type Story } from "./story";

/**
 * Takes every screenshot the README and the docs use. See playwright.config.ts beside this
 * file for what it runs against. Each picture is saved as it comes off the screen into
 * .playwright/studio-shots/, and frame.mjs then puts a window or a phone round it. (Not
 * .playwright/shots/: the browser tests keep pictures of their own there, and one shares a name.)
 */

const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, ".playwright", "studio-data");
const RAW = path.join(ROOT, ".playwright", "studio-shots");
/** 2 for the real thing; 1 is quicker while a shot is being worked on. */
const SCALE = Number(process.env.SHOTS_SCALE ?? 2);
/** A pattern, to take only the pictures whose names match. The story is told in full either way. */
const ONLY = process.env.SHOTS_ONLY ? new RegExp(process.env.SHOTS_ONLY) : null;
const wanted = (name: string): boolean => !ONLY || ONLY.test(name);

/**
 * The pictures that carry on from an earlier one: the same page, a step further. When only some
 * are being taken, the steps that lead up to a wanted one are still gone through, without their
 * own pictures, so that a screen retaken by itself is the screen a full run would have got.
 */
const CARRIES_ON: Record<string, string> = {
  "admin-map-job": "admin-map",
  "admin-alert": "admin-map-job",
  "admin-job": "admin-alert",
  "admin-job-prices": "admin-job",
  // The address of the public page is read off the alert's window.
  "public-job": "admin-alert",
  "public-job-phone": "admin-alert",
  "tradesman-job": "tradesman-list",
  // One admin's page from here to the drawer's last tab: each job that is opened moves the map,
  // and the map is still there behind the next job's window and behind the drawer.
  "admin-work-photos": "admin-getting-paid",
  "admin-reviews": "admin-work-photos",
  "admin-visit": "admin-reviews",
  "admin-history": "admin-visit",
  "admin-tradesmen": "admin-visit",
  "admin-checks": "admin-tradesmen",
  "admin-profile": "admin-checks",
  "admin-accounts": "admin-profile",
  "admin-invoices": "admin-accounts",
  "admin-customers": "admin-invoices",
  "admin-id-review": "admin-id-checks",
  "admin-people-search": "admin-people",
  "admin-api-keys": "admin-menu",
  "tradesman-book": "tradesman-won",
  "tradesman-work-photos": "tradesman-work",
};
const leadsUp = new Set<string>();
for (const later of Object.keys(CARRIES_ON)) {
  if (!wanted(later)) continue;
  // (Stopping at one that is already in: whatever leads up to it is in as well, and a list that went round in a circle would never end.)
  for (let earlier: string | undefined = CARRIES_ON[later]; earlier && !leadsUp.has(earlier); earlier = CARRIES_ON[earlier]) leadsUp.add(earlier);
}

const DESKTOP = { width: 1440, height: 900 };
const WIDE = { width: 1880, height: 1000 };
const PHONE = { width: 390, height: 844 };

type Seat = { context: BrowserContext; page: Page };
const failures: string[] = [];
/** Every picture there is, wanted this time or not. */
const known = new Set<string>();

/** Lets the page finish loading and its pictures and map tiles arrive. */
async function settle(page: Page, ms = 900): Promise<void> {
  // A signed-in inbox keeps its event stream open even after the screen settles.
  if (!(await page.getByTestId("inbox").isVisible())) await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  else await page.evaluate(async()=>{await document.fonts.ready});
  await page.waitForTimeout(ms);
}

/** One picture. A step that fails is noted and the rest carry on, so one changed button doesn't cost the whole set. */
async function shot(name: string, page: Page, prepare?: () => Promise<unknown>): Promise<void> {
  known.add(name);
  if (!wanted(name) && !leadsUp.has(name)) return;
  try {
    await prepare?.();
    // Settled either way, so the next step starts from the same screen whether or not this one's picture is taken.
    await settle(page);
    if (wanted(name)) await page.screenshot({ path: path.join(RAW, `${name}.png`) });
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message.split("\n").slice(0, 2).join(" ") : String(error)}`);
  }
}

async function open(browser: Browser, baseURL: string, viewport: { width: number; height: number }, phone = false): Promise<Seat> {
  const context = await browser.newContext({
    baseURL,
    viewport,
    deviceScaleFactor: SCALE,
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: "reduce",
    locale: "en-GB",
    timezoneId: "Europe/London",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  return { context, page: await context.newPage() };
}

async function asAdmin(browser: Browser, baseURL: string, viewport = DESKTOP): Promise<Seat> {
  const admin = await open(browser, baseURL, viewport);
  expect((await admin.context.request.post("/api/admin/login", { data: { passcode: PASSCODE } })).status()).toBe(200);
  await admin.page.goto("/admin");
  await mapReady(admin.page);
  await settle(admin.page, 1500);
  return admin;
}

async function asTradesman(browser: Browser, baseURL: string, who: Person, phone = true): Promise<Seat> {
  const trade = await open(browser, baseURL, phone ? PHONE : DESKTOP, phone);
  await openPinGate(trade.page, who.urlKey);
  await enterPin(trade.page, who.pin);
  await mapReady(trade.page);
  await settle(trade.page, 1500);
  return trade;
}

/** Closes a window with Escape, if it is open. Pressed with nothing open, Escape would put away whatever is behind it. */
async function close(page: Page, testId: string): Promise<void> {
  if (await page.getByTestId(testId).isVisible()) await page.keyboard.press("Escape");
}

/** Puts away whatever window is open over the admin's map. */
async function putAway(page: Page): Promise<void> {
  for (let i = 0; i < 3 && (await page.getByTestId("job-detail").isVisible()); i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
}

/** The bubble over one job's pin, by how its title starts. Named, because the last job's can still be on its way out. */
const popupOf = (page: Page, title: string): Locator => page.locator(`[data-testid="job-popup"][aria-label^="${title}"]`);

/** Opens a job's own window from the admin's list. */
async function openJob(page: Page, title: string, tab?: RegExp): Promise<Locator> {
  await putAway(page);
  if (tab) await page.getByRole("radio", { name: tab }).click();
  await page.getByTestId("job-row").filter({ hasText: title }).first().click();
  await popupOf(page, title).getByTestId("open-info").click();
  const detail = page.getByTestId("job-detail");
  await expect(detail).toContainText(title);
  return detail;
}

/** On a tradesman's phone: finds one of their own jobs in the list and opens it. */
async function openMyWork(page: Page, title: string): Promise<void> {
  await openListOnPhone(page);
  await page.getByRole("radio", { name: /My work/ }).tap();
  await page.getByTestId("job-row").filter({ hasText: title }).first().tap();
  await popupOf(page, title).getByTestId("open-info").tap();
  await expect(page.getByTestId("won-card")).toBeVisible();
}

test("every screenshot", async ({ browser, baseURL }) => {
  // From empty: frame.mjs frames whatever is in this folder, and a screenshot left by an earlier
  // run would go into the docs as if it had just been taken.
  rmSync(RAW, { recursive: true, force: true });
  mkdirSync(RAW, { recursive: true });
  const url = baseURL as string;

  /* ------------------- while every job is open: the three views ------------------- */

  const whileAllOpen = async (opening: Opening) => {
    const admin = await asAdmin(browser, url);
    const a = admin.page;

    await shot("admin-map", a, async () => {
      // Closer in on the north of England, where most of the jobs are.
      await a.mouse.move(860, 300);
      await a.mouse.wheel(0, -420);
      await a.mouse.move(4, 4);
      await a.waitForTimeout(1200);
    });
    await shot("admin-map-job", a, async () => {
      await a.getByTestId("job-row").filter({ hasText: "Leak under the kitchen sink" }).click();
      await expect(a.getByTestId("job-popup").getByTestId("open-info")).toBeVisible();
    });
    let publicPage = "";
    await shot("admin-alert", a, async () => {
      await popupOf(a, "Leak under the kitchen sink").getByTestId("text-trades-open").click();
      const alert = a.getByTestId("text-trades");
      await expect(alert).toBeVisible();
      await alert.getByTestId("one-copy-link").click();
      publicPage = new URL((await alert.getByTestId("one-link").textContent()) as string).pathname;
      // "Link copied" comes up over the top of the window: wait for it to go.
      await expect(a.getByText("Link copied")).toHaveCount(0, { timeout: 15_000 });
    });
    await close(a, "text-trades");
    await shot("admin-job", a, async () => {
      await a.getByTestId("job-popup").getByTestId("open-info").click();
      await expect(a.getByTestId("job-detail")).toBeVisible();
    });
    await shot("admin-job-prices", a, async () => {
      await a.getByTestId("job-detail").getByTestId("quote-card").nth(1).scrollIntoViewIfNeeded();
    });
    await admin.context.close();

    // The public pages: the front door, the terms, and the page a text about a job leads to.
    const home = await open(browser, url, DESKTOP);
    await home.page.goto("/");
    await shot("home", home.page);
    await home.page.goto("/terms");
    await shot("terms", home.page);
    await shot("public-job", home.page, async () => {
      await home.page.goto(publicPage);
      await expect(home.page.getByTestId("public-job")).toBeVisible();
    });
    await home.context.close();
    const pocket = await open(browser, url, PHONE, true);
    await pocket.page.goto("/");
    await shot("home-phone", pocket.page);
    await shot("public-job-phone", pocket.page, async () => {
      await pocket.page.goto(publicPage);
      await expect(pocket.page.getByTestId("public-job")).toBeVisible();
    });
    await pocket.context.close();

    // A customer's link: the form they fill in.
    const form = await open(browser, url, PHONE, true);
    await form.page.goto(`/c/${opening.freshLink}`);
    await expect(form.page.getByTestId("wizard")).toHaveAttribute("data-ready", "true");
    await shot("customer-form", form.page);
    await form.context.close();

    // A customer comparing three prices, then about to accept one.
    for (const [suffix, viewport, phone] of [["-phone", PHONE, true], ["", DESKTOP, false]] as const) {
      const customer = await open(browser, url, viewport, phone);
      await customer.page.goto(`/c/${opening.leak.token}`);
      await mapReady(customer.page);
      // On a phone the prices are in the job's own window, behind a strip that says they are in.
      const prices = customer.page.getByTestId(phone ? "job-detail" : "tracker");
      if (phone) {
        await shot("customer-map-phone", customer.page);
        await customer.page.getByTestId("prices-banner").tap();
        await shot("customer-job-phone", customer.page, async () => expect(prices.getByTestId("prices-footer")).toBeVisible());
        await prices.getByTestId("prices-footer").getByRole("button", { name: "See them" }).tap();
      }
      await expect(prices.getByTestId("price-option").first()).toBeInViewport({ timeout: 30_000 });
      await shot(`customer-prices${suffix}`, customer.page);
      await shot(`customer-accept${suffix}`, customer.page, async () => {
        await (phone ? prices.getByTestId("accept-option").first().tap() : prices.getByTestId("accept-option").first().click());
        const dialog = customer.page.getByTestId("accept-dialog");
        await expect(dialog).toBeVisible();
        await tickTerms(dialog, { early: true, tap: phone });
      });
      await customer.context.close();
    }

    // A tradesman: the PIN, the map of jobs with only rough areas, one job, and the price they send.
    const gate = await open(browser, url, PHONE, true);
    await openPinGate(gate.page, opening.plumber.urlKey);
    await shot("tradesman-pin", gate.page);
    await gate.context.close();

    const trade = await asTradesman(browser, url, opening.plumber);
    const t = trade.page;
    await shot("tradesman-map", t);
    await shot("tradesman-list", t, async () => openListOnPhone(t));
    await shot("tradesman-job", t, async () => {
      await t.getByTestId("job-row").filter({ hasText: "Leak under the kitchen sink" }).first().tap();
      await popupOf(t, "Leak under the kitchen sink").getByTestId("open-info").tap();
      await expect(t.getByTestId("job-detail")).toBeVisible();
    });
    await shot("tradesman-price", t, async () => {
      // A fresh page: the last job's window and its card are both in the way of the list.
      await t.reload();
      await mapReady(t);
      await openListOnPhone(t);
      await t.getByTestId("job-row").filter({ hasText: opening.radiators.title }).first().tap();
      await popupOf(t, opening.radiators.title).getByTestId("open-info").tap();
      const detail = t.getByTestId("job-detail");
      await expect(detail).toContainText(opening.radiators.title);
      await detail.getByLabel("Your best price").fill("180");
      await detail.getByLabel("How long").fill("Half a day");
      await detail.getByLabel("What's included", { exact: true }).fill("Find the fault, balance the system and bleed every radiator. A new valve if one has seized.");
      await detail.getByLabel("What's not included").fill("A power flush, if the system needs one.");
      await detail.getByLabel("Your best price").scrollIntoViewIfNeeded();
    });
    await trade.context.close();

    const desk = await asTradesman(browser, url, opening.plumber, false);
    await shot("tradesman-map-desktop", desk.page);
    await desk.context.close();
  };

  const story: Story = await tellStory(url, DATA, whileAllOpen);

  /* ----------------------- once a job has reached each stage ----------------------- */

  const wide = await asAdmin(browser, url, WIDE);
  await shot("admin-board", wide.page, async () => {
    await wide.page.getByTestId("view-board").click();
    await expect(wide.page.getByTestId("board")).toHaveAttribute("data-ready", "true");
  });
  await shot("admin-sheet", wide.page, async () => {
    await wide.page.getByTestId("view-sheet").click();
    await expect(wide.page.getByTestId("sheet")).toBeVisible();
  });
  for (const [name,tab] of [["admin-operations","Dashboard"],["admin-schedule","Schedule"]]) {
    if(!wanted(name)) continue;
    await shot(name,wide.page,async()=>{
      await wide.page.getByTestId("operations").click();
      await wide.page.getByRole("button",{name:tab,exact:true}).click();
      await expect(tab==="Dashboard"?wide.page.getByText("Net cash today"):wide.page.getByLabel("Choose job",{exact:true})).toBeVisible();
    });
    await wide.page.keyboard.press("Escape");
  }
  await shot("admin-inbox",wide.page,async()=>{
    await wide.page.getByTestId("inbox").click();
    const row=wide.page.getByRole("button",{name:/Roof moss removal.*Booked/i}).first();
    await row.click();
    await wide.page.getByLabel("Message",{exact:true}).fill("The visit is confirmed. Please leave the side gate open for the team.");
    await wide.page.getByLabel("Send message",{exact:true}).click();
    await expect(wide.page.getByText("The visit is confirmed. Please leave the side gate open for the team.")).toBeVisible();
  });
  await wide.context.close();

  const admin = await asAdmin(browser, url);
  const a = admin.page;

  // A finished job: what the customer owes, what both sides ticked, and the photos of the work.
  await shot("admin-getting-paid", a, async () => {
    const detail = await openJob(a, "Patio and driveway jet wash", /Awarded/);
    await detail.getByTestId("bill-admin").scrollIntoViewIfNeeded();
  });
  await shot("admin-work-photos", a, async () => {
    await a.getByTestId("job-detail").getByTestId("admin-work-photos").scrollIntoViewIfNeeded();
  });
  await shot("admin-reviews", a, async () => {
    const detail = await openJob(a, "Repair and repaint front garden fence", /Awarded/);
    await detail.getByTestId("admin-reviews").scrollIntoViewIfNeeded();
  });
  await shot("admin-visit", a, async () => {
    const detail = await openJob(a, "Roof moss removal", /Awarded/);
    await detail.getByTestId("admin-start").scrollIntoViewIfNeeded();
  });
  await shot("admin-history", a, async () => {
    const history = a.getByTestId("admin-chat-history");
    await history.getByRole("button", { name: /View history/ }).click();
    await expect(history).toContainText("Visit agreed");
    await history.evaluate((node) => node.scrollIntoView({ block: "center" }));
  });
  await putAway(a);

  // Tradesmen, accounts, invoices and customers: the drawer. (Its first tab lists customers' links,
  // which carry this throwaway copy's own address, so there is no picture of it.)
  await a.getByTestId("open-links").click();
  await expect(a.getByTestId("links-drawer")).toBeVisible();
  await shot("admin-tradesmen", a, async () => {
    await a.getByTestId("tab-tradesmen").click();
  });
  await shot("admin-checks", a, async () => {
    const card = a.locator(`[data-testid="tradesman-card"][data-key="${story.waiting.urlKey}"]`);
    await card.scrollIntoViewIfNeeded();
    await card.getByTestId("checks-toggle").click();
    await card.scrollIntoViewIfNeeded();
  });
  await shot("admin-profile", a, async () => {
    const card = a.locator(`[data-testid="tradesman-card"][data-key="${story.proven.urlKey}"]`);
    await card.scrollIntoViewIfNeeded();
    await card.getByTestId("profile-details").click();
    await expect(a.getByTestId("profile-dialog")).toBeVisible();
  });
  await close(a, "profile-dialog");
  await shot("admin-accounts", a, async () => {
    await a.getByTestId("tab-accounts").click();
  });
  await shot("admin-invoices", a, async () => {
    await a.getByTestId("tab-invoices").click();
  });
  await shot("admin-customers", a, async () => {
    await a.getByTestId("tab-customers").click();
  });
  await close(a, "links-drawer");

  // Pictures of somebody's ID, waiting for the admin's decision.
  await shot("admin-id-checks", a, async () => {
    await a.getByTestId("mode-id").click();
    await expect(a.getByTestId("id-panel")).toBeVisible();
  });
  await shot("admin-id-review", a, async () => {
    await a.getByTestId("id-check").first().click();
    await expect(a.getByTestId("id-review")).toBeVisible();
  });
  await close(a, "id-review");

  // Finding one person among many, with everybody who matches on the map.
  await shot("admin-people", a, async () => {
    await a.getByTestId("mode-tradesman").click();
    await a.getByTestId("preview-who").click();
    await expect(a.getByTestId("finder")).toBeVisible();
    await a.waitForTimeout(2500);
  });
  await shot("admin-people-search", a, async () => {
    await a.getByTestId("finder-search").fill("electric");
    await a.waitForTimeout(2500);
  });
  await admin.context.close();

  const menu = await asAdmin(browser, url);
  await shot("admin-menu", menu.page, async () => {
    await menu.page.getByTestId("admin-menu").click();
  });
  await shot("admin-api-keys", menu.page, async () => {
    await menu.page.getByRole("menuitem", { name: /API keys/ }).click();
    await expect(menu.page.getByTestId("api-keys-dialog")).toBeVisible();
  });
  await menu.context.close();

  /* --------------------------------- the customer --------------------------------- */

  // On a phone, after accepting: the day agreed, the bill for finished work, and the review they left.
  const after = [
    ["customer-booked", story.roof.token, "start-date"],
    ["customer-bill", story.patio.token, "bill"],
    ["customer-review", story.patio.token, "review-form"],
    ["customer-paid", story.fence.token, "bill"],
  ] as const;
  for (const [name, token, part] of after) {
    const customer = await open(browser, url, PHONE, true);
    await customer.page.goto(`/c/${token}`);
    await mapReady(customer.page);
    await shot(name, customer.page, async () => {
      await openListOnPhone(customer.page);
      const section = customer.page.getByTestId("tracker").getByTestId(part).first();
      await section.scrollIntoViewIfNeeded();
      if (part !== "review-form") return;
      const stars = section.getByRole("radiogroup");
      for (let i = 0; i < (await stars.count()); i++) await stars.nth(i).getByRole("radio", { name: i === 1 ? "4 stars" : "5 stars" }).tap();
      await section.getByTestId("review-words").fill("Came when they said they would and left the drive spotless.");
      await section.scrollIntoViewIfNeeded();
    });
    await customer.context.close();
  }
  const bill = await open(browser, url, DESKTOP);
  await bill.page.goto(`/c/${story.patio.token}`);
  await mapReady(bill.page);
  await shot("customer-bill-desktop", bill.page, async () => {
    await bill.page.getByTestId("tracker").getByTestId("bill").scrollIntoViewIfNeeded();
  });
  await bill.context.close();

  /* --------------------------------- the tradesman --------------------------------- */

  const won = await asTradesman(browser, url, story.fuseBoard.trade);
  await shot("tradesman-won", won.page, async () => {
    await openMyWork(won.page, "Replace old fuse board");
    await won.page.getByTestId("won-card").scrollIntoViewIfNeeded();
  });
  await shot("tradesman-book", won.page, async () => {
    await won.page.getByTestId("won-card").getByTestId("confirm-job").tap();
    const dialog = won.page.getByTestId("book-dialog");
    await expect(dialog).toBeVisible();
    for (const id of ["care", "scope", "cover"]) await dialog.getByTestId(`tick-${id}`).tap({ position: { x: 22, y: 22 } });
  });
  await won.context.close();

  const working = await asTradesman(browser, url, story.roof.trade);
  await shot("tradesman-work", working.page, async () => {
    await openMyWork(working.page, "Roof moss removal and gutter clear");
    await working.page.getByTestId("won-card").scrollIntoViewIfNeeded();
  });
  await shot("tradesman-work-photos", working.page, async () => {
    await working.page.getByTestId("work-photos").scrollIntoViewIfNeeded();
  });
  await working.context.close();

  // A tradesman's own account: their profile, with what is waiting for the admin.
  const account = await open(browser, url, DESKTOP);
  await account.page.goto("/account");
  await shot("tradesman-profile", account.page, async () => {
    const p = account.page;
    await p.getByTestId("door-open-tradesman").click();
    const form = p.getByTestId("door-tradesman").getByTestId("signin-form");
    await form.getByLabel("Email").fill(story.waiting.email);
    await form.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await form.getByTestId("signin-submit").click();
    await mapReady(p);
    await p.getByTestId("trade-account").click();
    await expect(p.getByTestId("account-drawer")).toBeVisible();
    await p.getByTestId("account-tab-profile").click();
  });
  await account.context.close();

  const strangers = [...Object.keys(CARRIES_ON), ...Object.values(CARRIES_ON)].filter((name) => !known.has(name));
  if (strangers.length > 0) failures.push(`CARRIES_ON names pictures that aren't taken: ${[...new Set(strangers)].join(", ")}`);
  if (![...known].some(wanted)) failures.push(`SHOTS_ONLY matches none of the ${known.size} pictures: ${process.env.SHOTS_ONLY}`);
  expect(failures, failures.join("\n")).toEqual([]);
});
