import { describe, expect, it, vi } from "vitest";
import { createTradesman } from "@/server/tradesmen";
import { setJobStatus } from "@/server/jobs";
import type { NearbyTrade } from "@/server/lookups";
import { textTrade } from "@/server/notify";
import { closeOutreach, directAlert, shareLink, findTrades, getOutreach, handToClaude, outreachBrief, outreachFor, publicJobRow, requestOutreach, sendToTrades, TRADES_EACH } from "@/server/outreach";
import { publicJob } from "@/server/views";
import { addJob, addQuote, DAY, HOUR, JOB, makeDb, NOW, SECRET } from "./helpers";

const ENV = { T3_TRADES_WEBHOOK_URL: "https://t3.example/hook", PUBLIC_URL: "https://fix.example", OUTREACH_AGENT_KEY: "k".repeat(32), GOOGLE_PLACES_API_KEY: "g", GHL_API_TOKEN: "t", GHL_LOCATION_ID: "l", GHL_ADD_CONTACTS: "1", TRADES_FROM_NUMBER: "+447700900111" };

const listing = (n: number, over: Partial<NearbyTrade> = {}): NearbyTrade => ({ placeId: `place-number-${n}`, name: `Trade ${n}`, address: "", kind: "Plumber", phone: `07700 9005${String(n).padStart(2, "0")}`, rating: 5, reviewCount: 3, lat: JOB.lat, lng: JOB.lng, ...over });
const search = (...found: NearbyTrade[]) => async () => found;
const sent = () => vi.fn<(trade: { name: string; phone: string; label: string }, text: string) => Promise<{ status: "sent"; messageId: string }>>(async () => ({ status: "sent", messageId: "message001" }));

describe("asking for local trades to be texted", () => {
  it("fixes the words at the press, with nothing typed and nothing about the customer in them", () => {
    const db = makeDb();
    const row = requestOutreach(db, addJob(db).id, NOW, ENV);
    expect(row.message).toBe(`Hi, Sleak Property Services has a plumbing job in the Manchester area. If you're interested, here's the link:\nhttps://fix.example/j/${row.token}\n\nIf you hit the link, you can see everything without signing up. If you'd like to price it, you can either make an account or just text me the price, and I'll put it forward to the customer. Thanks!\n\nReply STOP to opt out.`);
    expect(requestOutreach(db, addJob(db, { category: "electrical" }).id, NOW, ENV).message).toContain("an electrical job");
    for (const secret of [JOB.title, JOB.customerName, JOB.addressLine, JOB.accessNotes, JOB.description]) expect(JSON.stringify(outreachBrief(db, row.id, NOW))).not.toContain(secret);
  });

  it("is refused while one is under way, for a job that isn't open, past the day's limit and when not set up", () => {
    const db = makeDb();
    const job = addJob(db);
    expect(() => requestOutreach(db, job.id, NOW, {})).toThrow(/isn't set up/);
    requestOutreach(db, job.id, NOW, ENV);
    expect(() => requestOutreach(db, job.id, NOW, ENV)).toThrow(/already working/);
    const paused = addJob(db);
    setJobStatus(db, paused.id, "paused", NOW);
    expect(() => requestOutreach(db, paused.id, NOW, ENV)).toThrow(/open job/);
    for (let i = 0; i < 4; i++) requestOutreach(db, addJob(db).id, NOW, ENV);
    expect(() => requestOutreach(db, addJob(db).id, NOW, ENV)).toThrow(/limit of 5/);
  });

  it("tells T3 only the id: a refusal ends it, and no answer doesn't", async () => {
    const db = makeDb();
    const first = requestOutreach(db, addJob(db).id, NOW, ENV);
    const lost = vi.fn(async () => Promise.reject(new Error("timeout")));
    await handToClaude(db, first.id, ENV, lost as unknown as typeof fetch);
    expect(getOutreach(db, first.id).status).toBe("requested");
    const no = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response("", { status: 503 }));
    await expect(handToClaude(db, first.id, ENV, no as unknown as typeof fetch)).rejects.toThrow(/nobody has been texted/);
    expect(JSON.parse(String(no.mock.calls[0][1].body))).toEqual({ source: "sleak-fix", id: first.id });
    await expect(findTrades(db, first.id, "plumber", NOW, search(listing(1)))).rejects.toThrow(/already been used/);
    expect(publicJobRow(db, first.token, NOW)).toBeNull();
  });
});

