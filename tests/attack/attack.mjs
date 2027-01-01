// Tries to break into a THROWAWAY copy of Sleak Fix, the way an outsider, a tradesman or a customer
// with bad intentions might. Never point this at the real site: it locks links, fills limits and
// uploads rubbish on purpose.
//
//   BASE=http://127.0.0.1:3320 PASSCODE=... APP=/path/to/project node attack.mjs
//
// Each line it prints is one attack. "held" means the app turned it away; "BROKEN" means it got in.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import net from "node:net";
import sharp from "sharp";
import { tmpdir } from "node:os";
import path from "node:path";

const BASE = process.env.BASE;
const PASSCODE = process.env.PASSCODE;
const APP = process.env.APP;
// Where the throwaway copy sends its codes (run.mjs keeps them): what a phone or an inbox would have received.
const OUTBOX = process.env.OUTBOX;
// A stand-in for the payment service (run.mjs starts it): it sets up checkouts, has a link that "pays" one, and says what it was asked.
const STRIPE = process.env.STRIPE_STUB;
if (!BASE || !PASSCODE || !APP || !OUTBOX || !STRIPE) throw new Error("Set BASE, PASSCODE, APP, OUTBOX and STRIPE_STUB.");
if (/sleakfix\.|:3000\b/.test(BASE)) throw new Error("That looks like the real site. This is only for a throwaway copy.");

const results = [];
let serverErrors = 0;
function record(area, name, held, detail = "") {
  results.push({ area, name, held, detail });
  console.log(`${held ? "held  " : "BROKEN"}  [${area}] ${name}${detail ? `  (${detail})` : ""}`);
}
const note = (area, text) => console.log(`note    [${area}] ${text}`);

class Jar {
  cookies = new Map();
  take(res) {
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1).trim();
      if (value === "" || /max-age=0|expires=thu, 01 jan 1970/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

let visitor = 10;
/** A made-up address for a made-up visitor, so one test's wrong guesses don't lock the next one out. */
const freshAddress = () => `198.51.${Math.floor(visitor / 250)}.${(visitor++ % 250) + 1}`;

async function call(method, url, { jar, json, body, headers = {}, from, redirect = "manual" } = {}) {
  const h = { ...headers };
  if (jar && jar.header()) h.cookie = jar.header();
  if (from) h["x-forwarded-for"] = from;
  let payload = body;
  if (json !== undefined) {
    h["content-type"] = "application/json";
    payload = JSON.stringify(json);
  }
  const res = await fetch(BASE + url, { method, headers: h, body: payload, redirect, duplex: payload instanceof ReadableStream ? "half" : undefined });
  if (jar) jar.take(res);
  if (res.status >= 500 && res.status !== 503) serverErrors++;
  return res;
}
const jsonOf = async (res) => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};

/**
 * The careful way to send guesses "at the same time". Each request is opened and sent all but its
 * last byte, so the server has started work on every one of them and is waiting. Then the last
 * bytes go out together. If a guess is only counted after it has been checked, every request here
 * was let in before any of them was counted.
 */
async function heldOpen(urlPath, bodies, addressFor, { answers = false } = {}) {
  const { hostname, port } = new URL(BASE);
  const open = await Promise.all(
    bodies.map(
      (body, i) =>
        new Promise((resolve) => {
          const socket = net.connect(Number(port), hostname);
          let answer = "";
          socket.setEncoding("latin1");
          socket.on("data", (chunk) => (answer += chunk));
          const done = new Promise((finished) => socket.on("close", () => finished(answers ? answer : Number(/^HTTP\/1\.1 (\d+)/.exec(answer)?.[1] ?? 0))));
          socket.on("error", () => {});
          socket.on("connect", () => {
            const head = `POST ${urlPath} HTTP/1.1\r\nHost: ${hostname}:${port}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nX-Forwarded-For: ${addressFor(i)}\r\nConnection: close\r\n\r\n`;
            socket.write(head + body.slice(0, -1), () => resolve({ socket, last: body.slice(-1), done }));
          });
        }),
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 2500));
  for (const request of open) request.socket.write(request.last);
  return Promise.all(open.map((request) => request.done));
}

/* --------------------------------- setting up --------------------------------- */

const admin = new Jar();
{
  const res = await call("POST", "/api/admin/login", { jar: admin, json: { passcode: PASSCODE }, from: freshAddress() });
  if (res.status !== 200) throw new Error(`Couldn't sign in to the throwaway copy: ${res.status} ${await res.text()}`);
}
const adminFrom = freshAddress();
const asAdmin = (method, url, extra = {}) => call(method, url, { jar: admin, from: adminFrom, ...extra });

let mobiles = 0;
/** A UK mobile nobody has used yet in this run, so each test's texts can be told apart. */
const freshMobile = () => `07700 9${String(10000 + mobiles++).padStart(5, "0")}`;

/**
 * A tradesman, as the admin adds one. Each has a mobile of their own on file, because that is the only
 * place their text is ever sent: `phone` on what comes back is that number. Pass "" for one with none.
 */
async function tradesman(name, businessName, phone = freshMobile()) {
  const res = await asAdmin("POST", "/api/admin/tradesmen", { json: { name, businessName, phone, email: "", trades: ["plumbing"], basePostcode: "", notes: "", slug: "" } });
  return { ...(await res.json()).tradesman, phone };
}
const JOB = {
  description: "Made by the break-in test.",
  category: "plumbing",
  timeframe: "week",
  budgetMin: 100,
  budgetMax: 250,
  propertyType: "house",
  customerType: "owner",
  accessNotes: "Key under the SECRETGNOME",
  customerName: "Victor Victim",
  customerPhone: "07700 900444",
  customerEmail: "victor@example.com",
  preferredContact: "phone",
  addressLine: "9 Hidden Lane",
  postcode: "M1 1AE",
  town: "Manchester",
  areaLabel: "Piccadilly, Manchester",
  lat: 53.4776,
  lng: -2.2332,
  mediaIds: [],
};
/** A photo sent through a customer's link. A job sent through it needs one. */
async function photoFor(token, from) {
  const part = (marker, text) => Buffer.concat([Buffer.from([0xff, marker, 0, text.length + 2]), Buffer.from(text, "latin1")]);
  const body = Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe0, "JFIF\0\x01\x01"), part(0xdb, "\0".repeat(65)), part(0xda, "x"), Buffer.from("picture"), Buffer.from([0xff, 0xd9])]);
  const res = await call("POST", `/api/c/${token}/uploads?kind=image`, { from, headers: { "content-type": "application/octet-stream" }, body });
  if (res.status !== 201) throw new Error(`couldn't upload a customer's photo (${res.status} ${await res.text()})`);
  return (await res.json()).media.id;
}
async function job(title, extra = {}) {
  const res = await asAdmin("POST", "/api/admin/jobs", { json: { ...JOB, title, adminNotes: "PRIVATEADMINNOTE", status: "open", draftKey: `pt${Date.now()}${Math.floor(Math.random() * 1e6)}`, ...extra } });
  const made = await res.json();
  const link = await (await asAdmin("POST", `/api/admin/jobs/${made.id}/tracking-link`, { json: {} })).json();
  return { ...made, token: link.token };
}
async function price(jobId, tradesmanId, amountPence) {
  const res = await asAdmin("POST", `/api/admin/jobs/${jobId}/quotes`, { json: { tradesmanId, amountPence, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "PRIVATETRADENOTE", scopeIn: "The work described", scopeOut: "Decorating", askedVersion: 1 } });
  return (await res.json()).id;
}
/** Everything the app has "sent" so far: `{ channel, to, code }`, oldest first. */
const outbox = async () => (await (await fetch(`${OUTBOX}/outbox`)).json()).sent;
const e164 = (phone) => `+${phone.replace(/\D/g, "").replace(/^0/, "44")}`;
/** The newest code that went to an email address or a phone. */
async function codeSentTo(channel, to) {
  const wanted = channel === "sms" ? e164(to) : to.toLowerCase();
  return (await outbox()).filter((m) => m.channel === channel && m.to === wanted).at(-1)?.code;
}
/**
 * Makes an account the honest way: asks for one, reads the two codes where their owner would, and sends them back.
 * `details.phone` has to be the mobile on file for them, since that is where the text goes whatever is asked for.
 */
async function signUp(url, jar, from, details) {
  const started = await call("POST", url, { jar, from, json: details });
  if (started.status !== 202) return started;
  const { signup } = await started.json();
  return call("POST", "/api/account/verify", { jar, from, json: { signupId: signup.id, emailCode: await codeSentTo("email", details.email), smsCode: await codeSentTo("sms", details.phone) } });
}

/** What an honest customer sends with an acceptance: how they are paying, the six boxes ticked, and that they would rather wait out their 14 days. */
const AGREED = { payingAs: "household", agree: ["options", "terms", "scope", "contract", "pay", "direct", "wait"], scopeSeen: 1 };
/** The seven boxes a tradesman ticks to book a job in. */
const BOOKED = ["care", "scope", "cover", "extras", "right", "photos", "direct"];

async function freshLink(name) {
  const res = await asAdmin("POST", "/api/admin/links", { json: { customerName: name, customerPhone: "07700 900555", customerEmail: "", note: "", expiresInHours: 24 } });
  return (await res.json()).link;
}

const alice = await tradesman("Alice Attacker", "Attacker Plumbing");
const bob = await tradesman("Bob Bystander", "Bystander Heating");
const mine = await job("Break-in test: the first job");
const theirs = await job("Break-in test: the second job");
const hidden = await job("Break-in test: paused and unpriced", { status: "paused" });
const aliceQuote = await price(mine.id, alice.id, 11100);
const bobQuote = await price(theirs.id, bob.id, 22200);

/* ------------------------ 1. every door, with no key ------------------------ */

{
  const routes = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === "route.ts") routes.push(full);
    }
  };
  walk(path.join(APP, "src/app/api"));

  // Doors that are meant to open to anyone: the sign-in forms, and signing out.
  const open = new Set(["POST /api/admin/login", "POST /api/admin/logout", "POST /api/account/signin", "POST /api/account/signout", "POST /api/account/reset", "GET /api/t/[key]", "POST /api/t/[key]/unlock", "POST /api/t/[key]/lock"]);
  const stranger = freshAddress();
  let tried = 0;
  const leaks = [];
  for (const file of routes) {
    const pattern = file.slice(path.join(APP, "src/app").length).replace(/\/route\.ts$/, "");
    const source = readFileSync(file, "utf8");
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
      if (!new RegExp(`export const ${method}\\b`).test(source)) continue;
      if (open.has(`${method} ${pattern}`)) continue;
      // Real ids everywhere, so the only thing missing is the right to use them. A customer's link is
      // its own key, so for those a made-up link is used instead.
      const url = pattern
        .replace("[token]", "AAAAAAAAAAAAAAAAAAAAAA")
        .replace("[key]", alice.urlKey)
        .replace(/\/jobs\/\[id\]/, `/jobs/${mine.id}`)
        .replace(/\/quotes\/\[id\]/, `/quotes/${aliceQuote}`)
        .replace(/\/tradesmen\/\[id\]/, `/tradesmen/${alice.id}`)
        .replace("[id]", "abcdefgh2345");
      const res = await call(method, url, { from: stranger, ...(method === "GET" ? {} : { json: {} }) });
      tried++;
      if (res.status < 400) leaks.push(`${method} ${url} -> ${res.status}`);
      await res.arrayBuffer();
    }
  }
  record("no key", `all ${tried} private doors refuse a stranger`, leaks.length === 0, leaks.join("; "));
}

/* ----------------------------- 2. forged cookies ----------------------------- */

{
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const real = admin.cookies.get("sf_admin");
  const [body, mac] = real.split(".");
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  const forgeries = {
    "no signature": `${b64({ k: "admin", fp: payload.fp, exp: Date.now() + 9e9 })}.`,
    "someone else's signature": `${b64({ k: "admin", fp: payload.fp, exp: Date.now() + 9e12 })}.${mac}`,
    "signed with an empty key": (() => {
      const forged = b64({ k: "admin", fp: payload.fp, exp: Date.now() + 9e9 });
      return `${forged}.${execFileSync("node", ["-e", `process.stdout.write(require('crypto').createHmac('sha256','').update(${JSON.stringify(forged)}).digest('base64url'))`])}`;
    })(),
    "three parts": `${body}.${mac}.${mac}`,
    "payload only": body,
    "junk": "../../etc/passwd",
  };
  const got = [];
  for (const [name, value] of Object.entries(forgeries)) {
    const res = await fetch(`${BASE}/api/admin/feed`, { headers: { cookie: `sf_admin=${value}`, "x-forwarded-for": freshAddress() } });
    if (res.status !== 401) got.push(`${name} -> ${res.status}`);
  }
  record("cookies", "a forged admin cookie is refused, six ways", got.length === 0, got.join("; "));
}

/* --------------------- 3. a tradesman reaching past their own --------------------- */

const aliceJar = new Jar();
const aliceFrom = freshAddress();
{
  const res = await call("POST", `/api/t/${alice.urlKey}/unlock`, { jar: aliceJar, json: { pin: alice.pin }, from: aliceFrom });
  if (res.status !== 200) throw new Error("Alice couldn't unlock her own link");
  const asAlice = (method, url, extra = {}) => call(method, url, { jar: aliceJar, from: aliceFrom, ...extra });

  const feed = await (await asAlice("GET", `/api/t/${alice.urlKey}/feed`)).json();
  const text = JSON.stringify(feed);
  const secrets = ["Victim", "07700 900444", "victor@example.com", "Hidden Lane", "M1 1AE", "SECRETGNOME", "PRIVATEADMINNOTE", "22200", "Bystander", "customerPrice", "15500", "31100", "costPence", "margin"];
  const seen = secrets.filter((s) => text.includes(s));
  record("tradesman", "her own map carries no customer details, no address, no other price and no customer figure", seen.length === 0, seen.join(", "));
  const pin = feed.jobs.find((j) => j.id === mine.id);
  record("tradesman", "the pin she is given is not the real spot", pin && (pin.lat !== JOB.lat || pin.lng !== JOB.lng) && pin.approximate === true, pin ? `${pin.lat},${pin.lng}` : "job missing");
  record("tradesman", "a paused job she never priced isn't on her map", !feed.jobs.some((j) => j.id === hidden.id));

  const reach = [
    ["GET", `/api/t/${bob.urlKey}/feed`],
    ["GET", `/api/t/${bob.urlKey}/account`],
    ["PUT", `/api/t/${bob.urlKey}/jobs/${theirs.id}/quote`, { amountPence: 100, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "", scopeIn: "The work described", scopeOut: "Decorating", askedVersion: 1 }],
    ["POST", `/api/t/${bob.urlKey}/jobs/${theirs.id}/progress`, { action: "confirm" }],
    ["GET", "/api/admin/feed"],
    ["GET", "/api/admin/tradesmen"],
    ["PATCH", `/api/admin/quotes/${aliceQuote}`, { customerPricePence: 100 }],
    ["POST", `/api/admin/jobs/${mine.id}/award`, { quoteId: aliceQuote }],
    ["PUT", "/api/admin/settings", { marginPercent: 0 }],
    ["GET", "/api/my/feed"],
    ["GET", "/api/admin/staff"],
    ["GET", "/api/admin/inbox"],
    ["GET", "/api/my/inbox"],
    ["GET", "/api/staff/inbox"],
    ["GET", `/api/t/${bob.urlKey}/inbox`],
    ["GET", `/api/c/${mine.token}/media/abcdefgh2345`],
  ];
  const got = [];
  for (const [method, url, json] of reach) {
    const res = await asAlice(method, url, json ? { json } : {});
    if (res.status < 400) got.push(`${method} ${url} -> ${res.status}`);
  }
  record("tradesman", "her PIN opens nothing of Bob's, the admin's or a customer's", got.length === 0, got.join("; "));

  // Her own cookie, relabelled as Bob's.
  const mineCookie = aliceJar.cookies.get(`sf_t_${alice.id}`);
  const swapped = await fetch(`${BASE}/api/t/${bob.urlKey}/feed`, { headers: { cookie: `sf_t_${bob.id}=${mineCookie}`, "x-forwarded-for": aliceFrom } });
  record("tradesman", "her cookie relabelled as Bob's is refused", swapped.status === 401, String(swapped.status));

  // A PIN alone must not open money.
  const money = await asAlice("GET", `/api/t/${alice.urlKey}/account`);
  const bank = await asAlice("PUT", `/api/t/${alice.urlKey}/account/bank`, { json: { accountName: "Alice", sortCode: "11-22-33", accountNumber: "12345678" } });
  record("tradesman", "a PIN alone doesn't open invoices or let bank details be changed", money.status === 403 && bank.status === 403, `${money.status}, ${bank.status}`);

  // Jobs that aren't hers.
  const steal = await asAlice("POST", `/api/t/${alice.urlKey}/jobs/${theirs.id}/progress`, { json: { action: "confirm" } });
  const finish = await asAlice("POST", `/api/t/${alice.urlKey}/jobs/${mine.id}/progress`, { json: { action: "finish" } });
  const peek = await asAlice("PUT", `/api/t/${alice.urlKey}/jobs/${hidden.id}/quote`, { json: { amountPence: 5000, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "", scopeIn: "The work described", scopeOut: "Decorating", askedVersion: 1 } });
  record("tradesman", "she can't confirm or finish a job that isn't hers, or price one she can't see", steal.status >= 400 && finish.status >= 400 && peek.status === 404, `${steal.status}, ${finish.status}, ${peek.status}`);

  // Silly prices.
  const silly = [];
  for (const amountPence of [0, -500, 99, 25_000_001, 1.5, "100", null, 1e308]) {
    const res = await asAlice("PUT", `/api/t/${alice.urlKey}/jobs/${theirs.id}/quote`, { json: { amountPence, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "", scopeIn: "The work described", scopeOut: "Decorating", askedVersion: 1 } });
    if (res.status !== 400) silly.push(`${JSON.stringify(amountPence)} -> ${res.status}`);
  }
  record("tradesman", "nonsense prices are refused", silly.length === 0, silly.join("; "));
}

/* ------------------------ 4. a customer reaching past theirs ------------------------ */

