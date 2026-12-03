import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Splash } from "@/components/shell/splash";
import { P, Points, TermsPage, type TermsSection } from "@/components/terms/terms-page";
import { BRAND } from "@/lib/brand";
import { TERMS_PATH, TERMS_VERSION, TRADE_PAY } from "@/lib/terms";
import { companyDetails } from "@/server/config";

export const metadata: Metadata = { title: "Terms for tradesmen" };

export default function Page() {
  return (
    <Suspense fallback={<Splash label="Loading" />}>
      <TradeTerms />
    </Suspense>
  );
}

/**
 * The terms a tradesman agrees to when they book a job in: they do the work
 * as the business's subcontractor. The customer's contract, and the
 * customer's money, are the business's.
 */
async function TradeTerms() {
  await connection();
  const company = companyDetails();
  const us = company.legalName;
  const reach = [BRAND.phone ? `on ${BRAND.phone}` : "", company.email ? `at ${company.email}` : ""].filter(Boolean).join(" or ");

  const sections: TermsSection[] = [
    {
      id: "who",
      title: "Who we are, and what this is",
      body: (
        <>
          <P>
            {BRAND.name} is run by {us}
            {company.number ? ` (company number ${company.number})` : ""}
            {company.office ? `, registered in England and Wales at ${company.office}` : ""}. &ldquo;We&rdquo; and &ldquo;us&rdquo; mean {us}.
          </P>
          <Points>
            <li>You send us your price for a job. If the customer accepts it and you book the job in, you do that job for us, as our subcontractor.</li>
            <li>
              <strong>The customer&apos;s contract is with us, not with you.</strong> They pay us, and we pay you your price.
            </li>
            <li>What the customer pays us is our business, and is not shown to you. Your price is not shown to them.</li>
          </Points>
          {reach && <P>You can reach us {reach}.</P>}
        </>
      ),
    },
    {
      id: "price",
      title: "Your price",
      body: (
        <Points>
          <li>Your price is fixed for the work described in the job, with VAT as you said when you sent it.</li>
          <li>If the job turns out to be different, stop and tell us. Extra work, and what it costs, is agreed with us in writing before you start it. Work done without that isn&apos;t paid for.</li>
          <li>Don&apos;t take money from the customer for this job, and don&apos;t arrange it, or extras on it, privately with them. They pay us. If they offer to pay you, tell us.</li>
        </Points>
      ),
    },
    {
      id: "scope",
      title: "Your scope of works",
      body: (
        <Points>
          <li>With each price, say what it includes, and what it doesn&apos;t. Read what the customer wants included and left out first. If they change that, check your price and send it again.</li>
          <li>The customer sees your scope and agrees to it when they accept your price. When you book the job in, you agree to their lists and yours. We keep a copy of both.</li>
          <li>
            <strong>The scope in your accepted price is the work you do for that price.</strong> Don&apos;t do anything the customer has asked to be left out. If their lists and your scope don&apos;t match, tell us before you book it in.
          </li>
          <li>Anything needed to do that work properly and safely is part of it, unless your scope clearly says it isn&apos;t included.</li>
        </Points>
      ),
    },
    {
      id: "work",
      title: "Doing the work",
      body: (
        <Points>
          <li>Do the agreed work with reasonable care and skill, safely, legally, and to the standards and regulations that apply to it.</li>
          <li>Hold any qualification or registration the job needs, such as Gas Safe for gas work, and do the work yourself or supervise it properly.</li>
          <li>Turn up when agreed, or tell us in good time if you can&apos;t. If you can&apos;t do the job after all, hand it back in the app straight away.</li>
          <li>Where the app shows a date before which you mustn&apos;t start, don&apos;t start, or buy materials for the job, before it. The customer can still cancel until then.</li>
          <li>Agree the day and arrival time with the customer in the app. It is booked once you have both agreed and you have booked the job in. Suggesting another time cancels the one agreed. We aim to text you when a visit is booked, and 1 hour and 10 minutes before. A text can fail, so please check the app too.</li>
          <li>Treat the customer and their home with respect, and leave the place clean and safe.</li>
        </Points>
      ),
    },
    {
      id: "insurance",
      title: "Insurance",
      body: (
        <Points>
          <li>Keep public liability insurance in place for the whole of any job you do for us, at a level that suits the work.</li>
          <li>Add your policy to your profile, with a photo of the certificate, and keep it up to date. Customers are only shown the insurance tick while cover we have checked is still running.</li>
          <li>Tell us straight away if your cover lapses or is cancelled.</li>
        </Points>
      ),
    },
    {
      id: "photos",
      title: "Before and after photos and videos",
      body: (
        <Points>
          <li>
            Upload photos or videos of the work to the job in {BRAND.name}: <strong>before you start, and after you finish</strong>.
          </li>
          <li>
            <strong>We don&apos;t pay for a job until both are uploaded.</strong> They are the record that the work was done and how the place was left, for you as much as for us.
          </li>
          <li>Photograph the work. Leave people, post and anything personal out of the picture.</li>
        </Points>
      ),
    },
    {
      id: "paid",
      title: "Getting paid",
      body: (
        <Points>
          <li>When you mark a job as finished, your price is added to what we owe you.</li>
          <li>Once your photos or videos are submitted, send us your invoice in the app. Upload your own, or have one made from your saved details. Check any invoice made for you: it is your invoice, and you are responsible for it being right.</li>
          <li>
            We pay within <strong>{TRADE_PAY.withinDays} days</strong> of the later of two things: the job being finished, and your before and after photos or videos being uploaded. <strong>We aim to pay in {TRADE_PAY.aim}.</strong>
          </li>
          <li>The sooner the customer pays us, the sooner we can pay you. If they pay late or not at all, we still pay you within those {TRADE_PAY.withinDays} days. That risk is ours.</li>
          <li>We pay into the bank account in your {BRAND.name} account. We check new or changed bank details with you by phone before paying into them.</li>
          <li>If we pay late, you can charge statutory interest and the fixed sum the law allows.</li>
          <li>You are in business on your own account, and look after your own tax and National Insurance. Where the Construction Industry Scheme applies, we may have to verify you with HMRC and make deductions from what we pay.</li>
        </Points>
      ),
    },
    {
      id: "cancelled",
      title: "If a job is cancelled",
      body: (
        <Points>
          <li>If it is cancelled before you set off for an agreed visit, there is nothing to pay.</li>
          <li>If it is cancelled after you set off, and it isn&apos;t your fault, we pay you a fair amount for the work you have done, materials used, and your reasonable call-out, time and travel costs. It is never more than your price. Tell us what they are, and keep a note of when you set off.</li>
          <li>We pay that whether or not the customer pays us, within {TRADE_PAY.withinDays} days of you sending us those details.</li>
          <li>We can cancel a job for a serious reason, such as a safety or legal problem, abuse, or a serious breach of these terms. We tell you why and, where it can be put right, give you a fair chance to do that first. If anyone is at risk, stop, get somewhere safe and ring us. We can stop the job straight away too.</li>
        </Points>
      ),
    },
    {
      id: "respect",
      title: "Abuse isn't tolerated",
      body: (
        <Points>
          <li>This works both ways. Customers, tradesmen and our staff must all treat each other with respect. Abuse includes threats, violence, harassment and discrimination. Making a genuine complaint, or leaving an honest review, is never abuse.</li>
          <li>You can leave a job if you are abused or feel unsafe. Tell us straight away, and send any evidence you have, such as messages, photos or witness details. If you are in danger, ring 999 first.</li>
          <li>We look at the evidence and hear from both sides. While we do, we can pause someone&apos;s access if anyone may be at risk.</li>
          <li>
            <strong>Anyone found, on documented evidence, to have been abusive is removed from {BRAND.name}.</strong> They can ask us to look at the decision again. Money already owed either way is still owed.
          </li>
        </Points>
      ),
    },
    {
      id: "right",
      title: "Putting things right",
      body: (
        <Points>
          <li>If there is a problem with your work, come back and put it right at your own cost, within a reasonable time of us telling you. Anything unsafe is dealt with straight away.</li>
          <li>If you don&apos;t, we can have it put right by somebody else, and you pay us the reasonable cost of that.</li>
          <li>If you break this agreement and it costs us money, for example a refund we have to give the customer because of your work, you cover our reasonable losses. We can take what you owe us off what we owe you.</li>
        </Points>
      ),
    },
    {
      id: "customers",
      title: "The customer's details",
      body: <P>You are given the customer&apos;s address and first name only once a job is yours. Use them for that job and nothing else, and don&apos;t pass them on. You can save the visit, with the address, to your own calendar. If you use Google Calendar, those details go to Google. We text the mobile number we have for you about your visits, through our texting service.</P>,
    },
    {
      id: "us-too",
      title: "We price jobs too",
      body: (
        <P>
          {us} is a property maintenance business in its own right. It prices and does some jobs itself, alongside the tradesmen who use {BRAND.name}. We see every price that is sent in, and we decide which prices a customer is shown and at what figure. We tell you this so you know how it works before you send a price.
        </P>
      ),
    },
    {
      id: "ending",
      title: "Stopping",
      body: <P>You can stop using {BRAND.name} whenever you like, and we can switch your access off. Unless somebody has been removed for abuse or there is a safety risk, jobs you have booked in are finished or handed back first. Anything owed either way is still owed.</P>,
    },
    {
      id: "law",
      title: "The law that applies",
      body: <P>These terms are governed by the law of England and Wales, and its courts decide any dispute.</P>,
    },
  ];

  return (
    <TermsPage
      testId="terms-tradesman"
      title="Terms for tradesmen"
      lead={
        <>
          What you and {us} agree to when you book a job in on {BRAND.name}. The seven boxes you tick are the short version; this is the whole of it.
        </>
      }
      version={TERMS_VERSION}
      sections={sections}
      other={{ href: TERMS_PATH.customer, label: "Terms for customers" }}
    />
  );
}
