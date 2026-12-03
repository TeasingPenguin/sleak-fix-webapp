import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, request as playwrightRequest, test as base, type APIRequestContext, type APIResponse, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";

export const PASSCODE = "2468101214";
/** Where the stand-ins for the outside services listen (`postcode-stub.mjs`). */
export const STUB = "http://127.0.0.1:3311";
export const SEED_MEDIA = path.join(__dirname, "..", "..", "..", "seed", "media");

/**
 * A plain background instead of real map tiles, so nothing here needs the internet. It keeps one
 * (empty) credited source, so the map's attribution is shown just as it is with the real basemap.
 */
const BLANK_STYLE = {
  version: 8,
  sources: { credit: { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: "© Test map data" } },
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#f1efe9" } },
    { id: "credit", type: "circle", source: "credit" },
  ],
};

/** One transparent pixel, served for every image tile the simple map asks for. */
const BLANK_TILE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

export async function quietMap(context: BrowserContext): Promise<void> {
  await context.route("https://tiles.openfreemap.org/**", (route) =>
    route.request().url().includes("/styles/") ? route.fulfill({ json: BLANK_STYLE }) : route.abort(),
  );
  await context.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({ contentType: "image/png", body: BLANK_TILE }));
}

/**
 * Makes a browser behave like one with no graphics card (a remote desktop, an embedded preview
 * pane): asking for a WebGL context gets nothing. The app should fall back to the simple map.
 */
export async function withoutWebGL(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type.includes("webgl")) return null;
      return (original as (...args: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof original;
  });
}

export async function mapReady(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="map"][data-ready="true"]')).toBeVisible({ timeout: 30_000 });
}

/**
 * Presses stacks until none of them are left: each press zooms in until that stack's jobs
 * stand apart. A stack that has just split lingers for a moment while it fades out and can't
 * be pressed, so each attempt gives up on it quickly and looks again.
 */
export async function pressUntilApart(stacks: Locator): Promise<void> {
  await expect(async () => {
    if ((await stacks.count()) > 0) await stacks.first().click({ timeout: 1500 });
    await expect(stacks).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
}

/** A separate browser, as a customer or tradesman on their own device would be. */
export async function visitor(browser: Browser, options: { mobile?: boolean; motion?: boolean } = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    viewport: options.mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: options.mobile,
    hasTouch: options.mobile,
    reducedMotion: options.motion ? "no-preference" : "reduce",
  });
  await quietMap(context);
  return { context, page: await context.newPage() };
}

/** An API client signed in as the admin. */
export async function adminApi(baseURL: string): Promise<APIRequestContext> {
  const api = await playwrightRequest.newContext({ baseURL });
  const res = await api.post("/api/admin/login", { data: { passcode: PASSCODE } });
  expect(res.status(), "admin login").toBe(200);
  return api;
}

export type Tradesman = { id: string; urlKey: string; pin: string; name: string; businessName: string };