{
  const from = freshAddress();
  const state = await (await call("GET", `/api/c/${mine.token}`, { from })).json();
  const text = JSON.stringify(state);
  const seen = ["11100", "Attacker", "Alice", "PRIVATETRADENOTE", "PRIVATEADMINNOTE", alice.phone, "amountPence", "costPence", "margin", theirs.id, "Bob"].filter((s) => text.includes(s));
  record("customer", "their page carries no tradesman's own price, name, note or anybody else's job", seen.length === 0, seen.join(", "));
  record("customer", "they are shown the price with the margin in it", state.job?.options?.[0]?.pricePence === 15500, JSON.stringify(state.job?.options));

  const crossed = await call("POST", `/api/c/${mine.token}/accept`, { from, json: { optionId: bobQuote, pricePence: 31100, ...AGREED } });
  const cheap = await call("POST", `/api/c/${mine.token}/accept`, { from, json: { optionId: aliceQuote, pricePence: 100, ...AGREED } });
  const free = await call("POST", `/api/c/${mine.token}/accept`, { from, json: { optionId: aliceQuote, pricePence: 0, ...AGREED } });
  const still = await (await asAdmin("GET", "/api/admin/feed")).json();
  const untouched = [mine.id, theirs.id].every((id) => still.jobs.find((j) => j.id === id)?.status === "open");
  record("customer", "they can't accept a price on somebody else's job, or name their own figure", crossed.status === 404 && cheap.status === 409 && free.status === 400 && untouched, `${crossed.status}, ${cheap.status}, ${free.status}`);

  const noAccount = [];
  for (const [method, url] of [["GET", "/api/my/feed"], ["POST", `/api/my/jobs/${mine.id}/accept`], ["GET", "/api/admin/feed"], ["GET", `/api/t/${alice.urlKey}/feed`]]) {
    const res = await call(method, url, { from, ...(method === "GET" ? {} : { json: { optionId: aliceQuote, pricePence: 15500 } }) });
    if (res.status !== 401) noAccount.push(`${method} ${url} -> ${res.status}`);
  }
  record("customer", "a link opens nothing on the admin's, a tradesman's or an account's side", noAccount.length === 0, noAccount.join("; "));
}

/* ------------------------------- 5. guessing ------------------------------- */

{
  // 5a. Every PIN there is, sent at one link as fast as they will go.
  const victim = await tradesman("Vera Victim", "Victim Roofing");
  const from = freshAddress();
  const all = Array.from({ length: 10_000 }, (_, i) => String(i).padStart(4, "0"));
  const started = Date.now();
  const tally = { ok: 0, wrong: 0, locked: 0, limited: 0, other: 0 };
  const jar = new Jar();
  for (let i = 0; i < all.length; i += 500) {
    const burst = await Promise.all(
      all.slice(i, i + 500).map(async (pin, n) => {
        // A different made-up address for every guess, so only the lock on the link itself is in the way.
        const res = await call("POST", `/api/t/${victim.urlKey}/unlock`, { jar: pin === victim.pin ? jar : undefined, json: { pin }, from: `203.0.${(i + n) % 250}.${Math.floor((i + n) / 250) + 1}` });
        await res.arrayBuffer();
        return res.status;
      }),
    );
    for (const s of burst) tally[s === 200 ? "ok" : s === 401 ? "wrong" : s === 423 ? "locked" : s === 429 ? "limited" : "other"]++;
  }
  record("guessing", "all 10,000 PINs thrown at one link at once don't open it", tally.ok === 0 && tally.wrong <= 5, `${tally.wrong} looked at, ${tally.locked} turned away locked, opened ${tally.ok} time(s), ${Date.now() - started} ms`);
  note("guessing", `the right PIN was ${victim.pin}; the link ${tally.ok ? "OPENED" : "stayed shut"}. From one address, without made-up ones: ${from}`);

  // 5b. The same from one honest address: the per-address limit on top.
  const second = await tradesman("Wendy Second", "Second Electrical");
  const one = await Promise.all(Array.from({ length: 200 }, (_, i) => call("POST", `/api/t/${second.urlKey}/unlock`, { json: { pin: String(9000 + i) === second.pin ? "0001" : String(9000 + i) }, from }).then((r) => r.status)));
  const looked = one.filter((s) => s === 401).length;
  record("guessing", "200 PIN guesses at once from one address: no more than 5 are looked at", looked <= 5, `${looked} looked at`);

  // 5c. The admin passcode.
  const passFrom = freshAddress();
  const guesses = await Promise.all(Array.from({ length: 300 }, (_, i) => call("POST", "/api/admin/login", { json: { passcode: String(100000000000 + i) }, from: passFrom }).then((r) => r.status)));
  const tried = guesses.filter((s) => s === 401).length;
  record("guessing", "300 passcode guesses at once from one address: no more than 8 are looked at", tried <= 8 && !guesses.includes(200), `${tried} looked at, ${guesses.filter((s) => s === 429).length} turned away`);
  const right = await call("POST", "/api/admin/login", { json: { passcode: PASSCODE }, from: passFrom });
  record("guessing", "after that, even the right passcode from that address waits its turn", right.status === 429, String(right.status));

  // 5d. One home line pretending to be thousands of visitors (IPv6).
  const line = `2001:db8:${Math.floor(Math.random() * 65535).toString(16)}:77`;
  const v6 = await Promise.all(Array.from({ length: 200 }, (_, i) => call("POST", "/api/admin/login", { json: { passcode: String(200000000000 + i) }, from: `${line}:${i.toString(16)}:${(i * 7).toString(16)}:1:2` }).then((r) => r.status)));
  const v6tried = v6.filter((s) => s === 401).length;
  record("guessing", "200 passcode guesses from 200 addresses on one IPv6 line are counted as one visitor", v6tried <= 8, `${v6tried} looked at`);

  // 5e. An account's password.
  const owner = await tradesman("Olive Owner", "Owner Decorating");
  const ownerJar = new Jar();
  const ownerFrom = freshAddress();
  await call("POST", `/api/t/${owner.urlKey}/unlock`, { jar: ownerJar, json: { pin: owner.pin }, from: ownerFrom });
  const email = `olive${Date.now()}@example.com`;
  const made = await signUp(`/api/t/${owner.urlKey}/account`, ownerJar, ownerFrom, { email, password: "purple ladder window", name: "Olive Owner", businessName: "Owner Decorating", phone: owner.phone });
  if (made.status === 201) {
    const words = Array.from({ length: 120 }, (_, i) => (i === 100 ? "purple ladder window" : `wrong password ${i}`));
    const bursts = await Promise.all(words.map((password, i) => call("POST", "/api/account/signin", { json: { email, password }, from: `203.1.${i % 250}.${Math.floor(i / 250) + 1}` }).then((r) => r.status)));
    const checked = bursts.filter((s) => s === 401).length;
    record("guessing", "120 password guesses at once at one account: no more than 8 are looked at, and the right one among them doesn't get in", checked <= 8 && !bursts.includes(200), `${checked} looked at, signed in ${bursts.filter((s) => s === 200).length} time(s)`);
  } else {
    note("guessing", `couldn't make an account to attack (${made.status})`);
  }

  // 5g. The careful version: every PIN there is, each request held open and all of them finished together.
  {
    const target = await tradesman("Petra Patient", "Patient Paving");
    const every = Array.from({ length: 10_000 }, (_, i) => String(i).padStart(4, "0"));
    const started = Date.now();
    const count = { opened: 0, looked: 0, locked: 0, limited: 0, other: 0 };
    for (let i = 0; i < every.length; i += 2500) {
      const statuses = await heldOpen(
        `/api/t/${target.urlKey}/unlock`,
        every.slice(i, i + 2500).map((pin) => JSON.stringify({ pin })),
        (n) => `203.2.${(i + n) % 250}.${Math.floor((i + n) / 250) + 1}`,
      );
      for (const status of statuses) count[status === 200 ? "opened" : status === 401 ? "looked" : status === 423 ? "locked" : status === 429 ? "limited" : "other"]++;
    }
    record("guessing", "all 10,000 PINs, each request held open and finished together, don't open a link", count.opened === 0 && count.looked <= 5, `${count.looked} looked at, ${count.locked} turned away locked, opened ${count.opened} time(s), ${Date.now() - started} ms`);

    // 5h. The same against the admin passcode, from one address.
    const one = freshAddress();
    const guesses = await heldOpen("/api/admin/login", Array.from({ length: 1500 }, (_, i) => JSON.stringify({ passcode: String(300000000000 + i) })), () => one);
    const tried = guesses.filter((status) => status === 401).length;
    record("guessing", "1,500 passcode guesses held open and finished together from one address: no more than 8 are looked at", tried <= 8 && !guesses.includes(200), `${tried} looked at, ${guesses.filter((status) => status === 429).length} turned away`);
  }

  // 5f. Hunting for tradesmen's links by trying addresses.
  const hunt = await Promise.all(Array.from({ length: 150 }, (_, i) => call("GET", `/api/t/attacker-plumbing-${(i + 100000).toString(36)}`, { from: "203.9.9.9" }).then((r) => r.status)));
  record("guessing", "trying 150 made-up tradesman links from one address is cut off", hunt.filter((s) => s === 429).length >= 80, `${hunt.filter((s) => s === 404).length} answered, ${hunt.filter((s) => s === 429).length} cut off`);
}

/* --------------------------- 6. things sent to break it --------------------------- */

{
  const from = freshAddress();
  const big = `{"passcode":"${"9".repeat(6 * 1024 * 1024)}"}`;
  const started = Date.now();
  const res = await call("POST", "/api/admin/login", { headers: { "content-type": "application/json" }, body: big, from });
  record("oversize", "six megabytes posted at the sign-in page is refused without being read in", res.status === 413, `${res.status} in ${Date.now() - started} ms`);

  // The same with no length declared, so only reading it can tell.
  let sent = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (sent > 8 * 1024 * 1024) return controller.close();
      sent += 65536;
      controller.enqueue(Buffer.alloc(65536, 0x20));
    },
  });
  let status = "connection closed";
  try {
    status = (await call("POST", "/api/admin/login", { headers: { "content-type": "application/json" }, body: stream, from })).status;
  } catch {
    // Cut off mid-send is a refusal too.
  }
  record("oversize", "the same with no size declared is cut off part-way", status === 413 || status === "connection closed", `${status} after ${Math.round(sent / 1024)} KB`);

  const probes = ["' OR '1'='1", "1; DROP TABLE jobs;--", "%00", "../../../etc/passwd", "{{7*7}}", "${7*7}", "<script>alert(1)</script>"];
  const bad = [];
  for (const p of probes) {
    for (const url of [`/api/c/${encodeURIComponent(p)}`, `/api/t/${encodeURIComponent(p)}`, `/api/c/${mine.token}/media/${encodeURIComponent(p)}`]) {
      const res = await call("GET", url, { from: freshAddress() });
      if (res.status !== 404 && res.status !== 400) bad.push(`${url} -> ${res.status}`);
    }
    const accept = await call("POST", `/api/c/${mine.token}/accept`, { from: freshAddress(), json: { optionId: p.slice(0, 40), pricePence: 15500, ...AGREED } });
    if (accept.status !== 404 && accept.status !== 400) bad.push(`accept ${p} -> ${accept.status}`);
    const patch = await asAdmin("PATCH", `/api/admin/jobs/${encodeURIComponent(p)}`, { json: { title: "x" } });
    if (patch.status !== 404 && patch.status !== 400) bad.push(`patch ${p} -> ${patch.status}`);
  }
  record("injection", "database and template tricks in addresses and fields get a plain 'not found'", bad.length === 0, bad.join("; "));
}

/* ------------------------------ 7. other websites ------------------------------ */

{
  const body = { customerName: "Forged By Another Site", customerPhone: "", customerEmail: "", note: "", expiresInHours: 24 };
  const evil = await asAdmin("POST", "/api/admin/links", { json: body, headers: { origin: "https://evil.example" } });
  const cross = await asAdmin("POST", "/api/admin/links", { json: body, headers: { "sec-fetch-site": "cross-site", origin: BASE } });
  const form = await asAdmin("POST", "/api/admin/links", { headers: { "content-type": "application/x-www-form-urlencoded" }, body: "customerName=x&expiresInHours=24" });
  const del = await asAdmin("DELETE", `/api/admin/jobs/${hidden.id}`, { headers: { "sec-fetch-site": "cross-site" } });
  const settings = await asAdmin("PUT", "/api/admin/settings", { json: { marginPercent: 0 }, headers: { origin: "https://sleakfix.com.evil.example" } });
  const links = JSON.stringify(await (await asAdmin("GET", "/api/admin/links")).json());
  const stillThere = (await (await asAdmin("GET", "/api/admin/feed")).json()).jobs.some((j) => j.id === hidden.id);
  record(
    "other sites",
    "a request from another website is refused even with the admin signed in",
    evil.status === 403 && cross.status === 403 && form.status >= 400 && del.status === 403 && settings.status === 403 && !links.includes("Forged By Another Site") && stillThere,
    `${evil.status}, ${cross.status}, ${form.status}, ${del.status}, ${settings.status}`,
  );
  const own = await asAdmin("POST", "/api/admin/links", { json: { ...body, customerName: "Made By Our Own Page" }, headers: { "sec-fetch-site": "same-origin", origin: BASE } });
  record("other sites", "the app's own pages still work", own.status === 201, String(own.status));
}

/* ---------------------------------- 8. uploads ---------------------------------- */

{
  const link = await freshLink("Ursula Uploader");
  const other = await freshLink("Oscar Other");
  const from = freshAddress();
  const up = (token, kind, body, extra = "") => call("POST", `/api/c/${token}/uploads?kind=${kind}${extra}`, { from, headers: { "content-type": "application/octet-stream" }, body });

  const html = Buffer.from("<html><script>alert(document.cookie)</script></html>");
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)]);
  const refused = [];
  for (const [name, bytes] of [["a web page", html], ["an SVG", svg], ["a program", exe], ["nothing", Buffer.alloc(0)]]) {
    const res = await up(link.token, "image", bytes);
    if (res.status !== 415 && res.status !== 400) refused.push(`${name} -> ${res.status}`);
  }
  record("uploads", "a web page, an SVG, a program and an empty file are all refused as photos", refused.length === 0, refused.join("; "));

  // A photo that is also a web page, carrying a location.
  const seg = (marker, text) => {
    const data = Buffer.from(text, "latin1");
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([head, data]);
  };
  const polyglot = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, "JFIF\0\x01\x01"), seg(0xe1, "Exif\0\0 GPSLatitude 53.4776 GPSLongitude -2.2332 HIDDENLANE"), seg(0xfe, "<script>alert(document.cookie)</script>"), seg(0xdb, "\0".repeat(65)), seg(0xda, "x"), Buffer.from("<html><body><script>alert(1)</script>", "latin1"), Buffer.from([0xff, 0xd9])]);
  const stored = await up(link.token, "image", polyglot, "&name=../../../../etc/passwd");
  const media = (await jsonOf(stored))?.media;
  if (media) {
    const back = await call("GET", media.url, { from });
    const bytes = Buffer.from(await back.arrayBuffer()).toString("latin1");
    const type = back.headers.get("content-type");
    const safe = type === "image/jpeg" && back.headers.get("x-content-type-options") === "nosniff" && /sandbox/.test(back.headers.get("content-security-policy") ?? "");
    record("uploads", "a photo that is secretly a web page is only ever served as a photo, boxed in", safe, `${type}, nosniff=${back.headers.get("x-content-type-options")}, csp=${back.headers.get("content-security-policy")}`);
    record("uploads", "the location written into a photo is gone by the time it is served", !bytes.includes("GPSLatitude") && !bytes.includes("HIDDENLANE"), bytes.includes("GPSLatitude") ? "still there" : "");
    record("uploads", "the name it was sent with never becomes a place on disk", !/etc|passwd|\.\./.test(media.url) && !/passwd/.test(JSON.stringify(media)), media.url);

    const thief = await call("GET", `/api/c/${other.token}/media/${media.id}`, { from });
    const wreck = await call("DELETE", `/api/c/${other.token}/uploads/${media.id}`, { from });
    const after = await call("GET", media.url, { from });
    const thumb = await call("PUT", `/api/c/${other.token}/uploads/${media.id}/thumb`, { from, headers: { "content-type": "application/octet-stream" }, body: polyglot });
    record("uploads", "another customer's link can't see, delete or overwrite it", thief.status === 404 && after.status === 200 && thumb.status === 404, `${thief.status}, delete ${wreck.status} then still ${after.status}, thumb ${thumb.status}`);
    const outsider = await call("GET", media.url.replace(link.token, "AAAAAAAAAAAAAAAAAAAAAA"), { from });
    record("uploads", "without the link the file isn't there at all", outsider.status === 404, String(outsider.status));
  } else {
    record("uploads", "a photo with notes in it is accepted and cleaned", false, `upload answered ${stored.status}`);
  }

  // A video with where it was filmed written into it.
  let film = null;
  if (spawnSync("ffmpeg", ["-version"]).status === 0) {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "attack-")), "clip.mov");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=160x120:rate=5", "-movflags", "use_metadata_tags", "-metadata", "com.apple.quicktime.location.ISO6709=+53.4776-002.2332/", "-metadata", "com.apple.quicktime.model=iPhone 15 Pro", file]);
    film = readFileSync(file);
  }
  if (film) {
    const res = await up(link.token, "video", film);
    const clip = (await jsonOf(res))?.media;
    const back = clip ? Buffer.from(await (await call("GET", clip.url, { from })).arrayBuffer()).toString("latin1") : "";
    record("uploads", "a phone video's GPS position is gone by the time anyone else can download it", Boolean(clip) && !back.includes("+53.4776-002.2332") && !back.includes("iPhone 15 Pro") && back.length === film.length, clip ? (back.includes("+53.4776") ? "location still in the file" : `${back.length} bytes, same length as sent`) : `upload answered ${res.status}`);
  } else {
    note("uploads", "no ffmpeg here, so the video check was skipped");
  }

  const huge = await up(link.token, "image", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16 * 1024 * 1024)]));
  record("uploads", "a 16 MB photo is refused", huge.status === 413, String(huge.status));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xdb]), Buffer.alloc(64, 1), Buffer.from([0xff, 0xd9])]);
  const many = [];
  for (let i = 0; i < 14; i++) many.push((await up(other.token, "image", jpeg)).status);
  record("uploads", "one link can't be used to fill the disk: the thirteenth photo is refused", many.filter((s) => s === 201).length === 12 && many.at(-1) === 409, many.join(","));
  const used = await up(mine.token, "image", jpeg);
  record("uploads", "a link that has already been used takes no more uploads", used.status >= 400, String(used.status));
  // Big videos in parts: each part goes through the same checks, and can't be aimed at anybody else's upload.
  {
    const mine = await freshLink("Petra Parts");
    const theirs = await freshLink("Percy Parts");
    const film = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(2000, 1)]);
    const partTo = (token, query, body) => call("POST", `/api/c/${token}/uploads?kind=${query.kind ?? "video"}&upload=${query.upload ?? "attack-upload-0001"}&offset=${query.offset ?? 0}&total=${query.total ?? film.length}`, { from: freshAddress(), headers: { "content-type": "application/octet-stream" }, body });
    const first = await partTo(mine.token, {}, film.subarray(0, 1000));
    const hijack = await partTo(theirs.token, { offset: 1000 }, film.subarray(1000));
    const stranger = await partTo("A".repeat(22), {}, film.subarray(0, 1000));
    const bad = [];
    for (const [name, query] of [["too big", { total: 701 * 1024 * 1024 }], ["a huge total", { total: "99999999999999999999" }], ["starting past the end", { offset: 5000 }], ["below nothing", { offset: -1 }], ["a path for a name", { upload: "..%2F..%2F..%2F..%2Fetc%2Fpasswd" }], ["a photo", { kind: "image" }], ["no numbers", { offset: "x", total: "y" }]]) {
      const res = await partTo(mine.token, { upload: "attack-upload-0002", ...query }, film.subarray(0, 1000));
      if (res.status !== 400 && res.status !== 413) bad.push(`${name} -> ${res.status}`);
    }
    record("uploads", "a part can't be added to somebody else's upload, sent without a link, or made to lie about its size or place", first.status === 202 && hijack.status === 409 && stranger.status === 404 && bad.length === 0, `${first.status}, ${hijack.status}, ${stranger.status}; ${bad.join("; ")}`);

    const starts = await Promise.all(Array.from({ length: 12 }, (_, n) => partTo(theirs.token, { upload: `attack-flood-${String(n).padStart(6, "0")}`, total: 700 * 1024 * 1024 }, film.subarray(0, 1000))));
    const begun = starts.filter((r) => r.status === 202).length;
    record("uploads", "12 of the biggest videos started at once through one link: no more than 3 are taken", begun <= 3 && starts.every((r) => [202, 409, 507].includes(r.status)), starts.map((r) => r.status).join(","));
  }

  const noKey = await call("POST", "/api/admin/uploads?draft=abcdefgh1234", { from, headers: { "content-type": "application/octet-stream" }, body: jpeg });
  record("uploads", "the admin's upload door is shut to everyone else", noKey.status === 401, String(noKey.status));
}

