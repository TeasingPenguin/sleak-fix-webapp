import { request as playwrightRequest, type APIRequestContext } from "@playwright/test";
import { addPrice, createJob, createLink, createTradesman, CUSTOMER_JOB, customerPhoto, expect, moveJob, PASSWORD, signUp, test, type Tradesman } from "./support/fixtures";

// Who can read what, checked at the API where it actually matters.

const QUOTE = { amountPence: 15000, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "", scopeIn: "The work described", scopeOut: "Decorating", askedVersion: 1 };

async function signedInTradesman(baseURL: string, trade: Tradesman): Promise<APIRequestContext> {
  const api = await playwrightRequest.newContext({ baseURL });
  expect((await api.post(`/api/t/${trade.urlKey}/unlock`, { data: { pin: trade.pin } })).status()).toBe(200);
  return api;
}

test("nothing in the admin API answers without the admin's session", async ({ request }) => {
  const reads = ["/api/admin/feed", "/api/admin/operations", "/api/staff/operations", "/api/admin/inbox?push=1", "/api/admin/inbox?reviews=1", "/api/admin/links", "/api/admin/tradesmen", "/api/admin/activity", "/api/admin/geo?postcode=M1%201AE", "/api/admin/media/anything"];
  for (const url of reads) expect((await request.get(url)).status(), url).toBe(401);

  const writes: [string, string][] = [
    ["post", "/api/admin/jobs"],
    ["post", "/api/admin/operations"],
    ["post", "/api/staff/operations"],
    ["patch", "/api/admin/jobs/anything"],
    ["delete", "/api/admin/jobs/anything"],
    ["post", "/api/admin/jobs/anything/award"],
    ["post", "/api/admin/jobs/anything/quotes"],
    ["post", "/api/admin/links"],
    ["delete", "/api/admin/links/anything"],
    ["post", "/api/admin/tradesmen"],
    ["post", "/api/admin/tradesmen/anything/pin"],
    ["delete", "/api/admin/demo"],
    ["post", "/api/admin/uploads?draft=abcdefgh12345678"],
  ];
  for (const [method, url] of writes) {
    const response = await request.fetch(url, { method, data: {} });
    expect(response.status(), `${method} ${url}`).toBe(401);
  }
});

test("a tradesman's feed never contains a customer's identity or real location", async ({ admin, baseURL }) => {
  const job = await createJob(admin, "Privacy check job");
  const trade = await createTradesman(admin, "Paula Private", "Private Plumbing");
  const api = await signedInTradesman(baseURL as string, trade);

  const body = await (await api.get(`/api/t/${trade.urlKey}/feed`)).text();
  const feed = JSON.parse(body) as { jobs: { id: string; lat: number; lng: number; approximate: boolean }[] };
  const seen = feed.jobs.find((j) => j.id === job.id)!;
  expect(seen.approximate).toBe(true);

  // The real pin is at 53.4776, -2.2332. Theirs is a few hundred metres off.
  const metres = Math.hypot((seen.lat - 53.4776) * 111_320, (seen.lng + 2.2332) * 111_320 * Math.cos((53.4776 * Math.PI) / 180));
  expect(metres).toBeGreaterThan(170);
  expect(metres).toBeLessThan(430);

  for (const secret of ["teamMember", "teamJob", "Edith", "Testcase", "07700 900444", "edith@example.com", "9 Secret Lane", "M1 1AE", "ZEBRA", "Private note"]) {
    expect(body, `leaked ${secret}`).not.toContain(secret);
  }
  // Nor anything about the demo customers, or other tradesmen and their prices.
  for (const secret of ["Priya", "07700 9001", "Demo Street", "Hartley", "Whitfield", "amountPence\":52000"]) {
    expect(body, `leaked ${secret}`).not.toContain(secret);
  }
  await api.dispose();
});

