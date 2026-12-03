import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PublicJobPage, PublicJobGone } from "@/components/job/public-job";
import { Splash } from "@/components/shell/splash";
import { clock, db } from "@/server/app";
import { mediaByJob } from "@/server/jobs";
import { publicJobRow } from "@/server/outreach";
import { publicJob } from "@/server/views";

export const metadata: Metadata = { title: "Local job" };

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<Splash />}>
      <Job params={params} />
    </Suspense>
  );
}

/** What a trade who was texted sees: the kind of work, a rough place and the pictures. No account or PIN. */
async function Job({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const job = publicJobRow(db(), token, clock());
  if (!job) return <PublicJobGone />;
  return <PublicJobPage job={publicJob(job, mediaByJob(db(), [job.id]).get(job.id) ?? [], token)} />;
}
