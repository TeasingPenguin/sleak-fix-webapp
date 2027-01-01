import { readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ID_KEEP_DAYS } from "@/lib/idcheck";
import { decryptBytes, encryptBytes } from "@/server/crypto";
import type { Db, TradesmanRow } from "@/server/db";
import { listEvents } from "@/server/events";
import { whereabouts } from "@/server/geo";
import {
  clearIdCheck,
  decideIdCheck,
  deleteIdFiles,
  idCheckFor,
  idCheckOf,
  idChecksWaiting,
  idCheckView,
  listIdChecks,
  readIdFile,
  RECENTLY_VERIFIED_MS,
  removeIdPart,
  saveIdPart,
  sendBackWords,
  setIdVerified,
  sweepIdChecks,
  writeIdFile,
} from "@/server/idchecks";
import { profileView, trustOf } from "@/server/proofs";
import { removeDemoData } from "@/server/seed";
import { deleteTradesman, getTradesman, listTradesmen, updateTradesman } from "@/server/tradesmen";
import { customerFeed, tradeFeed } from "@/server/views";
import { addTradesman, DAY, HOUR, makeDb, NOW, SECRET, tempDir, usedLink } from "./helpers";

// The pictures somebody sends to have their ID checked are the most sensitive things the app is
// ever handed. These tests hold what is promised about them: nothing readable on disk, nobody but
// the admin sent one, and gone the moment a decision is made.

/** A few bytes that start the way a JPEG does, standing in for a photo. */
const jpeg = (label: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`a picture of ${label}`)]);

const fresh = (db: Db, id: string) => getTradesman(db, id) as TradesmanRow;

function setup() {
  const db = makeDb();
  const root = tempDir();
  const dan = addTradesman(db, "Dan Hartley", "Hartley Plumbing").row;
  /** Stores one of Dan's two pictures the way the route does: the file first, then the note of it. */
  const send = async (part: "document" | "face", at = NOW, who = dan) => {
    const key = await writeIdFile(root, SECRET, who.id, part, jpeg(`${who.name}'s ${part}`));
    const replaced = saveIdPart(db, fresh(db, who.id), part, { key, mime: "image/jpeg" }, at);
    await deleteIdFiles(root, [replaced]);
    return key;
  };
  return { db, root, dan, send };
}

describe("scrambling a file", () => {
  it("gives back exactly what went in, and nothing to anybody without the right key", () => {
    const picture = jpeg("a passport");
    const stored = encryptBytes(picture, SECRET, "id-check", "dan:document");
    expect(stored.includes(Buffer.from("a picture of"))).toBe(false);
    expect(stored.subarray(0, 3)).not.toEqual(picture.subarray(0, 3));
    expect(decryptBytes(stored, SECRET, "id-check", "dan:document")).toEqual(picture);
    // Scrambled afresh each time, so two copies of one picture don't look alike on disk.
    expect(encryptBytes(picture, SECRET, "id-check", "dan:document")).not.toEqual(stored);

    expect(decryptBytes(stored, "some-other-secret-entirely-0123456789", "id-check", "dan:document")).toBeNull();
    expect(decryptBytes(stored, SECRET, "bank", "dan:document")).toBeNull();
    // Tied to whose it is and which picture: moved onto somebody else's record, it doesn't open.
    expect(decryptBytes(stored, SECRET, "id-check", "chris:document")).toBeNull();
    expect(decryptBytes(stored, SECRET, "id-check", "dan:face")).toBeNull();

    const tampered = Buffer.from(stored);
    tampered[tampered.length - 1] ^= 1;
    expect(decryptBytes(tampered, SECRET, "id-check", "dan:document")).toBeNull();
    expect(decryptBytes(stored.subarray(0, 20), SECRET, "id-check", "dan:document")).toBeNull();
    expect(decryptBytes(Buffer.alloc(0), SECRET, "id-check", "dan:document")).toBeNull();
  });
});

