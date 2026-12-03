import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminApp } from "@/components/admin/admin-app";
import { LoginForm } from "@/components/admin/login-form";
import { Splash } from "@/components/shell/splash";
import { clock, db } from "@/server/app";
import { adminPasscode } from "@/server/config";
import { isAdmin } from "@/server/session";
import { adminFeed } from "@/server/views";

export const metadata: Metadata = { title: "Admin" };

export default function Page() {
  return (
    <Suspense fallback={<Splash />}>
      <Admin />
    </Suspense>
  );
}

/** The admin's map, or the admin's sign-in for anyone without an admin session. The home page is for tradesmen and customers. */
async function Admin() {
  // Always rendered for the request in hand: who is signed in and what is on the map both change.
  await connection();
  if (!(await isAdmin())) return <LoginForm configured={adminPasscode() !== null} />;
  return <AdminApp initialFeed={adminFeed(db(), clock())} />;
}