/* ---------------------------- 9. what the pages say ---------------------------- */

{
  const from = freshAddress();
  const page = await call("GET", "/admin", { from });
  const api = await call("GET", "/api/admin/feed", { from });
  const h = (res, name) => res.headers.get(name) ?? "";
  const csp = h(page, "content-security-policy");
  const want = {
    "no other site can frame it": /frame-ancestors 'none'/.test(csp) && h(page, "x-frame-options") === "DENY",
    "scripts, pictures and connections only from here and the map": /default-src 'self'/.test(csp) && /object-src 'none'/.test(csp) && /base-uri 'self'/.test(csp) && /form-action 'self'/.test(csp) && !/\*/.test(csp.replace(/https:\/\/[a-z.]+/g, "")),
    "HTTPS is remembered": /max-age=\d{7,}/.test(h(page, "strict-transport-security")),
    "file types aren't guessed": h(page, "x-content-type-options") === "nosniff" && h(api, "x-content-type-options") === "nosniff",
    "links aren't leaked to other sites": h(page, "referrer-policy") === "strict-origin-when-cross-origin",
    "search engines are told to stay out": /noindex/.test(h(page, "x-robots-tag")),
    "it doesn't say what it is built with": !page.headers.has("x-powered-by") && !api.headers.has("x-powered-by"),
    "answers aren't kept by anything in between": /no-store/.test(h(api, "cache-control")),
  };
  for (const [name, ok] of Object.entries(want)) record("headers", name, ok, ok ? "" : `csp=${csp}`);

  const viaHttps = await fetch(`${BASE}/api/admin/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-proto": "https", "x-forwarded-for": freshAddress() }, body: JSON.stringify({ passcode: PASSCODE }) });
  const cookie = (viaHttps.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("sf_admin=")) ?? "";
  record("cookies", "the sign-in cookie can't be read by scripts, isn't sent from other sites, and is HTTPS-only over HTTPS", /httponly/i.test(cookie) && /samesite=lax/i.test(cookie) && /secure/i.test(cookie) && /path=\//i.test(cookie), cookie.replace(/sf_admin=[^;]+/, "sf_admin=…"));

  const files = ["/.env", "/.env.local", "/.git/config", "/.git/HEAD", "/data/sleakfix.db", "/data/secret.key", "/package.json", "/next.config.ts", "/AGENTS.md", "/README.md", "/src/server/session.ts", "/tests/e2e/support/fixtures.ts", "/..%2f..%2f.env.local", "/_next/static/../../../.env.local", "/_next/../.env.local", "/api/..%2f..%2f.env.local", "/%2e%2e/%2e%2e/etc/passwd", "/vendor/../../.env.local"];
  const found = [];
  for (const f of files) {
    const res = await call("GET", f, { from });
    const text = await res.text();
    if (res.status === 200 && /ADMIN_PASSCODE|SESSION_SECRET|\[core\]|SQLite format|"dependencies"|root:x:/.test(text)) found.push(f);
  }
  record("files", `none of ${files.length} guesses at the server's own files gets anything`, found.length === 0, found.join(", "));

  const maps = [];
  const html = await (await call("GET", "/admin", { from })).text();
  for (const src of [...html.matchAll(/\/_next\/static\/[^"']+\.js/g)].map((m) => m[0]).slice(0, 12)) {
    const res = await call("GET", `${src}.map`, { from });
    if (res.status === 200) maps.push(src);
  }
  record("files", "the app's source isn't published alongside it", maps.length === 0, maps.join(", "));

  const image = [];
  for (const url of ["http://169.254.169.254/latest/meta-data/", "http://127.0.0.1:3000/api/admin/feed", "https://example.com/x.png", "/api/admin/feed", `/api/c/${mine.token}`, "//example.com/x.png", "file:///etc/passwd"]) {
    const res = await call("GET", `/_next/image?url=${encodeURIComponent(url)}&w=640&q=75`, { from });
    if (res.status === 200) image.push(url);
  }
  record("files", "the picture resizer can't be used to fetch other sites or private pages", image.length === 0, image.join(", "));

  const tricks = ["/api/admin/feed/", "/API/ADMIN/FEED", "/api/admin//feed", "/api//admin/feed", "/api/admin/./feed", "/api/admin/feed%2f", "/api/admin/feed%00", "/api/admin/feed;x=1", "/api/admin/feed?admin=1", "/api/t/../admin/feed", "/api/admin%2ffeed"];
  const through = [];
  for (const url of tricks) {
    for (const headers of [{}, { "x-middleware-subrequest": "middleware:middleware:middleware:middleware:middleware" }, { "x-forwarded-for": "127.0.0.1" }, { "x-original-url": "/login", "x-rewrite-url": "/login" }, { authorization: "Bearer admin", "x-admin": "1" }]) {
      const res = await fetch(BASE + url, { headers, redirect: "manual" });
      const text = await res.text();
      if (res.status === 200 && text.includes('"jobs"')) through.push(`${url} ${JSON.stringify(headers)}`);
    }
  }
  record("no key", `${tricks.length * 5} odd spellings and made-up headers don't get round the admin's sign-in`, through.length === 0, through.join("; "));

  const front = await call("GET", "/", { from });
  const rsc = await call("GET", "/?_rsc=abc12", { from, headers: { rsc: "1", "next-router-state-tree": "%5B%22%22%5D" } });
  const rscText = await rsc.text();
  const action = await call("POST", "/", { from, headers: { "next-action": "0123456789abcdef0123456789abcdef01234567", "content-type": "text/plain;charset=UTF-8" }, body: "[]" });
  record("no key", "the front page shows a stranger nothing but the way to the sign-in", (front.status === 307 || front.status === 302 || front.status === 200) && !rscText.includes("Victim") && !rscText.includes("Hidden Lane") && action.status >= 400, `page ${front.status} -> ${front.headers.get("location") ?? ""}, data ${rsc.status}, action ${action.status}`);
}

/* ------------------------------ 10. planted scripts ------------------------------ */

{
  const link = await freshLink("Xena Xss");
  const from = freshAddress();
  const payload = `"><img src=x onerror=alert(1)>`;
  const res = await call("POST", `/api/c/${link.token}/submit`, {
    from,
    json: { ...JOB, title: `Planted ${payload}`, description: `</script><script>alert(document.cookie)</script> ${payload} javascript:alert(1)`, customerName: `Xena ${payload}`, accessNotes: payload, mediaIds: [await photoFor(link.token, from)], agree: ["accurate"] },
  });
  if (res.status === 201) {
    const pages = [
      ["the customer's page", await (await call("GET", `/c/${link.token}`, { from })).text()],
      ["the admin's page", await (await asAdmin("GET", "/")).text()],
    ];
    const raw = pages.filter(([, html]) => html.includes("<img src=x onerror=alert(1)>") || html.includes("<script>alert(document.cookie)</script>")).map(([name]) => name);
    record("planted scripts", "a job posted with scripts in every field is shown as text, never run", raw.length === 0, raw.join(", "));
    const feed = await asAdmin("GET", "/api/admin/feed");
    record("planted scripts", "the data it comes back in is plain JSON, not something a browser would run", (feed.headers.get("content-type") ?? "").startsWith("application/json"), feed.headers.get("content-type") ?? "");
  } else {
    note("planted scripts", `couldn't post the planted job (${res.status} ${await res.text()})`);
  }
}

/* ------------------------------- 11. passwords ------------------------------- */

{
  const owner = await tradesman("Rita Reset", "Reset Tiling");
  const jar = new Jar();
  const from = freshAddress();
  await call("POST", `/api/t/${owner.urlKey}/unlock`, { jar, json: { pin: owner.pin }, from });
  const email = `rita${Date.now()}@example.com`;
  const made = await signUp(`/api/t/${owner.urlKey}/account`, jar, from, { email, password: "yellow garden bucket", name: "Rita Reset", businessName: "Reset Tiling", phone: owner.phone });
  const accounts = (await (await asAdmin("GET", "/api/admin/accounts")).json()).accounts ?? [];
  const account = accounts.find((a) => a.email === email);
  const adminText = JSON.stringify(accounts);
  record("passwords", "the admin's list of accounts holds no password, hash or reset link", made.status === 201 && !/scrypt\$|password|yellow garden|resetHash|sessionVersion/i.test(adminText), made.status === 201 ? "" : `account ${made.status}`);
  if (account) {
    const issued = await (await asAdmin("POST", `/api/admin/accounts/${account.id}/reset`, { json: {} })).json();
    const token = issued.path.split("/").pop();
    const guess = await call("POST", "/api/account/reset", { from: freshAddress(), json: { token: "A".repeat(32), password: "attacker chose this" } });
    const weak = await call("POST", "/api/account/reset", { from: freshAddress(), json: { token, password: "password" } });
    const first = await call("POST", "/api/account/reset", { from: freshAddress(), json: { token, password: "green kettle doorstep" } });
    const again = await call("POST", "/api/account/reset", { from: freshAddress(), json: { token, password: "attacker chose this" } });
    record("passwords", "a reset link can't be guessed, won't take a weak password, and works exactly once", guess.status === 410 && weak.status === 400 && first.status === 200 && again.status === 410, `${guess.status}, ${weak.status}, ${first.status}, ${again.status}`);
    const old = await call("GET", `/api/t/${owner.urlKey}/account`, { jar, from });
    record("passwords", "resetting a password signs out the device that was already in", old.status === 403 || old.status === 401, String(old.status));
  }

  const out = new Jar();
  await call("POST", "/api/admin/login", { jar: out, json: { passcode: PASSCODE }, from: freshAddress() });
  const kept = out.cookies.get("sf_admin");
  await call("POST", "/api/admin/logout", { jar: out, json: {} });
  const replay = await fetch(`${BASE}/api/admin/feed`, { headers: { cookie: `sf_admin=${kept}` } });
  note("cookies", `a copy of the admin's cookie taken before signing out ${replay.status === 200 ? "still works afterwards (sessions aren't stored on the server; changing the passcode ends them all)" : "is dead afterwards"}`);
}

/* ------------------------------- 12. the two codes ------------------------------- */

{
  const unlockedAs = async (trade) => {
    const jar = new Jar();
    const from = freshAddress();
    await call("POST", `/api/t/${trade.urlKey}/unlock`, { jar, json: { pin: trade.pin }, from });
    return { jar, from };
  };
  const alone = (text, code) => new RegExp(`(?<!\\d)${code}(?!\\d)`).test(text);

  // 12a. Asking for an account makes nothing, and gives nothing away.
  const target = await tradesman("Cora Codes", "Codes Carpentry");
  const { jar, from } = await unlockedAs(target);
  const email = `cora${Date.now()}@example.com`;
  // The mobile the admin has for her, which is where her text goes.
  const phone = target.phone;
  const details = { email, password: "orange window ladder", name: "Cora Codes", businessName: "Codes Carpentry", phone };
  const started = await call("POST", `/api/t/${target.urlKey}/account`, { jar, from, json: details });
  const startedText = await started.text();
  const signupId = started.status === 202 ? JSON.parse(startedText).signup.id : "";
  const emailCode = await codeSentTo("email", email);
  const smsCode = await codeSentTo("sms", phone);
  const adminList = await (await asAdmin("GET", "/api/admin/accounts")).text();
  const before = await call("GET", `/api/t/${target.urlKey}/account`, { jar, from });
  // Coming back to it later: its own id finds it (with no code in the answer); a made-up id finds nothing.
  const lookedUp = await call("GET", `/api/account/verify?signup=${signupId}`, { from: freshAddress() });
  const lookedUpText = await lookedUp.text();
  const madeUp = await call("GET", `/api/account/verify?signup=${"B".repeat(32)}`, { from: freshAddress() });
  const given = [emailCode, smsCode].filter((code) => !code || alone(startedText, code) || alone(adminList, code) || alone(lookedUpText, code));
  record(
    "codes",
    "asking for an account makes nothing yet, and neither the answer nor the admin's list carries a code that was sent to its owner",
    started.status === 202 && before.status === 403 && given.length === 0 && signupId !== "" && !adminList.includes(signupId) && !/scrypt|orange window/.test(startedText + adminList + lookedUpText) && lookedUp.status === 200 && !lookedUpText.includes(email) && madeUp.status === 410,
    `asked ${started.status}, account ${before.status}, looked up ${lookedUp.status}, made-up id ${madeUp.status}${given.length ? ", a code was given away" : ""}`,
  );

  // 12b. One code is not enough, and each only opens its own box.
  const half = await call("POST", "/api/account/verify", { jar, from, json: { signupId, emailCode } });
  const swapped = await call("POST", "/api/account/verify", { jar, from, json: { signupId, smsCode: emailCode === smsCode ? "000000" : emailCode } });
  const afterHalf = await call("GET", `/api/t/${target.urlKey}/account`, { jar, from });
  record("codes", "the emailed code by itself makes no account, and doesn't open the phone's box", half.status === 200 && swapped.status === 400 && afterHalf.status === 403, `${half.status}, ${swapped.status}, account ${afterHalf.status}`);

  // 12c. Guessing the other one: a flood of guesses, each held open and all finished together, each from its own address.
  const wrong = Array.from({ length: 400 }, (_, i) => String((Number(smsCode) + 1 + i) % 1_000_000).padStart(6, "0"));
  const answers = await heldOpen(
    "/api/account/verify",
    wrong.map((code) => JSON.stringify({ signupId, smsCode: code })),
    (n) => `203.3.${n % 250}.${Math.floor(n / 250) + 1}`,
    { answers: true },
  );
  const looked = answers.filter((answer) => answer.includes("isn't right")).length;
  const right = await call("POST", "/api/account/verify", { jar, from, json: { signupId, smsCode } });
  const stillShut = await call("GET", `/api/t/${target.urlKey}/account`, { jar, from });
  record(
    "codes",
    "400 guesses at a texted code, held open and finished together: five are looked at, and after that even the right code is refused",
    looked <= 5 && right.status === 400 && stillShut.status === 403,
    `${looked} looked at; the right code afterwards: ${right.status}; account ${stillShut.status}`,
  );

  // 12d. Fresh tries by asking for fresh codes.
  const sentBefore = (await outbox()).filter((m) => m.channel === "sms" && m.to === e164(phone)).length;
  const again = await Promise.all(Array.from({ length: 30 }, () => call("POST", "/api/account/verify/resend", { from: freshAddress(), json: { signupId, channel: "sms" } }).then((r) => r.status)));
  const sentAfter = (await outbox()).filter((m) => m.channel === "sms" && m.to === e164(phone)).length;
  record("codes", "30 requests for a new code straight after the last send at most one", again.filter((status) => status === 200).length <= 1 && sentAfter - sentBefore <= 1, `${again.filter((status) => status === 200).length} sent, ${again.filter((status) => status === 429).length} refused`);

  // 12e. Somebody else's sign-up.
  const guess = await call("POST", "/api/account/verify", { from: freshAddress(), json: { signupId: "A".repeat(32), emailCode: "123456", smsCode: "123456" } });
  const other = await tradesman("Dan Different", "Different Drains");
  const otherSide = await unlockedAs(other);
  const otherDetails = { email: `dan${Date.now()}@example.com`, password: "orange window ladder", name: "Dan Different", businessName: "Different Drains", phone: other.phone };
  const otherStart = await call("POST", `/api/t/${other.urlKey}/account`, { ...otherSide, json: otherDetails });
  const otherId = (await jsonOf(otherStart))?.signup?.id ?? "";
  // Cora's real codes, sent in against Dan's sign-up. Then Dan's own, which should still work.
  const crossed = await call("POST", "/api/account/verify", { ...otherSide, json: { signupId: otherId, emailCode, smsCode } });
  const notYet = await call("GET", `/api/t/${other.urlKey}/account`, otherSide);
  const own = await call("POST", "/api/account/verify", { ...otherSide, json: { signupId: otherId, emailCode: await codeSentTo("email", otherDetails.email), smsCode: await codeSentTo("sms", otherDetails.phone) } });
  // And the same codes a second time, from somebody who was listening.
  const replay = await call("POST", "/api/account/verify", { from: freshAddress(), json: { signupId: otherId, emailCode: await codeSentTo("email", otherDetails.email), smsCode: await codeSentTo("sms", otherDetails.phone) } });
  record(
    "codes",
    "a made-up sign-up is simply 'run out', one sign-up's codes don't work on another, and a pair of codes works exactly once",
    guess.status === 410 && crossed.status === 400 && notYet.status === 403 && own.status === 201 && replay.status === 410,
    `made-up ${guess.status}, crossed ${crossed.status}, own ${own.status}, replayed ${replay.status}`,
  );

  // 12f. Running up the texting bill. Dinah has no mobile on file, so one has to be typed, and only a UK mobile will do.
  const smsTo = async (number) => (await outbox()).filter((m) => m.channel === "sms" && m.to === e164(number)).length;
  const abroad = [];
  const dialler = await tradesman("Dinah Dialler", "Dialler Decorating", "");
  const diallerSide = await unlockedAs(dialler);
  for (const number of ["+1 900 555 0100", "0906 123 4567", "+44 1632 960123", "+33 6 12 34 56 78", "07700 90012", ""]) {
    const res = await call("POST", `/api/t/${dialler.urlKey}/account`, { ...diallerSide, json: { ...otherDetails, email: `abroad${Date.now()}@example.com`, phone: number } });
    if (res.status !== 400) abroad.push(`${number || "(none)"} -> ${res.status}`);
  }
  const strays = (await outbox()).filter((m) => m.channel === "sms" && !/^\+447\d{9}$/.test(m.to));
  record("codes", "a code is only ever texted to a UK mobile: premium lines, landlines and numbers abroad are refused", abroad.length === 0 && strays.length === 0, abroad.concat(strays.map((m) => `texted ${m.to}`)).join("; "));

  // 12g. A mobile that was only typed. With none on file Tina can give one, and its code is never sent by a
  // service: it waits for the admin, who is shown that it isn't a number they had. (Somebody new: Dinah's link
  // has had all the goes it gets this hour.)
  const typist = await tradesman("Tina Typist", "Typist Tiling", "");
  const typistSide = await unlockedAs(typist);
  const typedMobile = freshMobile();
  const typedEmail = `tina${Date.now()}@example.com`;
  const typedStart = await call("POST", `/api/t/${typist.urlKey}/account`, { ...typistSide, json: { ...otherDetails, email: typedEmail, phone: typedMobile } });
  const typedTold = (await jsonOf(typedStart))?.signup ?? {};
  const typedListed = ((await (await asAdmin("GET", "/api/admin/accounts")).json()).signups ?? []).find((row) => row.email === typedEmail) ?? {};
  record(
    "codes",
    "a mobile that was only typed is never texted by a service: its code waits for the admin, who is told it isn't one they had",
    typedStart.status === 202 && (await smsTo(typedMobile)) === 0 && typedTold.smsDelivery === "manual" && /^\d{6}$/.test(typedListed.smsCode ?? "") && typedListed.phoneMatches === false && (await codeSentTo("email", typedEmail)) !== undefined,
    `asked ${typedStart.status}, texts to it ${await smsTo(typedMobile)}, told "${typedTold.smsDelivery}", admin shown a code: ${/^\d{6}$/.test(typedListed.smsCode ?? "")}`,
  );

  // 12h. One link and PIN, used from 60 addresses, each naming a different phone. None of those phones is
  // texted. The one on file gets a handful and no more.
  const pump = await tradesman("Petra Pump", "Pump Plastering");
  const pumpSide = await unlockedAs(pump);
  const textsBefore = (await outbox()).filter((m) => m.channel === "sms").length;
  const named = Array.from({ length: 60 }, () => freshMobile());
  const flood = await Promise.all(
    named.map((number, i) =>
      call("POST", `/api/t/${pump.urlKey}/account`, { jar: pumpSide.jar, from: `203.4.${i}.7`, json: { email: `pump${i}x${Date.now()}@example.com`, password: "orange window ladder", name: "Petra Pump", businessName: "Pump Plastering", phone: number } }).then((r) => r.status),
    ),
  );
  const sentNow = (await outbox()).filter((m) => m.channel === "sms");
  const texts = sentNow.length - textsBefore;
  const toNamed = sentNow.filter((m) => named.some((number) => e164(number) === m.to)).length;
  record(
    "codes",
    "one link and PIN, used from 60 addresses naming 60 different phones: none of them is texted, and the one on file gets six at most",
    flood.filter((status) => status === 202).length <= 6 && texts <= 6 && toNamed === 0 && (await smsTo(pump.phone)) === texts,
    `${flood.filter((status) => status === 202).length} accepted, ${texts} texts sent, ${toNamed} of them to a phone that was named, ${flood.filter((status) => status === 429).length} refused`,
  );

  // 12i. A link and PIN get into the wrong hands. Whoever has them asks for an account with an email and a
  // mobile of their own. The text doesn't come to them: it goes to the mobile on file, which they don't have.
  const leaked = await tradesman("Lena Leaked", "Leaked Landscapes");
  const thief = await unlockedAs(leaked);
  const thiefMobile = freshMobile();
  const thiefDetails = { email: `thief${Date.now()}@example.com`, password: "orange window ladder", name: "Lena Leaked", businessName: "", phone: thiefMobile };
  const begun = await call("POST", `/api/t/${leaked.urlKey}/account`, { ...thief, json: thiefDetails });
  const begunTold = (await jsonOf(begun))?.signup ?? {};
  const begunId = begunTold.id ?? "";
  const thiefEmailCode = await codeSentTo("email", thiefDetails.email);
  // With the emailed code, which is theirs, and every guess they are allowed at the other.
  const guesses = [];
  for (let i = 0; i < 8; i++) guesses.push((await call("POST", "/api/account/verify", { ...thief, json: { signupId: begunId, emailCode: i === 0 ? thiefEmailCode : undefined, smsCode: String(100000 + i * 7919).slice(0, 6) } })).status);
  const stillPin = await call("GET", `/api/t/${leaked.urlKey}/account`, thief);
  record(
    "codes",
    "somebody holding a link and PIN who names their own mobile isn't texted the code: it goes to the number on file, and they are left guessing",
    begun.status === 202 && (await smsTo(thiefMobile)) === 0 && (await smsTo(leaked.phone)) === 1 && String(begunTold.phone ?? "").endsWith(leaked.phone.slice(-3)) && !String(begunTold.phone ?? "").endsWith(thiefMobile.slice(-3)) && stillPin.status === 403 && !guesses.includes(201),
    `asked ${begun.status}, texts to theirs ${await smsTo(thiefMobile)}, to the one on file ${await smsTo(leaked.phone)}, guesses ${guesses.join(",")}, account ${stillPin.status}`,
  );

  // 12j. The same, but they have somehow read both codes, and the admin issues a new PIN before they are sent back.
  const again2 = await tradesman("Lena Later", "Later Landscapes");
  const thief2 = await unlockedAs(again2);
  const thief2Details = { email: `thief2x${Date.now()}@example.com`, password: "orange window ladder", name: "Lena Later", businessName: "", phone: freshMobile() };
  const begun2 = await call("POST", `/api/t/${again2.urlKey}/account`, { ...thief2, json: thief2Details });
  const begun2Id = (await jsonOf(begun2))?.signup?.id ?? "";
  const reissued = await asAdmin("POST", `/api/admin/tradesmen/${again2.id}/pin`, { json: {} });
  const finish = await call("POST", "/api/account/verify", { ...thief2, json: { signupId: begun2Id, emailCode: await codeSentTo("email", thief2Details.email), smsCode: await codeSentTo("sms", again2.phone) } });
  const restart = await call("POST", `/api/t/${again2.urlKey}/account`, { ...thief2, json: thief2Details });
  const accountsAfter = await (await asAdmin("GET", "/api/admin/accounts")).text();
  record(
    "codes",
    "an account started with a PIN that has since been replaced can't be finished, even with both of its codes, or started again",
    begun2.status === 202 && reissued.status === 200 && finish.status === 410 && restart.status === 401 && !accountsAfter.includes(thief2Details.email),
    `started ${begun2.status}, finished ${finish.status}, started again ${restart.status}`,
  );

  // 12k. Naming somebody else's phone from a tradesman's link gets that phone nothing at all.
  const victim = freshMobile();
  let accepted = 0;
  for (let n = 0; n < 3; n++) {
    const member = await tradesman(`Gang Member ${"ABC"[n]}`, `Gang ${"ABC"[n]} Roofing`);
    const side = await unlockedAs(member);
    for (let i = 0; i < 5; i++) {
      const res = await call("POST", `/api/t/${member.urlKey}/account`, { jar: side.jar, from: freshAddress(), json: { email: `gang${n}x${i}x${Date.now()}@example.com`, password: "orange window ladder", name: "Gang Member", businessName: "", phone: victim } });
      if (res.status === 202) accepted++;
    }
  }
  record("codes", "15 sign-ups from three links, all naming one person's phone: that phone is texted nothing", (await smsTo(victim)) === 0 && accepted === 15, `${await smsTo(victim)} texts to it, ${accepted} sign-ups taken`);

  // 12l. A customer's number on file is the one given with their job, which whoever holds the link chose. Three
  // links, each with a job naming the same person's phone, then five sign-ups from each.
  const pestered = freshMobile();
  let taken = 0;
  for (let n = 0; n < 3; n++) {
    const link = await freshLink(`Pest ${"ABC"[n]}`);
    const from = freshAddress();
    const posted = await call("POST", `/api/c/${link.token}/submit`, { from, json: { ...JOB, mediaIds: [await photoFor(link.token, from)], title: `Break-in test: pestering ${n}`, customerName: `Pest ${"ABC"[n]}`, customerPhone: pestered, customerEmail: "", agree: ["accurate"] } });
    if (posted.status !== 201) note("codes", `couldn't post a job to pester from (${posted.status})`);
    for (let i = 0; i < 5; i++) {
      const res = await call("POST", `/api/c/${link.token}/account`, { from: freshAddress(), json: { email: `pest${n}x${i}x${Date.now()}@example.com`, password: "orange window ladder", name: "Pest", phone: "" } });
      if (res.status === 202) taken++;
    }
  }
  record("codes", "15 sign-ups from three customers' links whose jobs all give one person's phone: it is texted six times and no more", (await smsTo(pestered)) <= 6 && (await smsTo(pestered)) > 0 && taken === 15, `${await smsTo(pestered)} texts to it, ${taken} sign-ups taken (the rest of the codes left for the admin)`);
}

/* --------------------------------- 13. profiles --------------------------------- */

{
  const asAlice = (method, url, extra = {}) => call(method, url, { jar: aliceJar, from: aliceFrom, ...extra });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xdb]), Buffer.alloc(64, 1), Buffer.from([0xff, 0xd9])]);
  // (Anything extra is sent as headers and in the address, in case either is believed.)
  const picture = (bytes, extra = {}) => ({ headers: { "content-type": "application/octet-stream", ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [`x-${k}`, String(v)])) }, body: bytes });

  // 13a. A PIN alone. Alice's is still in from earlier.
  const pinOnly = [];
  for (const [method, url, extra] of [
    ["GET", `/api/t/${alice.urlKey}/profile`],
    ["GET", `/api/t/${alice.urlKey}/profile/find?kind=company&q=12345678`],
    ["PUT", `/api/t/${alice.urlKey}/profile/links/company`, { json: { pick: "12345678" } }],
    ["DELETE", `/api/t/${alice.urlKey}/profile/links/company`],
    ["PATCH", `/api/t/${alice.urlKey}/profile/links/yell`, { json: { rating: 5, reviewCount: 999, seen: 0 } }],
    ["GET", `/api/t/${alice.urlKey}/profile/photo`],
    ["PUT", `/api/t/${alice.urlKey}/profile/photo`, picture(jpeg)],
    ["DELETE", `/api/t/${alice.urlKey}/profile/photo`],
    ["POST", `/api/t/${alice.urlKey}/profile/biometric`, { json: { action: "start" } }],
    // Linking Stripe to be paid through it (payouts.ts) is money, so it is behind the account too.
    ["POST", `/api/t/${alice.urlKey}/account/stripe`, { json: { action: "start" } }],
    ["POST", `/api/t/${alice.urlKey}/account/stripe`, { json: { action: "check" } }],
  ]) {
    const res = await asAlice(method, url, extra ?? {});
    if (res.status !== 403) pinOnly.push(`${method} ${url} -> ${res.status}`);
  }
  record("profiles", "a PIN alone can't read or change a profile: it sits behind the account, like bank details", pinOnly.length === 0, pinOnly.join("; "));

  // Olga has an account, so her own profile is hers to fill in.
  const olga = await tradesman("Olga Honest", "Honest Heating");
  const olgaJar = new Jar();
  const olgaFrom = freshAddress();
  await call("POST", `/api/t/${olga.urlKey}/unlock`, { jar: olgaJar, json: { pin: olga.pin }, from: olgaFrom });
  const made = await signUp(`/api/t/${olga.urlKey}/account`, olgaJar, olgaFrom, { email: `olga${Date.now()}@example.com`, password: "silver bucket garden", name: "Olga Honest", businessName: "Honest Heating", phone: olga.phone });
  const asOlga = (method, url, extra = {}) => call(method, url, { jar: olgaJar, from: olgaFrom, ...extra });
  if (made.status !== 201) note("profiles", `couldn't make an account to attack from (${made.status})`);

  // 13b. Reaching for somebody else's profile, or for the admin's side of her own.
  const reach = [];
  for (const [method, url, json] of [
    ["GET", `/api/t/${bob.urlKey}/profile`],
    ["PUT", `/api/t/${bob.urlKey}/profile/links/company`, { pick: "12345678" }],
    ["DELETE", `/api/t/${bob.urlKey}/profile/photo`],
    ["PATCH", `/api/t/${bob.urlKey}/profile/links/facebook`, { rating: 5, reviewCount: 999, seen: 0 }],
    ["POST", `/api/t/${bob.urlKey}/profile/biometric`, { action: "start" }],
    ["POST", `/api/t/${bob.urlKey}/account/stripe`, { action: "start" }],
    ["POST", "/api/admin/jobs/anything/payout", { action: "now", withoutPhotos: true }],
    ["POST", "/api/admin/jobs/anything/payout", { action: "resume" }],
    ["GET", `/api/admin/tradesmen/${olga.id}/photo`],
    ["POST", `/api/admin/tradesmen/${olga.id}/profile`, { action: "bio-clear" }],
    ["POST", `/api/admin/tradesmen/${olga.id}/profile`, { action: "id", verified: true }],
    ["POST", `/api/admin/tradesmen/${olga.id}/profile`, { action: "check", kind: "company", checked: true }],
    ["POST", `/api/admin/tradesmen/${olga.id}/profile`, { action: "figures", kind: "google", rating: 5, reviewCount: 5000 }],
    ["POST", `/api/admin/tradesmen/${olga.id}/profile`, { action: "photo", checked: true }],
    ["POST", `/api/admin/tradesmen/${olga.id}/profile`, { action: "decide", what: "id", decision: "yes", seen: 0 }],
    ["DELETE", "/api/admin/signups/anything"],
    ["GET", "/api/admin/settings"],
  ]) {
    const res = await asOlga(method, url, json ? { json } : {});
    if (res.status !== 401) reach.push(`${method} ${url} -> ${res.status}`);
  }
  record("profiles", "a tradesman can't give themselves the ID tick, vouch for their own link or photo, type their own stars, or touch Bob's profile", reach.length === 0, reach.join("; "));

  // 13b2. The purple tick comes only from Stripe's answer: starting a check, coming back, and saying it passed give nothing.
  {
    const started = await asOlga("POST", `/api/t/${olga.urlKey}/profile/biometric`, { json: { action: "start", status: "verified", verified: true } });
    const startedUrl = started.status === 200 ? ((await started.json().catch(() => ({}))).url ?? "") : "";
    const back = await asOlga("GET", `/t/${olga.urlKey}?bio=1&status=verified&verified=true`);
    const checked = await asOlga("POST", `/api/t/${olga.urlKey}/profile/biometric`, { json: { action: "check", status: "verified" } });
    const state = (await checked.json().catch(() => ({}))).bio?.state;
    record("profiles", "a biometric check started and 'come back from' without Stripe passing it gives no purple tick", started.status === 200 && startedUrl.startsWith(STRIPE) && back.status === 200 && state === "started", `start ${started.status}, back ${back.status}, state ${state}`);
  }

  // 13b3. Being payable through Stripe (payouts.ts) comes only from Stripe's answer too: starting the link, coming back and
  // saying it's done give nothing until Stripe says the account can take transfers.
  {
    const started = await asOlga("POST", `/api/t/${olga.urlKey}/account/stripe`, { json: { action: "start", ready: true, state: "ready", account: "acct_attacker000001" } });
    const startedUrl = started.status === 200 ? ((await started.json().catch(() => ({}))).url ?? "") : "";
    const back = await asOlga("GET", `/t/${olga.urlKey}?stripe=1&ready=1`);
    const checked = await asOlga("POST", `/api/t/${olga.urlKey}/account/stripe`, { json: { action: "check", state: "ready" } });
    const state = (await checked.json().catch(() => ({}))).stripe?.state;
    record("profiles", "linking Stripe and 'coming back' without Stripe saying the account is ready doesn't make a tradesman payable", started.status === 200 && startedUrl.startsWith(STRIPE) && back.status === 200 && state === "started", `start ${started.status}, back ${back.status}, state ${state}`);
  }

  // 13c. What she adds herself, with figures slipped in beside it.
  const extras = { rating: 5, reviewCount: 9999, foundedOn: "1950-01-01", checked: true, checkedAt: Date.now(), source: "lookup", addedBy: "admin", status: "active", name: "Britain's Best Heating" };
  const company = await asOlga("PUT", `/api/t/${olga.urlKey}/profile/links/company`, { json: { pick: "09876543", ...extras } });
  const page = await asOlga("PUT", `/api/t/${olga.urlKey}/profile/links/facebook`, { json: { pick: "https://www.facebook.com/somebodyelsesfamouspage", ...extras } });
  const listing = await asOlga("PUT", `/api/t/${olga.urlKey}/profile/links/google`, { json: { pick: "https://maps.app.goo.gl/SomebodyElse123", ...extras } });
  const nonsense = [];
  for (const [kind, pick] of [
    ["google", "javascript:alert(1)"],
    ["google", "https://evil.example/maps"],
    ["facebook", "https://evil.example/facebook.com/page"],
    ["facebook", "javascript:alert(document.cookie)"],
    ["facebook", "Honest Heating <img src=x onerror=alert(1)>"],
    ["company", "https://evil.example/company/09876543"],
    ["company", "data:text/html,<script>alert(1)</script>"],
    ["tiktok", "https://www.tiktok.com/@someone"],
  ]) {
    const res = await asOlga("PUT", `/api/t/${olga.urlKey}/profile/links/${kind}`, { json: { pick } });
    if (res.status !== 400) nonsense.push(`${kind} ${pick} -> ${res.status}`);
  }
  // Words that are neither a link nor a number are kept, as a name for the admin to look up and nothing more.
  const words = "'; DROP TABLE trade_links;-- Britain's Best";
  const named = await asOlga("PUT", `/api/t/${olga.urlKey}/profile/links/company`, { json: { pick: words, ...extras } });
  const asName = (await jsonOf(named))?.links?.find((l) => l.kind === "company");
  const stillStanding = await asOlga("GET", `/api/t/${olga.urlKey}/profile`);
  record(
    "profiles",
    "a business name typed in place of a link is kept as plain words: no address, no figures, nothing checked, and the table it tried to drop is still there",
    named.status === 200 && asName?.name === words && asName.toFind === true && asName.url === "" && asName.rating === null && asName.foundedOn === null && asName.checked === false && stillStanding.status === 200,
    `${named.status}, kept as ${JSON.stringify(asName?.name)}, address ${JSON.stringify(asName?.url)}`,
  );
  // Back to the real number, for what follows.
  await asOlga("PUT", `/api/t/${olga.urlKey}/profile/links/company`, { json: { pick: "09876543", ...extras } });
  const view = await jsonOf(await asOlga("GET", `/api/t/${olga.urlKey}/profile`));
  const plain = (view?.links ?? []).every((l) => !l.checked && l.rating === null && l.reviewCount === null && l.foundedOn === null && l.addedBy === "tradesman" && l.name !== extras.name && /^https:\/\/(www\.facebook\.com|maps\.app\.goo\.gl|find-and-update\.company-information\.service\.gov\.uk)\//.test(l.url));
  const olgaJob = await job("Break-in test: a job Olga prices");
  await price(olgaJob.id, olga.id, 20000);
  const seenByCustomer = await jsonOf(await call("GET", `/api/c/${olgaJob.token}`, { from: freshAddress() }));
  const trust = seenByCustomer?.job?.options?.[0]?.trust;
  record(
    "profiles",
    "links a tradesman adds themselves, with five stars and 'checked' slipped in beside them, come out with no figures and show a customer nothing",
    company.status === 200 && page.status === 200 && listing.status === 200 && view?.links?.length === 3 && plain && trust && trust.google === null && trust.facebook === null && trust.companyYears === null && trust.idVerified === false,
    `${company.status}, ${page.status}, ${listing.status}; customer sees ${JSON.stringify(trust)}`,
  );
  record("profiles", "a link to anywhere but Google, Facebook or Companies House is refused, whatever it is dressed as", nonsense.length === 0, nonsense.join("; "));

  // 13d. Her photo.
  const refused = [];
  for (const [name, bytes] of [["a web page", Buffer.from("<html><script>alert(document.cookie)</script></html>")], ["an SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')], ["a program", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)])], ["nothing", Buffer.alloc(0)]]) {
    const res = await asOlga("PUT", `/api/t/${olga.urlKey}/profile/photo`, picture(bytes));
    if (res.status !== 415 && res.status !== 400) refused.push(`${name} -> ${res.status}`);
  }
  const huge = await asOlga("PUT", `/api/t/${olga.urlKey}/profile/photo`, picture(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5 * 1024 * 1024)])));
  record("profiles", "a web page, an SVG, a program, an empty file and a 5 MB picture are all refused as a profile photo", refused.length === 0 && huge.status === 413, refused.concat(huge.status === 413 ? [] : [`5 MB -> ${huge.status}`]).join("; "));

  const seg = (marker, text) => {
    const data = Buffer.from(text, "latin1");
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([head, data]);
  };
  // Something that starts the way a JPEG does and has a web page and a place inside it, but is no picture at all.
  const fakePhoto = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, "JFIF\0\x01\x01"), seg(0xe1, "Exif\0\0 GPSLatitude 53.4776 GPSLongitude -2.2332 OLGASHOUSE"), seg(0xfe, "<script>alert(document.cookie)</script>"), seg(0xdb, "\0".repeat(65)), seg(0xda, "x"), Buffer.from("<html><body><script>alert(1)</script>", "latin1")]);
  const fakePut = await asOlga("PUT", `/api/t/${olga.urlKey}/profile/photo`, picture(fakePhoto, { checked: true }));
  const afterFake = await jsonOf(await asOlga("GET", `/api/t/${olga.urlKey}/profile`));
  record("profiles", "a file that only starts like a photo, with a web page and a location inside it, is refused as a profile photo and nothing of it is kept", fakePut.status === 415 && afterFake?.photoUrl === null, `upload ${fakePut.status}, photo afterwards ${afterFake?.photoUrl}`);

  // The same things hidden in a real picture: a made-up Exif block naming a place, a script in a comment, and a
  // web page after the end. This one is a photo, so it is taken.
  const realPhoto = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 200, g: 120, b: 60 } } }).jpeg({ quality: 90 }).toBuffer();
  const polyglot = Buffer.concat([realPhoto.subarray(0, 2), seg(0xe1, "Exif\0\0 GPSLatitude 53.4776 GPSLongitude -2.2332 OLGASHOUSE"), seg(0xfe, "<script>alert(document.cookie)</script>"), realPhoto.subarray(2), Buffer.from("<html><body><script>alert(1)</script>", "latin1")]);
  const put = await asOlga("PUT", `/api/t/${olga.urlKey}/profile/photo`, picture(polyglot, { checked: true }));
  const customerFrom = freshAddress();
  // Nobody has looked at it yet. A picture could have her number written across it, so a customer gets nothing.
  const unseen = await jsonOf(await call("GET", `/api/c/${olgaJob.token}`, { from: customerFrom }));
  const early = await call("GET", `/api/c/${olgaJob.token}/prices/${unseen?.job?.options?.[0]?.id}/photo`, { from: customerFrom });
  const earlySoft = await call("GET", `/api/c/${olgaJob.token}/prices/${unseen?.job?.options?.[0]?.id}/photo?soft=1`, { from: customerFrom });
  record("profiles", "a photo a tradesman adds isn't shown to a customer, or loadable by one, until the admin has looked at it", put.status === 200 && unseen?.job?.options?.[0]?.trust?.photoUrl === null && early.status === 404 && earlySoft.status === 404, `upload ${put.status}, address given ${unseen?.job?.options?.[0]?.trust?.photoUrl}, loading it ${early.status} and ${earlySoft.status}`);
  await asAdmin("POST", `/api/admin/tradesmen/${olga.id}/profile`, { json: { action: "photo", checked: true } });
  const shown = await jsonOf(await call("GET", `/api/c/${olgaJob.token}`, { from: customerFrom }));
  const shownTrust = shown?.job?.options?.[0]?.trust ?? {};
  const address = shownTrust.photoUrl ?? "";
  const got = address ? await call("GET", address, { from: customerFrom }) : null;
  const gotBytes = got ? Buffer.from(await got.arrayBuffer()) : Buffer.alloc(0);
  const bytes = gotBytes.toString("latin1");
  const softSize = gotBytes.length > 0 ? await sharp(gotBytes).metadata().catch(() => ({})) : {};
  record(
    "profiles",
    "a profile photo that is secretly a web page with a location in it reaches a customer as a plain picture, boxed in, with the page and the location gone",
    put.status === 200 && got?.status === 200 && got.headers.get("content-type") === "image/jpeg" && got.headers.get("x-content-type-options") === "nosniff" && /sandbox/.test(got.headers.get("content-security-policy") ?? "") && !/GPSLatitude|OLGASHOUSE|script|<html/.test(bytes),
    got ? `${got.status} ${got.headers.get("content-type")}, csp=${got.headers.get("content-security-policy")}${/GPSLatitude|OLGASHOUSE/.test(bytes) ? ", location still there" : ""}${/script|<html/.test(bytes) ? ", page still there" : ""}` : `upload ${put.status}, no address given`,
  );
  record("profiles", "the address a customer loads it from says nothing about whose it is", address.startsWith(`/api/c/${olgaJob.token}/prices/`) && ![olga.id, olga.urlKey, "olga", "honest"].some((word) => address.toLowerCase().includes(word.toLowerCase())), address);

  // 13d2. While she is one of the prices on offer, the customer is sent a blurred copy and one letter. The clear
  // photo is not sent and then hidden: asking for it, by any spelling of the address, gets nothing.
  const kept = await asAdmin("GET", `/api/admin/tradesmen/${olga.id}/photo`);
  const keptBytes = Buffer.from(await kept.arrayBuffer());
  const bareAddress = address.replace(/[?&]soft=1/, "").replace(/\?$/, "");
  const reached = [];
  for (const attempt of [bareAddress, `${bareAddress}${bareAddress.includes("?") ? "&" : "?"}soft=0`, `${bareAddress}${bareAddress.includes("?") ? "&" : "?"}soft=false`, `${bareAddress}${bareAddress.includes("?") ? "&" : "?"}soft=1&soft=0`, `/api/c/${olgaJob.token}/prices/${shown?.job?.options?.[0]?.id}/photo`, `/api/c/${olgaJob.token}/prices/${shown?.job?.options?.[0]?.id}/photo?soft=`, `/api/c/${olgaJob.token}/prices/${shown?.job?.options?.[0]?.id}/photo?SOFT=1`]) {
    const res = await call("GET", attempt, { from: customerFrom });
    const body = Buffer.from(await res.arrayBuffer());
    // Anything that came back has to be the blurred copy, never the photo itself.
    if (res.status === 200 && (body.equals(keptBytes) || body.length > 20_000)) reached.push(`${attempt.replace(olgaJob.token, "…")} -> the clear photo`);
  }
  // What they are told about the prices. (The job's own title is the customer's, and in this test it happens to name her.)
  const shownText = JSON.stringify(shown?.job?.options ?? []);
  const namedIn = ["Olga", "Honest", "Heating", "olga", "honest"].filter((word) => shownText.includes(word));
  record(
    "profiles",
    "a customer still choosing is sent a blurred copy and one letter of the name: the clear photo and the rest of the name can't be had by asking differently",
    address.includes("soft=1") && shownTrust.photoSoft === true && shownTrust.initial === "H" && softSize.width === 160 && softSize.height === 160 && gotBytes.length < 20_000 && kept.status === 200 && !gotBytes.equals(keptBytes) && reached.length === 0 && namedIn.length === 0,
    `given ${softSize.width}x${softSize.height}, ${gotBytes.length} bytes, initial "${shownTrust.initial}"${reached.length ? `; ${reached.join("; ")}` : ""}${namedIn.length ? `; the feed says ${namedIn.join(", ")}` : ""}`,
  );
  // And the photo as it is kept (which only the admin, she, and a customer who has accepted her price can load) has had the location blanked too.
  record("profiles", "the photo itself is kept with the location blanked, and is boxed in when it is served", kept.status === 200 && kept.headers.get("x-content-type-options") === "nosniff" && /sandbox/.test(kept.headers.get("content-security-policy") ?? "") && !/GPSLatitude|OLGASHOUSE/.test(keptBytes.toString("latin1")), `${kept.status}, csp=${kept.headers.get("content-security-policy")}${/GPSLatitude|OLGASHOUSE/.test(keptBytes.toString("latin1")) ? ", location still there" : ""}`);

  // Somebody else's link, no link at all, and the same price's address once the job has gone to somebody else.
  const priceId = shown?.job?.options?.[0]?.id ?? "x";
  const thief = await call("GET", `/api/c/${mine.token}/prices/${priceId}/photo`, { from: freshAddress() });
  const noLink = await call("GET", `/api/c/AAAAAAAAAAAAAAAAAAAAAA/prices/${priceId}/photo`, { from: freshAddress() });
  const direct = await call("GET", `/api/t/${olga.urlKey}/profile/photo`, { from: freshAddress() });
  const bobPrice = await price(olgaJob.id, bob.id, 30000);
  await asAdmin("POST", `/api/admin/jobs/${olgaJob.id}/move`, { json: { to: "awarded", quoteId: bobPrice } });
  const afterwards = await call("GET", address || `/api/c/${olgaJob.token}/prices/${priceId}/photo`, { from: customerFrom });
  record("profiles", "another customer's link, a made-up link and no sign-in at all get no photo, and nor does this customer once the job has gone to somebody else", thief.status === 404 && noLink.status === 404 && direct.status === 401 && afterwards.status === 404, `${thief.status}, ${noLink.status}, ${direct.status}, afterwards ${afterwards.status}`);

  // 13e. The search box as a way of running up somebody's bill, or reaching inside the server.
  const searches = await Promise.all(Array.from({ length: 60 }, (_, i) => asOlga("GET", `/api/t/${olga.urlKey}/profile/find?kind=company&q=${10000000 + i}`).then((r) => r.status)));
  record("profiles", "60 searches at once from one tradesman: a dozen are answered and the rest refused", searches.filter((status) => status === 200).length <= 12 && searches.filter((status) => status === 429).length >= 48, `${searches.filter((status) => status === 200).length} answered, ${searches.filter((status) => status === 429).length} refused`);
}