test("one tradesman can't use another's link, even while signed in to their own", async ({ admin, baseURL }) => {
  const job = await createJob(admin, "Cross-tenant job");
  const alice = await createTradesman(admin, "Alice First", "First Trade");
  const bob = await createTradesman(admin, "Bob Second", "Second Trade");
  const api = await signedInTradesman(baseURL as string, alice);

  expect((await api.get(`/api/t/${alice.urlKey}/feed`)).status()).toBe(200);
  expect((await api.get(`/api/t/${bob.urlKey}/feed`)).status()).toBe(401);
  expect((await api.put(`/api/t/${bob.urlKey}/jobs/${job.id}/quote`, { data: QUOTE })).status()).toBe(401);
  expect((await api.delete(`/api/t/${bob.urlKey}/jobs/${job.id}/quote`)).status()).toBe(401);
  expect((await api.get("/api/admin/feed")).status()).toBe(401);

  // Alice prices the job; Bob's view of it shows no sign of her.
  expect((await api.put(`/api/t/${alice.urlKey}/jobs/${job.id}/quote`, { data: QUOTE })).status()).toBe(200);
  const bobApi = await signedInTradesman(baseURL as string, bob);
  const bobFeed = await (await bobApi.get(`/api/t/${bob.urlKey}/feed`)).text();
  expect(bobFeed).not.toContain("First Trade");
  expect(bobFeed).not.toContain(alice.id);
  const bobJob = (JSON.parse(bobFeed) as { jobs: { id: string; myQuote: unknown }[] }).jobs.find((j) => j.id === job.id)!;
  expect(bobJob.myQuote).toBeNull();

  await api.dispose();
  await bobApi.dispose();
});

test("job photos are only served to people allowed to see the job", async ({ admin, baseURL, request }) => {
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; title: string; linkToken: string | null; media: { id: string }[] }[] };
  const leak = feed.jobs.find((j) => j.title === "Leak under the kitchen sink")!;
  const roof = feed.jobs.find((j) => j.title === "Roof moss removal and gutter clear")!;
  const leakPhoto = leak.media[0].id;
  const roofPhoto = roof.media[0].id;

  // Nobody signed in: nothing.
  expect((await request.get(`/api/admin/media/${leakPhoto}`)).status()).toBe(401);

  // The customer who posted the leak sees their own photos and nobody else's.
  const token = leak.linkToken as string;
  const own = await request.get(`/api/c/${token}/media/${leakPhoto}?v=thumb`);
  expect(own.status()).toBe(200);
  expect(own.headers()["content-type"]).toBe("image/jpeg");
  expect(own.headers()["cache-control"]).toContain("private");
  expect((await request.get(`/api/c/${token}/media/${roofPhoto}`)).status()).toBe(404);

  // A tradesman sees photos of open jobs, through their own link only.
  const trade = await createTradesman(admin, "Mia Media", "Media Roofing");
  expect((await request.get(`/api/t/${trade.urlKey}/media/${roofPhoto}`)).status()).toBe(401);
  const api = await signedInTradesman(baseURL as string, trade);
  expect((await api.get(`/api/t/${trade.urlKey}/media/${roofPhoto}`)).status()).toBe(200);

  // Pause the job and the photos go with it.
  expect((await admin.patch(`/api/admin/jobs/${roof.id}`, { data: { status: "paused" } })).status()).toBe(200);
  expect((await api.get(`/api/t/${trade.urlKey}/media/${roofPhoto}`)).status()).toBe(404);
  expect((await admin.patch(`/api/admin/jobs/${roof.id}`, { data: { status: "open" } })).status()).toBe(200);
  expect((await api.get(`/api/t/${trade.urlKey}/media/${roofPhoto}`)).status()).toBe(200);
  await api.dispose();
});

test("videos can be fetched in ranges, which is how browsers seek in them", async ({ admin }) => {
  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { media: { id: string; kind: string }[] }[] };
  const video = feed.jobs.flatMap((j) => j.media).find((m) => m.kind === "video")!;
  const url = `/api/admin/media/${video.id}`;

  const whole = await admin.get(url);
  expect(whole.status()).toBe(200);
  expect(whole.headers()["accept-ranges"]).toBe("bytes");
  expect(whole.headers()["content-type"]).toBe("video/mp4");
  const all = await whole.body();
  const size = all.length;
  expect(size).toBeGreaterThan(100_000);

  const first = await admin.get(url, { headers: { range: "bytes=0-99" } });
  expect(first.status()).toBe(206);
  expect(first.headers()["content-range"]).toBe(`bytes 0-99/${size}`);
  expect((await first.body()).equals(all.subarray(0, 100))).toBe(true);

  const middle = await admin.get(url, { headers: { range: "bytes=5000-5999" } });
  expect(middle.status()).toBe(206);
  expect((await middle.body()).equals(all.subarray(5000, 6000))).toBe(true);

  const tail = await admin.get(url, { headers: { range: "bytes=-50" } });
  expect(tail.status()).toBe(206);
  expect(tail.headers()["content-range"]).toBe(`bytes ${size - 50}-${size - 1}/${size}`);
  expect((await tail.body()).equals(all.subarray(size - 50))).toBe(true);

  const beyond = await admin.get(url, { headers: { range: `bytes=${size + 10}-` } });
  expect(beyond.status()).toBe(416);
});

