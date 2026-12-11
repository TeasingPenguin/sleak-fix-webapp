// Stand-ins for the outside services the app talks to, so the tests don't depend on the internet
// (and never text a real phone or spend anything):
//
//   postcodes.io      knows a handful of postcodes, reports one as missing and one as "service down"
//   a texting service takes a text the way Twilio does and keeps it, so a test can read the code in it
//   GoHighLevel       knows two contacts, texts or emails those, and counts anything else it is asked
//   Google Places     finds two made-up listings, and says where each one is
//   Companies House   finds two made-up companies, one of them dissolved
//   Cloudflare R2     keeps files, checks they arrived whole, and won't replace or delete a backup
//   Stripe            sets up a checkout, shows a page with a Pay and a Back link, and says what became of it;
//                     makes Connect accounts (a page with a Finish link) and sends transfers to them
//
// Email has no service of its own on purpose. The only thing that can send one is the GoHighLevel
// stand-in, and it only sends to the two people it has as contacts. Everybody else's emailed code
// is handed to the admin to pass on, and that is the path nearly every test takes for it.
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const PLACES = {
  "FY4 1EZ": { latitude: 53.794, longitude: -3.0555, admin_district: "Blackpool", admin_ward: "Waterloo", region: "North West", bua: "Blackpool" },
  "M1 1AE": { latitude: 53.4776, longitude: -2.2332, admin_district: "Manchester", admin_ward: "Piccadilly", region: "North West", bua: "Manchester" },
  "LS1 4AP": { latitude: 53.7965, longitude: -1.5479, admin_district: "Leeds", admin_ward: "Little London & Woodhouse", region: "Yorkshire and The Humber", bua: "Leeds (Leeds)" },
  "PR2 3SH": { latitude: 53.779186, longitude: -2.728547, admin_district: "Preston", admin_ward: "Cadley", region: "North West", bua: "Fulwood" },
  // A town no other test puts anybody in, so the ones that find people by town can count on who is there.
  "LA1 1AA": { latitude: 54.0476, longitude: -2.8015, admin_district: "Lancaster", admin_ward: "Castle", region: "North West", bua: "Lancaster" },
};

const result = (postcode) => ({ postcode, outcode: postcode.split(" ")[0], country: "England", ...PLACES[postcode] });

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const read = (req) =>
  new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => resolve(body));
  });

/* ---------------------------------- texts ---------------------------------- */

const TWILIO_SID = "ACe2e00000000000000000000000000000";
const TWILIO_TOKEN = "e2e-texting-token";
/** Every text the app asked to have sent, oldest first. */
const outbox = [];
/** Numbers the texting service turns away, the way a real one sometimes will. */
const UNTEXTABLE = new Set(["+447700900999", "+447700900998"]);

/** What R2 is keeping, by bucket and name. */
const r2Files = new Map();

/* ------------------------------- GoHighLevel ------------------------------- */

const GHL_TOKEN = "e2e-ghl-token";
const GHL_LOCATION = "e2eLocation0000000001";
/**
 * The only people it has. One is known by an email address; the other by a mobile the texting
 * service refuses, so their text reaches GoHighLevel as the second thing tried.
 */
const GHL_CONTACTS = [
  { id: "ghlContactGrace000001", email: "Grace@Contacts.example", phone: "+447700900971" },
  { id: "ghlContactHarry000002", email: "harry@contacts.example", phone: "+447700900998" },
  // Only for texting local trades: nobody in any other test may have this number.
  { id: "ghlContactTrade000003", email: "", phone: "+447700900986" },
];
/** Every message it was asked to send, and everything else it was asked that it should never be. */
const t3 = [];
const ghl = { messages: [], lookups: 0, other: [] };

/* ---------------------------------- Google ---------------------------------- */