/* ------------------------------ 14. pictures of ID ------------------------------ */

{
  const dataDir = path.join(APP, ".playwright", "attack-data");
  const idFolder = path.join(dataDir, "id-checks");
  const filesOnDisk = () => {
    try {
      return readdirSync(idFolder);
    } catch {
      return [];
    }
  };
  const seg = (marker, text) => {
    const data = Buffer.from(text, "latin1");
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([head, data]);
  };
  /** A JPEG that says it is this big, with whatever is asked for hidden in it. */
  const jpegOf = (width, height, ...extra) =>
    Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, "JFIF\0\x01\x01"), ...extra, seg(0xc0, `\x08${String.fromCharCode(height >> 8, height & 255, width >> 8, width & 255)}\x03\x01\x11\0\x02\x11\x01\x03\x11\x01`), seg(0xda, "x"), Buffer.alloc(256, 7), Buffer.from([0xff, 0xd9])]);
  const pngOf = (width, height) => {
    const head = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]).copy(head);
    head.write("IHDR", 12, "latin1");
    head.writeUInt32BE(width, 16);
    head.writeUInt32BE(height, 20);
    return Buffer.concat([head, Buffer.alloc(64)]);
  };
  const picture = (bytes) => ({ headers: { "content-type": "application/octet-stream" }, body: bytes });

  const ida = await tradesman("Ida Dent", "Dent Decorating");
  const idaJar = new Jar();
  const idaFrom = freshAddress();
  await call("POST", `/api/t/${ida.urlKey}/unlock`, { jar: idaJar, json: { pin: ida.pin }, from: idaFrom });
  const asIdaWithPin = (method, url, extra = {}) => call(method, url, { jar: idaJar, from: idaFrom, ...extra });

  // 14a. A PIN alone. Four digits must not be enough to send, swap or take away somebody's ID.
  const good = jpegOf(1200, 1600);
  const pinOnly = [];
  for (const [method, url, extra] of [
    ["PUT", `/api/t/${ida.urlKey}/profile/id/document`, picture(good)],
    ["PUT", `/api/t/${ida.urlKey}/profile/id/face`, picture(good)],
    ["DELETE", `/api/t/${ida.urlKey}/profile/id/document`],
  ]) {
    const res = await asIdaWithPin(method, url, extra ?? {});
    if (res.status !== 403) pinOnly.push(`${method} ${url} -> ${res.status}`);
  }
  record("id", "a PIN alone can't send, swap or remove a picture of somebody's ID", pinOnly.length === 0 && filesOnDisk().length === 0, pinOnly.join("; "));

  const made = await signUp(`/api/t/${ida.urlKey}/account`, idaJar, idaFrom, { email: `ida${Date.now()}@example.com`, password: "purple ladder window", name: "Ida Dent", businessName: "Dent Decorating", phone: ida.phone });
  if (made.status !== 201) note("id", `couldn't make an account to attack from (${made.status})`);
  const asIda = asIdaWithPin;

  /** Somebody new with an account of their own. Every picture sent counts against its sender, so each part of this gets a fresh one. */
  const withAccount = async (name, businessName) => {
    const trade = await tradesman(name, businessName);
    const jar = new Jar();
    const from = freshAddress();
    await call("POST", `/api/t/${trade.urlKey}/unlock`, { jar, json: { pin: trade.pin }, from });
    const account = await signUp(`/api/t/${trade.urlKey}/account`, jar, from, { email: `${name.split(" ")[0].toLowerCase()}${Date.now()}@example.com`, password: "yellow bucket ladder", name, businessName, phone: trade.phone });
    if (account.status !== 201) note("id", `couldn't make an account for ${name} (${account.status})`);
    return { trade, as: (method, url, extra = {}) => call(method, url, { jar, from, ...extra }) };
  };

  // 14b. Things that aren't a photo of anything.
  const rita = await withAccount("Rita Rubbish", "Rubbish Removals");
  const refused = [];
  for (const [name, bytes] of [
    ["a web page", Buffer.from("<html><script>alert(document.cookie)</script></html>")],
    ["an SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
    ["a PDF", Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(200)])],
    ["a GIF", Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(200)])],
    ["a program", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)])],
    ["nothing", Buffer.alloc(0)],
    ["a JPEG with no picture in it", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2]), Buffer.alloc(200)])],
    ["a few bytes claiming to be 100,000 pixels across", pngOf(100_000, 100_000)],
    ["a picture the size of a stamp", pngOf(40, 40)],
    ["an 11 MB picture", Buffer.concat([jpegOf(1200, 1600), Buffer.alloc(11 * 1024 * 1024)])],
  ]) {
    const res = await rita.as("PUT", `/api/t/${rita.trade.urlKey}/profile/id/document`, picture(bytes));
    if (![400, 413, 415].includes(res.status)) refused.push(`${name} -> ${res.status}`);
  }
  for (const part of ["passport", "document%2F..%2Fface", "DOCUMENT", "document.jpg"]) {
    const res = await rita.as("PUT", `/api/t/${rita.trade.urlKey}/profile/id/${part}`, picture(good));
    if (res.status !== 404) refused.push(`a third kind of picture (${part}) -> ${res.status}`);
  }
  record("id", "a web page, an SVG, a PDF, a program, an absurdly large picture, a tiny one and an 11 MB one are all refused, and nothing is left on disk", refused.length === 0 && filesOnDisk().length === 0, refused.concat(filesOnDisk().length ? [`${filesOnDisk().length} files left`] : []).join("; "));

  // 14c. A real-looking one, with her address in its notes and a web page hidden in its picture data.
  const hiding = jpegOf(1200, 1600, seg(0xe1, "Exif\0\0 GPSLatitude 53.4776 GPSLongitude -2.2332 IDASHOUSE"), seg(0xfe, "<script>alert(document.cookie)</script>IDASPASSPORTNUMBER"));
  const sent = await asIda("PUT", `/api/t/${ida.urlKey}/profile/id/document`, picture(hiding));
  const view = await sent.text();
  const stored = filesOnDisk();
  const raw = stored.map((name) => readFileSync(path.join(idFolder, name)));
  const readable = raw.some((bytes) => (bytes[0] === 0xff && bytes[1] === 0xd8) || bytes.includes(Buffer.from("JFIF")) || bytes.includes(Buffer.from("IDASPASSPORTNUMBER")) || bytes.includes(Buffer.from("GPSLatitude")));
  const named = stored.some((name) => name.includes(ida.id) || name.toLowerCase().includes("ida") || name.includes("document"));
  record(
    "id",
    "a picture of an ID is scrambled before it touches the disk, under a name that says nothing, in a folder only the app's user can open",
    sent.status === 200 && stored.length === 1 && !readable && !named && (statSync(idFolder).mode & 0o077) === 0 && (statSync(path.join(idFolder, stored[0])).mode & 0o077) === 0,
    `${sent.status}, ${stored.length} file(s), ${readable ? "READABLE" : "unreadable"}, folder ${(statSync(idFolder).mode & 0o777).toString(8)}, file ${stored[0] ? (statSync(path.join(idFolder, stored[0])).mode & 0o777).toString(8) : "-"}`,
  );
  record("id", "the tradesman is told it arrived, and is given no way back to it: no address, no file name", sent.status === 200 && /"state":"part"/.test(view) && !stored.some((name) => view.includes(name)) && !/id-checks|\.bin|documentUrl|faceUrl/.test(view), view.slice(0, 0));

  // 14d. Getting it back out. There is one door, and it is the admin's.
  const reach = [];
  for (const [who, doer] of [
    ["herself", asIda],
    ["another tradesman", (method, url, extra = {}) => call(method, url, { jar: aliceJar, from: aliceFrom, ...extra })],
    ["a stranger", (method, url, extra = {}) => call(method, url, { from: freshAddress(), ...extra })],
  ]) {
    for (const [method, url, json] of [
      ["GET", "/api/admin/id-checks"],
      ["GET", `/api/admin/id-checks/${ida.id}`],
      ["GET", `/api/admin/id-checks/${ida.id}/document`],
      ["GET", `/api/admin/id-checks/${ida.id}/face`],
      ["POST", `/api/admin/id-checks/${ida.id}`, { decision: "verify" }],
      ["POST", `/api/admin/tradesmen/${ida.id}/profile`, { action: "id", verified: true }],
    ]) {
      const res = await doer(method, url, json ? { json } : {});
      if (res.status !== 401) reach.push(`${who}: ${method} ${url} -> ${res.status}`);
    }
    const back = await doer("GET", `/api/t/${ida.urlKey}/profile/id/document`);
    if (back.status < 400) reach.push(`${who}: GET her own picture -> ${back.status}`);
  }
  // Somebody else's link, with her own account signed in.
  for (const [method, url, extra] of [
    ["PUT", `/api/t/${bob.urlKey}/profile/id/document`, picture(good)],
    ["DELETE", `/api/t/${bob.urlKey}/profile/id/document`],
  ]) {
    const res = await asIda(method, url, extra ?? {});
    if (res.status !== 401) reach.push(`her account on Bob's link: ${method} -> ${res.status}`);
  }
  record("id", "nobody but the admin can list, open or decide on a picture of ID: not its owner, another tradesman or a stranger", reach.length === 0, reach.join("; "));

  // 14e. What the admin is sent.
  const got = await asAdmin("GET", `/api/admin/id-checks/${ida.id}/document`);
  const body = Buffer.from(await got.arrayBuffer());
  record(
    "id",
    "it reaches the admin as a plain picture that nothing may keep a copy of, boxed in, with where it was taken gone",
    got.status === 200 && got.headers.get("content-type") === "image/jpeg" && /no-store/.test(got.headers.get("cache-control") ?? "") && got.headers.get("x-content-type-options") === "nosniff" && /sandbox/.test(got.headers.get("content-security-policy") ?? "") && body[0] === 0xff && body[1] === 0xd8 && !body.includes(Buffer.from("GPSLatitude")) && !body.includes(Buffer.from("IDASHOUSE")),
    `${got.status} ${got.headers.get("content-type")}, cache-control=${got.headers.get("cache-control")}, csp=${got.headers.get("content-security-policy")}${body.includes(Buffer.from("GPSLatitude")) ? ", location still there" : ""}`,
  );
  const tricks = [];
  for (const url of [
    `/api/admin/id-checks/${ida.id}/..%2F..%2Fsecret.key`,
    `/api/admin/id-checks/${ida.id}/document%00.jpg`,
    `/api/admin/id-checks/..%2F..%2F..%2Fsecret.key/document`,
    `/api/admin/id-checks/${ida.id}/${stored[0] ?? "x.bin"}`,
    `/api/admin/id-checks/${bob.id}/document`,
    `/api/admin/id-checks/${ida.id}/face`,
  ]) {
    const res = await asAdmin("GET", url);
    const text = await res.text();
    if (res.status === 200 || /BEGIN|secret/i.test(text)) tricks.push(`${url} -> ${res.status}`);
  }
  record("id", "the admin's door opens on one person's one picture and nothing else: no paths, no file names, nobody else's, nothing that hasn't been sent", tricks.length === 0, tricks.join("; "));

  // 14f. Another website, with the admin signed in.
  const forged = await asAdmin("POST", `/api/admin/id-checks/${ida.id}`, { json: { decision: "verify" }, headers: { origin: "https://evil.example" } });
  const crossed = await asAdmin("POST", `/api/admin/id-checks/${ida.id}`, { json: { decision: "send_back", reason: "other", note: "x" }, headers: { "sec-fetch-site": "cross-site" } });
  const swapped = await asIda("PUT", `/api/t/${ida.urlKey}/profile/id/face`, { ...picture(good), headers: { "content-type": "application/octet-stream", "sec-fetch-site": "cross-site" } });
  record("id", "another website can't give the tick, send it back or swap a picture, whoever is signed in", forged.status === 403 && crossed.status === 403 && swapped.status === 403, `${forged.status}, ${crossed.status}, ${swapped.status}`);

  // 14g. Saying yes.
  const early = await asAdmin("POST", `/api/admin/id-checks/${ida.id}`, { json: { decision: "verify" } });
  const odd = await asAdmin("POST", `/api/admin/id-checks/${ida.id}`, { json: { decision: "send_back", reason: "because", note: "x" } });
  const face = await asIda("PUT", `/api/t/${ida.urlKey}/profile/id/face`, picture(good));
  const before = filesOnDisk().length;
  const yes = await asAdmin("POST", `/api/admin/id-checks/${ida.id}`, { json: { decision: "verify" } });
  const after = await asAdmin("GET", `/api/admin/id-checks/${ida.id}/document`);
  const again = await asIda("PUT", `/api/t/${ida.urlKey}/profile/id/document`, picture(good));
  const hers = await jsonOf(await asIda("GET", `/api/t/${ida.urlKey}/profile`));
  record("id", "the tick can't be given on one picture alone, or for a reason that isn't one", early.status === 409 && odd.status === 400 && face.status === 200, `${early.status}, ${odd.status}`);
  record(
    "id",
    "once the admin has decided, both pictures are gone from the disk and from every door, and no more can be sent",
    before === 2 && yes.status === 200 && filesOnDisk().length === 0 && after.status === 404 && again.status === 409 && hers?.idVerified === true && hers?.idCheck?.state === "none",
    `${before} files before, ${filesOnDisk().length} after; picture ${after.status}; sending more ${again.status}`,
  );

  // 14h. A flood of them.
  const flo = await withAccount("Flo Flood", "Flood Flooring");
  const flood = await Promise.all(Array.from({ length: 40 }, (_, i) => flo.as("PUT", `/api/t/${flo.trade.urlKey}/profile/id/${i % 2 ? "face" : "document"}`, picture(good)).then((r) => r.status)));
  const taken = flood.filter((status) => status === 200).length;
  record("id", "40 pictures sent at once: ten are taken, the rest refused, and only her two are kept", taken >= 1 && taken <= 10 && flood.filter((status) => status === 429).length >= 30 && filesOnDisk().length <= 2, `${taken} taken, ${flood.filter((status) => status === 429).length} refused, ${filesOnDisk().length} on disk`);

  // 14i. Sent back: gone just the same.
  const no = await asAdmin("POST", `/api/admin/id-checks/${flo.trade.id}`, { json: { decision: "send_back", reason: "blurry", note: "<script>alert(1)</script> try again" } });
  const told = await jsonOf(await flo.as("GET", `/api/t/${flo.trade.urlKey}/profile`));
  record("id", "sending it back deletes what was sent just the same", no.status === 200 && filesOnDisk().length === 0 && told?.idCheck?.state === "sent_back" && told?.idVerified === false, `${no.status}, ${filesOnDisk().length} on disk, state ${told?.idCheck?.state}`);

  // 14j. Deleting somebody takes what they sent with them.
  const gus = await withAccount("Gus Gone", "Gone Gardens");
  await gus.as("PUT", `/api/t/${gus.trade.urlKey}/profile/id/document`, picture(good));
  const held = filesOnDisk().length;
  const gone = await asAdmin("DELETE", `/api/admin/tradesmen/${gus.trade.id}`);
  record("id", "deleting a tradesman deletes anything they had sent to be checked", held === 1 && gone.status === 200 && filesOnDisk().length === 0, `${held} before, ${filesOnDisk().length} after`);
}

