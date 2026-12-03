import { beforeEach, describe, expect, it } from "vitest";
import { resetLimits } from "@/server/guard";
import { CODES_A_DAY, CODES_PER_ADDRESS_AN_HOUR, deliverCode, emailContent, isUkMobile, markVerified, SIGNUP_TAG, VERIFIED_TAG, sendCode, senderFor, sendersFor, smsText, toE164, type Fetcher } from "@/server/notify";
import { connections } from "@/server/settings";

beforeEach(() => resetLimits());

/** A stand-in for the internet: keeps every request, and answers with whatever it is told to. */
function wire(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher: Fetcher = async (url, init = {}) => {
    calls.push({ url, init });
    return new Response(status === 200 ? "{}" : "No credit left on this account", { status });
  };
  return { calls, fetcher };
}

const MESSAGE = { code: "482913", minutes: 15 };
const header = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name];

describe("phone numbers", () => {
  it("are written the international way for sending", () => {
    for (const typed of ["07700 900123", "+44 7700 900123", "0044 7700 900123", "447700900123"]) expect(toE164(typed)).toBe("+447700900123");
  });

  it("count as a UK mobile only when they are one", () => {
    expect(isUkMobile("07700 900123")).toBe(true);
    for (const other of ["0161 496 0000", "0906 123 4567", "+1 415 555 0100", "+33 6 12 34 56 78", "077009001", "", "0870 123 4567"]) expect(isUkMobile(other), other).toBe(false);
  });
});

describe("what a code says when it arrives", () => {
  it("leads with the code, says how long it lasts and that nobody will ask for it", () => {
    expect(smsText(MESSAGE)).toBe("482913 is your Sleak Fix code. It works for 15 minutes. Nobody from Sleak Fix will ever ask you for it.");
    const email = emailContent(MESSAGE);
    expect(email.subject).toBe("482913 is your Sleak Fix code");
    expect(email.text).toContain("482913");
    expect(email.html).toContain("482913");
    expect(email.text).toContain("15 minutes");
  });
});

describe("with nothing set up", () => {
  it("there is nobody to send through, so the code is the admin's to pass on", async () => {
    const { calls, fetcher } = wire();
    expect(senderFor("sms", {}, fetcher)).toBeNull();
    expect(senderFor("email", {}, fetcher)).toBeNull();
    expect(await deliverCode("sms", "07700 900123", MESSAGE, {}, fetcher)).toBe("manual");
    expect(await deliverCode("email", "dan@example.com", MESSAGE, {}, fetcher)).toBe("manual");
    expect(calls).toHaveLength(0);
  });

  it("half a set of keys is the same as none", () => {
    expect(senderFor("sms", { TWILIO_ACCOUNT_SID: "AC123" })).toBeNull();
    expect(senderFor("email", { RESEND_API_KEY: "re_123" })).toBeNull();
    expect(senderFor("email", { EMAIL_FROM: "Sleak Fix <codes@sleakfix.example>" })).toBeNull();
  });
});

describe("texts through Twilio", () => {
  const env = { TWILIO_ACCOUNT_SID: "AC123", TWILIO_AUTH_TOKEN: "s3cret" };

  it("go to the number, from the business's name, with the code", async () => {
    const { calls, fetcher } = wire();
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, fetcher)).toBe("sent");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json");
    expect(calls[0].init.method).toBe("POST");
    expect(header(calls[0].init, "authorization")).toBe(`Basic ${Buffer.from("AC123:s3cret").toString("base64")}`);
    const form = new URLSearchParams(calls[0].init.body as string);
    expect(Object.fromEntries(form)).toEqual({ To: "+447700900123", From: "SleakFix", Body: smsText(MESSAGE) });
  });

  it("use a number or a messaging service of your own when one is given", async () => {
    const number = wire();
    await deliverCode("sms", "07700 900123", MESSAGE, { ...env, TWILIO_FROM: "+441614960000" }, number.fetcher);
    expect(new URLSearchParams(number.calls[0].init.body as string).get("From")).toBe("+441614960000");
    const service = wire();
    await deliverCode("sms", "07700 900123", MESSAGE, { ...env, TWILIO_MESSAGING_SERVICE_SID: "MG999" }, service.fetcher);
    const form = new URLSearchParams(service.calls[0].init.body as string);
    expect(form.get("MessagingServiceSid")).toBe("MG999");
    expect(form.has("From")).toBe(false);
  });

  it("fall back to the admin when Twilio says no, or doesn't answer at all", async () => {
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, wire(402).fetcher)).toBe("manual");
    const dead: Fetcher = async () => {
      throw new Error("connection refused");
    };
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, dead)).toBe("manual");
  });
});