const GOOGLE_KEY = "e2e-google-key";
const LISTINGS = [
  // For texting local trades: only the first has a mobile and is near enough.
  { id: "ChIJe2eStubNearby00001", displayName: { text: "Nearby Roofer One" }, formattedAddress: "Manchester", nationalPhoneNumber: "07700 900986", location: { latitude: 53.48, longitude: -2.24 } },
  { id: "ChIJe2eStubNearby00002", displayName: { text: "Nearby Roofer Landline" }, formattedAddress: "Manchester", nationalPhoneNumber: "0161 496 0000", location: { latitude: 53.48, longitude: -2.24 } },
  { id: "ChIJe2eStubNearby00003", displayName: { text: "Nearby Roofer Faraway" }, formattedAddress: "London", nationalPhoneNumber: "07700 900997", location: { latitude: 51.5, longitude: -0.12 } },
  {
    id: "ChIJe2eStubListingAAA001",
    displayName: { text: "Proof Plumbing & Heating" },
    formattedAddress: "12 Stub Street, Manchester M1 1AE, UK",
    rating: 4.8,
    userRatingCount: 127,
    googleMapsUri: "https://maps.google.com/?cid=1001",
    location: { latitude: 53.4776, longitude: -2.2332 },
    addressComponents: [
      { longText: "Stub Street", types: ["route"] },
      { longText: "Manchester", types: ["postal_town"] },
    ],
  },
  {
    id: "ChIJe2eStubListingBBB002",
    displayName: { text: "Proof Plumbers of Preston" },
    formattedAddress: "4 Other Road, Preston PR2 3SH, UK",
    rating: 3.9,
    userRatingCount: 12,
    googleMapsUri: "https://maps.google.com/?cid=1002",
    location: { latitude: 53.779186, longitude: -2.728547 },
    addressComponents: [
      { longText: "Other Road", types: ["route"] },
      { longText: "Preston", types: ["postal_town"] },
    ],
  },
];

/* ------------------------------ Companies House ------------------------------ */

const COMPANIES_KEY = "e2e-companies-key";
const COMPANIES = [
  { company_number: "09876543", title: "PROOF PLUMBING LTD", company_status: "active", date_of_creation: "2016-03-14", address_snippet: "12 Stub Street, Manchester, M1 1AE" },
  { company_number: "11223344", title: "PROOF HEATING (OLD) LTD", company_status: "dissolved", date_of_creation: "2019-01-02", address_snippet: "4 Other Road, Preston, PR2 3SH" },
];
const companyProfile = (c) => ({
  company_number: c.company_number,
  company_name: c.title,
  company_status: c.company_status,
  date_of_creation: c.date_of_creation,
  registered_office_address: { address_line_1: c.address_snippet.split(", ")[0], locality: c.address_snippet.split(", ")[1], postal_code: c.address_snippet.split(", ")[2] },
});

/* ---------------------------------- Stripe ---------------------------------- */