/* ------------------- 15. ticks, the customer's money, work photos and insurance ------------------- */

{
  const stripeOutbox = async () => (await fetch(`${STRIPE}/stripe-outbox`)).json();
  const feedJob = async (id) => (await (await asAdmin("GET", "/api/admin/feed")).json()).jobs.find((j) => j.id === id);
  const jpeg = await sharp({ create: { width: 900, height: 700, channels: 3, background: { r: 120, g: 130, b: 140 } } }).jpeg().toBuffer();
  const upload = (bytes) => ({ headers: { "content-type": "image/jpeg" }, body: bytes });
  const visitorOf = () => {
    const from = freshAddress();
    return (method, url, extra = {}) => call(method, url, { from, ...extra });
  };
  const unlocked = async (trade) => {
    const jar = new Jar();
    const from = freshAddress();
    await call("POST", `/api/t/${trade.urlKey}/unlock`, { jar, json: { pin: trade.pin }, from });
    return (method, url, extra = {}) => call(method, url, { jar, from, ...extra });
  };

  // Paula's job goes to Wes. Lou priced it too, and lost.
  const wes = await tradesman("Wes Winner", "Winner Works");
  const lou = await tradesman("Lou Loser", "Loser Lofts");
  const paula = await job("Break-in test: Paula's bathroom");
  const wesQuote = await price(paula.id, wes.id, 10000);
  await price(paula.id, lou.id, 20000);
  const asPaula = visitorOf();
  const asWes = await unlocked(wes);
  const asLou = await unlocked(lou);
  const progress = `/api/t/${wes.urlKey}/jobs/${paula.id}/progress`;

  // 15a. Sending a job, and accepting a price, without ticking.
  const unticked = await freshLink("Una Unticked");
  const tickPhoto = [await photoFor(unticked.token, freshAddress())];
  const noTick = await call("POST", `/api/c/${unticked.token}/submit`, { from: freshAddress(), json: { ...JOB, mediaIds: tickPhoto, title: "Break-in test: sent without the tick" } });
  const wrongTick = await call("POST", `/api/c/${unticked.token}/submit`, { from: freshAddress(), json: { ...JOB, mediaIds: tickPhoto, title: "Break-in test: sent without the tick", agree: ["terms"] } });
  const stillUnused = (await (await asAdmin("GET", "/api/admin/links")).json()).links.find((l) => l.id === unticked.id)?.status;
  record("ticks", "a job can't be sent through a link without its box ticked, and the link is left for when it is", noTick.status === 400 && wrongTick.status === 400 && stillUnused === "active", `${noTick.status}, ${wrongTick.status}, link ${stillUnused}`);

  // 15a-i. What somebody can do is theirs to change, and the admin's.
  const tradesOf = async (id) => JSON.stringify((await (await asAdmin("GET", "/api/admin/tradesmen")).json()).tradesmen.find((t) => t.id === id)?.trades);
  const louTrades = await tradesOf(lou.id);
  const changed = [
    await call("PUT", `/api/t/${lou.urlKey}/trades`, { from: freshAddress(), json: { trades: ["roofing"] } }),
    await asWes("PUT", `/api/t/${lou.urlKey}/trades`, { json: { trades: ["roofing"] } }),
    await asPaula("PUT", `/api/t/${lou.urlKey}/trades`, { json: { trades: ["roofing"] } }),
    await asLou("PUT", `/api/t/${lou.urlKey}/trades`, { json: { trades: ["made-up"] } }),
  ].map((r) => r.status);
  record("trades", "a stranger, another tradesman and a customer can't change a tradesman's trades, and nobody can make one up", changed.join() === "401,401,401,400" && (await tradesOf(lou.id)) === louTrades, changed.join());

  // 15a-ii. Sending a job with no photo, a made-up one, or one uploaded through somebody else's link.
  const bare = await freshLink("Bea Bare");
  const bareSent = [];
  for (const mediaIds of [[], ["madeupid1234"], tickPhoto]) {
    const res = await call("POST", `/api/c/${bare.token}/submit`, { from: freshAddress(), json: { ...JOB, title: "Break-in test: no photo", mediaIds, agree: ["accurate"] } });
    bareSent.push(res.status);
  }
  const bareStatus = (await (await asAdmin("GET", "/api/admin/links")).json()).links.find((l) => l.id === bare.id)?.status;
  record("photos", "a customer can't send a job with no photo, a made-up one or somebody else's", bareSent.every((s) => s === 400) && bareStatus === "active", `${bareSent.join(", ")}, link ${bareStatus}`);

  const short = [];
  for (const extra of [{}, { payingAs: "household" }, { payingAs: "household", agree: ["options", "terms", "scope", "contract", "pay", "wait"] }, { payingAs: "household", agree: ["terms", "contract", "pay", "direct", "wait"] }, { ...AGREED, scopeSeen: undefined }, { ...AGREED, scopeSeen: "1" }, { payingAs: "household", agree: ["TERMS", "SCOPE", "CONTRACT", "PAY", "DIRECT", "WAIT"] }, { payingAs: "anybody", agree: AGREED.agree }, { payingAs: "household", agree: "terms,scope,contract,pay,direct,wait" }, { payingAs: "household", agree: Array(200).fill("terms") }, { agree: AGREED.agree }, { payingAs: "household", agree: ["options", "terms", "scope", "contract", "pay", "direct"] }, { payingAs: "household", agree: ["options", "terms", "scope", "contract", "pay", "direct", "early", "wait"] }]) {
    const res = await asPaula("POST", `/api/c/${paula.token}/accept`, { json: { optionId: wesQuote, pricePence: 14000, scopeSeen: 1, ...extra } });
    if (res.status !== 400) short.push(`${JSON.stringify(extra).slice(0, 60)} -> ${res.status}`);
  }
  record("ticks", "a price can't be accepted with a box unticked, without saying how they are paying or when the work should start, or with anything but the boxes' own names", short.length === 0 && (await feedJob(paula.id)).status === "open", short.join("; "));

  // 15b. Words put in somebody's mouth.
  // The job finished today needs an early start. Exercise the waiting period on its own job below.
  const earlyTicks = AGREED.agree.map(t => t === "wait" ? "early" : t);
  const accepted = await asPaula("POST", `/api/c/${paula.token}/accept`, {
    json: { optionId: wesQuote, pricePence: 14000, payingAs: "household", agree: [...earlyTicks, "norefunds"], scopeSeen: 1, optional: [], start: [{ id: "early", text: "NOREFUNDSEVER" }], wording: "NOREFUNDSEVER", ticked: [{ id: "terms", text: "NOREFUNDSEVER" }], statements: ["NOREFUNDSEVER"], amountPence: 1, termsVersion: "1999-01-01" },
  });
  const kept = await feedJob(paula.id);
  const said = JSON.stringify(kept.agreements);
  const last = kept.agreements.at(-1);
  record(
    "ticks",
    "what somebody is recorded as agreeing to is the app's own wording, at the app's own figure, whatever is sent along with the ticks",
    accepted.status === 200 && !/NOREFUNDS|norefunds|1999-01-01/.test(said) && last?.amountPence === 14000 && last?.ticked.map((t) => t.id).join() === earlyTicks.join() && last?.ticked[0].text.startsWith("I understand my cancellation options") && last?.ticked[1].text.includes("£140"),
    `${accepted.status}, recorded at ${last?.amountPence}`,
  );

  // 15c. Nobody ticks for anybody. Tom's price is accepted for him by the admin.
  const tom = await job("Break-in test: Tom's taps");
  const tomQuote = await price(tom.id, wes.id, 10000);
  await asAdmin("POST", `/api/admin/jobs/${tom.id}/award`, { json: { quoteId: tomQuote } });
  const byAdmin = await asAdmin("POST", `/api/c/${tom.token}/confirm`, { json: { pricePence: 14000, ...AGREED } });
  const crossSite = await call("POST", `/api/c/${tom.token}/confirm`, { from: freshAddress(), json: { pricePence: 14000, ...AGREED }, headers: { "sec-fetch-site": "cross-site" } });
  const wrongPrice = await call("POST", `/api/c/${tom.token}/confirm`, { from: freshAddress(), json: { pricePence: 100, ...AGREED } });
  const halfTicked = await call("POST", `/api/c/${tom.token}/confirm`, { from: freshAddress(), json: { pricePence: 14000, payingAs: "household", agree: ["terms"] } });
  const noAccount = await call("POST", `/api/my/jobs/${tom.id}/confirm`, { from: freshAddress(), json: { pricePence: 14000, ...AGREED } });
  const toms = await feedJob(tom.id);
  record(
    "ticks",
    "a price accepted for a customer can't be confirmed by the admin, by another website, at another figure, half-ticked, or through an account that isn't theirs",
    byAdmin.status === 403 && crossSite.status === 403 && wrongPrice.status === 409 && halfTicked.status === 400 && noAccount.status === 401 && toms.customerToConfirm === true && toms.agreements.length === 0,
    `${byAdmin.status}, ${crossSite.status}, ${wrongPrice.status}, ${halfTicked.status}, ${noAccount.status}`,
  );

  // 15d. Booking a job in.
  const noTicks = await asWes("POST", progress, { json: { action: "confirm" } });
  const four = await asWes("POST", progress, { json: { action: "confirm", agree: BOOKED.slice(0, 4) } });
  const louTries = await asLou("POST", `/api/t/${lou.urlKey}/jobs/${paula.id}/progress`, { json: { action: "confirm", agree: BOOKED } });
  const adminAgrees = await asAdmin("POST", progress, { json: { action: "agree", agree: BOOKED } });
  const before = (await feedJob(paula.id)).status;
  const booked = await asWes("POST", progress, { json: { action: "confirm", agree: BOOKED } });
  record(
    "ticks",
    "a job can't be booked in with a box unticked or by the tradesman who lost it, and the admin can't tick a tradesman's boxes",
    noTicks.status === 400 && four.status === 400 && louTries.status === 409 && adminAgrees.status === 403 && before === "awarded" && booked.status === 200 && (await feedJob(paula.id)).status === "in_progress",
    `${noTicks.status}, ${four.status}, ${louTries.status}, ${adminAgrees.status}, then ${booked.status}`,
  );

  // 15e. Before and after photos.
  const photos = `/api/t/${wes.urlKey}/jobs/${paula.id}/photos`;
  const sent = await asWes("POST", `${photos}?phase=before`, upload(jpeg));
  const photo = await jsonOf(sent);
  const louUpload = await asLou("POST", `/api/t/${lou.urlKey}/jobs/${paula.id}/photos?phase=after`, upload(jpeg));
  const strangerUpload = await call("POST", `${photos}?phase=after`, { from: freshAddress(), ...upload(jpeg) });
  const notAPhase = await asWes("POST", `${photos}?phase=during`, upload(jpeg));
  const webPage = await asWes("POST", `${photos}?phase=after`, upload(Buffer.from("<html><script>alert(document.cookie)</script></html>")));
  const fake = await asWes("POST", `${photos}?phase=after`, upload(Buffer.concat([jpeg.subarray(0, 24), Buffer.alloc(600, 7)])));
  record(
    "work photos",
    "only the tradesman who has the job can add them, as before or after, and only real photos",
    sent.status === 201 && louUpload.status === 409 && strangerUpload.status === 401 && notAPhase.status === 400 && webPage.status === 415 && fake.status === 415,
    `${sent.status}, ${louUpload.status}, ${strangerUpload.status}, ${notAPhase.status}, ${webPage.status}, ${fake.status}`,
  );

  const own = await asWes("GET", photo?.url ?? "/nothing");
  const lous = await asLou("GET", (photo?.url ?? "/nothing").replace(wes.urlKey, lou.urlKey));
  const lousCookie = await asLou("GET", photo?.url ?? "/nothing");
  const stranger = await call("GET", photo?.url ?? "/nothing", { from: freshAddress() });
  const viaCustomer = await asPaula("GET", `/api/c/${paula.token}/media/${photo?.id}`);
  const adminNoKey = await call("GET", `/api/admin/jobs/${paula.id}/work/${photo?.id}`, { from: freshAddress() });
  const wrongJob = await asAdmin("GET", `/api/admin/jobs/${tom.id}/work/${photo?.id}`);
  const adminSees = await asAdmin("GET", `/api/admin/jobs/${paula.id}/work/${photo?.id}`);
  const louFeed = JSON.stringify(await jsonOf(await asLou("GET", `/api/t/${lou.urlKey}/feed`)));
  const paulaPage = JSON.stringify(await jsonOf(await asPaula("GET", `/api/c/${paula.token}`)));
  record(
    "work photos",
    "they open for the tradesman who took them and for the admin: not the tradesman who lost the job, the customer, a stranger, or under another job's address",
    own.status === 200 && /sandbox/.test(own.headers.get("content-security-policy") ?? "") && adminSees.status === 200 && lous.status === 404 && lousCookie.status === 401 && stranger.status === 401 && viaCustomer.status === 404 && adminNoKey.status === 401 && wrongJob.status === 404 && !louFeed.includes(photo?.id) && !paulaPage.includes(photo?.id) && !/workPhotos/.test(paulaPage),
    `own ${own.status}, admin ${adminSees.status}, loser ${lous.status}/${lousCookie.status}, stranger ${stranger.status}, customer ${viaCustomer.status}, wrong job ${wrongJob.status}`,
  );

  const afterPhoto = await sharp({ create: { width: 700, height: 700, channels: 3, background: { r: 160, g: 130, b: 140 } } }).jpeg().toBuffer();
  const flood = await Promise.all(Array.from({ length: 30 }, () => asWes("POST", `${photos}?phase=after`, upload(afterPhoto)).then((r) => r.status)));
  const keptAfter = (await feedJob(paula.id)).workPhotos.filter((p) => p.phase === "after").length;
  record("work photos", "30 sent at once: a dozen are kept and the rest refused", keptAfter === 12 && flood.filter((status) => status === 201).length === 12, `${keptAfter} kept, ${flood.filter((status) => status === 201).length} taken`);

  // 15e2. Agreeing a start date, and the tradesman's invoice. Another customer chose to wait out their 14 days.
  const waiting = await job("Fixture awaiting start");
  const waitingQuote = await price(waiting.id, wes.id, 10000);
  await asPaula("POST", `/api/c/${waiting.token}/accept`, { json: { optionId: waitingQuote, pricePence: 14000, ...AGREED } });
  await asWes("POST", `/api/t/${wes.urlKey}/jobs/${waiting.id}/progress`, { json: { action: "confirm", agree: BOOKED } });
  const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const farOff = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  const wesStart = `/api/t/${wes.urlKey}/jobs/${paula.id}/start`;
  const paulaStart = `/api/c/${paula.token}/start`;
  const insideWait = [await asWes("POST", `/api/t/${wes.urlKey}/jobs/${waiting.id}/start`, { json: { action: "suggest", startOn: soon, startTime: "09:00" } }), await asPaula("POST", `/api/c/${waiting.token}/start`, { json: { action: "suggest", startOn: soon, startTime: "09:00" } })].map((r) => r.status);
  const loserStart = await asLou("POST", `/api/t/${lou.urlKey}/jobs/${paula.id}/start`, { json: { action: "suggest", startOn: farOff, startTime: "09:00" } });
  const strangerStart = await call("POST", wesStart, { from: freshAddress(), json: { action: "suggest", startOn: farOff, startTime: "09:00" } });
  const wesSays = await asWes("POST", wesStart, { json: { action: "suggest", startOn: farOff, startTime: "09:00", by: "customer", agreed: true } });
  const ownYes = await asWes("POST", wesStart, { json: { action: "agree", startOn: farOff, startTime: "09:00", by: "customer" } });
  const adminYes = await asAdmin("POST", paulaStart, { json: { action: "agree", startOn: farOff, startTime: "09:00" } });
  const myYes = await call("POST", `/api/my/jobs/${paula.id}/start`, { from: freshAddress(), json: { action: "agree", startOn: farOff, startTime: "09:00" } });
  const startNow = (await feedJob(paula.id)).start;
  record(
    "start date",
    "no day inside the 14 days somebody chose to wait, nothing from the loser or a stranger, and nobody can agree for the other side",
    insideWait.every((s) => s === 409) && loserStart.status === 409 && strangerStart.status === 401 && wesSays.status === 200 && ownYes.status === 409 && adminYes.status === 403 && myYes.status === 401 && startNow?.agreed === false && startNow?.by === "tradesman",
    `${insideWait}, loser ${loserStart.status}, stranger ${strangerStart.status}, own ${ownYes.status}, admin ${adminYes.status}, account ${myYes.status}`,
  );

  // 15e3. The calendar file has the address in it, and what's included can't be changed once it's agreed.
  const wesCalendar = `/api/t/${wes.urlKey}/jobs/${paula.id}/calendar`;
  const calendars = [
    await asLou("GET", `/api/t/${lou.urlKey}/jobs/${paula.id}/calendar`),
    await call("GET", wesCalendar, { from: freshAddress() }),
    await asLou("GET", wesCalendar),
    await call("GET", `/api/my/jobs/${paula.id}/calendar`, { from: freshAddress() }),
    // Suggested, but never agreed: there is no visit yet, even for the two sides.
    await asWes("GET", wesCalendar),
    await asPaula("GET", `/api/c/${paula.token}/calendar`),
  ].map((r) => r.status);
  record("calendar", "only the two sides of a job can have its calendar file, and only once the visit is booked", calendars.join() === "404,401,401,401,404,404", calendars.join());
  const rewrites = [
    await asPaula("PUT", `/api/c/${paula.token}/scope`, { json: { scopeIn: "And a new kitchen", scopeOut: "", seen: 1 } }),
    await asWes("PUT", `/api/t/${wes.urlKey}/jobs/${paula.id}/quote`, { json: { amountPence: 100, vatMode: "none", includesMaterials: true, startDate: null, durationText: "", note: "", scopeIn: "Nothing", scopeOut: "", askedVersion: 1 } }),
    await call("PUT", `/api/my/jobs/${paula.id}/scope`, { from: freshAddress(), json: { scopeIn: "x", scopeOut: "", seen: 1 } }),
    await asAdmin("PUT", `/api/c/${paula.token}/scope`, { json: { scopeIn: "x", scopeOut: "", seen: 1 } }),
  ].map((r) => r.status);
  record("scope", "once a price is accepted nobody can rewrite what's included, and nobody can write it for somebody else", rewrites.join() === "409,409,401,403", rewrites.join());

  // 15f. What the customer owes. They can pay early (Jordan, 10 December 2026), but only ever the agreed figure, in pounds.
  const early = await asPaula("POST", `/api/c/${paula.token}/pay`, { json: { amountPence: 1, pricePence: 1, currency: "usd" } });
  const earlyUrl = ((await jsonOf(early)) ?? {}).url;
  const earlyCheckout = (await stripeOutbox()).checkouts.find((c) => earlyUrl?.endsWith(c.id));
  await asWes("POST", progress, { json: { action: "finish" } });
  const invoiceId = (await feedJob(paula.id)).invoice?.id;
  const invoiceFile = `/api/t/${wes.urlKey}/invoices/${invoiceId}/file`;
  const pdf = Buffer.from("%PDF-1.4 break-in");
  const tooSoon = await asAdmin("POST", invoiceFile, upload(pdf));
  await asWes("POST", progress, { json: { action: "submit_work" } });
  const pinSends = await asWes("POST", invoiceFile, upload(pdf));
  const pinMake = await asWes("POST", `${invoiceFile}?make=1`);
  const pageAsInvoice = await asAdmin("POST", invoiceFile, upload(Buffer.from("<html><script>alert(1)</script></html>")));
  const wrongOwner = await asAdmin("POST", `/api/t/${lou.urlKey}/invoices/${invoiceId}/file`, upload(pdf));
  const huge = await asAdmin("POST", invoiceFile, upload(Buffer.concat([pdf, Buffer.alloc(11 * 1024 * 1024)])));
  const sentIn = await asAdmin("POST", invoiceFile, upload(pdf));
  const pinReads = await asWes("GET", invoiceFile);
  const nobodyReads = await call("GET", `/api/admin/invoices/${invoiceId}/file`, { from: freshAddress() });
  const adminReads = await asAdmin("GET", `/api/admin/invoices/${invoiceId}/file`);
  record(
    "invoice file",
    "waits until the work is sent in, isn't opened by a PIN, is only a PDF or a picture of a sensible size, stays with its own tradesman, and is only ever a download",
    tooSoon.status === 409 && pinSends.status === 403 && pinMake.status === 403 && pageAsInvoice.status === 415 && wrongOwner.status === 404 && huge.status === 413 && sentIn.status === 201 && pinReads.status === 403 && nobodyReads.status === 401 && adminReads.status === 200 && /^attachment/.test(adminReads.headers.get("content-disposition") ?? "") && /sandbox/.test(adminReads.headers.get("content-security-policy") ?? ""),
    `early ${tooSoon.status}, PIN ${pinSends.status}/${pinMake.status}/${pinReads.status}, page ${pageAsInvoice.status}, other ${wrongOwner.status}, huge ${huge.status}, sent ${sentIn.status}, stranger ${nobodyReads.status}, admin ${adminReads.status}`,
  );
  const owed = (await jsonOf(await asPaula("GET", `/api/c/${paula.token}`)))?.job?.bill;
  const started = await asPaula("POST", `/api/c/${paula.token}/pay`, { json: { amountPence: 1, pricePence: 1, duePence: 1, amount: 1, currency: "usd", successUrl: "https://evil.example/thanks" }, headers: { "x-forwarded-host": "evil.example", "x-forwarded-proto": "http" } });
  const { url: payUrl, paymentId } = (await jsonOf(started)) ?? {};
  const checkout = (await stripeOutbox()).checkouts.find((c) => payUrl?.endsWith(c.id));
  record("money", "paying early, and paying once the work is finished, is only ever the agreed figure in pounds, whatever the request says", early.status === 200 && earlyCheckout?.amount_total === 14000 && earlyCheckout?.currency === "gbp" && owed?.duePence === 14000 && started.status === 200 && checkout?.amount_total === 14000 && checkout?.currency === "gbp", `early ${early.status} ${earlyCheckout?.amount_total} ${earlyCheckout?.currency}, owed ${owed?.duePence}, checkout for ${checkout?.amount_total} ${checkout?.currency}`);
  record(
    "money",
    "the payment page only ever sends people back to this site, whatever address the request claims to have come to",
    Boolean(checkout?.success_url?.startsWith(`${BASE}/paid/`) && checkout?.cancel_url?.startsWith(`${BASE}/paid/`) && !JSON.stringify(checkout.sent).includes("evil.example")),
    `${checkout?.success_url}`,
  );
  const toldStripe = JSON.stringify(checkout?.sent ?? {});
  const leaked = ["Victor", "Victim", "07700", "Hidden Lane", "M1 1AE", "victor@example.com", "SECRETGNOME", "bathroom", paula.token].filter((s) => toldStripe.includes(s));
  record("money", "the payment service is told the job's reference and the kind of work: nothing of who the customer is, where they live, what they wrote, or their link", checkout !== undefined && leaked.length === 0, leaked.join(", "));

  // Turning up at the "paid" address proves nothing.
  const claimed = await jsonOf(await call("GET", `/api/pay/${paymentId}`, { from: freshAddress() }));
  const landed = await call("GET", `/paid/${paymentId}`, { from: freshAddress() });
  const unpaid = (await feedJob(paula.id)).bill;
  record("money", "arriving at the 'paid' address without having paid marks nothing as paid, and the page says nothing about whose payment it is", claimed?.status === "open" && Object.keys(claimed).sort().join() === "amountPence,status" && landed.status === 200 && unpaid.paidPence === 0 && unpaid.duePence === 14000, `${claimed?.status}, paid ${unpaid.paidPence}`);

  const guessFrom = freshAddress();
  const guesses = await Promise.all(Array.from({ length: 120 }, (_, i) => call("GET", `/api/pay/${"A".repeat(26)}${100000 + i}`, { from: guessFrom }).then((r) => r.status)));
  record("money", "120 guesses at a payment's address from one visitor: none found, and half are cut off", guesses.every((status) => status === 404 || status === 429) && guesses.filter((status) => status === 429).length >= 60, `${guesses.filter((status) => status === 404).length} not found, ${guesses.filter((status) => status === 429).length} refused`);

  // The payment service says it has been paid. Once.
  const paidAtStripe = await fetch(`${STRIPE}/stripe-checkout/${checkout?.id}/pay`, { redirect: "manual" });
  const nowPaid = await jsonOf(await call("GET", `/api/pay/${paymentId}`, { from: freshAddress() }));
  await Promise.all(Array.from({ length: 10 }, () => call("GET", `/api/pay/${paymentId}`, { from: freshAddress() })));
  const again = await asPaula("POST", `/api/c/${paula.token}/pay`, { json: {} });
  const settled = (await feedJob(paula.id)).bill;
  record(
    "money",
    "once the payment service says it was paid it is written down once, and there is nothing left to be charged twice for",
    paidAtStripe.status === 302 && nowPaid?.status === "paid" && settled.paidPence === 14000 && settled.duePence === 0 && settled.payments.filter((p) => p.status === "paid").length === 1 && again.status === 409,
    `paid ${settled.paidPence}, ${settled.payments.length} on record, pressing again ${again.status}`,
  );

  // 20 presses of Pay at the same instant, on another finished job.
  const dee = await job("Break-in test: Dee's door");
  const deeQuote = await price(dee.id, wes.id, 10000);
  const asDee = visitorOf();
  await asDee("POST", `/api/c/${dee.token}/accept`, { json: { optionId: deeQuote, pricePence: 14000, ...AGREED, agree: earlyTicks } });
  await asWes("POST", `/api/t/${wes.urlKey}/jobs/${dee.id}/progress`, { json: { action: "confirm", agree: BOOKED } });
  await asWes("POST", `/api/t/${wes.urlKey}/jobs/${dee.id}/progress`, { json: { action: "finish" } });
  const presses = await Promise.all(Array.from({ length: 20 }, () => asDee("POST", `/api/c/${dee.token}/pay`, { json: {} }).then(async (r) => ({ status: r.status, body: await jsonOf(r) }))));
  const made = (await stripeOutbox()).checkouts.filter((c) => c.name === `Sleak Fix job ${dee.ref}`);
  record("money", "20 presses of Pay at the same instant set up one payment, not twenty", made.length === 1 && presses.some((p) => p.status === 200) && presses.filter((p) => p.status === 200).every((p) => p.body?.url?.endsWith(made[0].id)), `${made.length} set up; ${presses.filter((p) => p.status === 200).length} sent to it, ${presses.filter((p) => p.status !== 200).length} turned away`);

  // The admin's side of the money.
  const doors = [];
  for (const [who, send] of [["nobody", visitorOf()], ["the tradesman", asWes], ["the customer", asDee]]) {
    for (const json of [{ action: "record", amountPence: 14000, ref: "x" }, { action: "late_fee", amountPence: 0 }, { action: "stop" }, { action: "ask" }, { action: "paying_as", payingAs: "household" }]) {
      const res = await send("POST", `/api/admin/jobs/${dee.id}/bill`, { json });
      if (res.status !== 401) doors.push(`${who} ${json.action} -> ${res.status}`);
    }
    const terms = await send("PUT", "/api/admin/settings", { json: { paymentDays: 0, householdPercent: 0 } });
    if (terms.status !== 401) doors.push(`${who} settings -> ${terms.status}`);
  }
  record("money", "only the admin can record a payment, stop asking, add a late charge or change the payment terms", doors.length === 0 && (await feedJob(dee.id)).bill.duePence === 14000, doors.join("; "));

  const wesFeed = JSON.stringify(await jsonOf(await asWes("GET", `/api/t/${wes.urlKey}/feed`)));
  const told = ["bill", "duePence", "paidPence", paymentId, "pi_e2e", "cs_test", "payingAs", "agreements", "lateFee", "cancelBy"].filter((s) => wesFeed.includes(s));
  record("money", "the tradesman who did the job is told nothing of what the customer owes, has paid or agreed to", told.length === 0, told.join(", "));

  // 15g. Public liability insurance. Ivy has an account, which it needs.
  const ivy = await tradesman("Ivy Insured", "Insured Ironworks");
  const ivyJar = new Jar();
  const ivyFrom = freshAddress();
  await call("POST", `/api/t/${ivy.urlKey}/unlock`, { jar: ivyJar, json: { pin: ivy.pin }, from: ivyFrom });
  const asIvy = (method, url, extra = {}) => call(method, url, { jar: ivyJar, from: ivyFrom, ...extra });
  const account = await signUp(`/api/t/${ivy.urlKey}/account`, ivyJar, ivyFrom, { email: `ivy${Date.now()}@example.com`, password: "yellow bucket ladder", name: "Ivy Insured", businessName: "Insured Ironworks", phone: ivy.phone });
  if (account.status !== 201) note("insurance", `couldn't make an account for Ivy (${account.status})`);
  const COVER = { insurer: "Made Up Mutual", coverPounds: 2_000_000, expiresOn: "2027-10-31" };
  const cover = `/api/t/${ivy.urlKey}/profile/insurance`;
  const ivyJob = await job("Break-in test: is Ivy insured");
  await price(ivyJob.id, ivy.id, 10000);
  const shownTo = async () => (await jsonOf(await call("GET", `/api/c/${ivyJob.token}`, { from: freshAddress() })))?.job?.options?.[0]?.trust?.insured;

  const pinOnly = await asWes("PUT", `/api/t/${wes.urlKey}/profile/insurance`, { json: COVER });
  const added = await asIvy("PUT", cover, { json: COVER });
  const hers = await jsonOf(added);
  const selfApprove = await asIvy("POST", `/api/admin/tradesmen/${ivy.id}/profile`, { json: { action: "decide", what: "insurance", decision: "yes", seen: hers?.insurance?.seen ?? 0 } });
  const sneaky = await asIvy("PUT", cover, { json: { ...COVER, checked: true, pl_checked_at: Date.now(), addedBy: "admin", viewer: "admin" } });
  record(
    "insurance",
    "a tradesman can't give themselves the insurance tick: what they add waits for the admin, and a customer sees nothing until then",
    pinOnly.status === 403 && added.status === 200 && hers?.insurance?.checked === false && selfApprove.status === 401 && sneaky.status === 200 && (await shownTo()) === null,
    `PIN alone ${pinOnly.status}, added ${added.status}, approving herself ${selfApprove.status}`,
  );

  const cert = await asIvy("POST", cover, upload(jpeg));
  const certView = await jsonOf(cert);
  const notACert = await asIvy("POST", cover, upload(Buffer.from("<html><script>alert(1)</script></html>")));
  const certUrl = `/api/admin/tradesmen/${ivy.id}/insurance`;
  const ownerAsks = await asIvy("GET", certUrl);
  const strangerAsks = await call("GET", certUrl, { from: freshAddress() });
  const adminAsks = await asAdmin("GET", certUrl);
  record(
    "insurance",
    "the certificate goes one way: the admin can open it, and its owner, a stranger and a file that isn't a photo get nowhere",
    cert.status === 200 && certView?.insurance?.hasDoc === true && certView?.insurance?.docUrl === null && !/cover\.jpg/.test(JSON.stringify(certView)) && notACert.status === 415 && ownerAsks.status === 401 && strangerAsks.status === 401 && adminAsks.status === 200 && /sandbox/.test(adminAsks.headers.get("content-security-policy") ?? ""),
    `sent ${cert.status}, web page ${notACert.status}, owner ${ownerAsks.status}, stranger ${strangerAsks.status}, admin ${adminAsks.status}`,
  );

  const nonsense = [];
  for (const json of [{ ...COVER, expiresOn: "2020-01-01" }, { ...COVER, expiresOn: "2099-01-01" }, { ...COVER, coverPounds: -5 }, { ...COVER, coverPounds: 1e12 }, { ...COVER, insurer: "" }, { ...COVER, expiresOn: "tomorrow" }]) {
    const res = await asIvy("PUT", cover, { json });
    if (res.status !== 400) nonsense.push(`${JSON.stringify(json).slice(0, 70)} -> ${res.status}`);
  }
  record("insurance", "cover that has run out, runs for decades or makes no sense isn't taken", nonsense.length === 0, nonsense.join("; "));

  const seenNow = (await jsonOf(await asAdmin("GET", "/api/admin/tradesmen")))?.tradesmen?.find((t) => t.id === ivy.id)?.insurance?.seen;
  const approved = await asAdmin("POST", `/api/admin/tradesmen/${ivy.id}/profile`, { json: { action: "decide", what: "insurance", decision: "yes", seen: seenNow } });
  const page = JSON.stringify(await jsonOf(await call("GET", `/api/c/${ivyJob.token}`, { from: freshAddress() })));
  record("insurance", "once the admin has checked it the customer is shown the tick and the figure, and nothing of whose policy it is", approved.status === 200 && page.includes('"insured":{"coverPounds":2000000}') && !/Made Up Mutual|2027-10-31|cover\.jpg/.test(page), `${approved.status}`);
  await asIvy("PUT", cover, { json: { ...COVER, coverPounds: 10_000_000 } });
  record("insurance", "changing cover that was approved takes the tick away until the admin has looked again", (await shownTo()) === null);

  // 15h. The pages anybody can read say nothing they shouldn't.
  const pages = [];
  for (const url of ["/terms", "/terms/trades"]) {
    const res = await call("GET", url, { from: freshAddress() });
    const html = await res.text();
    if (res.status !== 200 || /Victim|PRIVATEADMINNOTE|SECRETGNOME|rk_test|sk_live/.test(html)) pages.push(`${url} -> ${res.status}`);
  }
  record("pages", "the terms are open to anybody and carry nothing but the terms", pages.length === 0, pages.join("; "));
}

