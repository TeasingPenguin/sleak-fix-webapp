import { describe, expect, it } from "vitest";
import { customerSignUpSchema, tradeSignUpSchema, verifySchema } from "@/lib/schemas";
import { accountForTradesman, getAccountByEmail, listAccounts, signIn } from "@/server/accounts";
import type { Db } from "@/server/db";
import { AppError } from "@/server/errors";
import { listEvents } from "@/server/events";
import { requireJob } from "@/server/jobs";
import type { Channel, Delivery } from "@/server/notify";
import { patchLink } from "@/server/links";
import { removeDemoData } from "@/server/seed";
import { CODE_MINUTES, CODE_SENDS, CODE_TRIES, codesToPassOn, dismissSignup, getSignup, HAND_HOURS, listSignups, mobileOnFile, resendCode, RESEND_WAIT_MS, signupDTO, startSignup, verifySignup, type Deliver } from "@/server/signups";
import { customerLinkState } from "@/server/views";
import { deleteTradesman, regeneratePin, updateTradesman } from "@/server/tradesmen";
import { addTradesman, makeDb, NOW, PASSWORD, quickAccount, SECRET, usedLink } from "./helpers";

const MINUTE = 60_000;

/** Stands in for the texting and email services: keeps what it was asked to send, and says it was sent (or not). */
function outbox(mode: Delivery | Partial<Record<Channel, Delivery>> = "sent") {
  const sent: { channel: Channel; to: string; code: string }[] = [];
  const deliver: Deliver = async (channel, to, message) => {
    sent.push({ channel, to, code: message.code });
    return typeof mode === "string" ? mode : (mode[channel] ?? "sent");
  };
  const last = (channel: Channel) => sent.filter((m) => m.channel === channel).at(-1)!.code;
  return { sent, deliver, last };
}

const DAN = { email: "Dan@Example.com", password: PASSWORD, name: "Dan Hartley", businessName: "Hartley Plumbing", phone: "07700 900211" };

async function tradeStart(db: Db, box = outbox(), now = NOW, extra: Partial<typeof DAN> = {}) {
  const tradesman = db.prepare("SELECT * FROM tradesmen LIMIT 1").get() ?? addTradesman(db).row;
  const signup = await startSignup(db, { kind: "tradesman", tradesman: tradesman as ReturnType<typeof addTradesman>["row"], ...DAN, ...extra }, { now, secret: SECRET, deliver: box.deliver });
  return { signup, box, tradesman: tradesman as ReturnType<typeof addTradesman>["row"] };
}

const check = (db: Db, id: string, codes: { email?: string; sms?: string }, now = NOW) => verifySignup(db, id, codes, { now, secret: SECRET });
const wrongFor = (code: string) => (code === "000001" ? "000002" : "000001");

async function refusal(run: () => Promise<unknown>): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("Expected that to be refused, and it wasn't.");
}