describe("the two pictures on disk", () => {
  it("are never there in a form anybody could open, under names that say nothing", async () => {
    const { root, dan } = setup();
    const key = await writeIdFile(root, SECRET, dan.id, "document", jpeg("Dan's passport"));
    expect(key).toMatch(/^[a-z0-9]{24}\.bin$/);
    expect(key).not.toContain(dan.id);
    const onDisk = readFileSync(path.join(root, key));
    expect(onDisk.subarray(0, 2)).not.toEqual(Buffer.from([0xff, 0xd8]));
    expect(onDisk.includes(Buffer.from("passport"))).toBe(false);

    expect(await readIdFile(root, SECRET, dan.id, "document", key)).toEqual(jpeg("Dan's passport"));
    expect(await readIdFile(root, SECRET, dan.id, "face", key)).toBeNull();
    expect(await readIdFile(root, SECRET, "somebody-else", "document", key)).toBeNull();
    expect(await readIdFile(root, "another-secret-altogether-0123456789", dan.id, "document", key)).toBeNull();
  });

  it("can only be reached by a name this code made up: nothing shaped like a path gets as far as the disk", async () => {
    const { root, dan } = setup();
    const outside = path.join(root, "..", "elsewhere.bin");
    writeFileSync(outside, "do not touch");
    for (const name of ["../elsewhere.bin", "/etc/passwd", "..\\elsewhere.bin", "a/b.bin", "short.bin", `${"a".repeat(24)}.jpg`, ""]) {
      expect(await readIdFile(root, SECRET, dan.id, "document", name), name).toBeNull();
    }
    await deleteIdFiles(root, ["../elsewhere.bin", null, undefined, "nope"]);
    expect(readFileSync(outside, "utf8")).toBe("do not touch");
  });
});

describe("a tradesman sending their ID", () => {
  it("goes from nothing, to one of two, to both in and waiting, and the admin is told once", async () => {
    const { db, dan, send } = setup();
    expect(idCheckView(db, dan)).toEqual({ state: "none", document: null, face: null, reason: "", keptUntil: null });
    expect(idChecksWaiting(db)).toBe(0);

    await send("document", NOW);
    expect(idCheckView(db, dan)).toEqual({ state: "part", document: NOW, face: null, reason: "", keptUntil: NOW + ID_KEEP_DAYS * DAY });
    expect(idChecksWaiting(db)).toBe(0);
    expect(listEvents(db).some((e) => e.type === "tradesman.id_sent")).toBe(false);

    await send("face", NOW + HOUR);
    expect(idCheckView(db, dan)).toMatchObject({ state: "ready", document: NOW, face: NOW + HOUR });
    expect(idChecksWaiting(db)).toBe(1);
    expect(listEvents(db)[0]).toMatchObject({ type: "tradesman.id_sent", summary: "Hartley Plumbing sent their ID to be checked. It's waiting under ID checks" });

    // Swapping a picture for a better one isn't news.
    await send("face", NOW + 2 * HOUR);
    expect(listEvents(db).filter((e) => e.type === "tradesman.id_sent")).toHaveLength(1);
  });

  it("is never shown the pictures back, or told anything that would find them", async () => {
    const { db, dan, send } = setup();
    const key = await send("document");
    const told = JSON.stringify(profileView(db, fresh(db, dan.id), "tradesman", NOW, {}));
    expect(told).not.toContain(key);
    expect(told).not.toContain("id-checks");
    expect(told).not.toContain(".bin");
    expect(profileView(db, fresh(db, dan.id), "tradesman", NOW, {}).idCheck).toMatchObject({ state: "part", document: NOW });
  });

  it("replaces a picture with the new one and hands the old one back for deleting", async () => {
    const { db, root, dan, send } = setup();
    const first = await send("document");
    const second = await send("document", NOW + HOUR);
    expect(second).not.toBe(first);
    expect(readdirSync(root)).toEqual([second]);
    expect(idCheckFor(db, dan.id)).toMatchObject({ document_key: second, document_at: NOW + HOUR });
  });

  it("can take a picture back, and with nothing left there is no check at all", async () => {
    const { db, root, dan, send } = setup();
    const doc = await send("document");
    await send("face");
    expect(removeIdPart(db, dan.id, "document", NOW + HOUR)).toBe(doc);
    expect(idCheckView(db, dan)).toMatchObject({ state: "part", document: null, face: NOW });
    expect(idChecksWaiting(db)).toBe(0);
    const face = removeIdPart(db, dan.id, "face", NOW + HOUR);
    await deleteIdFiles(root, [doc, face]);
    expect(idCheckFor(db, dan.id)).toBeUndefined();
    expect(removeIdPart(db, dan.id, "face", NOW + HOUR)).toBeNull();
    expect(readdirSync(root)).toEqual([]);
  });

  it("is turned away once they have the tick: there is nothing more to send", async () => {
    const { db, root, dan } = setup();
    setIdVerified(db, dan, true, "admin", NOW);
    const key = await writeIdFile(root, SECRET, dan.id, "document", jpeg("late"));
    expect(() => saveIdPart(db, fresh(db, dan.id), "document", { key, mime: "image/jpeg" }, NOW)).toThrow(/already been checked/);
    expect(idCheckFor(db, dan.id)).toBeUndefined();
  });
});

