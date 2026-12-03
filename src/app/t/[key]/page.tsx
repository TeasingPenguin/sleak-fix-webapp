import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Splash } from "@/components/shell/splash";
import { PinGate } from "@/components/trade/pin-gate";
import { TradeApp } from "@/components/trade/trade-app";
import { RoleSwitch } from "@/components/account/role-switch";
import { accountForTradesman, otherAccount } from "@/server/accounts";
import { clock, db } from "@/server/app";
import { currentAccount, tradeAccess } from "@/server/session";
import { getTradesmanByKey, touchTradesman } from "@/server/tradesmen";
import { tradeFeed, tradeGate } from "@/server/views";

export const metadata: Metadata = { title: "Jobs" };

type Search = Promise<{ job?: string | string[] }>;

export default function Page({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Search }) {
  return (
    <Suspense fallback={<Splash />}>
      <Portal params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * A tradesman's personal link. Until their PIN has been entered on this
 * device, or they have signed in to their account, it shows only the PIN
 * screen; nothing about any job is sent.
 */
async function Portal({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Search }) {
  await connection();
  const { key } = await params;
  // The job a text was sent about, opened once they are in. Only an id-shaped value is passed on.
  const asked = (await searchParams).job;
  const jobId = typeof asked === "string" && /^[a-z0-9]{6,40}$/i.test(asked) ? asked : null;
  const tradesman = getTradesmanByKey(db(), key);
  // Unknown and switched-off links look identical from outside.
  if (!tradesman || !tradesman.active) notFound();

  const now = clock();
  // Their PIN on this device, or their account: either opens the map.
  const access = await tradeAccess(tradesman);
  if (!access) {
    // Somebody with an account is asked to sign in; the PIN is for those without one.
    return <PinGate urlKey={tradesman.url_key} gate={tradeGate(tradesman, false, now)} serverNow={now} hasAccount={Boolean(accountForTradesman(db(), tradesman.id))} next={`/t/${tradesman.url_key}${jobId ? `?job=${jobId}` : ""}`} />;
  }
  touchTradesman(db(), tradesman.id, now);
  // Somebody with a customer's account as well gets the pill to swap between the two.
  const account = access === "account" ? await currentAccount() : null;
  const both = account ? Boolean(otherAccount(db(), account)) : false;
  return (
    <>
      {both && <RoleSwitch now="tradesman" />}
      <TradeApp urlKey={tradesman.url_key} initialFeed={tradeFeed(db(), tradesman, now, access)} openJobId={jobId} />
    </>
  );
}