describe("email through Resend", () => {
  const env = { RESEND_API_KEY: "re_123", EMAIL_FROM: "Sleak Fix <codes@sleakfix.example>" };

  it("goes to the address, from yours, with the code in the subject", async () => {
    const { calls, fetcher } = wire();
    expect(await deliverCode("email", "dan@example.com", MESSAGE, env, fetcher)).toBe("sent");
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(header(calls[0].init, "authorization")).toBe("Bearer re_123");
    expect(JSON.parse(calls[0].init.body as string)).toMatchObject({ from: "Sleak Fix <codes@sleakfix.example>", to: ["dan@example.com"], subject: "482913 is your Sleak Fix code" });
  });

  it("falls back to the admin when it fails", async () => {
    expect(await deliverCode("email", "dan@example.com", MESSAGE, env, wire(500).fetcher)).toBe("manual");
  });
});

describe("adding sign-ups to GoHighLevel", () => {
  const env = { GHL_API_TOKEN: "pit-test", GHL_LOCATION_ID: "LOC1", GHL_EMAIL_FROM: "Sleak Fix <a@sleak.example>", GHL_CHECK_AFTER_MS: "0", GHL_ADD_CONTACTS: "1" };
  type C = { id: string; phone?: string; email?: string; tags?: string[] };
  const EMAIL = "new@example.com";
  const PHONE = "+447700900555";
  const person = (phone: string | null = PHONE) => ({ name: "New Person", email: EMAIL, phone });

  function crm(contacts: C[] = [], opts: { odd?: unknown; createStatus?: number } = {}) {
    const writes: { path: string; body: Record<string, unknown> }[] = [];
    const fetcher: Fetcher = async (address, init = {}) => {
      const url = new URL(address);
      if ((init.method ?? "GET") === "GET") {
        if (url.pathname !== "/contacts/search/duplicate") return Response.json({ message: { status: "sent" } });
        if ("odd" in opts) return Response.json(opts.odd);
        const [number, email] = [url.searchParams.get("number"), url.searchParams.get("email")];
        return Response.json({ contact: contacts.find((c) => (number ? c.phone === number : c.email === email)) ?? null });
      }
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      writes.push({ path: `${init.method} ${url.pathname}`, body });
      if (url.pathname === "/contacts/") {
        if (opts.createStatus) return new Response("no", { status: opts.createStatus });
        const made = { id: `made-${writes.length}`, ...body } as C;
        contacts.push(made);
        return Response.json({ contact: made }, { status: 201 });
      }
      return Response.json({ messageId: "msg0000001" });
    };
    const both = (who = person()) =>
      Promise.all([deliverCode("email", EMAIL, { ...MESSAGE, person: who }, env, fetcher), deliverCode("sms", PHONE, { ...MESSAGE, person: who }, env, fetcher)]);
    return { writes, fetcher, both, creates: () => writes.filter((w) => w.path === "POST /contacts/"), sends: () => writes.filter((w) => w.path === "POST /conversations/messages") };
  }

  it("makes one contact for both codes, with the tag in the request that makes it", async () => {
    const ghl = crm();
    expect(await ghl.both()).toEqual(["sent", "sent"]);
    expect(ghl.creates().map((c) => c.body)).toEqual([expect.objectContaining({ locationId: "LOC1", name: "New Person", email: EMAIL, phone: PHONE, tags: [SIGNUP_TAG] })]);
    expect(new Set(ghl.sends().map((s) => s.body.contactId)).size).toBe(1);
  });

  it("uses contacts already there and changes none of them", async () => {
    const ghl = crm([{ id: "a", email: EMAIL }, { id: "b", phone: PHONE }]);
    expect(await ghl.both()).toEqual(["sent", "sent"]);
    expect(ghl.writes.every((w) => w.path === "POST /conversations/messages")).toBe(true);
    expect(ghl.sends().map((s) => s.body.contactId).sort()).toEqual(["a", "b"]);
  });

  it("adds only the detail that is missing", async () => {
    const ghl = crm([{ id: "b", phone: PHONE }]);
    expect(await ghl.both()).toEqual(["sent", "sent"]);
    expect(ghl.creates()).toHaveLength(1);
    expect(ghl.creates()[0].body).toMatchObject({ email: EMAIL });
    expect(ghl.creates()[0].body).not.toHaveProperty("phone");
  });

  it("leaves out a mobile that isn't on file", async () => {
    const ghl = crm();
    expect(await deliverCode("email", EMAIL, { ...MESSAGE, person: person(null) }, env, ghl.fetcher)).toBe("sent");
    expect(ghl.creates()[0].body).not.toHaveProperty("phone");
  });

  it("adds nobody when switched off, for a demo sign-up, or on a near match or an odd answer", async () => {
    const off = crm();
    expect(await deliverCode("sms", PHONE, { ...MESSAGE, person: person() }, { ...env, GHL_ADD_CONTACTS: "" }, off.fetcher)).toBe("manual");
    expect(await deliverCode("sms", PHONE, MESSAGE, env, off.fetcher)).toBe("manual");
    expect(off.writes).toEqual([]);
    for (const odd of [{}, null, { contact: { id: "x", phone: "+447700900556", email: "other@example.com" } }]) {
      const ghl = crm([], { odd });
      expect(await ghl.both()).toEqual(["manual", "manual"]);
      expect(ghl.writes).toEqual([]);
    }
  });

  it("hands both codes to the admin, and asks only once, when a contact can't be made", async () => {
    const ghl = crm([], { createStatus: 403 });
    expect(await ghl.both()).toEqual(["manual", "manual"]);
    expect(ghl.writes).toHaveLength(1);
  });

  it("marks only contacts that came from sign-up as verified", async () => {
    const ghl = crm([{ id: "ours", email: EMAIL, tags: [SIGNUP_TAG] }, { id: "customer", phone: PHONE, tags: ["customer"] }]);
    await markVerified(person(), env, ghl.fetcher);
    expect(ghl.writes).toEqual([{ path: "POST /contacts/ours/tags", body: { tags: [VERIFIED_TAG] } }]);
    await markVerified(person(), { ...env, GHL_ADD_CONTACTS: "" }, ghl.fetcher);
    expect(ghl.writes).toHaveLength(1);
  });
});

