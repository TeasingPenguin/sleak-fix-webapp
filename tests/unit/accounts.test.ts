import { describe, expect, it } from "vitest";
import { passwordSchema, signInSchema, tradeSignUpSchema } from "@/lib/schemas";
import {
  accountForReset,
  accountForTradesman,
  createAccount,
  createCustomerAccount,
  createTradesmanAccount,
  deleteAccount,
  getAccount,
  issueReset,
  listAccounts,
  meDTO,
  otherAccount,
  redeemReset,
  setAccountActive,
  setPassword,
  SIGN_IN_ATTEMPTS,
  SIGN_IN_LOCK_MS,
  signIn,
} from "@/server/accounts";
import { hashPassword, hashToken, verifyPassword } from "@/server/crypto";
import { getJob } from "@/server/jobs";
import { getTradesman } from "@/server/tradesmen";
import { addJob, addTradesman, HOUR, JOB, makeDb, NOW, PASSWORD, quickAccount, usedLink } from "./helpers";

describe("passwords", () => {
  it("are hashed, never stored as typed, and only the right one matches", async () => {
    const hash = await hashPassword(PASSWORD);
    expect(hash).not.toContain(PASSWORD);
    expect(hash.startsWith("scrypt$15$8$3$")).toBe(true);
    expect(await verifyPassword(PASSWORD, hash)).toBe(true);
    expect(await verifyPassword("three green van", hash)).toBe(false);
  });

  it("hash differently every time, so two people with the same password can't be spotted", async () => {
    expect(await hashPassword(PASSWORD)).not.toBe(await hashPassword(PASSWORD));
  });

  it("never match a damaged or made-up hash", async () => {
    expect(await verifyPassword(PASSWORD, "")).toBe(false);
    expect(await verifyPassword(PASSWORD, "plain-text")).toBe(false);
    expect(await verifyPassword(PASSWORD, "scrypt$99$8$3$AAAA$AAAA")).toBe(false);
    expect(await verifyPassword(PASSWORD, "scrypt$15$8$3$$")).toBe(false);
  });

  it("have to be at least eight characters and not one everybody tries first", () => {
    expect(passwordSchema.safeParse("short").success).toBe(false);
    expect(passwordSchema.safeParse("password123").success).toBe(false);
    expect(passwordSchema.safeParse("Liverpool1").success).toBe(false);
    expect(passwordSchema.safeParse("aaaaaaaaaa").success).toBe(false);
    expect(passwordSchema.safeParse(PASSWORD).success).toBe(true);
  });

  it("are not held to today's rules when signing in, only when choosing one", () => {
    expect(signInSchema.safeParse({ email: "dan@example.com", password: "short" }).success).toBe(true);
    expect(tradeSignUpSchema.safeParse({ email: "dan@example.com", password: "short", name: "Dan", businessName: "", phone: "" }).success).toBe(false);
  });
});

describe("a tradesman's account", () => {
  it("is made from their link and belongs to their business", async () => {
    const db = makeDb();
    const { row } = addTradesman(db);
    const account = await createTradesmanAccount(db, row, { email: "  Dan@Hartley-Plumbing.example ", password: PASSWORD }, NOW);

    expect(account.kind).toBe("tradesman");
    expect(account.tradesman_id).toBe(row.id);
    // Emails are compared without regard to case or stray spaces.
    expect(account.email).toBe("dan@hartley-plumbing.example");
    expect(account.password_hash).not.toContain(PASSWORD);
    expect(accountForTradesman(db, row.id)?.id).toBe(account.id);
    // It lands on their own link, which is the same page their PIN opens.
    expect(meDTO(db, account).home).toBe(`/t/${row.url_key}`);
  });

  it("can only be made once per tradesman, and once per email", async () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    const aisha = addTradesman(db, "Aisha Rahman", "Rahman Electrical").row;
    await createTradesmanAccount(db, dan, { email: "dan@example.com", password: PASSWORD }, NOW);

    await expect(createTradesmanAccount(db, dan, { email: "other@example.com", password: PASSWORD }, NOW)).rejects.toMatchObject({ code: "account_exists" });
    await expect(createTradesmanAccount(db, aisha, { email: "DAN@example.com", password: PASSWORD }, NOW)).rejects.toMatchObject({ code: "email_taken" });
    expect(listAccounts(db, NOW)).toHaveLength(1);
  });

  it("goes when the tradesman is deleted, but deleting the account leaves the tradesman alone", async () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    const account = await createTradesmanAccount(db, dan, { email: "dan@example.com", password: PASSWORD }, NOW);

    deleteAccount(db, account.id, NOW);
    expect(getAccount(db, account.id)).toBeUndefined();
    expect(getTradesman(db, dan.id)).toBeDefined();

    const again = await createTradesmanAccount(db, dan, { email: "dan@example.com", password: PASSWORD }, NOW);
    db.prepare("DELETE FROM tradesmen WHERE id = ?").run(dan.id);
    expect(getAccount(db, again.id)).toBeUndefined();
  });
});