describe("starting to make an account", () => {
  it("sends a six-digit code to the email and another to the phone, and makes no account yet", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box, tradesman } = await tradeStart(db);
    expect(box.sent.map((m) => [m.channel, m.to])).toEqual([
      ["email", "dan@example.com"],
      ["sms", "+447700900211"],
    ]);
    for (const m of box.sent) expect(m.code).toMatch(/^\d{6}$/);
    expect(box.last("email")).not.toBe(box.last("sms"));
    expect(accountForTradesman(db, tradesman.id)).toBeUndefined();
    expect(signup).toMatchObject({ kind: "tradesman", email: "dan@example.com", phone: "+447700900211", email_delivery: "sent", sms_delivery: "sent", expires_at: NOW + CODE_MINUTES * MINUTE });
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing is making an account. Their codes have been sent");
  });

  it("keeps neither code where it could be read back, nor the password", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const stored = JSON.stringify(db.prepare("SELECT * FROM signups").all());
    for (const secret of [box.last("email"), box.last("sms"), PASSWORD]) expect(stored).not.toContain(secret);
    expect(signup.email_code_enc).toBeNull();
    expect(signup.sms_code_enc).toBeNull();
    expect(signup.password_hash.startsWith("scrypt$")).toBe(true);
    // The admin's list shows that somebody is waiting, and nothing that would let them in.
    const listed = listSignups(db, NOW, SECRET);
    expect(listed).toMatchObject([{ kind: "tradesman", name: "Hartley Plumbing", email: "dan@example.com", emailCode: null, smsCode: null, emailDelivery: "sent", smsDelivery: "sent" }]);
    expect(JSON.stringify(listed)).not.toContain(signup.id);
  });

  it("hands the admin a code to pass on when there is no service to send it, and only that one", async () => {
    const db = makeDb();
    addTradesman(db);
    const { box } = await tradeStart(db, outbox({ sms: "manual" }));
    const [listed] = listSignups(db, NOW, SECRET);
    expect(listed).toMatchObject({ emailCode: null, smsCode: box.last("sms"), emailDelivery: "sent", smsDelivery: "manual" });
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing is making an account and needs their text code from you. It's under Accounts");
    // Even then it is kept encrypted, not as the six digits.
    expect(JSON.stringify(db.prepare("SELECT * FROM signups").all())).not.toContain(box.last("sms"));
  });

  it("tells the browser where the codes went with most of each hidden, and nothing that helps guess them", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const told = signupDTO(signup, NOW);
    expect(told).toMatchObject({ email: "d••@example.com", phone: "07••• •••211", emailVerified: false, smsVerified: false, resendAt: { email: NOW + RESEND_WAIT_MS, sms: NOW + RESEND_WAIT_MS } });
    const text = JSON.stringify(told);
    for (const hidden of [box.last("email"), box.last("sms"), "dan@", "7700900", "hash", "password"]) expect(text).not.toContain(hidden);
  });

  it("only takes a UK mobile, so codes can't be texted abroad or to premium lines at the owner's cost", async () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    // Nothing on file for him that can be texted, so what is typed is what counts.
    db.prepare("UPDATE tradesmen SET phone = '' WHERE id = ?").run(dan.id);
    for (const phone of ["0161 496 0000", "+1 415 555 0100", "0906 123 4567", "07700 90021", ""]) {
      const refused = await refusal(() => tradeStart(db, outbox(), NOW, { phone }));
      expect(refused.status, phone).toBe(400);
      expect(refused.fields?.phone, phone).toBeTruthy();
    }
    for (const phone of ["0161 496 0000", "+1 415 555 0100", "0906 123 4567", "07700 90021"]) {
      expect(tradeSignUpSchema.safeParse({ ...DAN, phone }).success, phone).toBe(false);
      expect(customerSignUpSchema.safeParse({ ...DAN, phone }).success, phone).toBe(false);
    }
    for (const phone of ["07700 900211", "+44 7700 900211", "00447700900211", "447700900211"]) expect(tradeSignUpSchema.safeParse({ ...DAN, phone }).success, phone).toBe(true);
    // It may be left out of the form, because usually there is one on file and nothing is asked for.
    expect(tradeSignUpSchema.parse({ ...DAN, phone: undefined }).phone).toBe("");
    expect(customerSignUpSchema.parse({ email: DAN.email, password: PASSWORD, name: DAN.name, phone: "" }).phone).toBe("");
    expect(db.prepare("SELECT COUNT(*) AS n FROM signups").get()).toEqual({ n: 0 });
  });

  it("is refused for an email that already has an account, and for a tradesman or a job that already has one", async () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    await quickAccount(db, dan, "dan@example.com");
    expect((await refusal(() => tradeStart(db))).code).toBe("email_taken");
    expect((await refusal(() => tradeStart(db, outbox(), NOW, { email: "other@example.com" }))).code).toBe("account_exists");
  });

  it("starting again replaces what was started before, so only the newest codes work", async () => {
    const db = makeDb();
    addTradesman(db);
    const first = await tradeStart(db);
    const second = await tradeStart(db, outbox(), NOW + MINUTE);
    expect(getSignup(db, first.signup.id)).toBeUndefined();
    expect((await refusal(() => check(db, first.signup.id, { email: first.box.last("email"), sms: first.box.last("sms") }))).code).toBe("signup_expired");
    expect((await check(db, second.signup.id, { email: second.box.last("email"), sms: second.box.last("sms") }, NOW + MINUTE)).account).not.toBeNull();
  });
});