describe("the admin's decision", () => {
  it("to verify gives the tick, and leaves no trace of either picture", async () => {
    const { db, root, dan, send } = setup();
    const doc = await send("document");
    const face = await send("face");
    const files = decideIdCheck(db, fresh(db, dan.id), { verify: true }, NOW + HOUR);
    expect(files.sort()).toEqual([doc, face].sort());
    await deleteIdFiles(root, files);

    expect(readdirSync(root)).toEqual([]);
    expect(idCheckFor(db, dan.id)).toBeUndefined();
    expect(fresh(db, dan.id)).toMatchObject({ id_verified_at: NOW + HOUR, id_verified_by: "admin" });
    expect(idCheckView(db, fresh(db, dan.id))).toMatchObject({ state: "none" });
    expect(idChecksWaiting(db)).toBe(0);
    expect(listEvents(db)[0].summary).toBe("Hartley Plumbing's ID was checked and they are marked as ID verified. Both pictures have been deleted");
    // Nothing is left to decide a second time.
    expect(() => decideIdCheck(db, fresh(db, dan.id), { verify: true }, NOW + 2 * HOUR)).toThrow(/nothing of theirs to check/);
  });

  it("can't be yes on one picture alone", async () => {
    const { db, dan, send } = setup();
    await send("document");
    expect(() => decideIdCheck(db, fresh(db, dan.id), { verify: true }, NOW)).toThrow(/only sent one of the two/);
    expect(fresh(db, dan.id).id_verified_at).toBeNull();
    expect(idCheckFor(db, dan.id)?.document_key).not.toBeNull();
  });

  it("to send it back deletes what was sent, tells them why, and lets them try again", async () => {
    const { db, root, dan, send } = setup();
    await send("document");
    await send("face");
    const files = decideIdCheck(db, fresh(db, dan.id), { verify: false, reason: "blurry", note: "  Use the photo page.  " }, NOW + HOUR);
    await deleteIdFiles(root, files);
    expect(files).toHaveLength(2);
    expect(readdirSync(root)).toEqual([]);
    expect(fresh(db, dan.id).id_verified_at).toBeNull();
    expect(idCheckView(db, dan)).toEqual({ state: "sent_back", document: null, face: null, reason: "The photo of your ID was too blurred or too dark to read. Use the photo page.", keptUntil: null });
    expect(idChecksWaiting(db)).toBe(0);
    expect(listEvents(db)[0]).toMatchObject({ type: "tradesman.id_sent_back" });

    // Sending again clears the note, and the second go is told to the admin like the first.
    await send("document", NOW + 2 * HOUR);
    expect(idCheckView(db, dan)).toMatchObject({ state: "part", reason: "" });
    await send("face", NOW + 2 * HOUR);
    expect(idChecksWaiting(db)).toBe(1);
    expect(listEvents(db).filter((e) => e.type === "tradesman.id_sent")).toHaveLength(2);
  });

  it("can be to send back a half-finished one", async () => {
    const { db, dan, send } = setup();
    const doc = await send("document");
    expect(decideIdCheck(db, fresh(db, dan.id), { verify: false, reason: "wrong_document", note: "" }, NOW)).toEqual([doc]);
    expect(idCheckView(db, dan).state).toBe("sent_back");
  });

  it("says what it means to the tradesman in plain words, with the admin's own line after it", () => {
    expect(sendBackWords("expired", "")).toBe("The ID you sent has run out. Send one that is still in date.");
    expect(sendBackWords("other", " Ring  me\non 01234. ")).toBe("We couldn't accept what you sent. Ring me on 01234.");
    expect(sendBackWords("other", "x".repeat(500)).length).toBeLessThanOrEqual("We couldn't accept what you sent. ".length + 240);
  });

  it("made some other way (the admin has seen their ID in person) throws away anything that was waiting", async () => {
    const { db, root, dan, send } = setup();
    await send("document");
    await send("face");
    setIdVerified(db, fresh(db, dan.id), true, "admin", NOW);
    await deleteIdFiles(root, clearIdCheck(db, dan.id));
    expect(readdirSync(root)).toEqual([]);
    expect(idCheckFor(db, dan.id)).toBeUndefined();
    expect(clearIdCheck(db, dan.id)).toEqual([]);
  });
});

