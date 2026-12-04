import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PublicMapPage } from "@/components/job/public-map";
import { Splash } from "@/components/shell/splash";
import { db } from "@/server/app";
import { publicMap } from "@/server/views";

export const metadata: Metadata = { title: "Public map" };

export default function Page() {
  return (
    <Suspense fallback={<Splash />}>
      <PublicMap />
    </Suspense>
  );
}

/** Open jobs for anybody to glimpse, from the home page, with no account. */
async function PublicMap() {
  await connection();
  return <PublicMapPage jobs={publicMap(db())} />;
}