describe("the two codes", () => {
  it("make the account once both are right, signed in with the password chosen at the start", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box, tradesman } = await tradeStart(db);
    const done = await check(db, signup.id, { email: box.last("email"), sms: box.last("sms") }, NOW + MINUTE);
    expect(done).toMatchObject({ email: "right", sms: "right", signup: null, started: { name: "Dan Hartley", business_name: "Hartley Plumbing" } });
    expect(done.account).toMatchObject({ kind: "tradesman", email: "dan@example.com", tradesman_id: tradesman.id, phone: "07700 900211", email_verified_at: NOW + MINUTE, phone_verified_at: NOW + MINUTE });
    expect(getSignup(db, signup.id)).toBeUndefined();
    expect(await signIn(db, "dan@example.com", PASSWORD, NOW + MINUTE)).toMatchObject({ ok: true });
    expect(listAccounts(db, NOW)[0]).toMatchObject({ verified: true });
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing created an account");
  });

  it("can come in one at a time, and a right one is kept while the other is put right", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const first = await check(db, signup.id, { email: box.last("email"), sms: wrongFor(box.last("sms")) });
    expect(first).toMatchObject({ email: "right", sms: "wrong", account: null, triesLeft: { sms: CODE_TRIES - 1 } });
    expect(signupDTO(first.signup!, NOW)).toMatchObject({ emailVerified: true, smsVerified: false });
    const second = await check(db, signup.id, { sms: box.last("sms") });
    expect(second).toMatchObject({ email: "already", sms: "right" });
    expect(second.account).not.toBeNull();
  });

  it("takes a customer's first job onto their new account", async () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    const box = outbox();
    const signup = await startSignup(db, { kind: "customer", linkId: link.id, jobId: job.id, isDemo: false, email: "priya@example.com", password: PASSWORD, name: "Priya Shah", phone: "07700 900163" }, { now: NOW, secret: SECRET, deliver: box.deliver });
    const done = await check(db, signup.id, { email: box.last("email"), sms: box.last("sms") });
    expect(done.account).toMatchObject({ kind: "customer", name: "Priya Shah", phone: "07700 900163" });
    expect(requireJob(db, job.id).customer_account_id).toBe(done.account!.id);
    // The same job can't be claimed a second time.
    const again = await refusal(() => startSignup(db, { kind: "customer", linkId: link.id, jobId: job.id, isDemo: false, email: "someone.else@example.com", password: PASSWORD, name: "Somebody Else", phone: "07700 900164" }, { now: NOW, secret: SECRET, deliver: box.deliver }));
    expect(again.code).toBe("account_exists");
  });

  it("get five tries each, and the right one is no use once they are gone", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const code = box.last("email");
    for (let left = CODE_TRIES - 1; left >= 0; left--) {
      expect(await check(db, signup.id, { email: wrongFor(code) })).toMatchObject({ email: "wrong", triesLeft: { email: left } });
    }
    expect(await check(db, signup.id, { email: code })).toMatchObject({ email: "none_left", account: null });
    // The text code's tries are its own.
    expect(await check(db, signup.id, { sms: box.last("sms") })).toMatchObject({ sms: "right", account: null });
    expect(getAccountByEmail(db, "dan@example.com")).toBeUndefined();
  });

  it("give a flood of guesses sent together five tries between them, not five each", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const code = box.last("sms");
    // Every code there is that starts 00, with the right one swapped in near the end.
    const guesses = Array.from({ length: 3000 }, (_, i) => (i === 2500 ? code : String(i).padStart(6, "0") === code ? "999999" : String(i).padStart(6, "0")));
    const results = await Promise.all(guesses.map((sms) => check(db, signup.id, { sms })));
    expect(results.filter((r) => r.sms === "wrong")).toHaveLength(CODE_TRIES);
    expect(results.filter((r) => r.sms === "none_left")).toHaveLength(3000 - CODE_TRIES);
    expect(results.some((r) => r.sms === "right")).toBe(false);
  });

  it("stop working after a quarter of an hour", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const late = await refusal(() => check(db, signup.id, { email: box.last("email"), sms: box.last("sms") }, NOW + CODE_MINUTES * MINUTE));
    expect(late).toMatchObject({ status: 410, code: "signup_expired" });
    expect(listSignups(db, NOW + CODE_MINUTES * MINUTE, SECRET)).toEqual([]);
  });

  it("make one account, however many times both are sent in at once", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const both = { email: box.last("email"), sms: box.last("sms") };
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => check(db, signup.id, both)));
    expect(results.filter((r) => r.status === "fulfilled" && r.value.account).length).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM accounts").get()).toEqual({ n: 1 });
  });

  it("are only ever six digits, and belong to one sign-up: somebody else's id gets nowhere", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    expect((await refusal(() => check(db, "A".repeat(32), { email: box.last("email"), sms: box.last("sms") }))).code).toBe("signup_expired");
    expect((await refusal(() => check(db, "../../etc/passwd", {}))).code).toBe("signup_expired");
    for (const bad of [{ signupId: signup.id, emailCode: "12345" }, { signupId: signup.id, smsCode: "1234567" }, { signupId: signup.id, emailCode: "12345a" }, { signupId: "short", emailCode: "123456" }]) {
      expect(verifySchema.safeParse(bad).success).toBe(false);
    }
    expect(verifySchema.parse({ signupId: signup.id, emailCode: " 123 456 " }).emailCode).toBe("123456");
  });
});