test("uploads are checked by what the file really is, not what it claims to be", async ({ admin, request }) => {
  const link = await createLink(admin, "Una Uploader");
  const uploads = `/api/c/${link.token}/uploads`;
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]), Buffer.alloc(200)]);

  // A web page dressed up as a JPEG.
  const html = await request.post(`${uploads}?kind=image&name=evil.jpg`, { data: Buffer.from("<html><script>alert(1)</script></html>"), headers: { "content-type": "image/jpeg" } });
  expect(html.status()).toBe(415);
  // An SVG (which can carry script).
  const svg = await request.post(`${uploads}?kind=image&name=x.svg`, { data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), headers: { "content-type": "image/svg+xml" } });
  expect(svg.status()).toBe(415);
  // A real photo sent as a "video".
  const mislabelled = await request.post(`${uploads}?kind=video`, { data: jpeg, headers: { "content-type": "video/mp4" } });
  expect(mislabelled.status()).toBe(415);
  // Nothing at all.
  const empty = await request.post(`${uploads}?kind=image`, { data: Buffer.alloc(0), headers: { "content-type": "image/jpeg" } });
  expect(empty.status()).toBe(400);

  // A genuine one is stored, under a name we chose, and comes back as an image.
  const ok = await request.post(`${uploads}?kind=image&name=../../../etc/passwd`, { data: jpeg, headers: { "content-type": "application/x-msdownload" } });
  expect(ok.status()).toBe(201);
  const media = (await ok.json()).media as { id: string; url: string; mime: string };
  expect(media.mime).toBe("image/jpeg");
  expect(media.url).toBe(`/api/c/${link.token}/media/${media.id}`);
  const served = await request.get(media.url);
  expect(served.headers()["content-type"]).toBe("image/jpeg");
  expect(served.headers()["x-content-type-options"]).toBe("nosniff");

  // A preview over a megabyte is refused.
  const fatThumb = await request.put(`${uploads}/${media.id}/thumb`, { data: Buffer.concat([jpeg, Buffer.alloc(1_100_000)]), headers: { "content-type": "image/jpeg" } });
  expect(fatThumb.status()).toBe(413);

  // Another customer can't see it, attach it, or delete it.
  const other = await createLink(admin, "Otto Other");
  expect((await request.get(`/api/c/${other.token}/media/${media.id}`)).status()).toBe(404);
  expect((await request.delete(`/api/c/${other.token}/uploads/${media.id}`)).status()).toBe(200);
  expect((await request.get(media.url)).status(), "still there after someone else's delete").toBe(200);
  expect((await request.delete(`${uploads}/${media.id}`)).status()).toBe(200);
  expect((await request.get(media.url)).status()).toBe(404);
});

test("a link takes exactly one job, however fast it is submitted", async ({ admin, request }) => {
  const link = await createLink(admin, "Dot Doubletap");
  const job = {
    title: "Sent twice at once",
    description: "A description long enough to pass validation.",
    category: "handyman",
    timeframe: "flexible",
    budgetMin: null,
    budgetMax: null,
    propertyType: null,
    customerType: null,
    accessNotes: "",
    customerName: "Dot Doubletap",
    customerPhone: "07700 900555",
    customerEmail: "",
    preferredContact: null,
    addressLine: "",
    postcode: "M1 1AE",
    town: "Manchester",
    areaLabel: "Piccadilly, Manchester",
    lat: 53.4776,
    lng: -2.2332,
    mediaIds: [await customerPhoto(request, link.token)],
    agree: ["accurate"],
  };
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => request.post(`/api/c/${link.token}/submit`, { data: job })));
  const statuses = [a.status(), b.status(), c.status()].sort();
  expect(statuses).toEqual([201, 409, 409]);

  const feed = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { title: string }[] };
  expect(feed.jobs.filter((j) => j.title === "Sent twice at once")).toHaveLength(1);

  // A job well outside the UK, or with the pin on the wrong continent, is refused.
  const far = await createLink(admin, "Far Away");
  const abroad = await request.post(`/api/c/${far.token}/submit`, { data: { ...job, lat: 48.85, lng: 2.35 } });
  expect(abroad.status()).toBe(400);
  expect((await abroad.json()).fields.lat).toContain("outside the UK");
});

test("requests that aren't JSON are turned away", async ({ admin, request }) => {
  const link = await createLink(admin, "Form Poster");
  // What a hostile page could send with a plain HTML form.
  const form = await request.post(`/api/c/${link.token}/submit`, { form: { title: "x" } });
  expect(form.status()).toBe(400);
  const login = await request.post("/api/admin/login", { form: { passcode: "2468101214" } });
  expect(login.status()).toBe(400);
});