describe("a customer's account", () => {
  it("is made from the link they posted through, and takes that job with it", async () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    const account = await createCustomerAccount(db, { linkId: link.id, jobId: job.id, isDemo: false, email: "priya@example.com", password: PASSWORD, name: "Priya Shah", phone: "07700 900163" }, NOW);

    expect(account.kind).toBe("customer");
    expect(account.tradesman_id).toBeNull();
    expect(getJob(db, job.id)?.customer_account_id).toBe(account.id);
    expect(meDTO(db, account).home).toBe("/account");
    expect(listAccounts(db, NOW)[0]).toMatchObject({ kind: "customer", jobCount: 1, name: "Priya Shah" });
  });

  it("can't be made twice for the same job", async () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    const input = { linkId: link.id, jobId: job.id, isDemo: false, password: PASSWORD, name: "Priya Shah", phone: "07700 900163" };
    await createCustomerAccount(db, { ...input, email: "priya@example.com" }, NOW);
    await expect(createCustomerAccount(db, { ...input, email: "someone-else@example.com" }, NOW)).rejects.toMatchObject({ code: "account_exists" });
  });

  it("leaves the job in place if the account is removed", async () => {
    const db = makeDb();
    const { link, job } = usedLink(db);
    const account = await createCustomerAccount(db, { linkId: link.id, jobId: job.id, isDemo: false, email: "priya@example.com", password: PASSWORD, name: "Priya Shah", phone: "07700 900163" }, NOW);
    deleteAccount(db, account.id, NOW);
    expect(getJob(db, job.id)).toMatchObject({ customer_account_id: null, title: JOB.title });
  });
});

