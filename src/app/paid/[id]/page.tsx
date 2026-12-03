import type { Metadata } from "next";
import { Suspense } from "react";
import { PaidReturn } from "@/components/customer/paid-return";
import { Splash } from "@/components/shell/splash";

export const metadata: Metadata = { title: "Payment" };

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Splash label="Checking your payment" />}>
      <Paid params={params} />
    </Suspense>
  );
}

/**
 * Where a customer lands when the payment page sends them back. The address
 * names the payment and nothing else, so it can be given to the payment
 * service without handing over the customer's own link. The page asks the
 * server what became of the payment, and takes them back to their job.
 */
async function Paid({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PaidReturn paymentId={id} />;
}