test("responses carry the headers that keep links out of search engines and referrers", async ({ request }) => {
  const page = await request.get("/admin");
  expect(page.headers()["x-robots-tag"]).toContain("noindex");
  expect(page.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(page.headers()["x-content-type-options"]).toBe("nosniff");
  expect(page.headers()["x-powered-by"]).toBeUndefined();

  const api = await request.get("/api/admin/feed");
  expect(api.headers()["cache-control"]).toBe("no-store");
});

/* ------------------------------ accounts and money ------------------------------ */

test("nothing about money or accounts answers without the right session", async ({ request }) => {
  const adminOnly = ["/api/admin/invoices", "/api/admin/accounts", "/api/admin/tradesmen/anything/payment"];
  for (const url of adminOnly) expect((await request.get(url)).status(), url).toBe(401);
  const adminWrites: [string, string][] = [
    ["post", "/api/admin/jobs/anything/move"],
    ["post", "/api/admin/jobs/anything/invoice"],
    ["patch", "/api/admin/invoices/anything"],
    ["delete", "/api/admin/invoices/anything"],
    ["post", "/api/admin/tradesmen/anything/payment"],
    ["patch", "/api/admin/accounts/anything"],
    ["delete", "/api/admin/accounts/anything"],
    ["post", "/api/admin/accounts/anything/reset"],
  ];
  for (const [method, url] of adminWrites) {
    const res = await request.fetch(url, { method, data: {} });
    expect(res.status(), `${method} ${url}`).toBe(401);
  }

  // A customer's account pages, and "who am I", need a signed-in account.
  for (const url of ["/api/account", "/api/my/feed", "/api/my/uploads", "/api/my/geo?postcode=M1%201AE", "/api/my/media/anything"]) {
    expect((await request.get(url)).status(), url).toBe(401);
  }
  expect((await request.post("/api/my/jobs", { data: CUSTOMER_JOB })).status()).toBe(401);
  expect((await request.put("/api/my/profile", { data: { name: "Somebody", phone: "07700 900123" } })).status()).toBe(401);
  expect((await request.post("/api/account/password", { data: { current: "x", next: PASSWORD } })).status()).toBe(401);
});

test("a tradesman's account opens their own money and nobody else's", async ({ admin, baseURL }) => {
  const mine = await createTradesman(admin, "Mia Mine", "Mine Electrical", { phone: "07700 900389" });
  const theirs = await createTradesman(admin, "Theo Theirs", "Theirs Electrical");
  // Theo finishes a job, so there is an invoice and bank details that aren't Mia's.
  const job = await createJob(admin, "Privacy: someone else's invoice", { customerName: "Edith Testcase" });
  const quoteId = await addPrice(admin, job.id, theirs.id, 23400);
  await moveJob(admin, job.id, "awarded", { quoteId });
  await moveJob(admin, job.id, "completed");
  expect((await admin.patch(`/api/admin/jobs/${job.id}`, { data: { customerPricePence: 99900 } })).status()).toBe(200);
  expect((await admin.put(`/api/t/${theirs.urlKey}/account/bank`, { data: { accountName: "Theirs Electrical", sortCode: "11-22-33", accountNumber: "44556677" } })).status()).toBe(200);
  const invoices = (await (await admin.get("/api/admin/invoices")).json()) as { invoices: { id: string; jobId: string }[] };
  const theirInvoice = invoices.invoices.find((i) => i.jobId === job.id)!;

  const api = await signedInTradesman(baseURL as string, mine);
  expect((await signUp(admin, api, `/api/t/${mine.urlKey}/account`, { email: "mia@mine.example", password: PASSWORD, name: "Mia Mine", businessName: "Mine Electrical", phone: "07700 900389" })).status()).toBe(201);

  // Her own account answers, and has nothing of Theo's in it.
  const own = await api.get(`/api/t/${mine.urlKey}/account`);
  expect(own.status()).toBe(200);
  const ownText = await own.text();
  expect(ownText).not.toContain("44556677");
  expect(ownText).not.toContain(theirInvoice.id);
  expect(await own.json()).toMatchObject({ invoices: [], bank: null, duePence: 0 });

  // His doesn't answer at all, for reading or for writing.
  expect((await api.get(`/api/t/${theirs.urlKey}/account`)).status()).toBe(401);
  expect((await api.put(`/api/t/${theirs.urlKey}/account/bank`, { data: { accountName: "Mia Mine", sortCode: "00-00-00", accountNumber: "12345678" } })).status()).toBe(401);
  // His invoice can't be reached through her own link either.
  const patch = await api.patch(`/api/t/${mine.urlKey}/invoices/${theirInvoice.id}`, { data: { supplierRef: "MINE-NOW" } });
  expect(patch.status()).toBe(404);

  // The job is closed to her, and nothing she can load mentions what the customer is charged or anybody's invoice.
  const text = await (await api.get(`/api/t/${mine.urlKey}/feed`)).text();
  expect(text).not.toContain("99900");
  expect(text).not.toContain("customerPrice");
  expect(text).not.toContain("invoice");
  expect(text).not.toContain("44556677");

  // Her session is a tradesman's: it opens nothing of the admin's or of a customer's.
  expect((await api.get("/api/admin/invoices")).status()).toBe(401);
  expect((await api.get(`/api/admin/tradesmen/${theirs.id}/payment`)).status()).toBe(401);
  expect((await api.get("/api/my/feed")).status()).toBe(401);
  expect((await api.post(`/api/admin/jobs/${job.id}/move`, { data: { to: "paid", payment: { ref: "x" } } })).status()).toBe(401);
  await api.dispose();
});

test("a customer's account lists their own jobs and can't see anybody else's, or any price", async ({ admin, baseURL, request }) => {
  const mineLink = await createLink(admin, "Cleo Mine");
  const theirLink = await createLink(admin, "Otto Other");
  expect((await request.post(`/api/c/${mineLink.token}/submit`, { data: { ...CUSTOMER_JOB, mediaIds: [await customerPhoto(request, mineLink.token)], title: "Privacy: Cleo's own job", customerName: "Cleo Mine", customerPhone: "07700 900557" } })).status()).toBe(201);
  const other = await request.post(`/api/c/${theirLink.token}/submit`, { data: { ...CUSTOMER_JOB, mediaIds: [await customerPhoto(request, theirLink.token)], title: "Privacy: Otto's secret job", customerName: "Otto Other", addressLine: "77 Hidden Way" } });
  expect(other.status()).toBe(201);
  const otherJob = (await other.json()) as { id: string };

  // A tradesman prices and wins Cleo's job, and the admin sets what she's charged.
  const trade = await createTradesman(admin, "Paul Pricer", "Pricer Plumbing", { phone: "07700 900388" });
  const feedBefore = (await (await admin.get("/api/admin/feed")).json()) as { jobs: { id: string; title: string }[] };
  const mineJob = feedBefore.jobs.find((j) => j.title === "Privacy: Cleo's own job")!;
  const quoteId = await addPrice(admin, mineJob.id, trade.id, 45600);
  await moveJob(admin, mineJob.id, "in_progress", { quoteId });
  await admin.patch(`/api/admin/jobs/${mineJob.id}`, { data: { customerPricePence: 88800 } });

  const api = await playwrightRequest.newContext({ baseURL });
  const made = await signUp(admin, api, `/api/c/${mineLink.token}/account`, { email: "cleo@example.com", password: PASSWORD, name: "Cleo Mine", phone: "07700 900557" });
  expect(made.status(), await made.text()).toBe(201);
  expect(await made.json()).toMatchObject({ me: { kind: "customer", email: "cleo@example.com", home: "/account" } });

  const mine = await api.get("/api/my/feed");
  expect(mine.status()).toBe(200);
  const body = (await mine.json()) as { jobs: { id: string; status: string; awardedTo: string | null; quoteCount: number }[] };
  expect(body.jobs.map((j) => j.id)).toEqual([mineJob.id]);
  expect(body.jobs[0]).toMatchObject({ status: "in_progress", awardedTo: "Pricer Plumbing", quoteCount: 1 });
  const text = JSON.stringify(body);
  for (const secret of ["teamMember", "teamJob", "45600", "88800", "07700 900388", "Otto", "77 Hidden Way", otherJob.id, "adminNotes", "invoice"]) expect(text, secret).not.toContain(secret);

  // Otto's link is his, not hers: being signed in doesn't make another customer's link any more open.
  const stranger = (await (await api.get(`/api/c/${theirLink.token}`)).json()) as { account: string };
  expect(stranger.account).toBe("none");
  // And her account can't be used on the admin's or a tradesman's side.
  expect((await api.get("/api/admin/feed")).status()).toBe(401);
  expect((await api.get(`/api/t/${trade.urlKey}/feed`)).status()).toBe(401);
  expect((await api.get(`/api/t/${trade.urlKey}/account`)).status()).toBe(401);

  // An email can only have one account, and saying so doesn't need the password to be right.
  const again = await request.post(`/api/c/${theirLink.token}/account`, { data: { email: "CLEO@example.com", password: PASSWORD, name: "Otto Other", phone: "07700 900558" } });
  expect(again.status()).toBe(409);
  expect((await again.json()).error).toBe("email_taken");
  await api.dispose();
});
