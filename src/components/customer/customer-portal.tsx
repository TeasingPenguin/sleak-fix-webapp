"use client";

import { useState } from "react";
import { api } from "@/lib/client/api";
import { formatDay, untilLabel } from "@/lib/format";
import type { CustomerLinkState } from "@/lib/types";
import { Splash } from "../shell/splash";
import { CustomerTracker } from "./customer-tracker";
import { JobWizard } from "./job-wizard";
import { LinkDead } from "./link-dead";

/**
 * One customer link, three possible screens: the form (link still usable),
 * the tracking map (job sent), or a polite dead end (expired or revoked).
 */
export function CustomerPortal({ token, initialState, serverNow, photosOptional }: { token: string; initialState: CustomerLinkState; serverNow: number; /** Set when it is the admin filling this in. */ photosOptional: boolean }) {
  const [state, setState] = useState(initialState);
  const [justSent, setJustSent] = useState(false);
  const [loading, setLoading] = useState(false);

  const reload = async (sent: boolean) => {
    setLoading(true);
    try {
      setState(await api<CustomerLinkState>(`/api/c/${token}`));
      setJustSent(sent);
    } catch {
      // The link itself has gone: a full reload shows the right page for that.
      window.location.reload();
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <Splash label="Loading your job" />;
  if (state.status === "active") {
    return (
      <JobWizard
        base={`/api/c/${token}`}
        submitUrl={`/api/c/${token}/submit`}
        draftId={token}
        prefill={state.prefill}
        pending={state.pending}
        photosOptional={photosOptional}
        footnote={`This link is just for you and works until ${formatDay(state.expiresAt)} (${untilLabel(state.expiresAt, serverNow)}).`}
        onSubmitted={() => void reload(true)}
        onDead={() => void reload(false)}
      />
    );
  }
  if (state.status === "used") return <CustomerTracker token={token} initialJob={state.job} celebrate={justSent} account={state.account} prefill={state.prefill} />;
  return <LinkDead status={state.status} expiresAt={state.status === "expired" ? state.expiresAt : undefined} />;
}