describe("the admin's list of IDs to check", () => {
  it("has everybody who has sent something and isn't ticked, the ones waiting longest first, then the ones ticked lately", async () => {
    const { db, root, dan, send } = setup();
    const chris = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
    const aisha = addTradesman(db, "Aisha Rahman", "Rahman Electrical").row;
    const tom = addTradesman(db, "Tom Whitaker", "").row;
    const old = addTradesman(db, "Old Hand", "Long Verified").row;
    updateTradesman(db, dan.id, { base: { postcode: "M20 2ET", lat: 53.43, lng: -2.25, label: "Didsbury, Manchester", town: "Manchester" } }, NOW);

    await send("document", NOW - 3 * HOUR, chris);
    await send("face", NOW - 2 * HOUR, chris);
    await send("document", NOW - HOUR);
    await send("face", NOW - HOUR);
    await send("document", NOW - 30 * 60_000, aisha);
    await send("document", NOW - 5 * HOUR, tom);
    await deleteIdFiles(root, decideIdCheck(db, fresh(db, tom.id), { verify: false, reason: "expired", note: "" }, NOW - 4 * HOUR));
    setIdVerified(db, old, true, "admin", NOW - RECENTLY_VERIFIED_MS - DAY);

    const list = listIdChecks(db, NOW);
    expect(list.map((c) => [c.name, c.stage])).toEqual([
      ["Chris Dobson", "ready"],
      ["Dan Hartley", "ready"],
      ["Aisha Rahman", "part"],
      ["Tom Whitaker", "sent_back"],
    ]);
    const mine = list[1];
    expect(mine).toMatchObject({ tradesmanId: dan.id, town: "Manchester", lat: 53.43, lng: -2.25, since: NOW - HOUR, reason: "", keptUntil: NOW - HOUR + ID_KEEP_DAYS * DAY });
    // The pictures are addressed by whose they are and which one, never by the name of a file.
    expect(mine.documentUrl).toBe(`/api/admin/id-checks/${dan.id}/document?v=${NOW - HOUR}`);
    expect(mine.faceUrl).toBe(`/api/admin/id-checks/${dan.id}/face?v=${NOW - HOUR}`);
    expect(JSON.stringify(list)).not.toContain(".bin");
    expect(list[2]).toMatchObject({ documentUrl: expect.any(String), faceUrl: null });
    expect(list[3]).toMatchObject({ documentUrl: null, faceUrl: null, reason: "The ID you sent has run out. Send one that is still in date.", lat: null });
    expect(idChecksWaiting(db)).toBe(2);
    expect(idCheckOf(db, aisha.id, NOW)?.stage).toBe("part");
    expect(idCheckOf(db, old.id, NOW)).toBeNull();

    // Verified: out of the things to do, and kept in sight for a fortnight.
    await deleteIdFiles(root, decideIdCheck(db, fresh(db, chris.id), { verify: true }, NOW));
    expect(listIdChecks(db, NOW).map((c) => [c.name, c.stage])).toEqual([
      ["Dan Hartley", "ready"],
      ["Aisha Rahman", "part"],
      ["Tom Whitaker", "sent_back"],
      ["Chris Dobson", "verified"],
    ]);
    expect(listIdChecks(db, NOW + RECENTLY_VERIFIED_MS + HOUR).some((c) => c.name === "Chris Dobson")).toBe(false);
    expect(idChecksWaiting(db)).toBe(1);

    // Each tradesman's card says how far theirs has got.
    const cards = new Map(listTradesmen(db, SECRET).map((t) => [t.name, t.idStage]));
    expect(cards.get("Dan Hartley")).toBe("ready");
    expect(cards.get("Aisha Rahman")).toBe("part");
    expect(cards.get("Tom Whitaker")).toBe("sent_back");
    expect(cards.get("Chris Dobson")).toBeNull();
    expect(cards.get("Old Hand")).toBeNull();
  });

  it("leaves out anybody who has been switched off, without losing what they sent", async () => {
    const { db, dan, send } = setup();
    await send("document");
    await send("face");
    updateTradesman(db, dan.id, { active: false }, NOW);
    expect(listIdChecks(db, NOW)).toEqual([]);
    expect(idChecksWaiting(db)).toBe(0);
    updateTradesman(db, dan.id, { active: true }, NOW);
    expect(listIdChecks(db, NOW).map((c) => c.stage)).toEqual(["ready"]);
  });
});

