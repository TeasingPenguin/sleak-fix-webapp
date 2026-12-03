import { cpSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { CategoryId } from "@/lib/categories";
import manifest from "../../seed/media.json";
import type { Db, JobRow, TradesmanRow } from "./db";
import { logEvent } from "./events";
import { createJob, insertMedia, setMediaThumb, type JobData } from "./jobs";
import { createLink } from "./links";
import { repairAwards, submitQuote } from "./quotes";
import { withSoft } from "./storage";
import { createTradesman } from "./tradesmen";

/**
 * Demo content: six jobs across England, five tradesmen, a handful of prices
 * and four customer links in different states. It is added once, to an empty
 * database, so there is something on the map the first time the app opens.
 *
 * Every row is flagged `is_demo`, and "Remove demo data" in the admin menu
 * deletes exactly those rows. Names, phone numbers (Ofcom's reserved drama
 * range, 07700 900xxx) and addresses are made up.
 */

type MediaKey = keyof typeof manifest;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type DemoJob = Omit<JobData, "status"> & { ago: number; media: MediaKey[]; via?: "sarah" | "priya" | "mark" };

const JOBS: Record<string, DemoJob> = {
  london: {
    ago: 5 * DAY,
    title: "Repaint lounge and hallway before new tenants",
    description:
      "Two-bed first-floor flat, empty at the moment. Lounge and hallway need a full repaint: walls, ceilings and woodwork. The lounge is currently dark blue and going back to white, so it will want a couple of coats. A few small holes from pictures need filling first.\n\nNew tenants move in at the end of the month, so it needs finishing the week before.",
    category: "painting",
    timeframe: "month",
    budgetMin: 600,
    budgetMax: 900,
    propertyType: "flat",
    customerType: "landlord",
    accessNotes: "Empty property. Keys are with the agent on the high street, collect and return same day.",
    adminNotes: "Landlord has two more flats in the same block. Do a good job on this one.",
    customerName: "Olivia Bennett",
    customerPhone: "07700 900141",
    customerEmail: "olivia.bennett@example.com",
    preferredContact: "email",
    addressLine: "Flat 3, 22 Demo Road",
    postcode: "SW4 6HA",
    town: "London",
    areaLabel: "Clapham, London",
    lat: 51.466406,
    lng: -0.135295,
    media: ["repaint-room", "repaint-roller"],
  },
  blackpool: {
    ago: 2 * DAY,
    title: "Patio and driveway jet wash",
    description:
      "Back patio (about 30 square metres) and the front drive are green and slippery after the autumn. Had a go with our own washer but it barely touched it.\n\nWould like the slabs cleaned and the joints re-sanded if possible. There's a cracked slab near the lawn that may need lifting and re-bedding. Outside tap at the back.",
    category: "cleaning",
    timeframe: "flexible",
    budgetMin: 150,
    budgetMax: 250,
    propertyType: "house",
    customerType: "owner",
    accessNotes: "Side gate is unlocked. Outside tap on the back wall.",
    adminNotes: "Quoted in person on Tuesday. Customer is happy to wait for a dry day.",
    customerName: "Janet Crossley",
    customerPhone: "07700 900152",
    customerEmail: "",
    preferredContact: "phone",
    addressLine: "8 Demo Avenue",
    postcode: "FY2 0EB",
    town: "Blackpool",
    areaLabel: "Bispham, Blackpool",
    lat: 53.851789,
    lng: -3.031455,
    media: ["patio-before", "patio-slabs", "patio-walkround"],
  },
  manchester: {
    ago: 3 * HOUR,
    title: "Leak under the kitchen sink",
    description:
      "Water is dripping from the white waste pipe under the kitchen sink every time we run the tap or the dishwasher drains. It's coming from the bend (photo attached). There's a bucket under it for now but the cupboard base is starting to swell.\n\nThe tap itself also drips constantly. Would like both looked at in one visit.",
    category: "plumbing",
    timeframe: "emergency",
    budgetMin: null,
    budgetMax: 150,
    propertyType: "house",
    customerType: "owner",
    accessNotes: "Someone is home all day. Park on the drive.",
    customerName: "Priya Shah",
    customerPhone: "07700 900163",
    customerEmail: "priya.shah@example.com",
    preferredContact: "whatsapp",
    addressLine: "41 Demo Street",
    postcode: "M21 9FU",
    town: "Manchester",
    areaLabel: "Chorlton, Manchester",
    lat: 53.438369,
    lng: -2.287706,
    media: ["leak-trap", "leak-tap"],
    via: "priya",
  },
  leeds: {
    ago: 26 * HOUR,
    title: "Roof moss removal and gutter clear",
    description:
      "Concrete tile roof on a semi, thick with moss on the north side. Lumps are coming down and blocking the gutters, which overflow by the back door when it rains.\n\nLooking for the moss scraped off, a treatment applied, and all gutters and downpipes cleared front and back. Ladder access is fine down the side.",
    category: "roofing",
    timeframe: "month",
    budgetMin: 400,
    budgetMax: 650,
    propertyType: "house",
    customerType: "owner",
    accessNotes: "Shared drive on the left. Please knock at number 17 so they can move their car.",
    adminNotes: "",
    customerName: "Graham Ellis",
    customerPhone: "07700 900174",
    customerEmail: "",
    preferredContact: "phone",
    addressLine: "15 Demo Lane",
    postcode: "LS6 3LZ",
    town: "Leeds",
    areaLabel: "Headingley, Leeds",
    lat: 53.828356,
    lng: -1.603541,
    media: ["roof-moss", "gutter"],
  },
  liverpoolAllerton: {
    ago: 20 * HOUR,
    title: "Replace old fuse board",
    description:
      "Rental house with the original Wylex fuse box with rewireable fuses (photo). The agent says it needs upgrading to a modern consumer unit with RCD protection before the next tenancy, plus an EICR certificate.\n\nThree-bed terrace. Gas and water bonding looks to be in place but please check.",
    category: "electrical",
    timeframe: "week",
    budgetMin: 450,
    budgetMax: 700,
    propertyType: "house",
    customerType: "landlord",
    accessNotes: "Tenants are in. Give 24 hours notice, they work from home on Fridays.",
    customerName: "Mark Turner",
    customerPhone: "07700 900185",
    customerEmail: "mark.turner@example.com",
    preferredContact: "phone",
    addressLine: "67 Demo Road",
    postcode: "L18 9SQ",
    town: "Liverpool",
    areaLabel: "Allerton, Liverpool",
    lat: 53.368613,
    lng: -2.905255,
    media: ["fuse-board"],
    via: "mark",
  },
  liverpoolAnfield: {
    ago: 4 * DAY,
    title: "Repair and repaint front garden fence",
    description:
      "Low timber fence along the front, about 9 metres with a return down the side. Two posts have rotted at the base and a few boards are loose. Would like the posts replaced, loose boards refixed and the whole run repainted dark brown to match.\n\nHappy to supply the paint if you tell me what to buy.",
    category: "garden",
    timeframe: "flexible",
    budgetMin: 250,
    budgetMax: 400,
    propertyType: "house",
    customerType: "owner",
    accessNotes: "On-street parking. Front garden is open.",
    adminNotes: "",
    customerName: "Denise Farrell",
    customerPhone: "07700 900196",
    customerEmail: "",
    preferredContact: "whatsapp",
    addressLine: "112 Demo Street",
    postcode: "L4 0SR",
    town: "Liverpool",
    areaLabel: "Anfield, Liverpool",
    lat: 53.431328,
    lng: -2.964986,
    media: ["fence-front", "fence-panels"],
  },
};

type DemoTrade = {
  name: string;
  businessName: string;
  phone: string;
  trades: CategoryId[];
  base: { postcode: string; lat: number; lng: number; label: string; town: string };
};

const TRADES: Record<string, DemoTrade> = {
  dan: {
    name: "Dan Hartley",
    businessName: "Hartley Plumbing & Heating",
    phone: "07700 900211",
    trades: ["plumbing", "heating"],
    base: { postcode: "M20 2ET", lat: 53.430562, lng: -2.24974, label: "Didsbury, Manchester", town: "Manchester" },
  },
  aisha: {
    name: "Aisha Rahman",
    businessName: "Rahman Electrical",
    phone: "07700 900222",
    trades: ["electrical"],
    base: { postcode: "L15 4JQ", lat: 53.398307, lng: -2.928159, label: "Wavertree, Liverpool", town: "Liverpool" },
  },
  tom: {
    name: "Tom Whitfield",
    businessName: "Whitfield Roofing",
    phone: "07700 900233",
    trades: ["roofing", "cleaning"],
    base: { postcode: "LS12 3JY", lat: 53.798139, lng: -1.598436, label: "Armley, Leeds", town: "Leeds" },
  },
  marek: {
    name: "Marek Kowal",
    businessName: "MK Decorating",
    phone: "07700 900244",
    trades: ["painting", "plastering", "tiling"],
    base: { postcode: "SE15 5HD", lat: 51.472656, lng: -0.065952, label: "Peckham, London", town: "London" },
  },
  chris: {
    name: "Chris Dobson",
    businessName: "Dobson Fencing & Landscapes",
    phone: "07700 900255",
    trades: ["garden", "cleaning", "handyman"],
    base: { postcode: "PR2 3SH", lat: 53.779186, lng: -2.728547, label: "Fulwood, Preston", town: "Preston" },
  },
};

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function seedDemo(db: Db, ctx: { now: number; secret: string; uploadsRoot: string; mediaDir?: string }): boolean {
  const already = db.prepare("SELECT 1 FROM meta WHERE key = 'seeded'").get();
  if (already) return false;
  const markSeeded = () => db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', ?)").run(String(ctx.now));

  // Never mix demo rows into a database that already has real ones.
  const counts = db.prepare("SELECT (SELECT COUNT(*) FROM jobs) + (SELECT COUNT(*) FROM tradesmen) + (SELECT COUNT(*) FROM customer_links) AS n").get() as { n: number };
  if (counts.n > 0) {
    markSeeded();
    return false;
  }

  const { now, secret } = ctx;
  const mediaDir = ctx.mediaDir ?? path.join(process.cwd(), "seed", "media");
  // The demo photos are read from wherever the caller says, which the bundler can't follow either
  // (see `dataDir` in config.ts).
  const haveMedia = existsSync(/* turbopackIgnore: true */ mediaDir);
  if (haveMedia) mkdirSync(path.join(ctx.uploadsRoot, "demo"), { recursive: true });

  db.transaction(() => {
    const trades: Record<string, TradesmanRow> = {};
    for (const [key, t] of Object.entries(TRADES)) {
      trades[key] = createTradesman(
        db,
        { name: t.name, businessName: t.businessName, phone: t.phone, email: "", trades: t.trades, notes: "", slug: "", base: t.base, isDemo: true },
        now - 20 * DAY,
        secret,
      ).row;
    }

    // Two of the jobs arrived through customer links; one link is waiting to be used, one has lapsed.
    const links = {
      priya: createLink(db, { customerName: "Priya Shah", customerPhone: "07700 900163", customerEmail: "", note: "Rang about a leak, wants it sorted today", expiresInHours: 72 }, now, { isDemo: true, createdAt: now - 5 * HOUR }),
      mark: createLink(db, { customerName: "Mark Turner", customerPhone: "07700 900185", customerEmail: "", note: "Landlord, enquired through the website", expiresInHours: 168 }, now, { isDemo: true, createdAt: now - 2 * DAY }),
      sarah: createLink(db, { customerName: "Sarah Whitmore", customerPhone: "07700 900107", customerEmail: "", note: "Bathroom reseal, sent link by WhatsApp", expiresInHours: 168 }, now, { isDemo: true, createdAt: now - 2 * DAY }),
      gary: createLink(db, { customerName: "Gary Pemberton", customerPhone: "07700 900118", customerEmail: "", note: "Asked about guttering, never came back", expiresInHours: 72 }, now, { isDemo: true, createdAt: now - 6 * DAY }),
    };

    const jobs: Record<string, JobRow> = {};
    for (const [key, demo] of Object.entries(JOBS)) {
      const { ago, media, via, ...data } = demo;
      const link = via ? links[via] : null;
      const createdAt = now - ago;
      const job = createJob(db, data, { now, secret, source: link ? "customer" : "admin", linkId: link?.id ?? null, isDemo: true, createdAt });
      jobs[key] = job;

      if (link) {
        db.prepare("UPDATE customer_links SET job_id = ?, used_at = ?, open_count = 2, first_opened_at = ?, last_opened_at = ? WHERE id = ?").run(
          job.id,
          createdAt,
          createdAt - 20 * 60_000,
          createdAt,
          link.id,
        );
        logEvent(db, { type: "job.submitted", actor: "customer", jobId: job.id, linkId: link.id, summary: `${data.customerName} posted ${job.ref} ${job.title}` }, createdAt);
      } else {
        logEvent(db, { type: "job.created", actor: "admin", jobId: job.id, summary: `You added ${job.ref} ${job.title}` }, createdAt);
      }

      if (!haveMedia) continue;
      media.forEach((name, index) => {
        const m = manifest[name];
        cpSync(path.join(/* turbopackIgnore: true */ mediaDir, m.file), path.join(ctx.uploadsRoot, "demo", m.file));
        cpSync(path.join(/* turbopackIgnore: true */ mediaDir, m.thumb), path.join(ctx.uploadsRoot, "demo", m.thumb));
        const row = insertMedia(
          db,
          {
            kind: m.kind as "image" | "video",
            mime: m.mime,
            fileKey: `demo/${m.file}`,
            bytes: m.bytes,
            width: m.width,
            height: m.height,
            duration: m.duration,
            originalName: m.file,
            owner: { jobId: job.id, sort: index },
          },
          createdAt,
        );
        setMediaThumb(db, row.id, `demo/${m.thumb}`, "image/jpeg");
      });
    }

    // Sarah has looked at her link but not sent anything yet.
    db.prepare("UPDATE customer_links SET open_count = 1, first_opened_at = ?, last_opened_at = ? WHERE id = ?").run(now - 30 * HOUR, now - 30 * HOUR, links.sarah.id);

    const price = (
      job: JobRow,
      who: TradesmanRow,
      ago: number,
      amountPence: number,
      extra: { vatMode?: "none" | "inc" | "plus"; materials?: boolean; startIn?: number; duration?: string; note?: string } = {},
    ) =>
      submitQuote(
        db,
        {
          job,
          tradesman: who,
          by: "tradesman",
          input: {
            amountPence,
            vatMode: extra.vatMode ?? "none",
            includesMaterials: extra.materials ?? true,
            scopeIn: "The work described in the job\nAll labour\nClearing up afterwards",
            scopeOut: "Anything not described in the job\nDecorating afterwards",
            askedVersion: 1,
            startDate: extra.startIn == null ? null : isoDay(now + extra.startIn * DAY),
            durationText: extra.duration ?? "",
            note: extra.note ?? "",
          },
        },
        now - ago,
      );

    price(jobs.manchester, trades.dan, 2 * HOUR, 9500, { startIn: 1, duration: "About an hour", note: "New trap and washers on the van. Can be there first thing tomorrow." });
    price(jobs.manchester, trades.chris, 1 * HOUR, 12000, { startIn: 2, duration: "1 to 2 hours", note: "Can do Thursday afternoon. Price includes a new waste trap." });
    price(jobs.leeds, trades.tom, 18 * HOUR, 52000, { vatMode: "plus", startIn: 6, duration: "1 day", note: "Scrape, biocide treatment and full gutter clear front and back. Two of us, done in a day." });
    price(jobs.blackpool, trades.chris, 30 * HOUR, 18000, { startIn: 4, duration: "Half a day", note: "Includes re-sanding the joints. Cracked slab re-bedded for an extra £25 if wanted." });
    price(jobs.blackpool, trades.tom, 26 * HOUR, 21000, { vatMode: "plus", startIn: 9, duration: "Half a day" });
    price(jobs.liverpoolAllerton, trades.aisha, 9 * HOUR, 58000, { vatMode: "inc", startIn: 5, duration: "1 day", note: "18th edition dual-RCD board, all circuits tested, EICR and Part P certificate included." });
    price(jobs.liverpoolAnfield, trades.chris, 3 * DAY, 32000, { startIn: 7, duration: "1 day", note: "Two new posts concreted in, boards refixed, two coats. Paint included." });

    db.prepare("UPDATE tradesmen SET last_seen_at = ? WHERE id = ?").run(now - 1 * HOUR, trades.chris.id);
    db.prepare("UPDATE tradesmen SET last_seen_at = ? WHERE id = ?").run(now - 2 * HOUR, trades.dan.id);
    db.prepare("UPDATE tradesmen SET last_seen_at = ? WHERE id = ?").run(now - 9 * HOUR, trades.aisha.id);
    db.prepare("UPDATE tradesmen SET last_seen_at = ? WHERE id = ?").run(now - 18 * HOUR, trades.tom.id);

    markSeeded();
  })();
  return true;
}

/** Deletes everything the seed created and nothing else. Returns the files to remove from disk. */
export function removeDemoData(db: Db): { jobs: number; tradesmen: number; links: number; files: string[]; idFiles: string[] } {
  return db.transaction(() => {
    // Anything a demo tradesman was sent in to have their ID checked: kept apart from the other files, and deleted with them.
    const idFiles = (db.prepare("SELECT c.document_key, c.face_key FROM id_checks c JOIN tradesmen t ON t.id = c.tradesman_id WHERE t.is_demo = 1").all() as { document_key: string | null; face_key: string | null }[])
      .flatMap((c) => [c.document_key, c.face_key])
      .filter((k): k is string => Boolean(k));

    const files = (
      db.prepare("SELECT m.file_key, m.thumb_key FROM media m JOIN jobs j ON j.id = m.job_id WHERE j.is_demo = 1").all() as { file_key: string; thumb_key: string | null }[]
    )
      .flatMap((m) => [m.file_key, m.thumb_key])
      // (A tradesman's photo goes with its blurred copy.)
      .concat((db.prepare("SELECT photo_key FROM tradesmen WHERE is_demo = 1").all() as { photo_key: string | null }[]).flatMap((t) => withSoft(t.photo_key)))
      // Before and after photos on demo jobs, and any insurance certificate a demo tradesman was given.
      .concat((db.prepare("SELECT w.file_key FROM work_photos w JOIN jobs j ON j.id = w.job_id WHERE j.is_demo = 1").all() as { file_key: string }[]).map((w) => w.file_key))
      .concat((db.prepare("SELECT pl_doc_key FROM tradesmen WHERE is_demo = 1").all() as { pl_doc_key: string | null }[]).map((t) => t.pl_doc_key))
      .filter((k): k is string => Boolean(k));

    db.prepare(
      `DELETE FROM events WHERE job_id IN (SELECT id FROM jobs WHERE is_demo = 1)
         OR tradesman_id IN (SELECT id FROM tradesmen WHERE is_demo = 1)
         OR link_id IN (SELECT id FROM customer_links WHERE is_demo = 1)`,
    ).run();
    // Invoices raised on demo jobs, and accounts made from demo links, are demo data too.
    db.prepare("DELETE FROM invoices WHERE is_demo = 1").run();
    db.prepare("DELETE FROM customer_payments WHERE is_demo = 1").run();
    db.prepare("DELETE FROM accounts WHERE is_demo = 1").run();
    const jobs = db.prepare("DELETE FROM jobs WHERE is_demo = 1").run().changes;
    const tradesmen = db.prepare("DELETE FROM tradesmen WHERE is_demo = 1").run().changes;
    const links = db.prepare("DELETE FROM customer_links WHERE is_demo = 1").run().changes;
    // A real job that had been awarded to a demo tradesman has lost its winner: reopen it.
    repairAwards(db, Date.now());
    return { jobs, tradesmen, links, files, idFiles };
  })();
}

export function hasDemoData(db: Db): boolean {
  const row = db
    .prepare("SELECT (SELECT COUNT(*) FROM jobs WHERE is_demo = 1) + (SELECT COUNT(*) FROM tradesmen WHERE is_demo = 1) + (SELECT COUNT(*) FROM customer_links WHERE is_demo = 1) AS n")
    .get() as { n: number };
  return row.n > 0;
}
