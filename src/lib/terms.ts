import { BRAND } from "./brand";
import { formatIsoDay, formatPence } from "./format";
import { addDays } from "./late";
import type { Scope } from "./scope";

/**
 * What each side is asked to agree to, word for word, and at which moment.
 *
 * Sleak Fix runs on one model: the customer's contract is with the business
 * (`BRAND.company`), which does the work itself or has a tradesman do it as
 * its subcontractor. Everything here is worded for that. The customer pays
 * the business, the business pays the tradesman, and the business answers to
 * the customer for the work.
 *
 * The words live here, in one place, so the screen that shows a box and the
 * server that writes down "they ticked it" can never be talking about
 * different sentences. When a box is ticked the server builds the statements
 * again from these functions and keeps a copy of them with the agreement, so
 * what somebody agreed to stays readable after the wording here moves on.
 * Change `TERMS_VERSION` whenever a sentence changes its meaning.
 *
 * None of this is a substitute for a solicitor reading it. See the README.
 */
export const TERMS_VERSION = "2026-12-01.2";

/** Where the full terms are, for each side. */
export const TERMS_PATH = { customer: "/terms", tradesman: "/terms/trades" } as const;

/**
 * Whether a customer is buying for themselves or for a business. The law
 * treats the two differently (a private customer can cancel within 14 days
 * and can only be charged modest interest; a business owes statutory interest
 * and a fixed sum), so they are asked, and told what follows from the answer.
 */
export const PAYING_AS_IDS = ["household", "business"] as const;
export type PayingAs = (typeof PAYING_AS_IDS)[number];

export const PAYING_AS: Record<PayingAs, { label: string; short: string; hint: string }> = {
  household: { label: "As a private customer", short: "Private customer", hint: "For your own home, or a home you rent" },
  business: { label: "As a business", short: "Business", hint: "A landlord, letting agent, company or anyone paying through their business" },
};

export function isPayingAs(value: unknown): value is PayingAs {
  return typeof value === "string" && (PAYING_AS_IDS as readonly string[]).includes(value);
}

/** How long a private customer has to change their mind after accepting a price online. */
export const COOLING_OFF_DAYS = 14;

/** The figures the wording quotes. They are settings, so a copy is kept with each agreement. */
export type PayTerms = {
  /** Days after the work is finished that the customer has to pay. */
  paymentDays: number;
  /** What a private customer pays on an overdue amount, as a percentage a year above the base rate. */
  householdPercent: number;
  /** The Bank of England base rate today, as a percentage. */
  basePercent: number;
};

/** How soon a tradesman is paid: the most it can take, whether or not the customer has paid, and what is aimed for. */
export const TRADE_PAY = { withinDays: 14, aim: "1 to 7 days" } as const;

/** What a tradesman is told about when they are paid, wherever it comes up. */
export const TRADE_PAY_WORDS = `We pay you within ${TRADE_PAY.withinDays} days of the job being finished and your before and after photos or videos being uploaded. We aim for ${TRADE_PAY.aim}, and the sooner the customer pays, the sooner we can pay you.`;

export const DEFAULT_PAY_TERMS: PayTerms = { paymentDays: 0, householdPercent: 4, basePercent: 4 };

/** One sentence somebody agrees to, or is told. `id` is what is sent back; the words are never taken from a browser. */
export type Statement = { id: string; text: string };

/** `4` → `"4%"`, `7.75` → `"7.75%"`. */
export function percentWords(percent: number): string {
  return `${Number(percent.toFixed(2))}%`;
}

/** When payment is due, to go after "Payment is due" or "due". Nought days is the day the work is finished. */
export function dueWords(paymentDays: number): string {
  return paymentDays === 0 ? "on the day the work is finished" : `within ${days(paymentDays)} of the work being finished`;
}

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

/* ------------------------------ the customer, posting ------------------------------ */

export const POST_IDS = ["accurate"] as const;

export function postStatements(): Statement[] {
  return [{ id: "accurate", text: "What I've told you about the job is accurate, and I'm allowed to arrange this work at this address." }];
}

/* --------------------------- the customer, accepting a price --------------------------- */

/**
 * How cancelling works, as three plain steps. Shown wherever a price can be
 * accepted and once one has been. It is a promise to every customer, on top
 * of a private customer's 14 days: no call-out, travel or set fee is charged
 * for cancelling, only a share of the price for work actually done.
 */