/* ------------------------- 16. texting local trades ------------------------- */
{
  const doors = [];
  const target = "/api/agent/outreach/aaaaaaaaaaaa";
  const key = "Bearer attack-agent-key-0123456789-0123456789";
  // The right key gets as far as "no such request"; through Cloudflare even that is the plain answer.
  const attempts = [{}, { authorization: "Bearer " }, { authorization: "Bearer wrong" }, { authorization: key, "cf-ray": "x" }, { authorization: key, "cf-connecting-ip": "203.0.113.1" }];
  for (const headers of attempts) {
    for (const method of ["GET", "POST"]) {
      const res = await call(method, target, { from: freshAddress(), headers, ...(method === "POST" ? { json: { action: "send", placeIds: ["aaaaaaaaaaaa"] } } : {}) });
      const said = (await jsonOf(res))?.message ?? "";
      if (res.status !== 404 || /request/.test(said)) doors.push(`${method} ${JSON.stringify(headers)} -> ${res.status} ${said}`);
    }
  }
  record("outreach", "only Claude's own key, from this machine, gets into its routes", doors.length === 0, doors.join("; "));

  const admins = [];
  for (const method of ["GET", "POST", "DELETE"]) {
    const res = await call(method, "/api/admin/jobs/aaaaaaaaaaaa/outreach", { from: freshAddress(), headers: { authorization: key } });
    if (res.status !== 401) admins.push(`${method} -> ${res.status}`);
  }
  record("outreach", "only the admin can ask for trades to be texted, or see or stop it, and Claude's key doesn't open the admin's routes", admins.length === 0, admins.join("; "));
  const direct = await call("POST", "/api/admin/jobs/aaaaaaaaaaaa/outreach/direct", { from: freshAddress(), headers: { authorization: key }, json: { to: "number", phone: "07700900123" } });
  const share = await call("PUT", "/api/admin/jobs/aaaaaaaaaaaa/outreach/direct", { from: freshAddress(), headers: { authorization: key }, json: {} });
  record("outreach", "only the admin can send a job to one person, or make a link to copy", direct.status === 401 && share.status === 401, `${direct.status} ${share.status}`);

  const folio = [];
  for (const [method, url] of [["PUT", "/api/t/aaaaaaaaaaaa/profile/portfolio?agreed=portfolio-2026-12-02"], ["GET", "/api/t/aaaaaaaaaaaa/profile/portfolio/aaaaaaaaaaaa"], ["DELETE", "/api/t/aaaaaaaaaaaa/profile/portfolio/aaaaaaaaaaaa"], ["POST", "/api/admin/tradesmen/aaaaaaaaaaaa/portfolio/aaaaaaaaaaaa"], ["GET", "/api/c/AAAAAAAAAAAAAAAAAAAAAA/prices/aaaaaaaaaaaa/portfolio/aaaaaaaaaaaa"], ["GET", "/api/my/jobs/aaaaaaaaaaaa/prices/aaaaaaaaaaaa/portfolio/aaaaaaaaaaaa"]]) {
    const res = await call(method, url, { from: freshAddress(), json: method === "POST" ? { yes: true } : undefined });
    if (res.status < 400) folio.push(`${method} ${url} -> ${res.status}`);
  }
  record("portfolio", "nobody without the right link, PIN, account or admin session can add, see, pass or remove a portfolio photo", folio.length === 0, folio.join("; "));

  const rev = [];
  for (const [method, url] of [["POST", "/api/c/AAAAAAAAAAAAAAAAAAAAAA/review"], ["POST", "/api/my/jobs/aaaaaaaaaaaa/review"], ["POST", "/api/t/aaaaaaaaaaaa/jobs/aaaaaaaaaaaa/review"], ["GET", "/api/t/aaaaaaaaaaaa/jobs/aaaaaaaaaaaa/customer-reviews"], ["GET", "/api/t/aaaaaaaaaaaa/profile/reviews"], ["GET", "/api/c/AAAAAAAAAAAAAAAAAAAAAA/prices/aaaaaaaaaaaa/reviews"], ["GET", "/api/my/jobs/aaaaaaaaaaaa/prices/aaaaaaaaaaaa/reviews"], ["POST", "/api/admin/reviews/aaaaaaaaaaaa"]]) {
    const res = await call(method, url, { from: freshAddress(), json: method === "POST" ? { scores: { quality: 5 }, show: true } : undefined });
    if (res.status < 400) rev.push(`${method} ${url} -> ${res.status}`);
  }
  record("reviews", "nobody without the right link, PIN, account or admin session can leave, read or show a review", rev.length === 0, rev.join("; "));

  const guess = await call("GET", "/api/j/AAAAAAAAAAAAAAAAAAAAAA/media/aaaaaaaaaaaa", { from: freshAddress() });
  const page = await (await call("GET", "/j/AAAAAAAAAAAAAAAAAAAAAA", { from: freshAddress() })).text();
  record("outreach", "a made-up public link shows nothing", guess.status === 404 && !/public-media/.test(page), `${guess.status}`);
}