describe("asking for another code", () => {
  it("sends a new one with five fresh tries, and the old one stops working", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const old = box.last("sms");
    for (let i = 0; i < CODE_TRIES; i++) await check(db, signup.id, { sms: wrongFor(old) });
    const later = NOW + RESEND_WAIT_MS;
    const row = await resendCode(db, signup.id, "sms", { now: later, secret: SECRET, deliver: box.deliver });
    expect(row).toMatchObject({ sms_sends: 2, sms_tries: 0, sms_sent_at: later, expires_at: later + CODE_MINUTES * MINUTE });
    const fresh = box.last("sms");
    if (fresh !== old) expect(await check(db, signup.id, { sms: old }, later)).toMatchObject({ sms: "wrong" });
    expect(await check(db, signup.id, { sms: fresh }, later)).toMatchObject({ sms: "right" });
  });

  it("is refused straight after the last one, and after the fourth", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const ctx = (now: number) => ({ now, secret: SECRET, deliver: box.deliver });
    expect(await refusal(() => resendCode(db, signup.id, "email", ctx(NOW + 1000)))).toMatchObject({ status: 429, code: "too_soon" });
    let at = NOW;
    for (let n = 2; n <= CODE_SENDS; n++) {
      at += RESEND_WAIT_MS;
      expect((await resendCode(db, signup.id, "email", ctx(at))).email_sends).toBe(n);
    }
    expect(await refusal(() => resendCode(db, signup.id, "email", ctx(at + RESEND_WAIT_MS)))).toMatchObject({ status: 429, code: "no_more_codes" });
    expect(signupDTO(getSignup(db, signup.id)!, at).resendAt).toMatchObject({ email: null });
    // Four emails went out in all, however hard it was asked.
    expect(box.sent.filter((m) => m.channel === "email")).toHaveLength(CODE_SENDS);
  });

  it("counts a burst of requests as one", async () => {
    const db = makeDb();
    addTradesman(db);
    const { signup, box } = await tradeStart(db);
    const at = NOW + RESEND_WAIT_MS;
    const results = await Promise.allSettled(Array.from({ length: 50 }, () => resendCode(db, signup.id, "sms", { now: at, secret: SECRET, deliver: box.deliver })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(box.sent.filter((m) => m.channel === "sms")).toHaveLength(2);
  });
});