describe("how long anything is kept", () => {
  it("is thirty days at most: what nobody has decided on by then is deleted, and said so", async () => {
    const { db, root, dan, send } = setup();
    const chris = addTradesman(db, "Chris Dobson", "Dobson Fencing").row;
    await send("document", NOW);
    await send("face", NOW);
    await send("document", NOW + 10 * DAY, chris);

    expect(await sweepIdChecks(db, root, NOW + ID_KEEP_DAYS * DAY - HOUR)).toBe(0);
    expect(readdirSync(root)).toHaveLength(3);

    expect(await sweepIdChecks(db, root, NOW + ID_KEEP_DAYS * DAY + HOUR)).toBe(2);
    expect(idCheckFor(db, dan.id)).toBeUndefined();
    expect(idCheckFor(db, chris.id)).toBeDefined();
    expect(readdirSync(root)).toHaveLength(1);
    expect(listEvents(db)[0]).toMatchObject({ type: "tradesman.id_expired", summary: `What Hartley Plumbing sent to have their ID checked was deleted: nobody had looked at it in ${ID_KEEP_DAYS} days` });
  });

  it("forgets a sent-back note nobody acted on, without making news of it", async () => {
    const { db, root, dan, send } = setup();
    await send("document");
    await deleteIdFiles(root, decideIdCheck(db, fresh(db, dan.id), { verify: false, reason: "blurry", note: "" }, NOW));
    const before = listEvents(db).length;
    await sweepIdChecks(db, root, NOW + ID_KEEP_DAYS * DAY + HOUR);
    expect(idCheckFor(db, dan.id)).toBeUndefined();
    expect(listEvents(db)).toHaveLength(before);
  });

  it("clears out a file no record points at, once it is plainly not on its way to having one", async () => {
    const { db, root, dan, send } = setup();
    const kept = await send("document", Date.now());
    const orphan = await writeIdFile(root, SECRET, dan.id, "face", jpeg("an upload that was cut off"));
    writeFileSync(path.join(root, "notes.txt"), "not one of ours");

    // A minute old: its record may still be on the way.
    expect(await sweepIdChecks(db, root, Date.now())).toBe(0);
    expect(readdirSync(root).sort()).toEqual([kept, orphan, "notes.txt"].sort());

    const twoHoursAgo = new Date(Date.now() - 2 * HOUR);
    utimesSync(path.join(root, orphan), twoHoursAgo, twoHoursAgo);
    utimesSync(path.join(root, kept), twoHoursAgo, twoHoursAgo);
    expect(await sweepIdChecks(db, root, Date.now())).toBe(1);
    // The one a record points at stays, and so does anything that was never this code's to delete.
    expect(readdirSync(root).sort()).toEqual([kept, "notes.txt"].sort());
  });

  it("works on a folder that isn't there yet", async () => {
    const { db } = setup();
    expect(await sweepIdChecks(db, path.join(tempDir(), "never-made"), NOW)).toBe(0);
  });
});

