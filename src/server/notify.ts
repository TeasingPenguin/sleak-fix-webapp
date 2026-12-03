import { BRAND } from "@/lib/brand";
import { isUkMobile, phoneDigits } from "@/lib/format";
import { rateTake } from "./guard";

/**
 * Sending a code to somebody's phone or email.
 *
 * The app has no texting or email of its own, so each goes out through a
 * service named in `.env.local`. With none set up for a channel, nothing is
 * sent: the code is handed to the admin to pass on, the way reset links are.
 * That keeps sign-up working on day one, and it switches to sending by itself
 * the moment a service is added.
 *
 * Texts: Twilio (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and optionally
 * `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID`).
 * Email: Resend (`RESEND_API_KEY`, `EMAIL_FROM`).
 * Either: GoHighLevel (`GHL_API_TOKEN`, `GHL_LOCATION_ID`, and `GHL_EMAIL_FROM`
 * for email), which only reaches people who are already contacts there.
 * Either: a web address of your own (`CODES_WEBHOOK_URL`, with
 * `CODES_WEBHOOK_SECRET`), for sending through something you already have.
 *
 * Where more than one is set up for a channel they are tried in that order,
 * and the first that sends it wins.
 *
 * None of them is told what the code is for, and none is asked whether a code
 * is right. The code is made here, kept here as a hash, and checked here
 * (`signups.ts`): a service only carries it.
 */

export type Channel = "email" | "sms";
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
type Env = Record<string, string | undefined>;

/** What a code is called when it arrives, and what is said around it. */
export type CodeMessage = { code: string; minutes: number; person?: Person };

/**
 * Who a message is for, for a service that needs a contact to send to. One object
 * is shared by a sign-up's two codes, which is how they share one contact.
 * `phone` is null unless it is the mobile on file, and `email` is blank when it isn't needed. Left out for demo sign-ups.
 */
export type Person = { name: string; email: string; phone: string | null };

/** Something to say by text that isn't a code: a visit being booked, or a reminder of one. */
export type TextMessage = { text: string; person?: Person };
export type Message = CodeMessage | TextMessage;

export type Sender = {
  /** Shown to the admin: which service this is going through. */
  name: string;
  /** True of a service that only reaches people it already has on its books, and refuses anybody else with `NotKnown`. */
  knownOnly?: boolean;
  send: (to: string, message: Message) => Promise<void>;
};

/** What a `knownOnly` sender throws for somebody it doesn't have. Not a fault: the next way of sending is tried. */
export class NotKnown extends Error {
  constructor() {
    super("not somebody this service has on its books");
    this.name = "NotKnown";
  }
}

const TIMEOUT_MS = 8000;
const set = (value: string | undefined): string => value?.trim() ?? "";

/** `07700 900123` → `+447700900123`. */
export function toE164(phone: string): string {
  return `+${phoneDigits(phone)}`;
}

export { isUkMobile };

export function smsText(message: Message): string {
  if ("text" in message) return message.text;
  const { code, minutes } = message;
  return `${code} is your ${BRAND.name} code. It works for ${minutes} minutes. Nobody from ${BRAND.name} will ever ask you for it.`;
}