export const CANCEL_STEPS = [
  { id: "before", when: "Before the tradesman arrives", what: "Cancel for free", detail: "You pay nothing, and get a full refund of anything you've already paid." },
  { id: "during", when: "After they arrive", what: "Pay only for work done", detail: "You pay a fair share of the price for the work done, including materials used in it. If no work has been done, you pay nothing." },
  { id: "done", when: "When the job is complete", what: "Pay the full price", detail: "All the agreed work is finished. If something isn't right, you keep all your rights to have it sorted." },
] as const;

/** The six boxes every customer ticks to accept. `options` is how cancelling works; `direct` is who is paid and how. */
export const ACCEPT_IDS = ["options", "terms", "scope", "contract", "pay", "direct"] as const;
/**
 * When the work should start, which a private customer has to say one way or
 * the other. By law nothing may begin inside their 14 days to cancel unless
 * they have asked for it in so many words, so it is never assumed: `early` is
 * them asking, `wait` is them choosing not to.
 */
export const EARLY_START_ID = "early";
export const WAIT_ID = "wait";
export const START_IDS = [EARLY_START_ID, WAIT_ID] as const;

export type AcceptWording = {
  /** Each of these has to be ticked. */
  required: Statement[];
  /** Exactly one of these has to be chosen. Empty for a business, which has no 14 days to wait out. */
  start: Statement[];
  /** Said beside the boxes: what paying late costs, and how cancelling works. Kept with the agreement like the rest. */
  notes: Statement[];
};

/** Which of the start choices was made, or null when none or both were. */
export function startChosen(ticked: readonly string[]): (typeof START_IDS)[number] | null {
  const chosen = START_IDS.filter((id) => ticked.includes(id));
  return chosen.length === 1 ? chosen[0] : null;
}

/**
 * The sentences a customer agrees to for one price. `acceptedOn` is the day
 * they are accepting, in the UK (`YYYY-MM-DD`): the day work could start if
 * they would rather wait is worked out from it. `scoped` is whether the price
 * came with a written scope; those sent before there was one don't have it.
 */
export function acceptWording(pricePence: number, payingAs: PayingAs, terms: PayTerms, acceptedOn: string, scoped: boolean): AcceptWording {
  const price = formatPence(pricePence);
  const required: Statement[] = [
    {
      id: "options",
      text: "I understand my cancellation options. Before the tradesman arrives, I can cancel for free, with a full refund of anything I've paid. After they arrive, I pay a fair share of the price for the work done, or nothing if none has been done. Once the job is complete, I pay the full price. My rights if something is wrong with the work aren't affected.",
    },
    { id: "terms", text: `I'm booking this work at ${price}, due ${dueWords(terms.paymentDays)}, and I agree to the terms.` },
    {
      id: "scope",
      text: scoped
        ? "I've read the scope of works for this price. I agree to what's included and what isn't. Anything else needs to be agreed in writing, with its price, before it's done."
        : "I agree the work is what I described when I sent this job. Anything else needs to be agreed in writing, with its price, before it's done.",
    },
    { id: "contract", text: `I understand my contract is with ${BRAND.company}, who may use an approved tradesman to do the work, and I've read how cancelling and complaints work.` },
    { id: "pay", text: `I'll pay what's due on time and tell ${BRAND.name} promptly about any problem. This doesn't affect my legal rights.` },
    {
      id: "direct",
      text: `I'll pay only ${BRAND.company}, by card (or Apple Pay, Google Pay or Klarna where offered) or by bank transfer to its own account. I won't pay the tradesman or arrange this job, or extras on it, privately with them. Money paid to the tradesman doesn't count as payment, and I'd still owe ${BRAND.company}.`,
    },
  ];
  const due: Statement = { id: "due", text: `Payment is due ${dueWords(terms.paymentDays)}. We'll ask you for it here, and you can pay online or by bank transfer.` };

  const conduct: Statement = {
    id: "conduct",
    text: "Abuse isn't tolerated, from anyone. We can stop work because of it, and remove anyone from the platform where there's documented evidence. We can also cancel for the other serious reasons in the terms.",
  };

  if (payingAs === "business") {
    return {
      required,
      start: [],
      notes: [
        due,
        {
          id: "late",
          text: "If you pay late, the law lets us charge interest at 8% a year above the Bank of England base rate, plus a fixed sum of £40, £70 or £100 depending on the size of the debt.",
        },
        { id: "cancel", text: "A business booking has no 14-day cancellation period, but you can still cancel. It's free until the tradesman arrives for a visit we've agreed. From then on you pay only for the work done, including materials used in it. Once all the work is finished as agreed, the full price is due." },
        conduct,
      ],
    };
  }

  return {
    required,
    start: [
      {
        id: EARLY_START_ID,
        text: `Start as soon as you can. I'm asking for the work to begin within my ${COOLING_OFF_DAYS} days to cancel. If I cancel after it has begun, I'll pay a fair share of the price for the work done up to then, including materials used in it. I understand that I lose my ${COOLING_OFF_DAYS}-day right to cancel once all the work is finished.`,
      },
      { id: WAIT_ID, text: `Wait until my ${COOLING_OFF_DAYS} days to cancel are up. Nobody is sent out, and no materials are bought, before ${formatIsoDay(addDays(acceptedOn, COOLING_OFF_DAYS + 1))}.` },
    ],
    notes: [
      due,
      {
        id: "late",
        text: `If you pay late, we may charge interest on what's overdue at ${percentWords(terms.householdPercent)} a year above the Bank of England base rate (${percentWords(terms.householdPercent + terms.basePercent)} a year today), worked out daily. We won't charge it on an amount you've told us you dispute while we look into it.`,
      },
      {
        id: "cancel",
        text: `You can cancel within ${COOLING_OFF_DAYS} days of accepting, for any reason, by telling us. After that you can still cancel: it's free until the tradesman arrives for a visit we've agreed, and from then on you pay only for the work done. If you cancel within your ${COOLING_OFF_DAYS} days, you only pay for work done if you asked for an early start. Once all the work is finished as agreed, the full price is due.`,
      },
      { id: "rights", text: "Nothing here takes away your legal rights. The work must be done with reasonable care and skill, and if it isn't we must put it right." },
      conduct,
    ],
  };
}

