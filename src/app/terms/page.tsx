import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Splash } from "@/components/shell/splash";
import { P, Points, TermsPage, type TermsSection } from "@/components/terms/terms-page";
import { BRAND } from "@/lib/brand";
import { COOLING_OFF_DAYS, dueWords, percentWords, TERMS_PATH, TERMS_VERSION } from "@/lib/terms";
import { clock, db } from "@/server/app";
import { companyDetails } from "@/server/config";
import { payTerms } from "@/server/settings";

export const metadata: Metadata = { title: "Terms for customers" };

export default function Page() {
  return (
    <Suspense fallback={<Splash label="Loading" />}>
      <CustomerTerms />
    </Suspense>
  );
}

/**
 * The terms a customer agrees to when they accept a price. Written for one
 * way of working: the customer's contract is with the business, which does
 * the work or has it done, and answers for it. The figures (days to pay,
 * interest) are the admin's settings, read as they stand today; each
 * agreement keeps its own copy of the ones it was made with.
 */
async function CustomerTerms() {
  await connection();
  const company = companyDetails();
  const pay = payTerms(db(), clock());
  const us = company.legalName;
  const reach = [BRAND.phone ? `on ${BRAND.phone}` : "", company.email ? `at ${company.email}` : ""].filter(Boolean).join(" or ");

  const sections: TermsSection[] = [
    {
      id: "who",
      title: "Who we are",
      body: (
        <>
          <P>
            {BRAND.name} is run by {us}
            {company.number ? ` (company number ${company.number})` : ""}
            {company.office ? `, registered in England and Wales at ${company.office}` : ""}. In these terms, &ldquo;we&rdquo; and &ldquo;us&rdquo; mean {us}.
          </P>
          {reach && <P>You can reach us {reach}.</P>}
        </>
      ),
    },
    {
      id: "how",
      title: "How it works",
      body: (
        <Points>
          <li>You tell us about a job. Sending one is free and commits you to nothing.</li>
          <li>We get prices for it. Each price you are shown is our price to you for the whole job, as you described it.</li>
          <li>
            When you accept a price, you have a contract with us, {us}, for that work at that price. <strong>Your contract is with us, and nobody else.</strong>
          </li>
          <li>We do the work ourselves, or have it done for us by a tradesman we have chosen. Either way, we are responsible to you for it.</li>
        </Points>
      ),
    },
    {
      id: "price",
      title: "The price",
      body: (
        <Points>
          <li>The price you accept is the total for the job, including VAT where there is any.</li>
          <li>Materials are included unless the price says they are extra.</li>
          <li>The price is worked out from what you told us and showed us. If the job turns out to be different, because something was hidden or there is more to do than was described, we stop and tell you. We agree any change to the work and the price with you in writing before carrying on. You don&apos;t have to agree: you can stop there and pay only for what has been done.</li>
          <li>Anything extra you would like is agreed with us in writing, with a price, before it is done. Please don&apos;t agree extras with the tradesman directly.</li>
        </Points>
      ),
    },
    {
      id: "scope",
      title: "What's included, and what isn't",
      body: (
        <Points>
          <li>Tell us everything you want included, and anything you want left out. Please add clear photos and videos. They are kept with the job as a record.</li>
          <li>Each price comes with a scope of works, saying what it includes and what it doesn&apos;t. Please read it before you accept. If something isn&apos;t right, change your lists, or ask us. Each tradesman then has to check their price before you can accept it. A few older prices have no written scope: they are for the job as you described it.</li>
          <li>
            <strong>When you accept, the scope for that price is what we have agreed to do.</strong> We keep a copy of it with your description and lists. If your lists and the scope don&apos;t match, the scope you accepted applies, but we won&apos;t do anything you asked us to leave out. If we should have noticed that something didn&apos;t match, we talk to you before going ahead.
          </li>
          <li>Anything needed to do the agreed work properly and safely is part of it, even if it isn&apos;t listed, unless the scope clearly says it isn&apos;t included. This doesn&apos;t take away your legal rights.</li>
        </Points>
      ),
    },
    {
      id: "access",
      title: "Before and during the work",
      body: (
        <Points>
          <li>Tell us accurately what needs doing, and make sure the work is yours to arrange: you own the property, or have the owner&apos;s permission.</li>
          <li>Give us access at the time we agree, a safe place to work, and water and power where the job needs them.</li>
          <li>You and the tradesman agree the day and arrival time on your job&apos;s page. It is booked once you have both agreed and the tradesman has booked the job in. Suggesting another time cancels the one agreed. We aim to text you when a visit is booked, and 1 hour and 10 minutes before. A text can fail, so please check your job&apos;s page too. If you chose to wait until your {COOLING_OFF_DAYS} days to cancel are up, it can&apos;t be sooner than that.</li>
          <li>If we can&apos;t get in at a time we agreed and you haven&apos;t cancelled, we may charge our reasonable costs for the wasted visit. If you cancel instead, the cancellation rules below apply.</li>
        </Points>
      ),
    },
    {
      id: "paying",
      title: "Paying",
      body: (
        <Points>
          <li>
            Payment is due <strong>{dueWords(pay.paymentDays)}</strong>. We ask you for it on your job&apos;s page.
          </li>
          <li>
            There are two ways to pay: online through the payment page on your job, or by bank transfer to the account in the name of {us} shown on your job&apos;s page. Online you can use a card, Apple Pay, Google Pay or Klarna, where each is available. Klarna decides who it accepts, and has its own terms. It isn&apos;t available to businesses.
          </li>
          <li>Your payment counts once it reaches us in one of those ways.</li>
          <li>Online payments are taken by Stripe on its own secure page. We never see or keep your card number.</li>
          <li>
            <strong>Pay only us.</strong> The tradesman isn&apos;t allowed to take payment for us. Money you pay them, or anyone else, doesn&apos;t count as payment for this job, and you would still owe us. If a tradesman asks you to pay them, tell us.
          </li>
          <li>Please don&apos;t arrange this job, or extras on it, privately with the tradesman. We aren&apos;t responsible for separate work you arrange with them outside this contract. This doesn&apos;t change our responsibility for the work we agreed.</li>
          <li>If you think something is wrong with the work, tell us before the payment is due. You may hold back a fair amount for the part you are unhappy with while we sort it out, and should pay the rest on time.</li>
        </Points>
      ),
    },
    {
      id: "late",
      title: "If you pay late",
      body: (
        <>
          <P>
            <strong>Private customers.</strong> We may charge interest on what is overdue at {percentWords(pay.householdPercent)} a year above the Bank of England base rate. With the base rate at {percentWords(pay.basePercent)}, that is {percentWords(pay.householdPercent + pay.basePercent)} a year today. It is worked out daily, from the day after payment was due until it is made. We won&apos;t charge interest on an amount you have told us you dispute, for good reason, while we look into it. If we have to recover a debt, we may also ask you to pay the reasonable costs of doing so, such as court fees.
          </P>
          <P>
            <strong>Business customers.</strong> We may charge statutory interest, which is 8% a year above the Bank of England base rate, and the fixed sum the law allows (£40, £70 or £100, depending on the size of the debt), under the Late Payment of Commercial Debts (Interest) Act 1998, together with our reasonable costs of recovering the debt.
          </P>
          <P>We will always tell you what has been added and why. Nothing is added automatically.</P>
        </>
      ),
    },
    {
      id: "cancel",
      title: "Your right to cancel, as a private customer",
      body: (
        <>
          <Points>
            <li>
              If you accept a price here or over the phone as a private customer, you can cancel within <strong>{COOLING_OFF_DAYS} days</strong> of accepting, without giving a reason.
            </li>
            <li>To cancel, tell us clearly, by phone, WhatsApp, email or post. You can use the form at the foot of this page, but you don&apos;t have to.</li>
            <li>We won&apos;t start the work during those {COOLING_OFF_DAYS} days unless you ask us to. If you asked us to start early and cancel after the work has begun, you pay a fair share of the whole price for the work done up to the moment you tell us, including materials used in it. Arriving, travelling or unloading tools isn&apos;t work done. If you didn&apos;t ask for an early start, you pay nothing. Once all the work has been finished at your request, this right to cancel ends.</li>
            <li>If you cancel in those {COOLING_OFF_DAYS} days, we refund anything you have paid, less that fair share, within 14 days of you telling us, and the same way you paid.</li>
            <li>The right to cancel doesn&apos;t cover urgent repairs or maintenance where you have asked us to visit to carry them out, or goods made to your specification.</li>
          </Points>
        </>
      ),
    },
    {
      id: "cancel-later",
      title: "Cancelling after those 14 days, or as a business",
      body: (
        <Points>
          <li>
            This is for private customers after their {COOLING_OFF_DAYS} days, for bookings the {COOLING_OFF_DAYS}-day right doesn&apos;t cover, and for businesses, who don&apos;t have that right.
          </li>
          <li>
            <strong>Cancelling is free until the tradesman arrives for a visit we have agreed with you.</strong> You get a full refund of anything you have paid. Tell us as early as you can.
          </li>
          <li>
            <strong>After they arrive, you pay only for the work done.</strong> That is a fair share of the price you accepted, including materials used in the work. If no work has been done, you pay nothing. We don&apos;t charge for the call-out, travel or lost profit.
          </li>
          <li>We show you how we worked it out, and refund anything you have paid above it. It is never more than the price you accepted. Once all the work is finished as agreed, the full price is due.</li>
          <li>You pay no cancellation charge if you are cancelling because we, or the tradesman, broke this contract. Your rights in &ldquo;If something isn&apos;t right&rdquo; still apply.</li>
        </Points>
      ),
    },
    {
      id: "we-cancel",
      title: "When we can stop work or cancel",
      body: (
        <>
          <P>We can stop work or cancel only for a serious reason:</P>
          <Points>
            <li>somebody at the property abuses, threatens, harasses or discriminates against anyone working on the job</li>
            <li>the work can&apos;t be done safely or legally</li>
            <li>what you told us about the job was seriously wrong, and we can&apos;t agree a change with you</li>
            <li>we repeatedly can&apos;t get in at times you agreed</li>
            <li>something outside our control makes the work impossible.</li>
          </Points>
          <P>We tell you why and, where it can be put right, give you a fair chance to do that first. If anyone is at risk, we can stop straight away.</P>
          <P>If it isn&apos;t your fault, you pay no cancellation charge or call-out cost. We refund anything you have paid, except a fair amount for finished work that is of use to you. If you seriously broke this contract, you pay for the work done and materials used, and for our reasonable costs. Those are only costs that the breach directly caused and we couldn&apos;t reasonably avoid. We never charge twice for the same thing, or more in total than the price you accepted. If you are still in your {COOLING_OFF_DAYS} days, you never pay more than you would if you had cancelled yourself.</P>
        </>
      ),
    },
    {
      id: "respect",
      title: "Abuse isn't tolerated",
      body: (
        <Points>
          <li>This works both ways. Customers, tradesmen and our staff must all treat each other with respect. Abuse includes threats, violence, harassment and discrimination. Making a genuine complaint, or leaving an honest review, is never abuse.</li>
          <li>Tell us what happened, and send any evidence you have, such as messages, photos or witness details. If you are in danger, ring 999 first.</li>
          <li>We look at the evidence and hear from both sides. While we do, we can pause someone&apos;s access if anyone may be at risk.</li>
          <li>
            <strong>Anyone found, on documented evidence, to have been abusive is removed from {BRAND.name}.</strong> They can ask us to look at the decision again.
          </li>
          <li>Being removed doesn&apos;t cancel money owed either way, take away your legal rights, or stop you getting help with work we have already done.</li>
        </Points>
      ),
    },
    {
      id: "problems",
      title: "If something isn't right",
      body: (
        <Points>
          <li>The work must be done with reasonable care and skill, in a reasonable time, and as we agreed.</li>
          <li>If it isn&apos;t, tell us as soon as you can, with photos if you have them. We will put it right at our own cost within a reasonable time. If we can&apos;t, you are entitled to a fair reduction in the price, which can be all of it.</li>
          <li>Anything unsafe is dealt with straight away. Ring us.</li>
          <li>{reach ? `To complain, contact us ${reach}.` : "To complain, contact us."} We aim to reply within five working days, and to tell you what we will do and by when.</li>
          <li>
            <strong>Nothing in these terms takes away your legal rights.</strong> As a private customer you have rights under the Consumer Rights Act 2015. Citizens Advice (citizensadvice.org.uk) can tell you about them.
          </li>
        </Points>
      ),
    },
    {
      id: "responsible",
      title: "What we are responsible for",
      body: (
        <Points>
          <li>If we break this contract or don&apos;t take reasonable care, we are responsible for the loss or damage you suffer that was a foreseeable result.</li>
          <li>We never exclude or limit our responsibility for death or injury caused by our negligence, for fraud, or for your legal rights as a private customer.</li>
          <li>We aren&apos;t responsible for faults that were already there and that we couldn&apos;t reasonably have found, or for delays caused by things outside our control. If we are delayed, we tell you and rearrange.</li>
          <li>For business customers: we aren&apos;t responsible for loss of profit, loss of business or business interruption.</li>
        </Points>
      ),
    },
    {
      id: "details",
      title: "Your details and photos",
      body: <P>We use what you send us to price and do the job. Tradesmen pricing a job see your photos, your description and the rough area. They also see what you want included and left out. To find somebody for your job, we may also text local trades who aren&apos;t on {BRAND.name} a link that works without an account. Anyone with that link can see only the kind of work, the rough area, and your photos and videos, so please keep personal things out of them. Ask us if you don&apos;t want this, and we won&apos;t do it. They aren&apos;t shown your name, phone number or exact address while they price it. Whoever is doing the work is given your first name and address. We use your mobile number, through our texting service, to text you about your visits. If you press Google Calendar, the visit&apos;s details, including the address, go to Google.</P>,
    },
    {
      id: "law",
      title: "The law that applies",
      body: <P>These terms are governed by the law of England and Wales. If you are a private customer living in Scotland or Northern Ireland, you can bring a claim in your own courts.</P>,
    },
    {
      id: "form",
      title: "A form you can use to cancel",
      body: (
        <div className="rounded-2xl bg-zinc-50 p-4 ring-1 ring-inset ring-zinc-200">
          <P>
            To {us}
            {company.office ? `, ${company.office}` : ""}
            {company.email ? `, ${company.email}` : ""}:
          </P>
          <P>I give notice that I cancel my contract for the following work.</P>
          <P>Job reference (it starts SF-):</P>
          <P>Price accepted on:</P>
          <P>Your name:</P>
          <P>Your address:</P>
          <P>Date:</P>
          <P>Signature (only if you send this on paper):</P>
        </div>
      ),
    },
  ];

  return (
    <TermsPage
      testId="terms-customer"
      title="Terms for customers"
      lead={
        <>
          What you and {us} agree to when you accept a price on {BRAND.name}. Plain words, and short on purpose. If anything isn&apos;t clear, ask us before you accept.
        </>
      }
      version={TERMS_VERSION}
      sections={sections}
      other={{ href: TERMS_PATH.tradesman, label: "Terms for tradesmen" }}
    />
  );
}