export async function createTradesman(admin: APIRequestContext, name: string, businessName: string, extra: Record<string, unknown> = {}): Promise<Tradesman> {
  const res = await admin.post("/api/admin/tradesmen", {
    data: { name, businessName, phone: "07700 900300", email: "", trades: ["plumbing"], basePostcode: "", notes: "", slug: "", ...extra },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).tradesman;
}

export async function createJob(admin: APIRequestContext, title: string, extra: Record<string, unknown> = {}): Promise<{ id: string; ref: string }> {
  const res = await admin.post("/api/admin/jobs", {
    data: {
      title,
      description: "Created by an automated test.",
      category: "plumbing",
      timeframe: "week",
      budgetMin: 100,
      budgetMax: 250,
      propertyType: "house",
      customerType: "owner",
      accessNotes: "Side gate code ZEBRA",
      adminNotes: "Private note for the admin only",
      customerName: "Edith Testcase",
      customerPhone: "07700 900444",
      customerEmail: "edith@example.com",
      preferredContact: "phone",
      addressLine: "9 Secret Lane",
      postcode: "M1 1AE",
      town: "Manchester",
      areaLabel: "Piccadilly, Manchester",
      lat: 53.4776,
      lng: -2.2332,
      mediaIds: [],
      status: "open",
      draftKey: `e2e${Date.now()}${Math.floor(Math.random() * 1e6)}`,
      ...extra,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return res.json();
}

export async function createLink(admin: APIRequestContext, customerName: string, expiresInHours = 24): Promise<{ id: string; token: string }> {
  const res = await admin.post("/api/admin/links", { data: { customerName, customerPhone: "07700 900555", customerEmail: "", note: "", expiresInHours } });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).link;
}

/** Enters a price for a tradesman, as the admin. Returns the price's id. */
export async function addPrice(admin: APIRequestContext, jobId: string, tradesmanId: string, amountPence: number, extra: Record<string, unknown> = {}): Promise<string> {
  const res = await admin.post(`/api/admin/jobs/${jobId}/quotes`, {
    data: { tradesmanId, amountPence, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "", ...extra },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).id;
}

/** Moves a job to a stage, as the admin. */
export async function moveJob(admin: APIRequestContext, jobId: string, to: string, extra: Record<string, unknown> = {}): Promise<void> {
  const res = await admin.post(`/api/admin/jobs/${jobId}/move`, { data: { to, ...extra } });
  expect(res.status(), await res.text()).toBe(200);
}

/** A job with one price on it, awarded to a new tradesman. */
export async function awardedJob(admin: APIRequestContext, title: string, tradesmanName: string, businessName: string, amountPence = 17000, extra: Record<string, unknown> = {}) {
  const trade = await createTradesman(admin, tradesmanName, businessName);
  const job = await createJob(admin, title);
  const quoteId = await addPrice(admin, job.id, trade.id, amountPence, extra);
  await moveJob(admin, job.id, "awarded", { quoteId });
  return { trade, job, quoteId };
}

export const PASSWORD = "three green vans";

/** Opens the board and waits until its cards have settled. */
export async function openBoard(page: Page): Promise<void> {
  await page.getByTestId("view-board").click();
  await expect(page.getByTestId("board")).toHaveAttribute("data-ready", "true");
}

export const boardCard = (page: Page, jobId: string) => page.locator(`[data-testid="board-card"][data-job="${jobId}"]`);
export const boardColumn = (page: Page, stage: string) => page.locator(`[data-testid="board-column"][data-stage="${stage}"]`);

/** Drags a card to a column with the mouse, the way a person would: press, move a little, travel, let go. */
export async function dragCard(page: Page, card: Locator, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await card.scrollIntoViewIfNeeded();
  const from = await card.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("The card or the column isn't on screen");
  await page.mouse.move(from.x + from.width / 2, from.y + 30);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + 40, { steps: 3 });
  // Aim for the middle of the column, but keep clear of the screen's edges, where the board would start to scroll.
  const width = page.viewportSize()?.width ?? 1440;
  const x = Math.max(to.x + 24, Math.min(to.x + to.width / 2, width - 180, to.x + to.width - 24));
  await page.mouse.move(x, to.y + Math.min(to.height - 20, 260), { steps: 10 });
  // One frame for the column under the pointer to notice it is being hovered.
  await page.waitForTimeout(100);
  await page.mouse.up();
}

/** Picks a card up with its hand and puts it down on a stage from the dock: the way that works on any screen. */
export async function carryCard(page: Page, card: Locator, stageLabel: string): Promise<void> {
  await card.scrollIntoViewIfNeeded();
  await card.hover();
  await card.getByTestId("card-carry").click();
  await page.getByTestId("carry-to").filter({ hasText: new RegExp(`^${stageLabel}$`) }).click();
}

/* ------------------------------ the two codes ------------------------------ */

const e164 = (phone: string) => `+${phone.replace(/\D/g, "").replace(/^0/, "44")}`;

/** Every text the app has asked the stand-in texting service to send to a number, oldest first. */
export async function textsTo(phone: string): Promise<{ to: string; from: string; body: string }[]> {
  const api = await playwrightRequest.newContext();
  try {
    return ((await (await api.get(`${STUB}/outbox?to=${encodeURIComponent(e164(phone))}`)).json()) as { messages: { to: string; from: string; body: string }[] }).messages;
  } finally {
    await api.dispose();
  }
}

/** The code in the newest text to a number: what the phone would be showing. */
export async function textedCode(phone: string): Promise<string> {
  const code = /\b\d{6}\b/.exec((await textsTo(phone)).at(-1)?.body ?? "")?.[0];
  expect(code, `a code texted to ${phone}`).toMatch(/^\d{6}$/);
  return code as string;
}

export type GhlMessage = { type: "SMS" | "Email"; contactId: string; message?: string; toNumber?: string; emailTo?: string; emailFrom?: string; subject?: string; html?: string };

/** What the stand-in for GoHighLevel has been asked: the messages it sent, how often it was asked who somebody is, and anything else (there should be nothing else). */
export async function ghlAsked(): Promise<{ messages: GhlMessage[]; lookups: number; other: { asked: string; body: string }[] }> {
  const api = await playwrightRequest.newContext();
  try {
    return (await (await api.get(`${STUB}/ghl-outbox`)).json()) as { messages: GhlMessage[]; lookups: number; other: { asked: string; body: string }[] };
  } finally {
    await api.dispose();
  }
}

export type WaitingSignup = { id: string; kind: string; name: string; email: string; phone: string; emailVerified: boolean; smsVerified: boolean; emailCode: string | null; smsCode: string | null; emailDelivery: string; smsDelivery: string };

/** Somebody part-way through making an account, as the admin's Accounts list has them. */
export async function waitingSignup(admin: APIRequestContext, email: string): Promise<WaitingSignup | undefined> {
  const { signups } = (await (await admin.get("/api/admin/accounts")).json()) as { signups: WaitingSignup[] };
  return signups.find((s) => s.email === email.toLowerCase());
}

/** The emailed code. Nothing sends email in the tests, so it is the admin's to pass on and is read from the admin's list. */
export async function emailedCode(admin: APIRequestContext, email: string): Promise<string> {
  const code = (await waitingSignup(admin, email))?.emailCode;
  expect(code, `a code waiting for ${email}`).toMatch(/^\d{6}$/);
  return code as string;
}

/** Types six digits into one of the two rows of boxes. */
export async function typeCode(page: Page, channel: "email" | "sms", code: string): Promise<void> {
  await page.getByTestId(`code-${channel}-0`).click();
  await page.keyboard.type(code, { delay: 15 });
}

/** On the "two codes" step: fetches both codes the way their owner would get them, and types them in. */
export async function enterCodes(page: Page, admin: APIRequestContext, email: string, phone: string): Promise<void> {
  await expect(page.getByTestId("verify-step")).toBeVisible();
  await typeCode(page, "email", await emailedCode(admin, email));
  await expect(page.getByTestId("code-email")).toHaveAttribute("data-done", "true");
  await typeCode(page, "sms", await textedCode(phone));
}

/**
 * Makes an account without a browser: asks for one, collects the two codes and sends them back.
 * Returns the answer to the codes, which is where the account is made and the caller signed in.
 * `data.phone` has to be the mobile already on file for them: that is where the text goes, whatever is sent here.
 */
export async function signUp(admin: APIRequestContext, api: APIRequestContext, url: string, data: { email: string; phone: string } & Record<string, unknown>): Promise<APIResponse> {
  const started = await api.post(url, { data });
  expect(started.status(), await started.text()).toBe(202);
  const { signup } = (await started.json()) as { signup: { id: string } };
  return api.post("/api/account/verify", { data: { signupId: signup.id, emailCode: await emailedCode(admin, data.email), smsCode: await textedCode(data.phone) } });
}

/**
 * From a tradesman's unlocked map: opens their account panel and creates an account, codes and all.
 * `phone` is the mobile the admin has on file for them, which is where their text goes: nothing is typed for it.
 */
export async function createTradeAccount(page: Page, admin: APIRequestContext, email: string, phone = "07700 900300"): Promise<void> {
  await page.getByTestId("trade-account").click();
  const drawer = page.getByTestId("account-drawer");
  await expect(drawer).toHaveAttribute("data-access", "pin");
  await drawer.getByLabel("Email").fill(email);
  await expect(drawer.getByTestId("signup-mobile-on-file")).toHaveAttribute("data-ends", phone.replace(/\D/g, "").slice(-3));
  await drawer.getByLabel("Choose a password").fill(PASSWORD);
  await drawer.getByTestId("signup-submit").click();
  await enterCodes(page, admin, email, phone);
  await expect(drawer).toHaveAttribute("data-access", "account", { timeout: 20_000 });
}

/** What a customer's finished job form sends. */
export const CUSTOMER_JOB = {
  title: "Kitchen tap dripping",
  description: "It drips all night and keeps us awake.",
  category: "plumbing",
  timeframe: "week",
  budgetMin: null,
  budgetMax: 100,
  propertyType: "house",
  customerType: "owner",
  accessNotes: "",
  customerName: "Cora Customer",
  customerPhone: "07700 900555",
  customerEmail: "",
  preferredContact: "phone",
  addressLine: "3 Test Row",
  postcode: "M1 1AE",
  town: "Manchester",
  areaLabel: "Piccadilly, Manchester",
  lat: 53.4776,
  lng: -2.2332,
  mediaIds: [],
  // The box they tick to send it.
  agree: ["accurate"],
};

/** Uploads a photo through a customer's link, which a job sent through it has to have. */
export async function customerPhoto(api: APIRequestContext, token: string): Promise<string> {
  const res = await api.post(`/api/c/${token}/uploads?kind=image`, { data: readFileSync(path.join(SEED_MEDIA, "fuse-board.jpg")), headers: { "content-type": "application/octet-stream" } });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { media: { id: string } }).media.id;
}

/** What a private customer sends with an acceptance: how they are paying, the six boxes ticked, and that they would rather wait out their 14 days. */
export const AGREED = { payingAs: "household", agree: ["options", "terms", "scope", "contract", "pay", "direct", "wait"], scopeSeen: 1 };

/** Presses the box itself, at the left of its sentence, so a link inside the sentence is never what gets pressed. */
const pressBox = (box: Locator, tap: boolean) => (tap ? box.tap({ position: { x: 22, y: 22 } }) : box.click({ position: { x: 22, y: 22 } }));

/**
 * In the window a customer accepts (or confirms) a price in: says how they are paying, ticks each
 * box, and (as a private customer) says when the work should start: after their 14 days unless
 * `early`. `scope` is the window, or the page. `tap` for a touch screen.
 */
export async function tickTerms(scope: Page | Locator, options: { payingAs?: "household" | "business"; early?: boolean; tap?: boolean } = {}): Promise<void> {
  const press = (locator: Locator) => (options.tap ? locator.tap() : locator.click());
  await press(scope.getByTestId(`paying-${options.payingAs ?? "household"}`));
  for (const id of ["options", "terms", "scope", "contract", "pay", "direct"]) await pressBox(scope.getByTestId(`tick-${id}`), options.tap === true);
  if (options.payingAs !== "business") await press(scope.getByTestId(options.early ? "start-early" : "start-wait"));
}

/** On a job a tradesman has been awarded: presses Book it in, ticks all seven boxes and confirms. */
export async function bookIn(page: Page): Promise<void> {
  await page.getByTestId("won-card").getByTestId("confirm-job").click();
  const dialog = page.getByTestId("book-dialog");
  await expect(dialog.getByTestId("book-confirm")).toBeDisabled();
  for (const id of ["care", "scope", "cover", "extras", "right", "photos", "direct"]) await pressBox(dialog.getByTestId(`tick-${id}`), false);
  await dialog.getByTestId("book-confirm").click();
}

export type StubCheckout = { id: string; status: string; payment_status: string; amount_total: number; currency: string; success_url: string; cancel_url: string; name: string; description: string; sent: Record<string, string> };

/** What the stand-in for Stripe has been asked: every checkout set up, and every request made about one. */
export async function stripeAsked(): Promise<{ checkouts: StubCheckout[]; asked: { method: string; path: string; body: string }[] }> {
  const api = await playwrightRequest.newContext();
  try {
    return (await (await api.get(`${STUB}/stripe-outbox`)).json()) as { checkouts: StubCheckout[]; asked: { method: string; path: string; body: string }[] };
  } finally {
    await api.dispose();
  }
}

type Fixtures = {
  /** An API client signed in as admin, for setting things up quickly. */
  admin: APIRequestContext;
  /** The admin's map, signed in and loaded. */
  adminPage: Page;
};

export const test = base.extend<Fixtures>({
  context: async ({ context }, provide) => {
    await quietMap(context);
    await provide(context);
  },
  admin: async ({ baseURL }, provide) => {
    const api = await adminApi(baseURL as string);
    await provide(api);
    await api.dispose();
  },
  adminPage: async ({ context, page }, provide) => {
    const res = await context.request.post("/api/admin/login", { data: { passcode: PASSCODE } });
    expect(res.status()).toBe(200);
    await page.goto("/admin");
    await mapReady(page);
    await provide(page);
  },
});

/** Opens a customer link and waits until its form can be typed into. */
export async function openWizard(page: Page, token: string): Promise<void> {
  await page.goto(`/c/${token}`);
  await expect(page.getByTestId("wizard")).toHaveAttribute("data-ready", "true");
}

/** Opens a tradesman's link and waits for the PIN screen to be live. */
export async function openPinGate(page: Page, urlKey: string): Promise<void> {
  await page.goto(`/t/${urlKey}`);
  await expect(page.getByTestId("pin-gate")).toHaveAttribute("data-ready", "true");
}

export async function enterPin(page: Page, pin: string): Promise<void> {
  await expect(page.getByTestId("pin-gate")).toHaveAttribute("data-ready", "true");
  // Somebody with an account is asked to sign in first; the PIN is one tap away.
  if (await page.getByTestId("gate-use-pin").isVisible()) await page.getByTestId("gate-use-pin").click();
  await page.getByTestId("pin-0").click();
  await page.keyboard.type(pin, { delay: 20 });
}

export { expect };

/**
 * Ticks and unticks every box in `scope` (a block with a customer's boxes in it, already showing), one at a time,
 * forwards, backwards and jumbled, and by keyboard. After each press, nothing may have moved that a person couldn't
 * have scrolled themselves, and each hidden checkbox has to be inside its own row. Leaves every box as it found it.
 */
export async function tickEveryWay(scope: Locator, tap = false): Promise<void> {
  const ids = ["options", "terms", "scope", "contract", "pay", "direct"];
  const steady = async (when: string) => {
    const wrong = await scope.evaluate((el) => {
      const out: string[] = [];
      for (let up: Element | null = el; up; up = up.parentElement) {
        if (up.scrollTop !== 0 && !/auto|scroll/.test(getComputedStyle(up).overflowY)) out.push(`${up.tagName} ${up.className} moved ${up.scrollTop}`);
      }
      for (const row of el.querySelectorAll('[data-testid^="tick-"]')) {
        const r = row.getBoundingClientRect();
        const b = (row.querySelector("input") as HTMLInputElement).getBoundingClientRect();
        if (b.top < r.top - 2 || b.bottom > r.bottom + 2) out.push(`${(row as HTMLElement).dataset.testid}: its checkbox is outside its row`);
      }
      return out;
    });
    expect(wrong, when).toEqual([]);
  };
  for (const order of [ids, [...ids].reverse(), ["pay", "scope", "terms", "direct", "contract"]]) {
    for (const round of ["true", "false"]) {
      for (const id of order) {
        const box = scope.getByTestId(`tick-${id}`);
        await pressBox(box, tap);
        await expect(box).toHaveAttribute("data-checked", round);
        await steady(`${order.join()}: ${id} ${round}`);
      }
    }
  }
  for (const id of [...ids].reverse()) {
    const input = scope.getByTestId(`tick-${id}`).locator("input");
    for (let i = 0; i < 2; i++) {
      await input.press("Space");
      await steady(`keyboard: ${id}`);
    }
  }
}

export async function openListOnPhone(page: Page): Promise<void> {
  const sheet = page.getByTestId("mobile-sheet");
  if ((await sheet.getAttribute("data-open")) !== "true") await sheet.getByRole("button").first().click();
  await expect(sheet).toHaveAttribute("data-open", "true");
}