describe("a code the admin has to pass on", () => {
  const HOUR = 60 * MINUTE;

  it("is given a day, not a quarter of an hour: the admin may not see it for hours", async () => {
    const db = makeDb();
    const { signup, box } = await tradeStart(db, outbox({ email: "manual", sms: "sent" }));
    expect(signup.expires_at).toBe(NOW + HAND_HOURS * HOUR);
    // Twenty hours on, both still work.
    const done = await check(db, signup.id, { email: box.last("email"), sms: box.last("sms") }, NOW + 20 * HOUR);
    expect(done.account).toMatchObject({ email: "dan@example.com" });
  });

  it("still runs out, and still only gets five tries however long it waits", async () => {
    const db = makeDb();
    const { signup, box } = await tradeStart(db, outbox("manual"));
    for (let i = 0; i < CODE_TRIES; i++) expect((await check(db, signup.id, { sms: wrongFor(box.last("sms")) }, NOW + i * HOUR)).sms).toBe("wrong");
    expect((await check(db, signup.id, { sms: box.last("sms") }, NOW + 6 * HOUR)).sms).toBe("none_left");
    expect((await refusal(() => check(db, signup.id, { email: box.last("email") }, NOW + HAND_HOURS * HOUR))).status).toBe(410);
  });

  it("goes back to a quarter of an hour once a service has sent the new one instead", async () => {
    const db = makeDb();
    const mode: Partial<Record<Channel, Delivery>> = { email: "manual", sms: "sent" };
    const { signup, box } = await tradeStart(db, outbox(mode));
    mode.email = "sent";
    const later = NOW + RESEND_WAIT_MS + 1;
    const again = await resendCode(db, signup.id, "email", { now: later, secret: SECRET, deliver: box.deliver });
    expect(again.expires_at).toBe(later + CODE_MINUTES * MINUTE);
    expect(again.email_code_enc).toBeNull();
  });

  it("is counted for the admin while it is waiting, and not once it has been typed in or has run out", async () => {
    const db = makeDb();
    expect(codesToPassOn(db, NOW)).toBe(0);
    // Sent by a service: nothing for the admin to do.
    const sent = await tradeStart(db, outbox("sent"));
    expect(codesToPassOn(db, NOW)).toBe(0);
    db.prepare("DELETE FROM signups WHERE id = ?").run(sent.signup.id);

    const { signup, box } = await tradeStart(db, outbox({ email: "manual", sms: "sent" }));
    expect(codesToPassOn(db, NOW)).toBe(1);
    // The texted code coming back changes nothing: the emailed one is still the admin's to send.
    await check(db, signup.id, { sms: box.last("sms") });
    expect(codesToPassOn(db, NOW)).toBe(1);
    await check(db, signup.id, { email: wrongFor(box.last("email")) });
    expect(codesToPassOn(db, NOW)).toBe(1);
    expect(codesToPassOn(db, NOW + HAND_HOURS * HOUR)).toBe(0);
    await check(db, signup.id, { email: box.last("email") });
    expect(codesToPassOn(db, NOW)).toBe(0);
  });
});