describe("what Claude can do with it", () => {
  it("is only offered mobiles near the job, and never our own people", async () => {
    const db = makeDb();
    createTradesman(db, { name: "Dan", businessName: "", phone: "07700 900501", email: "", trades: ["plumbing"], notes: "", slug: "", base: null }, NOW, SECRET);
    const { id } = requestOutreach(db, addJob(db).id, NOW, ENV);
    const found = await findTrades(db, id, "plumber", NOW, search(listing(1), listing(2), listing(3, { phone: "0161 496 0000" }), listing(4, { lat: 51.5, lng: -0.1 }), listing(5, { phone: JOB.customerPhone })));
    expect(found.map((f) => f.name)).toEqual(["Trade 2"]);
    expect(JSON.stringify(found)).not.toContain("9005");
  });

  it("texts those picked the fixed words, once, and only ones a search found", async () => {
    const db = makeDb();
    const { id, message } = requestOutreach(db, addJob(db).id, NOW, ENV);
    await findTrades(db, id, "plumber", NOW, search(...Array.from({ length: 12 }, (_, i) => listing(i))));
    const send = sent();
    await expect(sendToTrades(db, id, ["somewhere-else-entirely"], NOW, send)).rejects.toThrow(/wasn't found/);
    await expect(sendToTrades(db, id, Array.from({ length: 11 }, (_, i) => `place-number-${i}`), NOW, send)).rejects.toThrow(/between 1 and 10/);
    expect(send).not.toHaveBeenCalled();
    const picks = Array.from({ length: TRADES_EACH }, (_, i) => `place-number-${i}`);
    const both = await Promise.allSettled([sendToTrades(db, id, picks, NOW, send), sendToTrades(db, id, picks, NOW, send)]);
    expect(both.map((b) => b.status)).toEqual(["fulfilled", "rejected"]);
    expect(send).toHaveBeenCalledTimes(10);
    expect(send).toHaveBeenCalledWith({ name: "Trade 0", phone: "447700900500", label: "plumber" }, message);
    expect(getOutreach(db, id).status).toBe("done");
  });

  it("never texts a number twice about one job, nor about two jobs in a day", async () => {
    const db = makeDb();
    const job = addJob(db);
    const first = requestOutreach(db, job.id, NOW, ENV);
    await findTrades(db, first.id, "plumber", NOW, search(listing(1)));
    await sendToTrades(db, first.id, ["place-number-1"], NOW, sent());
    const other = requestOutreach(db, addJob(db).id, NOW, ENV);
    expect(await findTrades(db, other.id, "plumber", NOW, search(listing(1)))).toEqual([]);
    const later = NOW + 2 * DAY;
    const again = requestOutreach(db, job.id, later, ENV);
    expect(await findTrades(db, again.id, "plumber", later, search(listing(1)))).toEqual([]);
    const next = requestOutreach(db, addJob(db).id, later, ENV);
    expect(await findTrades(db, next.id, "plumber", later, search(listing(1)))).toHaveLength(1);
  });

  it("can do nothing once it is an hour old, or stopped, even part-way through", async () => {
    const db = makeDb();
    const job = addJob(db);
    const { id } = requestOutreach(db, job.id, NOW, ENV);
    await expect(findTrades(db, id, "plumber", NOW + HOUR + 1, search(listing(1)))).rejects.toThrow(/over an hour old/);
    expect(outreachFor(db, job.id, NOW + HOUR + 1, ENV).requests[0].status).toBe("expired");
    await findTrades(db, id, "plumber", NOW, search(listing(1), listing(2)));
    const send = vi.fn(async () => (closeOutreach(db, job.id, NOW), { status: "sent" as const, messageId: null }));
    const results = await sendToTrades(db, id, ["place-number-1", "place-number-2"], NOW, send);
    expect(results.map((r) => r.status)).toEqual(["sent", "failed"]);
  });
});

describe("our own tradesmen", () => {
  const add = (db: ReturnType<typeof makeDb>, name: string, phone: string, over: object = {}) =>
    createTradesman(db, { name, businessName: "", phone, email: "", trades: ["plumbing"], notes: "", slug: "", base: { postcode: JOB.postcode, lat: JOB.lat, lng: JOB.lng, label: "Manchester", town: "Manchester" }, ...over }, NOW, SECRET).row;

  it("come first, are told to log in with their own link, and leave the rest of the ten for Google", async () => {
    const db = makeDb();
    const job = addJob(db);
    const dan = add(db, "Dan", "07700 900601");
    add(db, "Wrong Trade", "07700 900602", { trades: ["roofing"] });
    add(db, "Nowhere", "07700 900603", { base: null });
    add(db, "Demo", "07700 900604", { isDemo: true });
    const off = add(db, "Off", "07700 900605");
    db.prepare("UPDATE tradesmen SET active = 0 WHERE id = ?").run(off.id);
    const priced = add(db, "Priced", "07700 900606");
    addQuote(db, job, priced);
    expect(outreachFor(db, job.id, NOW, ENV).own).toBe(1);

    const { id, message } = requestOutreach(db, job.id, NOW, ENV);
    expect(outreachBrief(db, id, NOW, ENV)).toMatchObject({ own: 1, most: 9 });
    await findTrades(db, id, "plumber", NOW, search(...Array.from({ length: 10 }, (_, i) => listing(i))));
    const send = sent();
    await expect(sendToTrades(db, id, Array.from({ length: 10 }, (_, i) => `place-number-${i}`), NOW, send, ENV)).rejects.toThrow(/between 0 and 9/);
    await expect(sendToTrades(db, id, [`own:${dan.id}`], NOW, send, ENV)).rejects.toThrow(/wasn't found/);
    await sendToTrades(db, id, ["place-number-1"], NOW, send, ENV);
    expect(send.mock.calls).toEqual([
      [{ name: "Dan", phone: "447700900601", label: "plumber" }, expect.stringContaining(`Log in or use your PIN to view it and send your price:\nhttps://fix.example/t/${dan.url_key}`)],
      [{ name: "Trade 1", phone: "447700900501", label: "plumber" }, message],
    ]);
    // Once about a job.
    expect(outreachFor(db, job.id, NOW, ENV).own).toBe(0);
  });

  it("can be alerted on their own, unless they have been switched off since", async () => {
    const db = makeDb();
    const dan = add(db, "Dan", "07700 900601");
    const first = requestOutreach(db, addJob(db).id, NOW, ENV);
    expect(await sendToTrades(db, first.id, [], NOW, sent(), ENV)).toHaveLength(1);
    const second = requestOutreach(db, addJob(db).id, NOW, ENV);
    db.prepare("UPDATE tradesmen SET active = 0 WHERE id = ?").run(dan.id);
    await expect(sendToTrades(db, second.id, [], NOW, sent(), ENV)).rejects.toThrow(/between 1 and 10/);
  });
});

describe("the public page", () => {
  it("has the kind of work, the town, a rounded place and the pictures, and nothing else", () => {
    const db = makeDb();
    const { token } = requestOutreach(db, addJob(db).id, NOW, ENV);
    const shown = publicJob(publicJobRow(db, token, NOW)!, [], token);
    expect(Object.keys(shown).sort()).toEqual(["category", "lat", "lng", "media", "town"]);
    expect(shown.lat).toBe(Math.round(shown.lat * 100) / 100);
  });

  it("stops when turned off, after 14 days, and when the job isn't open", () => {
    const db = makeDb();
    const job = addJob(db);
    const { token } = requestOutreach(db, job.id, NOW, ENV);
    expect(publicJobRow(db, token, NOW + 13 * DAY)).not.toBeNull();
    expect(publicJobRow(db, token, NOW + 14 * DAY)).toBeNull();
    expect(publicJobRow(db, "nonsense", NOW)).toBeNull();
    setJobStatus(db, job.id, "paused", NOW);
    expect(publicJobRow(db, token, NOW)).toBeNull();
    setJobStatus(db, job.id, "open", NOW);
    closeOutreach(db, job.id, NOW);
    expect(publicJobRow(db, token, NOW)).toBeNull();
  });
});

describe("the text itself", () => {
  const trade = { name: "A Plumbers", phone: "447700900501", label: "plumber" };
  type Asked = { url: string; method: string; body: Record<string, unknown> };
  function ghl(contact: object | null, full: object = {}, send: () => Response = () => Response.json({ messageId: "message001" })) {
    const asked: Asked[] = [];
    const fetcher = async (url: string, init: RequestInit = {}) => {
      asked.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : {} });
      if (url.includes("/duplicate")) return Response.json({ contact });
      if (url.endsWith("/messages")) return send();
      if (init.method === "POST") return Response.json({ contact: { id: "new1", phone: "+447700900501" } });
      return Response.json({ contact: full });
    };
    return { asked, fetcher, texts: () => asked.filter((a) => a.url.endsWith("/messages")) };
  }

  it("adds the business with the trade in brackets and the tag that keeps it out of the pipeline, all at once", async () => {
    const g = ghl(null);
    expect(await textTrade(trade, "Hello", ENV, g.fetcher)).toEqual({ status: "sent", messageId: "message001" });
    expect(g.asked[1].body).toMatchObject({ firstName: "A Plumbers", lastName: "(plumber)", phone: "+447700900501", tags: ["sleakfix sign up", "plumber"] });
    expect(g.texts()[0].body).toEqual({ type: "SMS", contactId: "new1", message: "Hello", fromNumber: "+447700900111" });
  });

  it("doesn't text anybody who has opted out, or when that can't be read", async () => {
    const known = { id: "old1", phone: "+447700900501" };
    for (const full of [{ dnd: true }, { dndSettings: { SMS: { status: "active" } } }, { dndSettings: { SMS: { status: "permanent" } } }]) {
      const g = ghl(known, full);
      expect((await textTrade(trade, "Hello", ENV, g.fetcher)).status).toBe("opted_out");
      expect(g.texts()).toHaveLength(0);
    }
    const fine = ghl(known, { dnd: false, dndSettings: { SMS: { status: "inactive" } } });
    expect((await textTrade(trade, "Hello", ENV, fine.fetcher)).status).toBe("sent");
  });

  it("says it isn't sure when the send got no clear answer", async () => {
    const lost = ghl(null, {}, () => { throw new Error("timeout"); });
    expect((await textTrade(trade, "Hello", ENV, lost.fetcher)).status).toBe("unsure");
    const refused = ghl(null, {}, () => new Response("", { status: 400 }));
    expect((await textTrade(trade, "Hello", ENV, refused.fetcher)).status).toBe("failed");
  });
});