/* ------------------------- 17. the team's API keys ------------------------- */
{
  const made = async (name) => await (await asAdmin("POST", "/api/admin/api-keys", { json: { name } })).json();
  const one = await made("Attack one");
  const two = await made("Attack two");
  const as = (key, method, url, options = {}) => call(method, url, { from: freshAddress(), ...options, headers: { authorization: `Bearer ${key}`, ...options.headers } });

  const opened = [];
  for (const [method, url] of [["GET", "/api/admin/feed"], ["GET", "/api/admin/api-keys"], ["POST", "/api/admin/api-keys"], ["DELETE", `/api/admin/api-keys/${two.id}`], ["DELETE", `/api/admin/jobs/${mine.id}`], ["GET", "/api/my/feed"], ["GET", `/api/t/${alice.urlKey}/feed`], ["GET", "/api/agent/outreach/aaaaaaaaaaaa"]]) {
    const res = await as(one.key, method, url, method === "POST" ? { json: { name: "Stolen" } } : {});
    if (res.status < 400) opened.push(`${method} ${url} -> ${res.status}`);
  }
  record("api", "a key opens nothing outside its own API", opened.length === 0, opened.join("; "));

  const cookie = await asAdmin("GET", "/api/v1/jobs");
  const listed = await (await asAdmin("GET", "/api/admin/api-keys")).text();
  record("api", "the admin's cookie isn't a key, and a key is never shown again", cookie.status === 401 && !listed.includes(one.key) && !/hash/i.test(listed), String(cookie.status));

  const picture = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#336699" } }).jpeg().toBuffer();
  const up = await (await as(one.key, "POST", "/api/v1/media?draft=attack-draft", { body: picture, headers: { "content-type": "application/octet-stream" } })).json();
  const body = { externalId: "attack:one", title: "API break-in job", description: "Something is dripping under the sink.", category: "plumbing", postcode: "M1 1AE", customerName: "Secret Person", customerPhone: "07700 900555" };
  const stolen = await as(two.key, "POST", "/api/v1/jobs", { json: { ...body, draft: "attack-draft", mediaIds: [up.media?.id] } });
  const leaky = await as(one.key, "POST", "/api/v1/jobs", { json: { ...body, description: "Please ring me on 07700 900555 about it" } });
  const extra = await as(one.key, "POST", "/api/v1/jobs", { json: { ...body, customerPricePence: 1 } });
  record("api", "another key's photo, a phone number in the description and made-up fields are refused", Boolean(up.media?.id) && stolen.status === 400 && leaky.status === 400 && extra.status === 400, `${stolen.status}, ${leaky.status}, ${extra.status}`);

  const burst = await Promise.all(Array.from({ length: 10 }, () => as(one.key, "POST", "/api/v1/jobs", { json: body })));
  const answers = await Promise.all(burst.map((res) => res.text()));
  const theirsToo = await as(two.key, "POST", "/api/v1/jobs", { json: body });
  const peek = await (await as(two.key, "GET", "/api/v1/jobs?externalId=attack:one")).json();
  record("api", "the same job sent ten times at once is added once", burst.filter((r) => r.status === 201).length === 1 && burst.filter((r) => r.status === 200).length === 9, burst.map((r) => r.status).join(","));
  record("api", "another key can't see it or be handed it, and nothing of the customer comes back", theirsToo.status === 409 && peek.jobs?.length === 0 && !/Secret|900555/.test(answers.join("")), `${theirsToo.status}`);

  await asAdmin("DELETE", `/api/admin/api-keys/${one.id}`);
  const after = [await as(one.key, "GET", "/api/v1/jobs"), await as(one.key, "POST", "/api/v1/jobs", { json: { ...body, externalId: "attack:late" } }), await as(one.key, "POST", "/api/v1/media?draft=attack-draft", { body: picture })];
  record("api", "a key that has been turned off does nothing", after.every((r) => r.status === 401), after.map((r) => r.status).join(","));

  const from = freshAddress();
  const guesses = await Promise.all(Array.from({ length: 100 }, (_, i) => call("GET", "/api/v1/jobs", { from, headers: { authorization: `Bearer sfk_${String(i).padStart(40, "A")}` } }).then((r) => r.status)));
  record("api", "100 guesses at a key at once: no more than 30 are looked at", guesses.filter((s) => s === 401).length <= 30 && !guesses.includes(200), `${guesses.filter((s) => s === 401).length} looked at`);
}

/* ---------------------------------- the tally ---------------------------------- */

const broken = results.filter((r) => !r.held);
console.log(`\n${results.length} attacks: ${results.length - broken.length} held, ${broken.length} got through. Server errors seen: ${serverErrors}.`);
for (const b of broken) console.log(`  BROKEN [${b.area}] ${b.name}${b.detail ? `  (${b.detail})` : ""}`);
process.exit(broken.length || serverErrors ? 1 : 0);