describe("a sign-up that shouldn't go through after all", () => {
  it("is ended by a new PIN: whoever held the old one can't finish making an account with it", async () => {
    const db = makeDb();
    const { signup, box, tradesman } = await tradeStart(db);
    regeneratePin(db, tradesman.id, NOW + MINUTE, SECRET);
    expect(getSignup(db, signup.id)).toBeUndefined();
    expect((await refusal(() => check(db, signup.id, { email: box.last("email"), sms: box.last("sms") }, NOW + 2 * MINUTE))).status).toBe(410);
    expect(accountForTradesman(db, tradesman.id)).toBeUndefined();
  });

  it("is ended by switching the tradesman off, and stays ended when they are switched back on", async () => {
    const db = makeDb();
    const { signup, box, tradesman } = await tradeStart(db, outbox("manual"));
    updateTradesman(db, tradesman.id, { active: false }, NOW + MINUTE);
    updateTradesman(db, tradesman.id, { active: true }, NOW + 2 * MINUTE);
    expect((await refusal(() => check(db, signup.id, { email: box.last("email"), sms: box.last("sms") }, NOW + 3 * MINUTE))).status).toBe(410);
    expect(codesToPassOn(db, NOW + 3 * MINUTE)).toBe(0);
  });

  it("is ended by revoking the customer's link, and by deleting the tradesman", async () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    const box = outbox();
    const signup = await startSignup(db, { kind: "customer", linkId: link.id, jobId: job.id, isDemo: false, email: "priya@example.com", password: PASSWORD, name: "Priya Shah", phone: "07700 900163" }, { now: NOW, secret: SECRET, deliver: box.deliver });
    patchLink(db, link.id, "revoke", NOW + MINUTE);
    expect((await refusal(() => check(db, signup.id, { email: box.last("email"), sms: box.last("sms") }, NOW + 2 * MINUTE))).status).toBe(410);
    expect(getAccountByEmail(db, "priya@example.com")).toBeUndefined();

    const trade = await tradeStart(db);
    deleteTradesman(db, trade.tradesman.id);
    expect(getSignup(db, trade.signup.id)).toBeUndefined();
  });

  it("is checked once more at the very end, in case the link was switched off some other way while it waited", async () => {
    const db = makeDb();
    const { signup, box, tradesman } = await tradeStart(db);
    db.prepare("UPDATE tradesmen SET active = 0 WHERE id = ?").run(tradesman.id);
    const refused = await refusal(() => check(db, signup.id, { email: box.last("email"), sms: box.last("sms") }));
    expect(refused).toMatchObject({ status: 409, message: "This link has been switched off." });
    expect(accountForTradesman(db, tradesman.id)).toBeUndefined();

    const { link, job } = usedLink(db);
    const customer = await startSignup(db, { kind: "customer", linkId: link.id, jobId: job.id, isDemo: false, email: "priya@example.com", password: PASSWORD, name: "Priya Shah", phone: "07700 900163" }, { now: NOW, secret: SECRET, deliver: box.deliver });
    db.prepare("UPDATE customer_links SET revoked_at = ? WHERE id = ?").run(NOW, link.id);
    expect((await refusal(() => check(db, customer.id, { email: box.last("email"), sms: box.last("sms") }))).status).toBe(409);
    expect(getAccountByEmail(db, "priya@example.com")).toBeUndefined();
  });

  it("can be thrown away by the admin, by the id their list carries and no other", async () => {
    const db = makeDb();
    const { signup, box, tradesman } = await tradeStart(db, outbox("manual"));
    const listed = listSignups(db, NOW, SECRET)[0];
    expect(listed.id).not.toBe(signup.id);
    // The sign-up's own id, a made-up one and the right id under another server's key all find nothing.
    for (const [id, secret] of [[signup.id, SECRET], ["x".repeat(43), SECRET], [listed.id, "another-secret"]]) expect((await refusal(async () => dismissSignup(db, id, secret, NOW))).status).toBe(404);
    expect(codesToPassOn(db, NOW)).toBe(1);

    dismissSignup(db, listed.id, SECRET, NOW + MINUTE);
    expect(listSignups(db, NOW + MINUTE, SECRET)).toEqual([]);
    expect(codesToPassOn(db, NOW + MINUTE)).toBe(0);
    expect((await refusal(() => check(db, signup.id, { email: box.last("email"), sms: box.last("sms") }, NOW + 2 * MINUTE))).status).toBe(410);
    expect(listEvents(db, 5)[0].summary).toBe("You removed the account Hartley Plumbing was part-way through making");
    // They can simply start again.
    const again = await tradeStart(db, outbox("manual"), NOW + 3 * MINUTE);
    expect(again.tradesman.id).toBe(tradesman.id);
    expect(listSignups(db, NOW + 3 * MINUTE, SECRET)).toHaveLength(1);
  });
});

describe("a tradesman's photo", () => {
  it("is handed back for deleting when they are deleted, and when the demo data is cleared", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    db.prepare("UPDATE tradesmen SET photo_key = ?, photo_updated_at = ? WHERE id = ?").run("2026-11/abc.face.jpg", NOW, dan.id);
    expect(deleteTradesman(db, dan.id)).toEqual({ files: ["2026-11/abc.face.jpg"], idFiles: [] });
    // No photo: nothing to delete.
    expect(deleteTradesman(db, addTradesman(db, "Chris Dobson", "Dobson Fencing").row.id)).toEqual({ files: [], idFiles: [] });

    const demo = addTradesman(db, "Demo Dave", "Demo Decorating").row;
    db.prepare("UPDATE tradesmen SET is_demo = 1, photo_key = ? WHERE id = ?").run("2026-11/demo.face.jpg", demo.id);
    expect(removeDemoData(db).files).toContain("2026-11/demo.face.jpg");
  });
});