const STRIPE_KEY = "rk_test_e2e";
/** Every checkout the app has set up, in order, and every request it made about one. */
const checkouts = new Map();
const stripeAsked = [];
/** Every biometric ID check the app has started, by id. */
const verifications = new Map();
/** Stripe Connect (payouts.ts): every tradesman's account the app has made, by id, and every transfer it has sent. */
const accounts = new Map();
const transfers = [];
const here = `http://127.0.0.1:${Number(process.env.PORT ?? 3311)}`;
const plain = (text) => String(text ?? "").replace(/[<>&"]/g, "");

/** Whether a made-up name matches what was searched for: any word of the search, at the start of any word of the name. */
const matches = (name, query) => {
  const words = name.toLowerCase().split(/[^a-z0-9]+/);
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .some((q) => words.some((w) => w.startsWith(q)));
};

createServer(async (req, res) => {
  const url = new URL(req.url, "http://stub");
  const pathname = decodeURIComponent(url.pathname);

  /* postcodes.io */
  const postcodeMatch = /^\/postcodes\/(.+)$/.exec(pathname);
  if (postcodeMatch) {
    const postcode = postcodeMatch[1].toUpperCase();
    // DN1 1DN plays the part of the lookup service being down.
    if (postcode === "DN1 1DN") return send(res, 503, { status: 503, error: "Service unavailable" });
    if (PLACES[postcode]) return send(res, 200, { status: 200, result: result(postcode) });
    return send(res, 404, { status: 404, error: "Postcode not found" });
  }
  if (pathname === "/postcodes" && url.searchParams.has("lat")) {
    // Reverse lookup: everything is "near" central Manchester, except the open sea.
    const lat = Number(url.searchParams.get("lat"));
    return send(res, 200, { status: 200, result: lat > 58 ? null : [result("M1 1AE")] });
  }

  /* the texting service */
  if (req.method === "POST" && pathname === `/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`) {
    const expected = `Basic ${Buffer.from(`${TWILIO_SID}:${TWILIO_TOKEN}`).toString("base64")}`;
    if (req.headers.authorization !== expected) return send(res, 401, { code: 20003, message: "Authenticate" });
    const form = new URLSearchParams(await read(req));
    const to = form.get("To") ?? "";
    // These play the part of a text that can't be sent, so the app has to try something else or fall back on the admin.
    if (UNTEXTABLE.has(to)) return send(res, 400, { code: 21211, message: "Invalid 'To' Phone Number" });
    outbox.push({ to, from: form.get("From") ?? "", body: form.get("Body") ?? "", at: Date.now() });
    return send(res, 201, { sid: `SM${outbox.length}`, status: "queued" });
  }
  if (req.method === "GET" && pathname === "/outbox") {
    const to = url.searchParams.get("to");
    return send(res, 200, { messages: to ? outbox.filter((m) => m.to === to) : outbox });
  }

  /* GoHighLevel */
  // T3: what it was told when the admin asked for local trades to be texted.
  if (pathname === "/t3-outbox") return send(res, 200, t3);
  if (req.method === "POST" && pathname === "/t3-hook") {
    t3.push(JSON.parse((await read(req)) || "{}"));
    return send(res, 200, { ok: true });
  }
  if (pathname === "/ghl-outbox") return send(res, 200, ghl);
  if (pathname.startsWith("/ghl/")) {
    const body = req.method === "GET" ? "" : await read(req);
    const asked = `${req.method} ${pathname.slice(4)}`;
    if (req.headers.authorization !== `Bearer ${GHL_TOKEN}` || !req.headers.version || !req.headers["user-agent"]) return send(res, 401, { message: "Invalid token" });
    if (asked === "GET /contacts/search/duplicate") {
      if (url.searchParams.get("locationId") !== GHL_LOCATION) return send(res, 403, { message: "Not this location" });
      ghl.lookups += 1;
      const number = url.searchParams.get("number");
      const email = url.searchParams.get("email");
      const contact = GHL_CONTACTS.find((c) => (number ? c.phone === number : email ? c.email.toLowerCase() === email.toLowerCase() : false)) ?? null;
      return send(res, 200, contact ? { contact, matchingField: number ? "phone" : "email", traceId: "stub" } : { contact: null, traceId: "stub" });
    }
    if (asked === "POST /conversations/messages") {
      const message = JSON.parse(body || "{}");
      const contact = GHL_CONTACTS.find((c) => c.id === message.contactId);
      if (!contact) return send(res, 400, { message: "Contact not found" });
      ghl.messages.push({ ...message, at: Date.now() });
      return send(res, 201, { conversationId: "stubConversation", messageId: `stubMessage${ghl.messages.length}` });
    }
    // What became of a message it took: it went.
    if (req.method === "GET" && /^\/ghl\/conversations\/messages\/(email\/)?stubMessage\d+$/.test(pathname)) return send(res, 200, { [pathname.includes("/email/") ? "emailMessage" : "message"]: { status: "delivered" }, traceId: "stub" });
    // Reading one contact, to see whether they have opted out.
    const one = req.method === "GET" && GHL_CONTACTS.find((c) => pathname === `/ghl/contacts/${c.id}`);
    if (one) return send(res, 200, { contact: { ...one, dnd: false } });
    // Adding a contact, changing one, anything at all: the app has no business asking.
    ghl.other.push({ asked, body: body.slice(0, 200) });
    return send(res, 500, { message: "The app should never ask for this" });
  }

  /* Stripe */
  if (pathname === "/stripe-outbox") return send(res, 200, { checkouts: [...checkouts.values()], verifications: [...verifications.values()], accounts: [...accounts.values()], transfers, asked: stripeAsked });
  // The stand-in for Stripe's page where a tradesman links their account: one link that finishes it.
  const linking = /^\/stripe-connect\/(acct_e2e\d+)(\/finish)?$/.exec(pathname);
  if (linking) {
    const account = accounts.get(linking[1]);
    if (!account) return send(res, 404, { error: "No such account" });
    if (linking[2]) {
      account.capabilities.transfers = "active";
      res.writeHead(302, { location: account.return_url });
      return res.end();
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><title>Stand-in Stripe Connect</title><main data-testid="stub-connect"><a data-testid="stub-connect-finish" href="/stripe-connect/${account.id}/finish">Finish</a></main>`);
  }
  if (/^\/stripe\/v1\/(accounts|account_links|transfers|payment_intents)/.test(pathname)) {
    const body = req.method === "GET" ? "" : await read(req);
    stripeAsked.push({ method: req.method, path: pathname.slice(7) + url.search, body, idempotency: req.headers["idempotency-key"] ?? null });
    if (req.headers.authorization !== `Bearer ${STRIPE_KEY}`) return send(res, 401, { error: { message: "Invalid API Key provided" } });
    const form = new URLSearchParams(body);
    if (req.method === "POST" && pathname === "/stripe/v1/accounts") {
      // The same idempotency key gets the same account, as Stripe's would.
      const again = [...accounts.values()].find((a) => a.idempotency === req.headers["idempotency-key"]);
      if (again) return send(res, 200, again);
      const id = `acct_e2e${String(accounts.size + 1).padStart(6, "0")}`;
      const account = { id, object: "account", type: form.get("type"), country: form.get("country"), metadata: { tradesman: form.get("metadata[tradesman]") }, capabilities: { transfers: "inactive" }, idempotency: req.headers["idempotency-key"] ?? null, return_url: null, sent: Object.fromEntries(form) };
      accounts.set(id, account);
      return send(res, 200, account);
    }
    if (req.method === "POST" && pathname === "/stripe/v1/account_links") {
      const account = accounts.get(form.get("account"));
      if (!account) return send(res, 400, { error: { code: "resource_missing", message: "No such account" } });
      account.return_url = form.get("return_url");
      return send(res, 200, { object: "account_link", url: `${here}/stripe-connect/${account.id}` });
    }
    if (req.method === "GET" && pathname.startsWith("/stripe/v1/accounts/")) {
      const account = accounts.get(pathname.split("/")[4]);
      return account ? send(res, 200, account) : send(res, 404, { error: { message: "No such account" } });
    }
    if (req.method === "POST" && pathname === "/stripe/v1/transfers") {
      const again = transfers.find((t) => t.idempotency === req.headers["idempotency-key"]);
      if (again) return send(res, 200, again);
      const account = accounts.get(form.get("destination"));
      if (!account || account.capabilities.transfers !== "active") return send(res, 400, { error: { code: "account_invalid", message: "That account can't take transfers" } });
      const transfer = { id: `tr_e2e${String(transfers.length + 1).padStart(6, "0")}`, object: "transfer", amount: Number(form.get("amount")), currency: form.get("currency"), destination: account.id, transfer_group: form.get("transfer_group"), reversed: false, metadata: { payout: form.get("metadata[payout]"), invoice: form.get("metadata[invoice]") }, idempotency: req.headers["idempotency-key"] ?? null };
      transfers.push(transfer);
      return send(res, 200, transfer);
    }
    if (req.method === "GET" && pathname === "/stripe/v1/transfers") return send(res, 200, { object: "list", data: transfers.filter((t) => t.transfer_group === url.searchParams.get("transfer_group")) });
    if (req.method === "GET" && pathname.startsWith("/stripe/v1/transfers/")) {
      const transfer = transfers.find((t) => t.id === pathname.split("/")[4]);
      return transfer ? send(res, 200, transfer) : send(res, 404, { error: { message: "No such transfer" } });
    }
    if (req.method === "GET" && pathname.startsWith("/stripe/v1/payment_intents/")) {
      // A card payment's money is available an hour after the stand-in is asked: soon, but not straight away.
      const id = pathname.split("/")[4];
      return send(res, 200, { id, object: "payment_intent", latest_charge: { id: `ch_e2e${id.slice(-6)}`, balance_transaction: { available_on: Math.floor(Date.now() / 1000) + 3600 } } });
    }
    return send(res, 404, { error: { message: "The stand-in doesn't know this" } });
  }
  // The stand-in for Stripe's ID check page: one link that passes, one that fails on the selfie.
  const verifying = /^\/stripe-verify\/(vs_test_e2e\d+)(\/pass|\/fail)?$/.exec(pathname);
  if (verifying) {
    const check = verifications.get(verifying[1]);
    if (!check) return send(res, 404, { error: "No such check" });
    if (verifying[2] === "/pass" && check.status === "requires_input") Object.assign(check, { status: "verified", url: null, last_error: null });
    if (verifying[2] === "/fail" && check.status === "requires_input") Object.assign(check, { last_error: { code: "selfie_face_mismatch", reason: "Selfie doesn't match" } });
    if (verifying[2]) {
      res.writeHead(302, { location: check.return_url });
      return res.end();
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><title>Stand-in ID check</title><main data-testid="stub-verify"><a data-testid="stub-verify-pass" href="/stripe-verify/${check.id}/pass">Pass</a> <a data-testid="stub-verify-fail" href="/stripe-verify/${check.id}/fail">Fail</a></main>`);
  }
  if (pathname.startsWith("/stripe/v1/identity/verification_sessions")) {
    const body = req.method === "GET" ? "" : await read(req);
    stripeAsked.push({ method: req.method, path: pathname.slice(7), body, idempotency: req.headers["idempotency-key"] ?? null });
    if (req.headers.authorization !== `Bearer ${STRIPE_KEY}`) return send(res, 401, { error: { message: "Invalid API Key provided" } });
    if (req.method === "POST" && pathname === "/stripe/v1/identity/verification_sessions") {
      const form = new URLSearchParams(body);
      const id = `vs_test_e2e${String(verifications.size + 1).padStart(4, "0")}`;
      const check = { id, object: "identity.verification_session", status: "requires_input", type: form.get("type"), selfie: form.get("options[document][require_matching_selfie]"), tradesman: form.get("metadata[tradesman]"), return_url: form.get("return_url"), url: `${here}/stripe-verify/${id}`, last_error: null };
      verifications.set(id, check);
      return send(res, 200, check);
    }
    const check = verifications.get(pathname.split("/")[5]);
    if (!check) return send(res, 404, { error: { message: "No such verification session" } });
    if (req.method === "POST" && pathname.endsWith("/cancel")) {
      if (check.status !== "requires_input") return send(res, 400, { error: { message: "Only requires_input sessions can be canceled." } });
      Object.assign(check, { status: "canceled", url: null });
    }
    // Once it has been through the page, a check that's still waiting has its url used up, as Stripe's would.
    return send(res, 200, { ...check, url: req.method === "GET" ? null : check.url });
  }
  // The stand-in for the page a customer pays on: one link that pays, one that goes back without paying.
  const paying = /^\/stripe-checkout\/(cs_test_e2e\d+)(\/pay|\/back)?$/.exec(pathname);
  if (paying) {
    const checkout = checkouts.get(paying[1]);
    if (!checkout) return send(res, 404, { error: "No such checkout" });
    if (paying[2] === "/pay" && checkout.status === "open") Object.assign(checkout, { status: "complete", payment_status: "paid", payment_intent: `pi_e2e${checkout.id.slice(-4)}`, url: null });
    if (paying[2]) {
      res.writeHead(302, { location: paying[2] === "/pay" ? checkout.success_url : checkout.cancel_url });
      return res.end();
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(
      `<!doctype html><title>Stand-in checkout</title><main data-testid="stub-checkout" data-status="${checkout.status}"><h1 data-testid="stub-amount">£${(checkout.amount_total / 100).toFixed(2)}</h1><p data-testid="stub-name">${plain(checkout.name)}</p><p data-testid="stub-description">${plain(checkout.description)}</p><a data-testid="stub-pay" href="/stripe-checkout/${checkout.id}/pay">Pay</a> <a data-testid="stub-back" href="/stripe-checkout/${checkout.id}/back">Back</a></main>`,
    );
  }
  if (pathname.startsWith("/stripe/v1/checkout/sessions")) {
    const body = req.method === "GET" ? "" : await read(req);
    stripeAsked.push({ method: req.method, path: pathname.slice(7), body, idempotency: req.headers["idempotency-key"] ?? null });
    if (req.headers.authorization !== `Bearer ${STRIPE_KEY}`) return send(res, 401, { error: { message: "Invalid API Key provided" } });
    if (req.method === "POST" && pathname === "/stripe/v1/checkout/sessions") {
      const form = new URLSearchParams(body);
      const id = `cs_test_e2e${String(checkouts.size + 1).padStart(4, "0")}`;
      const checkout = {
        id,
        object: "checkout.session",
        status: "open",
        payment_status: "unpaid",
        amount_total: Number(form.get("line_items[0][price_data][unit_amount]")),
        currency: form.get("line_items[0][price_data][currency]"),
        url: `${here}/stripe-checkout/${id}`,
        payment_intent: null,
        expires_at: Number(form.get("expires_at")),
        success_url: form.get("success_url"),
        cancel_url: form.get("cancel_url"),
        name: form.get("line_items[0][price_data][product_data][name]"),
        description: form.get("line_items[0][price_data][product_data][description]"),
        sent: Object.fromEntries(form),
      };
      checkouts.set(id, checkout);
      return send(res, 200, checkout);
    }
    const checkout = checkouts.get(pathname.split("/")[5]);
    if (!checkout) return send(res, 404, { error: { message: "No such checkout.session" } });
    if (req.method === "POST" && pathname.endsWith("/expire")) {
      if (checkout.status !== "open") return send(res, 400, { error: { message: "Only Checkout Sessions with a status in [open] can be expired." } });
      Object.assign(checkout, { status: "expired", url: null });
    }
    return send(res, 200, checkout);
  }

  /* Cloudflare R2 */
  if (pathname === "/r2-kept") return send(res, 200, { files: [...r2Files.keys()] });
  if (/^\/e2e-(videos|backup)\//.test(pathname)) {
    const signed = (req.headers.authorization ?? "").includes("Credential=e2e-r2-id/") || (url.searchParams.get("X-Amz-Signature") ?? "").length === 64;
    if (!signed) return send(res, 403, {});
    const kept = r2Files.get(pathname);
    const locked = kept && pathname.startsWith("/e2e-backup/");
    if (req.method === "PUT") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      if (locked) return send(res, 409, {});
      if (createHash("md5").update(body).digest("base64") !== req.headers["content-md5"]) return send(res, 400, {});
      r2Files.set(pathname, body);
      return res.writeHead(200).end();
    }
    if (req.method === "DELETE") {
      if (locked) return send(res, 409, {});
      r2Files.delete(pathname);
      return res.writeHead(204).end();
    }
    if (!kept) return res.writeHead(404).end();
    const headers = { etag: `"${createHash("md5").update(kept).digest("hex")}"`, "accept-ranges": "bytes", "content-type": url.searchParams.get("response-content-type") ?? "application/octet-stream" };
    // As R2 itself was seen to answer: part of a file, its end (`-50`), and 416 for past its end.
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    const start = !range ? 0 : range[1] === "" ? Math.max(0, kept.length - Number(range[2])) : Number(range[1]);
    const end = range?.[1] && range[2] ? Math.min(Number(range[2]), kept.length - 1) : kept.length - 1;
    if (start >= kept.length) return res.writeHead(416).end();
    res.writeHead(range ? 206 : 200, { ...headers, "content-length": end - start + 1, ...(range ? { "content-range": `bytes ${start}-${end}/${kept.length}` } : {}) });
    return res.end(req.method === "HEAD" ? undefined : kept.subarray(start, end + 1));
  }

  /* Google Places */
  if (pathname.startsWith("/v1/places")) {
    if (req.headers["x-goog-api-key"] !== GOOGLE_KEY) return send(res, 403, { error: { status: "PERMISSION_DENIED" } });
    if (req.method === "POST" && pathname === "/v1/places:searchText") {
      const { textQuery = "" } = JSON.parse((await read(req)) || "{}");
      return send(res, 200, { places: LISTINGS.filter((l) => matches(l.displayName.text, textQuery)) });
    }
    const listing = LISTINGS.find((l) => pathname === `/v1/places/${l.id}`);
    return listing ? send(res, 200, listing) : send(res, 404, { error: { status: "NOT_FOUND" } });
  }

  /* Companies House */
  if (pathname === "/search/companies" || pathname.startsWith("/company/")) {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${COMPANIES_KEY}:`).toString("base64")}`) return send(res, 401, { error: "Invalid Authorization" });
    if (pathname === "/search/companies") return send(res, 200, { items: COMPANIES.filter((c) => matches(c.title, url.searchParams.get("q") ?? "")) });
    const company = COMPANIES.find((c) => pathname === `/company/${c.company_number}`);
    return company ? send(res, 200, companyProfile(company)) : send(res, 404, { errors: [{ error: "company-profile-not-found" }] });
  }

  send(res, 404, { status: 404, error: "Not found" });
}).listen(Number(process.env.PORT ?? 3311), "127.0.0.1");