export function emailContent(message: Message): { subject: string; text: string; html: string } {
  // Only codes go by email.
  if ("text" in message) throw new Error("that message is only for texting");
  const { code, minutes } = message;
  const text = `Your ${BRAND.name} code is ${code}.\n\nType it into the page you were on to finish making your account. It works for ${minutes} minutes.\n\nIf you didn't ask for this, you can ignore it: nothing happens without the code.\n\n${BRAND.company}`;
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:16px;line-height:1.5;color:#18181b;max-width:420px">
<p>Your ${BRAND.name} code is</p>
<p style="font-size:34px;font-weight:700;letter-spacing:6px;margin:8px 0 16px">${code}</p>
<p>Type it into the page you were on to finish making your account. It works for ${minutes} minutes.</p>
<p style="color:#71717a;font-size:14px">If you didn't ask for this, you can ignore it: nothing happens without the code.</p>
<p style="color:#71717a;font-size:14px">${BRAND.company}</p>
</div>`;
  return { subject: `${code} is your ${BRAND.name} code`, text, html };
}

async function expectOk(response: Response, service: string): Promise<void> {
  if (response.ok) return;
  // The service's own words are for the server log, never for whoever is signing up.
  const body = await response.text().catch(() => "");
  throw new Error(`${service} answered ${response.status}: ${body.slice(0, 300)}`);
}

function twilio(env: Env, fetcher: Fetcher): Sender | null {
  const sid = set(env.TWILIO_ACCOUNT_SID);
  const token = set(env.TWILIO_AUTH_TOKEN);
  if (!sid || !token) return null;
  const service = set(env.TWILIO_MESSAGING_SERVICE_SID);
  // A sender name needs no number of its own in the UK: up to eleven letters and digits.
  const from = set(env.TWILIO_FROM) || BRAND.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 11) || "Codes";
  const base = (set(env.TWILIO_API_URL) || "https://api.twilio.com").replace(/\/+$/, "");
  return {
    name: "Twilio",
    async send(to, message) {
      const form = new URLSearchParams({ To: toE164(to), Body: smsText(message) });
      if (service) form.set("MessagingServiceSid", service);
      else form.set("From", from);
      const response = await fetcher(`${base}/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: "POST",
        headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await expectOk(response, "Twilio");
    },
  };
}