describe("the mobile that gets the text", () => {
  const customer = (link: { id: string }, job: { id: string }, phone: string, email = "priya@example.com") =>
    ({ kind: "customer", linkId: link.id, jobId: job.id, isDemo: false, email, password: PASSWORD, name: "Priya Shah", phone }) as const;

  it("is the one on file for the tradesman, whatever is typed into the form", async () => {
    const db = makeDb();
    addTradesman(db);
    // Somebody with Dan's link and PIN, asking for the code to be sent to a mobile of their own.
    const { signup, box } = await tradeStart(db, outbox(), NOW, { phone: "07700 900999" });
    expect(box.sent.filter((m) => m.channel === "sms").map((m) => m.to)).toEqual(["+447700900211"]);
    expect(signup).toMatchObject({ phone: "+447700900211", sms_delivery: "sent" });
    expect(signupDTO(signup, NOW).phone).toBe("07••• •••211");
    // And it is what goes on the account, so the number on file stays the one the admin had.
    const done = await check(db, signup.id, { email: box.last("email"), sms: box.last("sms") });
    expect(done.account).toMatchObject({ phone: "07700 900211" });
    // Nothing typed at all is fine: there was one on file.
    const db2 = makeDb();
    addTradesman(db2);
    expect((await tradeStart(db2, outbox(), NOW, { phone: "" })).signup.phone).toBe("+447700900211");
  });

  it("is never sent by itself to a number that was only typed: that code is the admin's to pass on", async () => {
    for (const onFile of ["", "01632 960123"]) {
      const db = makeDb();
      const dan = addTradesman(db).row;
      db.prepare("UPDATE tradesmen SET phone = ? WHERE id = ?").run(onFile, dan.id);
      expect(mobileOnFile(db, { tradesmanId: dan.id }), onFile).toBeNull();
      // A service is connected and would send it. It isn't asked to.
      const { signup, box } = await tradeStart(db, outbox("sent"), NOW, { phone: "07700 900999" });
      expect(box.sent.map((m) => m.channel), onFile).toEqual(["email"]);
      expect(signup, onFile).toMatchObject({ phone: "+447700900999", email_delivery: "sent", sms_delivery: "manual", expires_at: NOW + HAND_HOURS * 60 * MINUTE });
      const [listed] = listSignups(db, NOW, SECRET);
      expect(listed.smsCode, onFile).toMatch(/^\d{6}$/);
      expect(listed, onFile).toMatchObject({ emailCode: null, phone: "+447700900999", phoneOnFile: onFile, phoneMatches: false });
      expect(listEvents(db)[0].summary).toBe("Hartley Plumbing is making an account and needs their text code from you. It's under Accounts");
      // Asking for another doesn't get it sent either.
      const again = await resendCode(db, signup.id, "sms", { now: NOW + RESEND_WAIT_MS, secret: SECRET, deliver: box.deliver });
      expect(again.sms_delivery, onFile).toBe("manual");
      expect(box.sent.map((m) => m.channel), onFile).toEqual(["email"]);
      // The code the admin passes on still works.
      const code = listSignups(db, NOW + RESEND_WAIT_MS, SECRET)[0].smsCode as string;
      expect((await check(db, signup.id, { email: box.last("email"), sms: code }, NOW + RESEND_WAIT_MS)).account).toMatchObject({ phone: "07700 900999" });
    }
  });

  it("for a customer is the one they gave with their job, or failing that the one on their link", async () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    expect(mobileOnFile(db, { linkId: link.id, jobId: job.id })).toBe("07700 900163");
    const box = outbox();
    const signup = await startSignup(db, customer(link, job, "07700 900999"), { now: NOW, secret: SECRET, deliver: box.deliver });
    expect(box.sent.filter((m) => m.channel === "sms").map((m) => m.to)).toEqual(["+447700900163"]);
    expect(signup.phone).toBe("+447700900163");

    // They gave a landline with the job, and the admin had put their mobile on the link.
    db.prepare("UPDATE jobs SET customer_phone = '0161 496 0000' WHERE id = ?").run(job.id);
    db.prepare("UPDATE customer_links SET customer_phone = '07700 900164' WHERE id = ?").run(link.id);
    expect(mobileOnFile(db, { linkId: link.id, jobId: job.id })).toBe("07700 900164");
    // The form is told the same number, so it can say where the text will go.
    const state = customerLinkState(db, { ...link, customer_phone: "07700 900164" }, NOW);
    expect(state).toMatchObject({ status: "used", prefill: { phone: "07700 900164" } });

    // Neither is a mobile: one has to be typed, and its code comes to the admin.
    db.prepare("UPDATE customer_links SET customer_phone = '' WHERE id = ?").run(link.id);
    expect(mobileOnFile(db, { linkId: link.id, jobId: job.id })).toBeNull();
    expect(customerLinkState(db, { ...link, customer_phone: "" }, NOW)).toMatchObject({ status: "used", prefill: { phone: "0161 496 0000" } });
    const typed = outbox();
    const second = await startSignup(db, customer(link, job, "07700 900999"), { now: NOW + 1, secret: SECRET, deliver: typed.deliver });
    expect(typed.sent.map((m) => m.channel)).toEqual(["email"]);
    expect(second).toMatchObject({ phone: "+447700900999", sms_delivery: "manual" });
    expect((await refusal(() => startSignup(db, customer(link, job, ""), { now: NOW + 2, secret: SECRET, deliver: typed.deliver }))).fields?.phone).toBeTruthy();
  });

  it("stops being sent by itself if the number on file is changed while the codes are out", async () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    const { signup, box } = await tradeStart(db);
    // The admin corrects the number they have for him: the sign-up was started for the old one.
    db.prepare("UPDATE tradesmen SET phone = '07700 900555' WHERE id = ?").run(dan.id);
    const again = await resendCode(db, signup.id, "sms", { now: NOW + RESEND_WAIT_MS, secret: SECRET, deliver: box.deliver });
    expect(again).toMatchObject({ phone: "+447700900211", sms_delivery: "manual" });
    expect(box.sent.filter((m) => m.channel === "sms")).toHaveLength(1);
    expect(listSignups(db, NOW + RESEND_WAIT_MS, SECRET)[0]).toMatchObject({ phoneOnFile: "07700 900555", phoneMatches: false });
    // The email one is nothing to do with the phone, and still goes.
    await resendCode(db, signup.id, "email", { now: NOW + RESEND_WAIT_MS, secret: SECRET, deliver: box.deliver });
    expect(box.sent.filter((m) => m.channel === "email")).toHaveLength(2);
  });
});