describe("signing in", () => {
  async function withAccount() {
    const db = makeDb();
    const dan = addTradesman(db).row;
    return { db, dan, account: await quickAccount(db, dan) };
  }

  it("works with the right email and password, whatever the capitals", async () => {
    const { db, account } = await withAccount();
    const result = await signIn(db, " DAN@Example.com", PASSWORD, NOW + HOUR);
    expect(result).toMatchObject({ ok: true });
    expect(getAccount(db, account.id)?.last_login_at).toBe(NOW + HOUR);
  });

  it("says the same thing for a wrong password as for an email nobody has", async () => {
    const { db } = await withAccount();
    expect(await signIn(db, "dan@example.com", "wrong password", NOW)).toEqual({ ok: false, reason: "wrong" });
    expect(await signIn(db, "nobody@example.com", PASSWORD, NOW)).toEqual({ ok: false, reason: "wrong" });
  });

  it("pauses after eight wrong passwords, refuses even the right one, then lets them back in", async () => {
    const { db, account } = await withAccount();
    for (let i = 1; i < SIGN_IN_ATTEMPTS; i++) {
      expect(await signIn(db, account.email, `wrong ${i}`, NOW)).toEqual({ ok: false, reason: "wrong" });
    }
    expect(await signIn(db, account.email, "wrong again", NOW)).toEqual({ ok: false, reason: "locked", lockedUntil: NOW + SIGN_IN_LOCK_MS });
    expect(await signIn(db, account.email, PASSWORD, NOW + 60_000)).toMatchObject({ ok: false, reason: "locked" });

    expect(await signIn(db, account.email, PASSWORD, NOW + SIGN_IN_LOCK_MS + 1)).toMatchObject({ ok: true });
    expect(getAccount(db, account.id)).toMatchObject({ failed_attempts: 0, locked_until: null });
  });

  it("gives a burst of guesses sent together no more tries than one at a time would get", async () => {
    const { db, account } = await withAccount();
    // Checking a password takes a moment. Sixty guesses that all arrive inside that moment must each be
    // counted before any is checked, or all sixty get checked for the price of one.
    const guesses = Array.from({ length: 60 }, (_, i) => (i === 30 ? PASSWORD : `guess number ${i}`));
    const results = await Promise.all(guesses.map((guess) => signIn(db, account.email, guess, NOW)));
    expect(results.filter((r) => !r.ok && r.reason === "wrong")).toHaveLength(SIGN_IN_ATTEMPTS - 1);
    expect(results.filter((r) => !r.ok && r.reason === "locked")).toHaveLength(60 - (SIGN_IN_ATTEMPTS - 1));
    // The right password was the thirty-first to arrive: the account was locked long before it.
    expect(results.some((r) => r.ok)).toBe(false);
    expect(getAccount(db, account.id)).toMatchObject({ failed_attempts: SIGN_IN_ATTEMPTS, locked_until: NOW + SIGN_IN_LOCK_MS });
  });

  it("still lets the right password in when it arrives among the first few of a burst", async () => {
    const { db, account } = await withAccount();
    const guesses = ["wrong one", "wrong two", PASSWORD, "wrong three"];
    const results = await Promise.all(guesses.map((guess) => signIn(db, account.email, guess, NOW)));
    expect(results.map((r) => r.ok)).toEqual([false, false, true, false]);
  });

  it("a right password wipes the count of wrong ones", async () => {
    const { db, account } = await withAccount();
    for (let i = 0; i < SIGN_IN_ATTEMPTS - 1; i++) await signIn(db, account.email, "wrong", NOW);
    expect(await signIn(db, account.email, PASSWORD, NOW)).toMatchObject({ ok: true });
    expect(await signIn(db, account.email, "wrong", NOW)).toEqual({ ok: false, reason: "wrong" });
  });

  it("is refused for an account that has been switched off, and only the right password is told so", async () => {
    const { db, account } = await withAccount();
    const off = setAccountActive(db, account.id, false, NOW);
    // Switching it off also invalidates every session already out there.
    expect(off.session_version).toBe(account.session_version + 1);
    expect(await signIn(db, account.email, PASSWORD, NOW)).toEqual({ ok: false, reason: "inactive" });
    expect(await signIn(db, account.email, "wrong", NOW)).toEqual({ ok: false, reason: "wrong" });

    setAccountActive(db, account.id, true, NOW);
    expect(await signIn(db, account.email, PASSWORD, NOW)).toMatchObject({ ok: true });
  });

  it("changing the password signs every device out and retires the old one", async () => {
    const { db, account } = await withAccount();
    const changed = await setPassword(db, account.id, "a brand new phrase", NOW);
    expect(changed.session_version).toBe(account.session_version + 1);
    expect(await signIn(db, account.email, PASSWORD, NOW)).toEqual({ ok: false, reason: "wrong" });
    expect(await signIn(db, account.email, "a brand new phrase", NOW)).toMatchObject({ ok: true });
  });
});

