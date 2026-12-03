import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CustomerPortal } from "@/components/customer/customer-portal";
import { Splash } from "@/components/shell/splash";
import { clock, db } from "@/server/app";
import { getLinkByToken, recordOpen } from "@/server/links";
import { currentAccount, isAdmin } from "@/server/session";
import { customerLinkState } from "@/server/views";

export const metadata: Metadata = { title: "Your job" };

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<Splash />}>
      <Portal params={params} />
    </Suspense>
  );
}

/** A customer's personal link. The token in the address is the only credential. */
async function Portal({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const link = getLinkByToken(db(), token);
  if (!link) notFound();
  const now = clock();
  recordOpen(db(), link, now);
  return <CustomerPortal token={link.token} initialState={customerLinkState(db(), link, now, await currentAccount())} serverNow={now} photosOptional={await isAdmin()} />;
}