function resend(env: Env, fetcher: Fetcher): Sender | null {
  const key = set(env.RESEND_API_KEY);
  const from = set(env.EMAIL_FROM);
  if (!key || !from) return null;
  const base = (set(env.RESEND_API_URL) || "https://api.resend.com").replace(/\/+$/, "");
  return {
    name: "Resend",
    async send(to, message) {
      const response = await fetcher(`${base}/emails`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ from, to: [to], ...emailContent(message) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await expectOk(response, "Resend");
    },
  };
}

/**
 * GoHighLevel, for a business that already texts and emails its customers from
 * there. It can only message somebody it has as a contact, and a contact is
 * not something to add in passing. In a CRM a new contact is a new lead: one
 * added through the API can be tagged as a lead and put into the sales
 * pipeline within a minute, by automations that can't be read from here. So
 * by itself this looks the person up and adds nobody. Somebody it doesn't have is left to the next way of sending, and
 * failing that to the admin.
 *
 * With `GHL_ADD_CONTACTS=1` it adds whoever isn't there, with `SIGNUP_TAG` in
 * the same request, so that a workflow which runs on every new contact can
 * leave out the ones made with that tag. Only turn it on where the workflows
 * do. It never edits the details of a contact already there:
 * if only one of the two details is known, the new contact has just the other.
 *
 * The message has to be going to that contact's own number or address,
 * exactly: a near match must not be sent somebody else's code.
 *
 * It takes a message first and says afterwards whether it went: texts it had
 * accepted have been found marked "failed" a moment later, an account's daily
 * limit having been reached. Somebody waiting for a code
 * that was never sent would be stuck, and the admin wouldn't have it either.
 * So after a short wait it is asked what became of the message, and one it has
 * given up on counts as not sent. Not being able to ask is not a failure.
 */
export const SIGNUP_TAG = "sleakfix sign up";
export const VERIFIED_TAG = "sleakfix verified";

type Contact = { id: string; phone?: unknown; email?: unknown; tags?: unknown };
const addsContacts = (env: Env): boolean => set(env.GHL_ADD_CONTACTS) === "1";
/** Contacts being added, by sign-up, so the email and the text sent together don't each add one. */
const adding = new WeakMap<Person, Promise<Partial<Record<Channel, Contact>>>>();

const ghlBase = (env: Env): string => (set(env.GHL_API_URL) || "https://services.leadconnectorhq.com").replace(/\/+$/, "");
// It turns away requests that don't say what is asking.
const ghlHeaders = (env: Env) => ({ authorization: `Bearer ${set(env.GHL_API_TOKEN)}`, version: "2021-07-28", accept: "application/json", "user-agent": "sleak-fix-codes" });
const ghlForm = (channel: Channel, to: string): string => (channel === "sms" ? toE164(to) : to.trim().toLowerCase());

function exactly(channel: Channel, wanted: string, contact: unknown): contact is Contact {
  const c = contact as Contact | null | undefined;
  const theirs = channel === "sms" ? c?.phone : c?.email;
  return typeof c?.id === "string" && c.id !== "" && typeof theirs === "string" && ghlForm(channel, theirs) === wanted;
}

/** The contact with exactly this number or address; "none" if it plainly has nobody; "unsure" for a near match or an odd answer, which nobody is added on. */
async function findContact(channel: Channel, wanted: string, env: Env, fetcher: Fetcher): Promise<Contact | "none" | "unsure"> {
  const query = new URLSearchParams({ locationId: set(env.GHL_LOCATION_ID), [channel === "sms" ? "number" : "email"]: wanted });
  const looked = await fetcher(`${ghlBase(env)}/contacts/search/duplicate?${query.toString()}`, { headers: ghlHeaders(env), signal: AbortSignal.timeout(TIMEOUT_MS) });
  await expectOk(looked, "GoHighLevel");
  const contact = ((await looked.json().catch(() => null)) as { contact?: unknown } | null)?.contact;
  if (exactly(channel, wanted, contact)) return contact;
  return contact === null ? "none" : "unsure";
}

/** Adds one contact holding whichever of somebody's details aren't there yet, and says who each channel's code should go to. */
async function addContact(person: Person, env: Env, fetcher: Fetcher): Promise<Partial<Record<Channel, Contact>>> {
  const wanted: [Channel, string][] = person.email ? [["email", ghlForm("email", person.email)]] : [];
  if (person.phone) wanted.push(["sms", ghlForm("sms", person.phone)]);
  const found = await Promise.all(wanted.map(async ([channel, to]) => ({ channel, to, contact: await findContact(channel, to, env, fetcher) })));
  const result: Partial<Record<Channel, Contact>> = {};
  for (const { channel, contact } of found) if (typeof contact !== "string") result[channel] = contact;
  const missing = found.filter((f) => f.contact === "none");
  if (missing.length === 0) return result;
  const details = Object.fromEntries(missing.map(({ channel, to }) => [channel === "sms" ? "phone" : "email", to]));
  const made = await fetcher(`${ghlBase(env)}/contacts/`, {
    method: "POST",
    headers: { ...ghlHeaders(env), "content-type": "application/json" },
    body: JSON.stringify({ locationId: set(env.GHL_LOCATION_ID), name: person.name, ...details, tags: [SIGNUP_TAG], source: BRAND.name }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await expectOk(made, "GoHighLevel");
  const contact = ((await made.json().catch(() => null)) as { contact?: unknown } | null)?.contact;
  for (const { channel, to } of missing) if (exactly(channel, to, contact)) result[channel] = contact;
  return result;
}

/**
 * Once both codes are in, marks the contacts sign-up added as real. Only ones
 * with `SIGNUP_TAG` are touched, and only to add a tag. It is a
 * label and nothing depends on it, so a failure is logged and left.
 */
export async function markVerified(person: Person, env: Env = process.env, fetcher: Fetcher = fetch): Promise<void> {
  if (!addsContacts(env) || !set(env.GHL_API_TOKEN) || !set(env.GHL_LOCATION_ID)) return;
  try {
    const found = [await findContact("email", ghlForm("email", person.email), env, fetcher), person.phone ? await findContact("sms", ghlForm("sms", person.phone), env, fetcher) : "none"];
    const ours = found.filter((c): c is Contact => typeof c !== "string" && Array.isArray(c.tags) && c.tags.includes(SIGNUP_TAG));
    for (const id of new Set(ours.map((c) => c.id))) {
      const tagged = await fetcher(`${ghlBase(env)}/contacts/${encodeURIComponent(id)}/tags`, {
        method: "POST",
        headers: { ...ghlHeaders(env), "content-type": "application/json" },
        body: JSON.stringify({ tags: [VERIFIED_TAG] }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await expectOk(tagged, "GoHighLevel");
    }
  } catch (error) {
    console.error("[codes] couldn't mark a contact as verified", error instanceof Error ? error.message : error);
  }
}

/** What became of a text to a trade. `unsure`: it may have gone, so it must not be sent again. */
export type TradeText = { status: "sent" | "failed" | "opted_out" | "unsure"; messageId: string | null };

/** Whether trades can be texted. Without `GHL_ADD_CONTACTS=1` only those already contacts can be. */
export const canTextTrades = (env: Env = process.env): boolean => Boolean(set(env.GHL_API_TOKEN) && set(env.GHL_LOCATION_ID) && set(env.TRADES_FROM_NUMBER));

/**
 * Texts a business found on Google, from the business's own number, adding it
 * as a contact in the shape the CRM's other trades have: the business as the
 * first name and the trade in brackets as the last. `SIGNUP_TAG` is there for the reason above:
 * without it a trade would land in the sales pipeline. Somebody who has opted
 * out (replied STOP) is never texted, and not being able to check counts as opted out.
 */
export async function textTrade(trade: { name: string; phone: string; label: string }, text: string, env: Env = process.env, fetcher: Fetcher = fetch): Promise<TradeText> {
  let messageAsked = false;
  try {
    if (!canTextTrades(env)) return { status: "failed", messageId: null };
    const wanted = ghlForm("sms", trade.phone);
    let contact: Contact | "none" | "unsure" | null = await findContact("sms", wanted, env, fetcher);
    if (contact === "none") {
      if (!addsContacts(env)) return { status: "failed", messageId: null };
      const made = await fetcher(`${ghlBase(env)}/contacts/`, {
        method: "POST",
        headers: { ...ghlHeaders(env), "content-type": "application/json" },
        body: JSON.stringify({ locationId: set(env.GHL_LOCATION_ID), firstName: trade.name, lastName: `(${trade.label})`, companyName: trade.name, phone: wanted, source: "Google Maps search", tags: [SIGNUP_TAG, trade.label] }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await expectOk(made, "GoHighLevel");
      contact = ((await made.json().catch(() => null)) as { contact?: Contact } | null)?.contact ?? null;
    } else if (typeof contact !== "string") {
      const read = await fetcher(`${ghlBase(env)}/contacts/${encodeURIComponent(contact.id)}`, { headers: ghlHeaders(env), signal: AbortSignal.timeout(TIMEOUT_MS) });
      await expectOk(read, "GoHighLevel");
      const full = ((await read.json()) as { contact?: { dnd?: unknown; dndSettings?: { SMS?: { status?: unknown } } } }).contact;
      const sms = full?.dndSettings?.SMS?.status;
      if (!full || full.dnd === true || (sms !== undefined && sms !== "inactive")) return { status: "opted_out", messageId: null };
    }
    if (!exactly("sms", wanted, contact)) return { status: "failed", messageId: null };
    messageAsked = true;
    const sent = await fetcher(`${ghlBase(env)}/conversations/messages`, {
      method: "POST",
      headers: { ...ghlHeaders(env), "content-type": "application/json" },
      body: JSON.stringify({ type: "SMS", contactId: contact.id, message: text, fromNumber: set(env.TRADES_FROM_NUMBER) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // It answered, so a refusal is a refusal.
    if (!sent.ok) messageAsked = sent.status >= 500;
    await expectOk(sent, "GoHighLevel");
    const id = ((await sent.json().catch(() => null)) as { messageId?: unknown } | null)?.messageId;
    return { status: "sent", messageId: typeof id === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(id) ? id : null };
  } catch (error) {
    console.error("[outreach] couldn't text a trade", error instanceof Error ? error.message : error);
    return { status: messageAsked ? "unsure" : "failed", messageId: null };
  }
}

function gohighlevel(channel: Channel, env: Env, fetcher: Fetcher): Sender | null {
  const token = set(env.GHL_API_TOKEN);
  const location = set(env.GHL_LOCATION_ID);
  const emailFrom = set(env.GHL_EMAIL_FROM);
  // Without a from address GoHighLevel sends as whoever's login made the key, which is nobody a customer has heard of.
  if (!token || !location || (channel === "email" && !emailFrom)) return null;
  const base = ghlBase(env);
  const fromNumber = set(env.GHL_FROM_NUMBER);
  // How long it is given before being asked whether the message went. Tests set it to nothing.
  const wait = Number(set(env.GHL_CHECK_AFTER_MS) || 2500);
  const checkAfter = Number.isFinite(wait) && wait >= 0 ? Math.min(wait, 10_000) : 2500;
  const headers = ghlHeaders(env);
  return {
    name: "GoHighLevel",
    knownOnly: !addsContacts(env),
    async send(to, message) {
      const wanted = ghlForm(channel, to);
      let found: Contact | "none" | "unsure" | undefined = await findContact(channel, wanted, env, fetcher);
      const { person } = message;
      if (found === "none" && person && addsContacts(env)) {
        let added = adding.get(person);
        if (!added) adding.set(person, (added = addContact(person, env, fetcher)));
        found = (await added)[channel];
      }
      if (!found || typeof found === "string" || !exactly(channel, wanted, found)) throw new NotKnown();
      const contact = found;
      const theirs = String(contact.email ?? "");

      // A text goes to the contact's own number, which was checked above to be the one wanted. Nothing here
      // names a number to send to: the message can only go where that contact's messages go.
      const body: Record<string, unknown> =
        channel === "sms"
          ? { type: "SMS", contactId: contact.id, message: smsText(message), ...(fromNumber ? { fromNumber } : {}) }
          : { type: "Email", contactId: contact.id, emailFrom, emailTo: theirs.trim(), subject: emailContent(message).subject, html: emailContent(message).html };
      const sent = await fetcher(`${base}/conversations/messages`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await expectOk(sent, "GoHighLevel");

      const id = ((await sent.json().catch(() => null)) as { messageId?: unknown } | null)?.messageId;
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]{6,64}$/.test(id)) return;
      if (checkAfter > 0) await new Promise((done) => setTimeout(done, checkAfter));
      let became: { status?: unknown; error?: unknown } | undefined;
      try {
        // The id it gives for an email is the email's own, which only the email address knows: the other says there is no such message.
        const asked = await fetcher(`${base}/conversations/messages/${channel === "email" ? "email/" : ""}${id}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (asked.ok) {
          type Became = { status?: unknown; error?: unknown };
          const answer = (await asked.json().catch(() => null)) as (Became & { message?: Became; emailMessage?: Became }) | null;
          became = channel === "email" ? (answer?.emailMessage ?? answer ?? undefined) : answer?.message;
        }
      } catch {
        // It took the message. Not being able to ask after it doesn't undo that.
      }
      if (became?.status === "failed") throw new Error(`GoHighLevel took the message and then gave up on it: ${typeof became.error === "string" ? became.error.slice(0, 200) : "no reason given"}`);
    },
  };
}

function webhook(channel: Channel, env: Env, fetcher: Fetcher): Sender | null {
  const url = set(env.CODES_WEBHOOK_URL);
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) return null;
  return {
    name: "your own sender",
    async send(to, message) {
      const response = await fetcher(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-sleakfix-secret": set(env.CODES_WEBHOOK_SECRET) },
        body: JSON.stringify(
          channel === "sms"
            ? { channel, to: toE164(to), ...("code" in message ? { code: message.code } : {}), text: smsText(message) }
            : { channel, to, ...("code" in message ? { code: message.code } : {}), ...emailContent(message) },
        ),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await expectOk(response, "The codes webhook");
    },
  };
}

/** Every service set up for a channel, in the order they are tried. Empty when the admin passes codes on by hand. */
export function sendersFor(channel: Channel, env: Env = process.env, fetcher: Fetcher = fetch): Sender[] {
  return [channel === "sms" ? twilio(env, fetcher) : resend(env, fetcher), gohighlevel(channel, env, fetcher), webhook(channel, env, fetcher)].filter((sender): sender is Sender => sender !== null);
}

/** The first service a channel's codes go out through, or null when the admin passes them on by hand. */
export function senderFor(channel: Channel, env: Env = process.env, fetcher: Fetcher = fetch): Sender | null {
  return sendersFor(channel, env, fetcher)[0] ?? null;
}

export type Delivery = "sent" | "manual";

/** The most codes one phone or one email address is sent in an hour, whoever is asking for them. */
export const CODES_PER_ADDRESS_AN_HOUR = 6;
/** The most that go out by text, and by email, in a day altogether. */
export const CODES_A_DAY = 300;

/**
 * Sends a code if there is a service to send it through, and says which
 * happened. A service that fails, or doesn't have this person, is passed over
 * for the next one. With none left the admin is handed the code, so one bad
 * afternoon at a provider doesn't stop anybody signing up.
 */
export async function deliverCode(channel: Channel, to: string, message: CodeMessage, env: Env = process.env, fetcher: Fetcher = fetch): Promise<Delivery> {
  for (const sender of sendersFor(channel, env, fetcher)) {
    try {
      await sender.send(to, message);
      return "sent";
    } catch (error) {
      // Somebody a contacts-only service doesn't have is expected, and is nobody's fault.
      if (error instanceof NotKnown) continue;
      console.error(`[codes] ${sender.name} couldn't send a code by ${channel}`, error instanceof Error ? error.message : error);
    }
  }
  return "manual";
}

/** What became of a text that isn't a code. There is nobody to hand it to, so it was sent or it wasn't. `unknown`: GoHighLevel doesn't have them, and isn't allowed to add them. */
export type TextDelivery = "sent" | "failed" | "unknown" | "limit" | "off";

/** Sends a text through the first service that will take it. The caller keeps count (`visits.ts`). */
export async function deliverText(to: string, text: string, person: Person, env: Env = process.env, fetcher: Fetcher = fetch): Promise<TextDelivery> {
  const senders = sendersFor("sms", env, fetcher);
  let became: TextDelivery = senders.length === 0 ? "off" : "unknown";
  for (const sender of senders) {
    try {
      await sender.send(to, { text, person });
      return "sent";
    } catch (error) {
      if (error instanceof NotKnown) continue;
      became = "failed";
      console.error(`[visits] ${sender.name} couldn't send a text`, error instanceof Error ? error.message : error);
      // No answer isn't a no: it may have gone. Trying another service could send it twice.
      if (error instanceof Error && error.name === "TimeoutError") return "failed";
    }
  }
  return became;
}

/**
 * What the routes send codes with: `deliverCode`, behind two ceilings. Texts
 * cost money and land on somebody's phone, so however sign-up is leaned on,
 * one address only gets a handful an hour and only so many go out in a day.
 * Past either, nothing is sent and the code is handed to the admin instead,
 * who will see a queue of sign-ups nobody asked for and know something is up.
 */
export async function sendCode(channel: Channel, to: string, message: CodeMessage, env: Env = process.env, fetcher: Fetcher = fetch, now = Date.now()): Promise<Delivery> {
  if (!senderFor(channel, env, fetcher)) return "manual";
  // Counted before anything is sent, so a burst asked for together can't all get through first.
  if (!rateTake("code-to", `${channel}:${to.toLowerCase()}`, CODES_PER_ADDRESS_AN_HOUR, 60 * 60_000, now) || !rateTake("codes-out", channel, CODES_A_DAY, 24 * 60 * 60_000, now)) {
    console.warn(`[codes] not sending another code by ${channel}: the limit has been reached. It has been left for the admin to pass on.`);
    return "manual";
  }
  return deliverCode(channel, to, message, env, fetcher);
}