describe("password reset links", () => {
  async function withAccount() {
    const db = makeDb();
    return { db, account: await quickAccount(db, addTradesman(db).row) };
  }

  it("only a hash of the link is kept, so the database alone can't be used to reset anybody", async () => {
    const { db, account } = await withAccount();
    const { token, expiresAt } = issueReset(db, account.id, NOW);
    const stored = getAccount(db, account.id);
    expect(stored?.reset_hash).toBe(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(expiresAt).toBe(NOW + 24 * HOUR);
    expect(accountForReset(db, token, NOW)?.id).toBe(account.id);
  });

  it("works once, sets the new password, signs other devices out and clears any lock", async () => {
    const { db, account } = await withAccount();
    for (let i = 0; i < SIGN_IN_ATTEMPTS; i++) await signIn(db, account.email, "wrong", NOW);
    const { token } = issueReset(db, account.id, NOW);

    const updated = await redeemReset(db, token, "a brand new phrase", NOW + HOUR);
    expect(updated).toMatchObject({ id: account.id, session_version: account.session_version + 1, locked_until: null, reset_hash: null });
    expect(await signIn(db, account.email, "a brand new phrase", NOW + HOUR)).toMatchObject({ ok: true });
    // The same link a second time does nothing.
    expect(await redeemReset(db, token, "yet another phrase", NOW + HOUR)).toBeNull();
    expect(await signIn(db, account.email, "yet another phrase", NOW + HOUR)).toMatchObject({ ok: false });
  });

  it("runs out after a day, and a newer link cancels the one before", async () => {
    const { db, account } = await withAccount();
    const first = issueReset(db, account.id, NOW);
    expect(accountForReset(db, first.token, NOW + 24 * HOUR)).toBeUndefined();
    expect(await redeemReset(db, first.token, "a brand new phrase", NOW + 25 * HOUR)).toBeNull();

    const second = issueReset(db, account.id, NOW + 26 * HOUR);
    const third = issueReset(db, account.id, NOW + 26 * HOUR);
    expect(accountForReset(db, second.token, NOW + 26 * HOUR)).toBeUndefined();
    expect(accountForReset(db, third.token, NOW + 26 * HOUR)?.id).toBe(account.id);
  });

  it("is refused for anything that isn't a link we made, or for an account switched off since", async () => {
    const { db, account } = await withAccount();
    expect(accountForReset(db, "", NOW)).toBeUndefined();
    expect(accountForReset(db, "x".repeat(32), NOW)).toBeUndefined();
    expect(accountForReset(db, "../../etc/passwd", NOW)).toBeUndefined();

    const { token } = issueReset(db, account.id, NOW);
    setAccountActive(db, account.id, false, NOW);
    expect(accountForReset(db, token, NOW)).toBeUndefined();
  });

  it("shows the admin that a link is waiting, without showing the link", async () => {
    const { db, account } = await withAccount();
    expect(listAccounts(db, NOW)[0].resetExpiresAt).toBeNull();
    const { token } = issueReset(db, account.id, NOW);
    const listed = listAccounts(db, NOW);
    expect(listed[0].resetExpiresAt).toBe(NOW + 24 * HOUR);
    expect(JSON.stringify(listed)).not.toContain(token);
    expect(JSON.stringify(listed)).not.toContain("scrypt$");
  });
});

describe("what an account is told about itself", () => {
  it("never includes the password hash or anything else that signs it in", async () => {
    const db = makeDb();
    addJob(db);
    const dan = addTradesman(db).row;
    const account = await createTradesmanAccount(db, dan, { email: "dan@example.com", password: PASSWORD }, NOW);
    issueReset(db, account.id, NOW);
    const me = JSON.stringify(meDTO(db, getAccount(db, account.id)!));
    expect(me).not.toContain("scrypt$");
    expect(me).not.toContain(getAccount(db, account.id)!.reset_hash!);
    expect(Object.keys(meDTO(db, account)).sort()).toEqual(["email", "home", "id", "kind", "name", "phone"]);
  });
});

describe("one person, a tradesman's account and a customer's", () => {
  const both = async (verified: boolean) => {
    const db = makeDb();
    const trade = addTradesman(db, "Dan Both", "Both Plumbing");
    const t = await quickAccount(db, trade.row, "dan@example.com");
    const passwordHash = await hashPassword("a different password 9", { logN: 10, r: 8, p: 1 });
    const c = createAccount(db, { kind: "customer", email: "DAN@example.com", passwordHash, name: "Dan", phone: "07700900211", verifiedAt: verified ? NOW : undefined }, NOW);
    if (verified) db.prepare("UPDATE accounts SET email_verified_at = ?, phone_verified_at = ? WHERE id = ?").run(NOW, NOW, t.id);
    return { db, t: getAccount(db, t.id)!, c };
  };

  it("can share one email, and each signs in to its own with its own password", async () => {
    const { db, t, c } = await both(true);
    expect((await signIn(db, "dan@example.com", PASSWORD, NOW, "tradesman"))).toMatchObject({ ok: true, account: { id: t.id } });
    expect((await signIn(db, "dan@example.com", "a different password 9", NOW, "customer"))).toMatchObject({ ok: true, account: { id: c.id } });
    // The tradesman's password doesn't open the customer's account.
    expect((await signIn(db, "dan@example.com", PASSWORD, NOW, "customer")).ok).toBe(false);
    // But never two of one kind.
    expect(() => createAccount(db, { kind: "customer", email: "dan@example.com", passwordHash: "x", name: "", phone: "" }, NOW)).toThrow(/already has an account/);
  });

  it("finds the other only where the email or mobile was proved on both", async () => {
    const proved = await both(true);
    expect(otherAccount(proved.db, proved.t)?.id).toBe(proved.c.id);
    expect(otherAccount(proved.db, proved.c)?.id).toBe(proved.t.id);
    // Matched by mobile alone, once the emails differ.
    proved.db.prepare("UPDATE accounts SET email = 'other@example.com' WHERE id = ?").run(proved.c.id);
    expect(otherAccount(proved.db, proved.t)?.id).toBe(proved.c.id);
    // A switched-off account isn't switched to.
    setAccountActive(proved.db, proved.c.id, false, NOW);
    expect(otherAccount(proved.db, proved.t)).toBeUndefined();

    const unproved = await both(false);
    expect(otherAccount(unproved.db, unproved.t)).toBeUndefined();
    expect(otherAccount(unproved.db, unproved.c)).toBeUndefined();
  });
});