/* ----------------------------- the tradesman, booking it in ----------------------------- */

export const BOOK_IDS = ["care", "scope", "cover", "extras", "right", "photos", "direct"] as const;

export function bookStatements(): Statement[] {
  return [
    { id: "care", text: "I'll do the agreed work with reasonable care and skill, safely and legally, and treat the customer with respect." },
    { id: "scope", text: "I've read what the customer wants included and left out. I agree to do the work in my scope for my price, and to anything they've asked to be left out." },
    { id: "cover", text: "I have the insurance this job needs, and any qualification or registration it needs, such as Gas Safe for gas work." },
    { id: "extras", text: `I'll agree any extra work and its cost with ${BRAND.name} in writing before I start it.` },
    { id: "right", text: `I'll put right any problem I'm responsible for at my own cost, and cover ${BRAND.company}'s reasonable losses if I break our agreement.` },
    { id: "photos", text: "I'll upload before and after photos or videos of the work here. I understand I won't be paid for this job until they are uploaded." },
    { id: "direct", text: `I won't take payment from the customer, or arrange this job, or extras on it, privately with them. They pay ${BRAND.company}, and ${BRAND.company} pays me.` },
  ];
}

/** Both sides' lists as they stood, kept word for word with each agreement. */
export function scopeStatements(asked: { description: string } & Scope, offered: Scope): Statement[] {
  const or = (text: string) => text || "Nothing written";
  return [
    { id: "asked", text: `The job as the customer described it: ${or(asked.description)}` },
    { id: "askedin", text: `The customer wants included: ${or(asked.included)}` },
    { id: "askedout", text: `The customer wants left out: ${or(asked.excluded)}` },
    { id: "offeredin", text: `The price includes: ${or(offered.included)}` },
    { id: "offeredout", text: `The price doesn't include: ${or(offered.excluded)}` },
  ];
}

/** What a tradesman is told wherever photos are asked for. */
export const PHOTOS_RULE = "To be paid for this job, upload before and after photos or videos of the work here.";

/** Whether every id in `wanted` is among the ones ticked. */
export function allTicked(wanted: readonly string[], ticked: readonly string[]): boolean {
  return wanted.every((id) => ticked.includes(id));
}

/** The box a tradesman ticks before a photo can go in their portfolio. Customers see these photos, so nothing in one may say who anybody is. */
export const PORTFOLIO_BOX: Statement = {
  id: "portfolio-2026-12-02",
  text: "This photo shows work I did. It has no names, phone numbers, emails, addresses, logos, number plates, faces or anything else that says who I or my customer am. I understand Sleak Property Services will check it before customers see it, and may remove it.",
};
