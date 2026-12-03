import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ResetDead, ResetDoor } from "@/components/account/account-door";
import { Splash } from "@/components/shell/splash";
import { firstName } from "@/lib/format";
import { accountForReset } from "@/server/accounts";
import { clock, db } from "@/server/app";

export const metadata: Metadata = { title: "Choose a new password" };

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<Splash label="Loading" />}>
      <Reset params={params} />
    </Suspense>
  );
}

/** A password-reset link. The token in the address is the credential; it works once, for a day. */
async function Reset({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const account = accountForReset(db(), token, clock());
  if (!account) return <ResetDead />;
  return <ResetDoor token={token} name={firstName(account.name)} email={account.email} />;
}