describe("when a tradesman goes", () => {
  it("anything they sent is handed back for deleting, with them or with the demo data", async () => {
    const { db, dan, send } = setup();
    const doc = await send("document");
    const face = await send("face");
    const demo = addTradesman(db, "Demo Dave", "Demo Decorating").row;
    db.prepare("UPDATE tradesmen SET is_demo = 1 WHERE id = ?").run(demo.id);
    const demoDoc = await send("document", NOW, demo);

    expect(removeDemoData(db).idFiles).toEqual([demoDoc]);
    expect(deleteTradesman(db, dan.id).idFiles.sort()).toEqual([doc, face].sort());
    expect(db.prepare("SELECT COUNT(*) AS n FROM id_checks").get()).toEqual({ n: 0 });
  });
});

describe("nobody else is told anything", () => {
  it("a customer gets the tick and nothing about how it was come by; a tradesman's own feed says nothing either", async () => {
    const { db, root, dan, send } = setup();
    const { link } = usedLink(db);
    await send("document");
    await send("face");
    const before = JSON.stringify([customerFeed(db, link, NOW), tradeFeed(db, fresh(db, dan.id), NOW)]);
    for (const word of ["id_check", "idCheck", "id-checks", "document", ".bin"]) expect(before, word).not.toContain(word);
    expect(trustOf(db, fresh(db, dan.id), null, NOW).idVerified).toBe(false);

    await deleteIdFiles(root, decideIdCheck(db, fresh(db, dan.id), { verify: true }, NOW));
    expect(trustOf(db, fresh(db, dan.id), null, NOW)).toEqual({ photoUrl: null, photoSoft: false, initial: "H", idVerified: true, bioVerified: false, insured: null, google: null, facebook: null, yell: null, companyYears: null, portfolio: [], sleak: null, reviewsUrl: null });
  });
});

describe("where a tradesman is, for the admin's map", () => {
  const based = { base_lat: 53.79, base_lng: -3.05, base_town: "Blackpool" };
  const nowhere = { base_lat: null, base_lng: null, base_town: "" };

  it("is their Google listing's address when that is known, and their postcode otherwise", () => {
    expect(whereabouts(based)).toEqual({ town: "Blackpool", towns: ["Blackpool"], where: { lat: 53.79, lng: -3.05, from: "base" } });
    expect(whereabouts(based, { lat: 53.76, lng: -2.7, town: "Preston" })).toEqual({ town: "Preston", towns: ["Preston", "Blackpool"], where: { lat: 53.76, lng: -2.7, from: "google" } });
    // A listing typed in by hand has no position: the postcode still places them.
    expect(whereabouts(based, { lat: null, lng: null, town: "" })).toEqual({ town: "Blackpool", towns: ["Blackpool"], where: { lat: 53.79, lng: -3.05, from: "base" } });
    expect(whereabouts(nowhere, { lat: 53.76, lng: -2.7, town: "Preston" })).toMatchObject({ town: "Preston", where: { from: "google" } });
    expect(whereabouts(nowhere)).toEqual({ town: "", towns: [], where: null });
    // Half a position is no position.
    expect(whereabouts(nowhere, { lat: 53.76, lng: null, town: "Preston" })).toEqual({ town: "Preston", towns: ["Preston"], where: null });
    expect(whereabouts(based, { lat: 53.79, lng: -3.05, town: " Blackpool " }).towns).toEqual(["Blackpool"]);
  });

  it("is on each tradesman as the admin is sent them", () => {
    const db = makeDb();
    const dan = addTradesman(db).row;
    expect(listTradesmen(db, SECRET)[0]).toMatchObject({ town: "", towns: [], where: null, idStage: null });
    updateTradesman(db, dan.id, { base: { postcode: "FY4 1EZ", lat: 53.794, lng: -3.0555, label: "Waterloo, Blackpool", town: "Blackpool" } }, NOW);
    expect(listTradesmen(db, SECRET)[0]).toMatchObject({ town: "Blackpool", towns: ["Blackpool"], where: { lat: 53.794, lng: -3.0555, from: "base" } });
    // Taking the postcode away takes the town with it.
    updateTradesman(db, dan.id, { base: null }, NOW);
    expect(listTradesmen(db, SECRET)[0]).toMatchObject({ town: "", where: null });
  });
});
