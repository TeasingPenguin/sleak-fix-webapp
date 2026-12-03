import { readFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { request, type APIRequestContext, type APIResponse } from "@playwright/test";
import { PORTFOLIO_BOX } from "../../src/lib/terms";
import { PASSCODE, PASSWORD, SEED_MEDIA, signUp } from "../../tests/e2e/support/fixtures";
import { portrait, specimenCertificate, specimenLicence, specimenSelfie, type Look } from "./art";

/**
 * The story the screenshots are taken from. Everybody in it is invented: the names, the
 * numbers (Ofcom's reserved 07700 900xxx range), the addresses, the prices.
 *
 * It starts from the six example jobs and five tradesmen the app seeds itself with, adds a
 * few more of each, and then takes one job through every stage the way real people would:
 * a customer accepts a price and ticks their boxes through their own link, a tradesman books
 * it in with their PIN, adds before and after photos and finishes, the customer is asked to
 * pay, and the two review each other. Each of those is done through the same door a person
 * would use, signed in as that person, so nothing here can put the app into a state it
 * couldn't really be in.
 */

export type Person = { id: string; urlKey: string; pin: string; name: string; businessName: string; phone: string };
/** What there is once the people and the jobs exist, while every job is still open. */
export type Opening = {
  /** Open, with three prices for the customer to compare. */
  leak: { id: string; token: string };
  /** Open and brand new: nobody has priced it. */
  doors: { id: string };
  /** Open, unpriced, and in the plumber's own trades. */
  radiators: { id: string; title: string };
  /** A link nobody has used yet, for the form a customer fills in. */
  freshLink: string;
  /** A tradesman with a full, checked profile. */
  proven: Person;
  /** A plumber near the open jobs. */
  plumber: Person;
  /** A tradesman with an account, whose photo, page and ID are waiting for the admin. */
  waiting: Person & { email: string };
  /** A tradesman part-way through making an account. */
  signingUp: Person;
};

/** And once one job has been taken through each stage. */
export type Story = Opening & {
  /** Accepted by the customer, waiting for the tradesman to book it in. */
  fuseBoard: { id: string; token: string; trade: Person };
  /** Booked in, with a day and a time both sides agreed. */
  roof: { id: string; token: string; trade: Person };
  /** Finished, photos in, and the customer asked to pay. */
  patio: { id: string; token: string; trade: Person };
  /** Paid, both ways, and reviewed, both ways. */
  fence: { id: string; token: string; trade: Person };
};

type Quote = { id: string; revision: number; amountPence: number; customerPricePence: number | null; tradesman?: { id: string } };
type Job = { id: string; ref: string; title: string; linkToken: string | null; quotes: Quote[]; reviews: { id: string }[]; invoice: { id: string } | null };

const BOXES = { customer: ["options", "terms", "scope", "contract", "pay", "direct"], tradesman: ["care", "scope", "cover", "extras", "right", "photos", "direct"] };

async function ok(response: Promise<APIResponse>, ...allowed: number[]): Promise<APIResponse> {
  const res = await response;
  if (!(allowed.length ? allowed : [200, 201]).includes(res.status())) throw new Error(`${res.url()} answered ${res.status()}: ${(await res.text()).slice(0, 400)}`);
  return res;
}

const seedPhoto = (name: string) => readFileSync(path.join(SEED_MEDIA, name));
const picture = (data: Buffer) => ({ data, headers: { "content-type": "image/jpeg" } });

/** `YYYY-MM-DD`, a number of days from today, moved on to a weekday. */
function dayFromNow(days: number): string {
  const day = new Date(Date.now() + days * 86_400_000);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

/**
 * The seeded examples are marked as demo data, and the app won't take a card payment for a
 * demo job or text anybody about one. In this throwaway copy they are the story, so the mark
 * comes off. This is one of two things done to the database directly; the other is below.
 */
function makeExamplesReal(dataDir: string): void {
  const db = new Database(path.join(dataDir, "sleakfix.db"), { timeout: 5000 });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
  for (const { name } of tables) {
    const columns = db.prepare(`SELECT name FROM pragma_table_info('${name}')`).all() as { name: string }[];
    if (columns.some((c) => c.name === "is_demo")) db.prepare(`UPDATE ${name} SET is_demo = 0`).run();
  }
  db.close();
}

/** Says a job was added some hours ago, so the lists don't read "just now" from top to bottom. The other thing done to the database directly. */
function addedHoursAgo(dataDir: string, jobId: string, hours: number): void {
  const db = new Database(path.join(dataDir, "sleakfix.db"), { timeout: 5000 });
  db.prepare("UPDATE jobs SET created_at = ? WHERE id = ?").run(Date.now() - hours * 3_600_000, jobId);
  db.close();
}

/**
 * Tells the story in two halves. `whileAllOpen` is called in between, when the people and the
 * jobs exist and nothing has been accepted yet, which is when the map has the most on it.
 */
export async function tellStory(baseURL: string, dataDir: string, whileAllOpen: (opening: Opening) => Promise<void>): Promise<Story> {
  const admin = await request.newContext({ baseURL });
  await ok(admin.post("/api/admin/login", { data: { passcode: PASSCODE } }));
  await ok(admin.get("/api/admin/feed"));
  makeExamplesReal(dataDir);
  // Seven days to pay, so a bill shows a date to pay by, and a margin that keeps every figure in whole pounds.
  await ok(admin.put("/api/admin/settings", { data: { paymentDays: 7, marginPercent: 20 } }));

  const visitor = () => request.newContext({ baseURL });
  const feed = async () => ((await (await ok(admin.get("/api/admin/feed"))).json()) as { jobs: Job[] }).jobs;
  const jobCalled = async (title: string) => {
    const job = (await feed()).find((j) => j.title.startsWith(title));
    if (!job) throw new Error(`No job called ${title}`);
    return job;
  };

  /* ------------------------------- the tradesmen ------------------------------- */

  const addTradesman = async (name: string, businessName: string, phone: string, trades: string[], basePostcode: string): Promise<Person> => {
    const res = await ok(admin.post("/api/admin/tradesmen", { data: { name, businessName, phone, email: "", trades, basePostcode, notes: "", slug: "" } }));
    return ((await res.json()) as { tradesman: Person }).tradesman;
  };
  const seeded = ((await (await ok(admin.get("/api/admin/tradesmen"))).json()) as { tradesmen: Person[] }).tradesmen;
  const called = (business: string) => seeded.find((t) => t.businessName.startsWith(business)) as Person;
  const dan = called("Hartley");
  const aisha = called("Rahman");
  const tom = called("Whitfield");
  const marek = called("MK");
  const chris = called("Dobson");
  const polly = await addTradesman("Polly Proof", "Proof Plumbing & Heating", "07700 900310", ["plumbing", "heating"], "M1 1AE");
  const ellie = await addTradesman("Ellie Marsh", "Marsh & Sons Roofing", "07700 900321", ["roofing"], "FY4 1EZ");
  const sam = await addTradesman("Sam Okafor", "Okafor Joinery", "07700 900332", ["joinery", "handyman"], "LA1 1AA");
  const jamie = await addTradesman("Jamie Reid", "Reid Electrical", "07700 900343", ["electrical"], "PR2 3SH");

  // What the admin adds to a profile is taken as checked, so these are what customers see.
  const photoFor = async (t: Person, look: Look) => ok(admin.put(`/api/t/${t.urlKey}/profile/photo`, picture(await portrait(look))));
  const page = async (t: Person, kind: "facebook" | "yell", address: string, rating: number, reviewCount: number) => {
    await ok(admin.put(`/api/t/${t.urlKey}/profile/links/${kind}`, { data: { pick: address } }));
    await ok(admin.post(`/api/admin/tradesmen/${t.id}/profile`, { data: { action: "figures", kind, rating, reviewCount } }));
  };
  const idTick = (t: Person) => ok(admin.post(`/api/admin/tradesmen/${t.id}/profile`, { data: { action: "id", verified: true } }));
  const insure = async (t: Person, insurer: string, coverPounds: number, expiresOn: string) => {
    await ok(admin.put(`/api/t/${t.urlKey}/profile/insurance`, { data: { insurer, coverPounds, expiresOn } }));
    await ok(admin.post(`/api/t/${t.urlKey}/profile/insurance`, picture(await specimenCertificate(t.businessName, insurer))));
  };
  const portfolio = async (t: Person, files: string[]) => {
    for (const file of files) await ok(admin.put(`/api/t/${t.urlKey}/profile/portfolio?agreed=${PORTFOLIO_BOX.id}`, picture(seedPhoto(file))));
  };

  await photoFor(polly, { skin: "#e8b796", hair: "#7a4a2b", style: "bun", shirt: "#0f766e", wall: "#dbe7e4" });
  await ok(admin.put(`/api/t/${polly.urlKey}/profile/links/google`, { data: { pick: "ChIJe2eStubListingAAA001" } }));
  await ok(admin.put(`/api/t/${polly.urlKey}/profile/links/company`, { data: { pick: "09876543" } }));
  await page(polly, "facebook", "https://www.facebook.com/proofplumbingheating", 4.9, 64);
  await idTick(polly);
  await insure(polly, "Northern Mutual", 2_000_000, "2027-09-30");
  await portfolio(polly, ["leak-tap.jpg"]);

  await photoFor(dan, { skin: "#f0c8a8", hair: "#3b2a20", style: "short", shirt: "#1d4ed8", wall: "#dfe6f3", beard: true });
  await page(dan, "facebook", "https://www.facebook.com/hartleyplumbingheating", 4.6, 38);
  await page(dan, "yell", "https://www.yell.com/biz/hartley-plumbing-and-heating-manchester-1001/", 4.7, 12);
  await idTick(dan);

  await photoFor(aisha, { skin: "#c68e63", hair: "#1f1a17", style: "long", shirt: "#b45309", wall: "#f1e6d8" });
  await page(aisha, "facebook", "https://www.facebook.com/rahmanelectrical", 4.8, 51);
  await idTick(aisha);
  await insure(aisha, "Pennine Insurance", 5_000_000, "2027-06-30");

  await photoFor(tom, { skin: "#eac0a0", hair: "#b9b2a8", style: "short", shirt: "#475569", wall: "#e3e6ea" });
  await page(tom, "yell", "https://www.yell.com/biz/whitfield-roofing-leeds-1002/", 4.5, 18);
  await insure(tom, "Northern Mutual", 2_000_000, "2027-03-31");

  await photoFor(marek, { skin: "#f2cdb1", hair: "#c9a36b", style: "short", shirt: "#7c3aed", wall: "#e8e2f3" });
  await page(marek, "facebook", "https://www.facebook.com/mkdecorating", 5, 9);
  await idTick(marek);

  await photoFor(chris, { skin: "#e3b08c", hair: "#5a3a26", style: "bald", shirt: "#15803d", wall: "#dfeadf", beard: true });
  await page(chris, "facebook", "https://www.facebook.com/dobsonfencing", 4.7, 29);
  await idTick(chris);
  await insure(chris, "Pennine Insurance", 1_000_000, "2027-11-30");
  await portfolio(chris, ["fence-panels.jpg", "patio-slabs.jpg", "fence-front.jpg"]);

  await photoFor(jamie, { skin: "#8d5a3b", hair: "#191513", style: "short", shirt: "#be123c", wall: "#f1dfe3" });

  // Sam has made an account and filled his own profile in, so all of it waits for the admin: a photo,
  // a Facebook page with the figures he typed, and the two pictures of his ID.
  const samEmail = "sam@okaforjoinery.example";
  const samApi = await visitor();
  await ok(samApi.post(`/api/t/${sam.urlKey}/unlock`, { data: { pin: sam.pin } }));
  await ok(signUp(admin, samApi, `/api/t/${sam.urlKey}/account`, { email: samEmail, password: PASSWORD, name: sam.name, businessName: sam.businessName, phone: sam.phone }));
  await ok(samApi.put(`/api/t/${sam.urlKey}/profile/photo`, picture(await portrait({ skin: "#7a4b30", hair: "#14110f", style: "short", shirt: "#0369a1", wall: "#dce8f0", beard: true }))));
  await ok(samApi.put(`/api/t/${sam.urlKey}/profile/links/facebook`, { data: { pick: "https://www.facebook.com/okaforjoinery" } }));
  const samProfile = (await (await ok(samApi.get(`/api/t/${sam.urlKey}/profile`))).json()) as { links: { kind: string; updatedAt: number }[] };
  const seen = samProfile.links.find((l) => l.kind === "facebook")?.updatedAt ?? 0;
  await ok(samApi.patch(`/api/t/${sam.urlKey}/profile/links/facebook`, { data: { rating: 4.9, reviewCount: 22, seen } }));
  await ok(samApi.put(`/api/t/${sam.urlKey}/profile/id/document`, picture(await specimenLicence(sam.name))));
  await ok(samApi.put(`/api/t/${sam.urlKey}/profile/id/face`, picture(await specimenSelfie())));
  await ok(samApi.put(`/api/t/${sam.urlKey}/profile/portfolio?agreed=${PORTFOLIO_BOX.id}`, picture(seedPhoto("repaint-room.jpg"))));

  // Ellie has started making an account and hasn't typed her codes in yet.
  const ellieApi = await visitor();
  await ok(ellieApi.post(`/api/t/${ellie.urlKey}/unlock`, { data: { pin: ellie.pin } }));
  await ok(ellieApi.post(`/api/t/${ellie.urlKey}/account`, { data: { email: "ellie@marshroofing.example", password: PASSWORD, name: ellie.name, businessName: ellie.businessName, phone: ellie.phone } }), 202);

  /* ---------------------------------- the jobs ---------------------------------- */

  const addJob = async (title: string, description: string, category: string, where: { town: string; areaLabel: string; postcode: string; lat: number; lng: number; addressLine: string }, who: { name: string; phone: string }, extra: Record<string, unknown> = {}) => {
    const res = await ok(
      admin.post("/api/admin/jobs", {
        data: {
          title,
          description,
          category,
          timeframe: "week",
          budgetMin: null,
          budgetMax: null,
          propertyType: "house",
          customerType: "owner",
          accessNotes: "",
          adminNotes: "",
          customerName: who.name,
          customerPhone: who.phone,
          customerEmail: "",
          preferredContact: "phone",
          mediaIds: [],
          status: "open",
          draftKey: `story${Date.now()}${Math.floor(Math.random() * 1e6)}`,
          ...where,
          ...Object.fromEntries(Object.entries(extra).filter(([key]) => key !== "hoursAgo")),
        },
      }),
    );
    const job = (await res.json()) as { id: string; ref: string };
    if (typeof extra.hoursAgo === "number") addedHoursAgo(dataDir, job.id, extra.hoursAgo);
    return job;
  };
  const price = async (jobId: string, t: Person, pounds: number, scopeIn: string, scopeOut: string, extra: Record<string, unknown> = {}) =>
    ok(admin.post(`/api/admin/jobs/${jobId}/quotes`, { data: { tradesmanId: t.id, amountPence: pounds * 100, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "", scopeIn, scopeOut, ...extra } }));

  const tap = await addJob(
    "New outside tap at the back of the house",
    "We'd like a tap on the back wall for the hose. The kitchen sink is on the other side of that wall.",
    "plumbing",
    { town: "Preston", areaLabel: "Fulwood, Preston", postcode: "PR2 3SH", lat: 53.7792, lng: -2.7285, addressLine: "14 Demo Close" },
    { name: "Hannah Whitaker", phone: "07700 900401" },
    { budgetMax: 150, hoursAgo: 4 * 24 + 2 },
  );
  await price(tap.id, dan, 85, "Supply and fit an outside tap with an isolating valve and a non-return valve.", "Any work to the kitchen units.", { durationText: "About two hours" });
  await price(tap.id, polly, 95, "Outside tap, isolator and frost cover, fitted and tested.", "Decorating around the pipe inside.", { durationText: "Half a day" });

  const fan = await addJob(
    "Bathroom extractor fan replacement",
    "The fan has stopped working and the bathroom is getting damp. It's on the ceiling and vents through the loft.",
    "electrical",
    { town: "Lancaster", areaLabel: "Castle, Lancaster", postcode: "LA1 1AA", lat: 54.0476, lng: -2.8015, addressLine: "6 Demo Terrace" },
    { name: "Rachel Okoye", phone: "07700 900402" },
    { budgetMin: 100, budgetMax: 250, customerType: "landlord", hoursAgo: 6 * 24 },
  );
  await price(fan.id, aisha, 140, "Replace the fan like for like, with a timer, and test the circuit.", "New ducting in the loft, if the old one has perished.", { durationText: "Two hours" });
  await price(fan.id, jamie, 165, "New quiet fan with a humidity sensor, fitted and certified.", "Making good the ceiling if the new fan is smaller.");

  const doors = await addJob(
    "Hang three internal doors",
    "Three new oak doors to hang upstairs. We have the doors and the handles, they just need trimming and fitting.",
    "joinery",
    { town: "Blackpool", areaLabel: "Waterloo, Blackpool", postcode: "FY4 1EZ", lat: 53.794, lng: -3.0555, addressLine: "31 Demo Avenue" },
    { name: "Tom Baxter", phone: "07700 900403" },
    { timeframe: "month", budgetMin: 250, budgetMax: 500, hoursAgo: 30 },
  );

  const radiators = await addJob(
    "Radiators upstairs not heating up",
    "Two radiators upstairs stay cold even after bleeding. The ones downstairs are fine, and the boiler was serviced in the summer.",
    "heating",
    { town: "Manchester", areaLabel: "Didsbury, Manchester", postcode: "M20 2ET", lat: 53.4306, lng: -2.2497, addressLine: "27 Demo Grove" },
    { name: "Leah Simmons", phone: "07700 900407" },
    { budgetMin: 100, budgetMax: 250, hoursAgo: 5 },
  );

  await addJob(
    "Boiler service and radiators bled",
    "Annual service for a combi boiler, and two radiators upstairs aren't getting warm.",
    "heating",
    { town: "Leeds", areaLabel: "Little London, Leeds", postcode: "LS1 4AP", lat: 53.7965, lng: -1.5479, addressLine: "9 Demo Mews" },
    { name: "Imran Hussain", phone: "07700 900404" },
    { status: "paused", adminNotes: "Rang on Monday. Waiting for a photo of the boiler before it goes on the map.", hoursAgo: 8 * 24 },
  );
  await addJob(
    "Regrout the shower and reseal the bath",
    "The grout in the shower has gone black and the seal round the bath is coming away.",
    "tiling",
    { town: "Manchester", areaLabel: "Piccadilly, Manchester", postcode: "M1 1AE", lat: 53.4776, lng: -2.2332, addressLine: "Flat 12, 4 Demo Wharf" },
    { name: "Sophie Clarke", phone: "07700 900405" },
    { status: "paused", propertyType: "flat", customerType: "tenant", hoursAgo: 9 * 24 },
  );

  // The leak gets a third price, and its customer is shown all three to choose from.
  const leakJob = await jobCalled("Leak under the kitchen sink");
  await price(leakJob.id, polly, 110, "Find the leak, replace the trap and the waste, reseal and test.", "Repairs to the cupboard base.", { durationText: "About an hour" });
  await ok(admin.patch(`/api/admin/jobs/${leakJob.id}`, { data: { showPrices: true } }));
  const leakLink = leakJob.linkToken ?? ((await (await ok(admin.post(`/api/admin/jobs/${leakJob.id}/tracking-link`, { data: {} }))).json()) as { token: string }).token;

  // One of the team's tools has a key of its own for adding jobs.
  await ok(admin.post("/api/admin/api-keys", { data: { name: "GoHighLevel automation" } }));

  // A link nobody has used, for the form.
  const fresh = (await (await ok(admin.post("/api/admin/links", { data: { customerName: "Amelia Foster", customerPhone: "07700 900406", customerEmail: "", note: "Rang about a dripping tap", expiresInHours: 72 } }))).json()) as { link: { token: string } };

  const opening: Opening = { leak: { id: leakJob.id, token: leakLink }, doors: { id: doors.id }, radiators: { id: radiators.id, title: "Radiators upstairs not heating up" }, freshLink: fresh.link.token, proven: polly, plumber: dan, waiting: { ...sam, email: samEmail }, signingUp: ellie };
  await whileAllOpen(opening);

  /* ---------------------- one job at each stage of its life ---------------------- */

  const customerOf = async (job: Job) => {
    const token = job.linkToken ?? ((await (await ok(admin.post(`/api/admin/jobs/${job.id}/tracking-link`, { data: {} }))).json()) as { token: string }).token;
    return { token, api: await visitor() };
  };
  const tradeIn = async (t: Person) => {
    const api = await visitor();
    await ok(api.post(`/api/t/${t.urlKey}/unlock`, { data: { pin: t.pin } }));
    return api;
  };
  const cheapest = (job: Job) => [...job.quotes].sort((a, b) => a.amountPence - b.amountPence)[0];
  const tradesmanOf = (quote: Quote) => [dan, aisha, tom, marek, chris, polly, ellie, sam, jamie].find((t) => t.id === quote.tradesman?.id) as Person;
  /** The customer is shown the prices, and accepts the cheapest through their own link, boxes and all. */
  const accept = async (title: string, payingAs: "household" | "business", start: "early" | "wait" = "early") => {
    let job = await jobCalled(title);
    await ok(admin.patch(`/api/admin/jobs/${job.id}`, { data: { showPrices: true } }));
    job = await jobCalled(title);
    const quote = cheapest(job);
    const customer = await customerOf(job);
    await ok(customer.api.post(`/api/c/${customer.token}/accept`, { data: { optionId: quote.id, pricePence: quote.customerPricePence, payingAs, agree: [...BOXES.customer, start], scopeSeen: quote.revision } }));
    return { id: job.id, token: customer.token, customer: customer.api, trade: tradesmanOf(quote), pricePence: quote.customerPricePence as number };
  };
  const bookIn = async (jobId: string, t: Person) => {
    const api = await tradeIn(t);
    await ok(api.post(`/api/t/${t.urlKey}/jobs/${jobId}/progress`, { data: { action: "confirm", agree: BOXES.tradesman } }));
    return api;
  };
  const workPhoto = (api: APIRequestContext, t: Person, jobId: string, phase: "before" | "after", file: string) => ok(api.post(`/api/t/${t.urlKey}/jobs/${jobId}/photos?phase=${phase}`, picture(seedPhoto(file))));
  const finish = async (api: APIRequestContext, t: Person, jobId: string) => {
    await ok(api.post(`/api/t/${t.urlKey}/jobs/${jobId}/progress`, { data: { action: "finish" } }));
    await ok(api.post(`/api/t/${t.urlKey}/jobs/${jobId}/progress`, { data: { action: "submit_work" } }));
  };

  // Awarded: a landlord has accepted, and it waits for the electrician to book it in.
  const fuse = await accept("Replace old fuse board", "business");

  // In progress: booked in, a day agreed, and the before photos in.
  const roof = await accept("Roof moss removal", "household", "early");
  const roofTrade = await bookIn(roof.id, roof.trade);
  const visit = { startOn: dayFromNow(3), startTime: "08:30" };
  await ok(roof.customer.post(`/api/c/${roof.token}/start`, { data: { action: "suggest", ...visit } }));
  await ok(roofTrade.post(`/api/t/${roof.trade.urlKey}/jobs/${roof.id}/start`, { data: { action: "agree", ...visit } }));
  await workPhoto(roofTrade, roof.trade, roof.id, "before", "roof-moss.jpg");

  // Completed: the work is done, the photos are in, and the customer has been asked to pay.
  const patio = await accept("Patio and driveway jet wash", "household", "early");
  const patioTrade = await bookIn(patio.id, patio.trade);
  await workPhoto(patioTrade, patio.trade, patio.id, "before", "patio-before.jpg");
  await workPhoto(patioTrade, patio.trade, patio.id, "after", "patio-slabs.jpg");
  await finish(patioTrade, patio.trade, patio.id);

  // Paid: the customer has paid the business, the business has paid the tradesman, and each has reviewed the other.
  const fence = await accept("Repair and repaint front garden fence", "household", "early");
  const fenceTrade = await bookIn(fence.id, fence.trade);
  await workPhoto(fenceTrade, fence.trade, fence.id, "before", "fence-front.jpg");
  await workPhoto(fenceTrade, fence.trade, fence.id, "after", "fence-panels.jpg");
  await finish(fenceTrade, fence.trade, fence.id);
  await ok(admin.post(`/api/admin/jobs/${fence.id}/bill`, { data: { action: "record", amountPence: fence.pricePence, ref: "Bank transfer" } }));
  await ok(fence.customer.post(`/api/c/${fence.token}/review`, { data: { scores: { quality: 5, punctuality: 5, communication: 5, friendliness: 5, tidiness: 4 }, comment: "Turned up when they said they would, and the fence looks brand new. Left the garden tidier than they found it." } }));
  await ok(fenceTrade.post(`/api/t/${fence.trade.urlKey}/jobs/${fence.id}/review`, { data: { scores: { communication: 5, friendliness: 5, ready: 5, described: 4 }, comment: "Everything was cleared and ready, and the job was just as described." } }));
  const fenceJob = await jobCalled("Repair and repaint front garden fence");
  for (const review of fenceJob.reviews) await ok(admin.post(`/api/admin/reviews/${review.id}`, { data: { show: true } }));
  if (fenceJob.invoice) await ok(admin.patch(`/api/admin/invoices/${fenceJob.invoice.id}`, { data: { action: "pay", payment: { ref: "Faster payment" } } }));

  await admin.dispose();
  return {
    ...opening,
    fuseBoard: { id: fuse.id, token: fuse.token, trade: fuse.trade },
    roof: { id: roof.id, token: roof.token, trade: roof.trade },
    patio: { id: patio.id, token: patio.token, trade: patio.trade },
    fence: { id: fence.id, token: fence.token, trade: fence.trade },
  };
}
