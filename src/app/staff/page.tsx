import { Suspense } from "react";
import { connection } from "next/server";
import { currentStaff } from "@/server/session";
import { Inbox } from "@/components/inbox";
import { Leave, Support } from "@/components/support";
export default function Page() {
  return (
    <Suspense fallback={null}>
      <StaffPage />
    </Suspense>
  );
}
async function StaffPage() {
  await connection();
  const member = await currentStaff();
  return (
    <main className="mx-auto mt-20 max-w-md rounded-2xl bg-zinc-100 p-6">
      <h1 className="mb-4 text-xl font-bold">Sleak Fix support</h1>
      {member ? (
        <div className="flex items-center justify-between">
          {member.name}
          <Inbox role="staff" base="/api/staff" />
          <Leave />
        </div>
      ) : (
        <Support />
      )}
    </main>
  );
}