describe("texts and email through GoHighLevel", () => {
  // The wait before asking what became of a message is set to nothing, so these don't each take seconds.
  const env = { GHL_API_TOKEN: "pit-test", GHL_LOCATION_ID: "LOC1", GHL_EMAIL_FROM: "Sleak Fix <admin@sleak.example>", GHL_CHECK_AFTER_MS: "0" };
  const BASE = "https://services.leadconnectorhq.com";

  /**
   * A stand-in for GoHighLevel holding a few contacts. It answers the lookup, takes (or refuses) a message,
   * and says what became of one: `became` is the answer to that, or a status code when it can't say.
   */
  function crm(contacts: { id: string; phone?: string; email?: string }[], sendStatus = 200, became: { status: string; error?: string } | number = { status: "delivered" }) {
    const calls: { method: string; url: URL; init: RequestInit; body: Record<string, unknown> | null }[] = [];
    const fetcher: Fetcher = async (address, init = {}) => {
      const url = new URL(address);
      const method = init.method ?? "GET";
      calls.push({ method, url, init, body: init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null });
      if (method === "GET" && url.pathname === "/contacts/search/duplicate") {
        const number = url.searchParams.get("number");
        const email = url.searchParams.get("email");
        const contact = contacts.find((c) => (number ? c.phone === number : c.email?.toLowerCase() === email?.toLowerCase())) ?? null;
        return Response.json({ contact, traceId: "t" });
      }
      if (method === "POST" && url.pathname === "/conversations/messages") return sendStatus === 200 ? Response.json({ messageId: "msg0000001" }) : new Response("Cannot send message as DND is active for SMS.", { status: sendStatus });
      // Like the real one, an email's id is only known at the email address, and a text's only at the other.
      const last = calls.filter((c) => c.method === "POST").at(-1)?.body?.type;
      if (method === "GET" && url.pathname === "/conversations/messages/email/msg0000001" && last === "Email") return typeof became === "number" ? new Response("no", { status: became }) : Response.json({ emailMessage: became });
      if (method === "GET" && url.pathname === "/conversations/messages/msg0000001" && last === "Email") return new Response("Message does not exist", { status: 400 });
      if (method === "GET" && url.pathname === "/conversations/messages/msg0000001") return typeof became === "number" ? new Response("no", { status: became }) : Response.json({ message: became, traceId: "t" });
      return new Response("not something this app should ever ask for", { status: 500 });
    };
    return { calls, fetcher };
  }

  const DAN = { id: "c-dan", phone: "+447700900123", email: "Dan@Example.com" };

  it("texts somebody who is already a contact, at their own number", async () => {
    const { calls, fetcher } = crm([DAN]);
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, fetcher)).toBe("sent");
    // Who they are, the message, and then what became of it.
    expect(calls.map((c) => `${c.method} ${c.url.origin}${c.url.pathname}`)).toEqual([`GET ${BASE}/contacts/search/duplicate`, `POST ${BASE}/conversations/messages`, `GET ${BASE}/conversations/messages/msg0000001`]);
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({ locationId: "LOC1", number: "+447700900123" });
    for (const call of calls) {
      expect(header(call.init, "authorization")).toBe("Bearer pit-test");
      expect(header(call.init, "version")).toBe("2021-07-28");
      // It turns away anything that doesn't say what is asking.
      expect(header(call.init, "user-agent")).toBeTruthy();
    }
    // Sent to the contact, not to a number: it can only go where that contact's messages go.
    expect(calls[1].body).toEqual({ type: "SMS", contactId: "c-dan", message: smsText(MESSAGE) });
  });

  it("emails somebody whose address is already on a contact, from the business's own address", async () => {
    const { calls, fetcher } = crm([DAN]);
    expect(await deliverCode("email", " dan@EXAMPLE.com ", MESSAGE, env, fetcher)).toBe("sent");
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({ locationId: "LOC1", email: "dan@example.com" });
    expect(calls[1].body).toEqual({ type: "Email", contactId: "c-dan", emailFrom: "Sleak Fix <admin@sleak.example>", emailTo: "Dan@Example.com", subject: "482913 is your Sleak Fix code", html: emailContent(MESSAGE).html });
  });

  it("sends from a number of your choosing when one is given", async () => {
    const { calls, fetcher } = crm([DAN]);
    await deliverCode("sms", "07700 900123", MESSAGE, { ...env, GHL_FROM_NUMBER: "+441614960000" }, fetcher);
    expect(calls[1].body).toEqual({ type: "SMS", contactId: "c-dan", message: smsText(MESSAGE), fromNumber: "+441614960000" });
  });

  it("never adds a contact: somebody it doesn't have gets their code from the admin instead", async () => {
    const { calls, fetcher } = crm([DAN]);
    expect(await deliverCode("sms", "07700 900999", MESSAGE, env, fetcher)).toBe("manual");
    expect(await deliverCode("email", "new@example.com", MESSAGE, env, fetcher)).toBe("manual");
    // Two lookups, and nothing else: nothing was made, changed or sent.
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["GET /contacts/search/duplicate", "GET /contacts/search/duplicate"]);
  });

  it("only ever looks people up and sends a message, whatever happens", async () => {
    const { calls, fetcher } = crm([DAN], 400);
    for (const to of ["07700 900123", "07700 900999"]) await deliverCode("sms", to, MESSAGE, env, fetcher);
    for (const to of ["dan@example.com", "new@example.com"]) await deliverCode("email", to, MESSAGE, env, fetcher);
    for (const call of calls) expect(["GET /contacts/search/duplicate", "POST /conversations/messages", "GET /conversations/messages/msg0000001"]).toContain(`${call.method} ${call.url.pathname}`);
    expect(calls.filter((c) => c.method !== "GET" && c.method !== "POST")).toEqual([]);
    // The only thing ever posted is a message.
    expect(calls.filter((c) => c.method === "POST").every((c) => c.url.pathname === "/conversations/messages")).toBe(true);
  });

  it("asks what became of a message, and one GoHighLevel gave up on comes to the admin instead", async () => {
    // It takes a message and says afterwards whether it went: here its limit for the day had been reached.
    const gaveUp = crm([DAN], 200, { status: "failed", error: "You have reached your SMS sending limit of 500 for the day." });
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, gaveUp.fetcher)).toBe("manual");
    expect(gaveUp.calls.at(-1)?.url.pathname).toBe("/conversations/messages/msg0000001");
    expect(await deliverCode("email", "dan@example.com", MESSAGE, env, crm([DAN], 200, { status: "failed" }).fetcher)).toBe("manual");
    // Still on its way, sent or delivered all count as sent.
    for (const status of ["pending", "sent", "delivered", "read", "something new"]) expect(await deliverCode("sms", "07700 900123", MESSAGE, env, crm([DAN], 200, { status }).fetcher), status).toBe("sent");
    // And not being able to ask doesn't undo a message it took.
    for (const cantSay of [404, 429, 500]) expect(await deliverCode("sms", "07700 900123", MESSAGE, env, crm([DAN], 200, cantSay).fetcher), String(cantSay)).toBe("sent");
    const deaf: Fetcher = async (address, init = {}) => {
      if ((init.method ?? "GET") === "GET" && new URL(address).pathname.startsWith("/conversations/messages/")) throw new Error("timed out");
      return crm([DAN]).fetcher(address, init);
    };
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, deaf)).toBe("sent");
    // An answer to the message with no id in it, or a strange one, is simply not asked after.
    const noId: Fetcher = async (address, init = {}) => {
      const url = new URL(address);
      if ((init.method ?? "GET") === "POST") return Response.json({ messageId: "../../contacts/c-dan" });
      if (url.pathname.startsWith("/conversations/messages/") || url.pathname.includes("..")) throw new Error("asked after a message by an id that was never one");
      return crm([DAN]).fetcher(address, init);
    };
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, noId)).toBe("sent");
  });

  it("waits a moment before asking, and not for long whatever it is told", async () => {
    const { fetcher } = crm([DAN]);
    const started = Date.now();
    await deliverCode("sms", "07700 900123", MESSAGE, { ...env, GHL_CHECK_AFTER_MS: "120" }, fetcher);
    expect(Date.now() - started).toBeGreaterThanOrEqual(110);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("won't send to a contact the lookup hands back unless the number or address is exactly theirs", async () => {
    // A lookup that answers with somebody else: a near match, or a contact found by a second number.
    const loose: Fetcher = async (address, init = {}) => {
      if ((init.method ?? "GET") === "GET") return Response.json({ contact: { id: "c-else", phone: "+447700900555", email: "else@example.com" } });
      throw new Error("a message was sent to the wrong person");
    };
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, loose)).toBe("manual");
    expect(await deliverCode("email", "dan@example.com", MESSAGE, env, loose)).toBe("manual");
    // And an answer that isn't what was expected is nobody.
    for (const answer of [{}, { contact: {} }, { contact: { id: 7, phone: "+447700900123" } }, { contact: { id: "c1" } }, null, "nonsense"]) {
      const odd: Fetcher = async (address, init = {}) => {
        if ((init.method ?? "GET") === "GET") return new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status: 200 });
        throw new Error("a message was sent on the strength of a nonsense answer");
      };
      expect(await deliverCode("sms", "07700 900123", MESSAGE, env, odd), JSON.stringify(answer)).toBe("manual");
    }
  });

  it("falls back to the admin when it refuses the message, the lookup fails, or it doesn't answer", async () => {
    // Somebody who has asked not to be texted is refused by GoHighLevel itself, and that is respected.
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, crm([DAN], 400).fetcher)).toBe("manual");
    const down: Fetcher = async () => new Response("Unauthorized", { status: 401 });
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, down)).toBe("manual");
    const dead: Fetcher = async () => {
      throw new Error("timed out");
    };
    expect(await deliverCode("email", "dan@example.com", MESSAGE, env, dead)).toBe("manual");
  });

  it("needs its token and its sub-account, and for email a from address", () => {
    expect(senderFor("sms", { GHL_API_TOKEN: "pit-test" })).toBeNull();
    expect(senderFor("sms", { GHL_LOCATION_ID: "LOC1" })).toBeNull();
    expect(senderFor("sms", { GHL_API_TOKEN: "pit-test", GHL_LOCATION_ID: "LOC1" })?.name).toBe("GoHighLevel");
    // Without one GoHighLevel sends as whoever's login made the key.
    expect(senderFor("email", { GHL_API_TOKEN: "pit-test", GHL_LOCATION_ID: "LOC1" })).toBeNull();
    expect(senderFor("email", env)?.name).toBe("GoHighLevel");
  });

  it("can be pointed at a stand-in, for tests", async () => {
    const { calls, fetcher } = crm([DAN]);
    const there = (url: URL) => `${url.origin}${url.pathname}`;
    await deliverCode("sms", "07700 900123", MESSAGE, { ...env, GHL_API_URL: "http://127.0.0.1:3311/ghl/" }, async (address, init) => {
      const url = new URL(address);
      calls.push({ method: init?.method ?? "GET", url, init: init ?? {}, body: null });
      return fetcher(`${BASE}${url.pathname.replace(/^\/ghl/, "")}${url.search}`, init);
    });
    expect(calls.filter((c) => c.url.hostname === "127.0.0.1").map((c) => there(c.url))).toEqual(["http://127.0.0.1:3311/ghl/contacts/search/duplicate", "http://127.0.0.1:3311/ghl/conversations/messages", "http://127.0.0.1:3311/ghl/conversations/messages/msg0000001"]);
  });

  it("comes after a texting or email service of its own, and is tried when that one fails", async () => {
    const both = { ...env, TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", RESEND_API_KEY: "re_1", EMAIL_FROM: "Sleak Fix <codes@sleakfix.example>", CODES_WEBHOOK_URL: "https://hooks.example.com/codes" };
    expect(sendersFor("sms", both).map((s) => s.name)).toEqual(["Twilio", "GoHighLevel", "your own sender"]);
    expect(sendersFor("email", both).map((s) => s.name)).toEqual(["Resend", "GoHighLevel", "your own sender"]);

    // Twilio is down. GoHighLevel has Dan, so it sends his. It doesn't have the other, so that one goes on to the last.
    const held = crm([DAN]);
    const seen: string[] = [];
    const fetcher: Fetcher = async (address, init) => {
      const url = new URL(address);
      seen.push(url.hostname);
      if (url.hostname === "api.twilio.com") return new Response("down", { status: 503 });
      if (url.hostname === "hooks.example.com") return new Response("{}", { status: 200 });
      return held.fetcher(address, init);
    };
    expect(await deliverCode("sms", "07700 900123", MESSAGE, both, fetcher)).toBe("sent");
    expect(seen).toEqual(["api.twilio.com", "services.leadconnectorhq.com", "services.leadconnectorhq.com", "services.leadconnectorhq.com"]);
    seen.length = 0;
    expect(await deliverCode("sms", "07700 900999", MESSAGE, both, fetcher)).toBe("sent");
    expect(seen).toEqual(["api.twilio.com", "services.leadconnectorhq.com", "hooks.example.com"]);
  });

  it("is shown to the admin for what it is: it only reaches people already in the contacts", () => {
    expect(connections(env)).toMatchObject({ sms: "GoHighLevel", email: "GoHighLevel", knownOnly: { sms: true, email: true } });
    expect(connections({ ...env, TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t" })).toMatchObject({ sms: "Twilio, then GoHighLevel", email: "GoHighLevel", knownOnly: { sms: false, email: true } });
    expect(connections({})).toMatchObject({ sms: null, email: null, knownOnly: { sms: false, email: false } });
    // The token is never part of what the admin's screen is sent.
    expect(JSON.stringify(connections(env))).not.toContain("pit-test");
  });
});

describe("a sender of your own", () => {
  const env = { CODES_WEBHOOK_URL: "https://hooks.example.com/codes", CODES_WEBHOOK_SECRET: "shh" };

  it("is used for whichever of the two has no service of its own", async () => {
    const { calls, fetcher } = wire();
    expect(await deliverCode("sms", "07700 900123", MESSAGE, env, fetcher)).toBe("sent");
    expect(await deliverCode("email", "dan@example.com", MESSAGE, env, fetcher)).toBe("sent");
    expect(calls.map((c) => c.url)).toEqual(["https://hooks.example.com/codes", "https://hooks.example.com/codes"]);
    expect(header(calls[0].init, "x-sleakfix-secret")).toBe("shh");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ channel: "sms", to: "+447700900123", code: "482913", text: smsText(MESSAGE) });
    expect(JSON.parse(calls[1].init.body as string)).toMatchObject({ channel: "email", to: "dan@example.com", code: "482913", subject: "482913 is your Sleak Fix code" });
    // A real service, where there is one, comes first.
    expect(senderFor("sms", { ...env, TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t" })?.name).toBe("Twilio");
  });

  it("has to be an https address: codes are never posted in the clear", () => {
    expect(senderFor("sms", { CODES_WEBHOOK_URL: "http://hooks.example.com/codes" })).toBeNull();
    expect(senderFor("sms", { CODES_WEBHOOK_URL: "ftp://hooks.example.com" })).toBeNull();
    expect(senderFor("sms", { CODES_WEBHOOK_URL: "http://127.0.0.1:9999/codes" })?.name).toBe("your own sender");
  });
});

describe("how many codes can be sent", () => {
  const env = { TWILIO_ACCOUNT_SID: "AC123", TWILIO_AUTH_TOKEN: "s3cret", RESEND_API_KEY: "re_123", EMAIL_FROM: "Sleak Fix <codes@sleakfix.example>" };
  const T = 1_800_000_000_000;
  const HOUR = 60 * 60_000;

  it("one phone is only texted a handful an hour, however many are asked for at once; the rest go to the admin", async () => {
    const { calls, fetcher } = wire();
    const outcomes = await Promise.all(Array.from({ length: 40 }, () => sendCode("sms", "+447700900123", MESSAGE, env, fetcher, T)));
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(CODES_PER_ADDRESS_AN_HOUR);
    expect(outcomes.filter((o) => o === "manual")).toHaveLength(40 - CODES_PER_ADDRESS_AN_HOUR);
    expect(calls).toHaveLength(CODES_PER_ADDRESS_AN_HOUR);
    // Somebody else's phone is not held up by it, and nor is the same person's email.
    expect(await sendCode("sms", "+447700900124", MESSAGE, env, fetcher, T)).toBe("sent");
    expect(await sendCode("email", "dan@example.com", MESSAGE, env, fetcher, T)).toBe("sent");
    // An hour on, it can be texted again.
    expect(await sendCode("sms", "+447700900123", MESSAGE, env, fetcher, T + HOUR - 1)).toBe("manual");
    expect(await sendCode("sms", "+447700900123", MESSAGE, env, fetcher, T + HOUR + 1)).toBe("sent");
  });

  it("an email address is counted whatever capitals it is typed with", async () => {
    const { calls, fetcher } = wire();
    for (let i = 0; i < CODES_PER_ADDRESS_AN_HOUR; i++) expect(await sendCode("email", i % 2 ? "Dan@Example.com" : "dan@example.com", MESSAGE, env, fetcher, T)).toBe("sent");
    expect(await sendCode("email", "DAN@EXAMPLE.COM", MESSAGE, env, fetcher, T)).toBe("manual");
    expect(calls).toHaveLength(CODES_PER_ADDRESS_AN_HOUR);
  });

  it("only so many texts go out in a day altogether, to however many different phones", async () => {
    const { calls, fetcher } = wire();
    const outcomes: string[] = [];
    for (let i = 0; i < CODES_A_DAY + 50; i++) outcomes.push(await sendCode("sms", `+4477009${String(i).padStart(5, "0")}`, MESSAGE, env, fetcher, T + i));
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(CODES_A_DAY);
    expect(calls).toHaveLength(CODES_A_DAY);
    // Email has a day's worth of its own.
    expect(await sendCode("email", "dan@example.com", MESSAGE, env, fetcher, T)).toBe("sent");
    // And a day later the texts start again.
    expect(await sendCode("sms", "+447700900345", MESSAGE, env, fetcher, T + 24 * HOUR + CODES_A_DAY + 50)).toBe("sent");
  });

  it("nothing is counted when there is nothing to send through", async () => {
    const { calls, fetcher } = wire();
    for (let i = 0; i < 50; i++) expect(await sendCode("sms", "+447700900123", MESSAGE, {}, fetcher, T)).toBe("manual");
    expect(calls).toHaveLength(0);
    // The first real one afterwards still goes.
    expect(await sendCode("sms", "+447700900123", MESSAGE, env, fetcher, T)).toBe("sent");
  });
});