describe("what the admin is told about somebody waiting", () => {
  it("is whose link it came through, and whether the mobile is the one already on file", async () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    // The admin only has a landline for Dan, so the mobile was typed by whoever holds his link and PIN.
    db.prepare("UPDATE tradesmen SET phone = ? WHERE id = ?").run("01632 960123", dan.id);
    await tradeStart(db, outbox("manual"), NOW, { name: "D Hartley", businessName: "", phone: "07700 900999" });
    expect(listSignups(db, NOW, SECRET)[0]).toMatchObject({ name: "D Hartley", linkName: "Hartley Plumbing", phoneOnFile: "01632 960123", phoneMatches: false, phone: "+447700900999" });
    // With a mobile on file it is that one, however it is written, and it matches.
    db.prepare("UPDATE tradesmen SET phone = ? WHERE id = ?").run("+44 7700 900211", dan.id);
    await tradeStart(db, outbox("manual"), NOW + 1, { phone: "07700 900999" });
    expect(listSignups(db, NOW + 1, SECRET)[0]).toMatchObject({ linkName: "Hartley Plumbing", phone: "+447700900211", phoneMatches: true });

    // A customer's is the number they gave with the job.
    const { link, job } = usedLink(db);
    await startSignup(db, { kind: "customer", linkId: link.id, jobId: job.id, isDemo: false, email: "priya@example.com", password: PASSWORD, name: "Priya S", phone: "" }, { now: NOW + 2, secret: SECRET, deliver: outbox("manual").deliver });
    expect(listSignups(db, NOW + 2, SECRET)[0]).toMatchObject({ kind: "customer", name: "Priya S", linkName: "Priya Shah", phoneOnFile: "07700 900163", phoneMatches: true });
    // With no number on file at all there is nothing to compare, and nothing is claimed.
    db.prepare("UPDATE customer_links SET customer_phone = '' WHERE id = ?").run(link.id);
    db.prepare("UPDATE jobs SET customer_phone = '' WHERE id = ?").run(job.id);
    expect(listSignups(db, NOW + 2, SECRET)[0]).toMatchObject({ phoneOnFile: "", phoneMatches: false });
  });
});