describe("the admin sending a job to one person", () => {
  const add = (db: ReturnType<typeof makeDb>, name: string, phone: string, over: object = {}) =>
    createTradesman(db, { name, businessName: "", phone, email: "", trades: ["plumbing"], notes: "", slug: "", base: null, ...over }, NOW, SECRET).row;

  it("texts one of our own their own link, whatever their trade or distance, and not twice in a few minutes", async () => {
    const db = makeDb();
    const job = addJob(db);
    const roofer = add(db, "Far Roofer", "07700 900701", { trades: ["roofing"] });
    const send = sent();
    expect(await directAlert(db, job.id, { to: "tradesman", tradesmanId: roofer.id, via: "text" }, NOW, send, ENV)).toMatchObject({ status: "sent", whatsapp: null });
    expect(send).toHaveBeenCalledWith({ name: "Far Roofer", phone: "447700900701", label: "plumber" }, expect.stringContaining(`https://fix.example/t/${roofer.url_key}`));
    await expect(directAlert(db, job.id, { to: "tradesman", tradesmanId: roofer.id, via: "text" }, NOW + 60_000, send, ENV)).rejects.toThrow(/few minutes ago/);
    const state = outreachFor(db, job.id, NOW, ENV);
    expect(state.requests[0]).toMatchObject({ byAdmin: true, path: null, texts: [{ name: "Far Roofer", status: "sent" }] });
    // Doesn't use up Claude's five a day.
    for (let i = 0; i < 5; i++) requestOutreach(db, addJob(db).id, NOW, ENV);
  });

  it("writes a WhatsApp for a typed number with a public link, and sends nothing itself", async () => {
    const db = makeDb();
    const job = addJob(db);
    const send = sent();
    const result = await directAlert(db, job.id, { to: "number", phone: "07700 900801" }, NOW, send, { PUBLIC_URL: "https://fix.example" });
    expect(send).not.toHaveBeenCalled();
    expect(result.status).toBe("whatsapp");
    const url = new URL(result.whatsapp!);
    expect(url.origin + url.pathname).toBe("https://wa.me/447700900801");
    const text = url.searchParams.get("text")!;
    for (const secret of [JOB.title, JOB.customerName, JOB.addressLine, JOB.description]) expect(text).not.toContain(secret);
    const token = /\/j\/(\S+)/.exec(text)![1];
    expect(publicJobRow(db, token, NOW)?.id).toBe(job.id);
  });

  it("texts a typed UK mobile the SMS words with the public link and the opt-out line, under the name given, and not twice in a few minutes", async () => {
    const db = makeDb();
    const job = addJob(db);
    const send = sent();
    expect(await directAlert(db, job.id, { to: "number", phone: "07700 900811", via: "text", name: "Bob's Building" }, NOW, send, ENV)).toMatchObject({ status: "sent", name: "Bob's Building", whatsapp: null });
    expect(send).toHaveBeenCalledWith({ name: "Bob's Building", phone: "447700900811", label: "plumber" }, expect.stringMatching(/https:\/\/fix\.example\/j\/\S+[\s\S]*Reply STOP to opt out/));
    await expect(directAlert(db, job.id, { to: "number", phone: "07700 900811", via: "text" }, NOW + 60_000, send, ENV)).rejects.toThrow(/few minutes ago/);
    await expect(directAlert(db, job.id, { to: "number", phone: "0161 496 0000", via: "text" }, NOW, send, ENV)).rejects.toThrow(/UK mobile/);
    await expect(directAlert(db, job.id, { to: "number", phone: "07700 900812", via: "text" }, NOW, send, { PUBLIC_URL: "https://fix.example" })).rejects.toThrow(/Texting isn't set up/);
  });

  it("refuses a customer's number, one of our own typed in, a closed or demo job, and a switched-off tradesman", async () => {
    const db = makeDb();
    const job = addJob(db);
    const dan = add(db, "Dan", "07700 900901");
    await expect(directAlert(db, job.id, { to: "number", phone: JOB.customerPhone }, NOW, sent(), ENV)).rejects.toThrow(/customer's number/);
    await expect(directAlert(db, job.id, { to: "number", phone: "+44 7700 900901" }, NOW, sent(), ENV)).rejects.toThrow(/Dan's number/);
    await expect(directAlert(db, job.id, { to: "number", phone: "12" }, NOW, sent(), ENV)).rejects.toThrow(/phone number/);
    db.prepare("UPDATE tradesmen SET active = 0 WHERE id = ?").run(dan.id);
    await expect(directAlert(db, job.id, { to: "tradesman", tradesmanId: dan.id, via: "whatsapp" }, NOW, sent(), ENV)).rejects.toThrow(/switched off/);
    setJobStatus(db, job.id, "paused", NOW);
    await expect(directAlert(db, job.id, { to: "number", phone: "07700 900802" }, NOW, sent(), ENV)).rejects.toThrow(/open job/);
  });
});

describe("a link to copy", () => {
  it("opens the public page, is the same link when pressed again, and stops with the links", () => {
    const db = makeDb();
    const job = addJob(db);
    const url = shareLink(db, job.id, NOW, ENV);
    expect(shareLink(db, job.id, NOW + HOUR, ENV)).toBe(url);
    const token = url.split("/j/")[1];
    expect(publicJobRow(db, token, NOW)?.id).toBe(job.id);
    expect(JSON.stringify(publicJob(publicJobRow(db, token, NOW)!, [], token))).not.toContain(JOB.customerName);
    closeOutreach(db, job.id, NOW);
    expect(publicJobRow(db, token, NOW)).toBeNull();
    expect(shareLink(db, job.id, NOW, ENV)).not.toBe(url);
    const demo = addJob(db);
    db.prepare("UPDATE jobs SET is_demo = 1 WHERE id = ?").run(demo.id);
    expect(() => shareLink(db, demo.id, NOW, ENV)).toThrow(/demo/);
  });
});
