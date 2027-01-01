import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AccessOff, AccountDoor } from "@/components/account/account-door";
import { RoleSwitch } from "@/components/account/role-switch";
import { CustomerAccountApp } from "@/components/customer/account-app";
import { Splash } from "@/components/shell/splash";
import { firstName } from "@/lib/format";
import { meDTO, otherAccount } from "@/server/accounts";
import { clock, db } from "@/server/app";
import { currentAccount } from "@/server/session";
import { getTradesman } from "@/server/tradesmen";
import { customerAccountFeed } from "@/server/views";

export const metadata: Metadata = { title: "Your account" };

export default function Page({ searchParams }: { searchParams: Promise<{ inbox?: string }> }) {
  return (
    <Suspense fallback={<Splash label="Loading" />}>
      <Home searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * Where an account lives. Signed out, it is the sign-in page. A customer gets
 * their jobs. A tradesman is sent on to their own link, which is the same map
 * their PIN opens, now with their account behind it.
 */
async function Home({ searchParams }: { searchParams: Promise<{ inbox?: string }> }) {
  await connection();
  const account = await currentAccount();
  if (!account) return <AccountDoor />;

  if (account.kind === "tradesman") {
    const tradesman = account.tradesman_id ? getTradesman(db(), account.tradesman_id) : undefined;
    // Their link shows nothing while they are switched off, so say why rather than send them to a dead end.
    if (!tradesman || !tradesman.active) return <AccessOff name={firstName(account.name)} />;
    redirect(`/t/${tradesman.url_key}${(await searchParams).inbox === "1" ? "?inbox=1" : ""}`);
  }
  return (
    <>
      {otherAccount(db(), account) && <RoleSwitch now="customer" />}
      <CustomerAccountApp me={meDTO(db(), account)} initialFeed={customerAccountFeed(db(), account, clock())} />
    </>
  );
}
