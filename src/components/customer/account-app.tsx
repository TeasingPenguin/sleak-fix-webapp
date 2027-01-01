"use client";
import { Inbox } from "@/components/inbox";

import { KeyRound, LogOut, PartyPopper, Plus, UserRound, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { PasswordChangeForm } from "@/components/account/forms";
import { MapStage, type StageHandle, type StageTab } from "@/components/shell/map-stage";
import { BRAND } from "@/lib/brand";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { leaveFor } from "@/lib/client/navigate";
import { useNow } from "@/lib/client/hooks";
import { useFeed } from "@/lib/client/use-feed";
import { firstName, initials } from "@/lib/format";
import { customerProfileSchema, fieldErrors } from "@/lib/schemas";
import type { CustomerFeed, JobDTO, MediaDTO, MeDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { Dialog, DialogHeader } from "../ui/dialog";
import { TextField } from "../ui/field";
import { Logo, LogoMark } from "../ui/logo";
import { Menu, MenuItem, MenuSeparator } from "../ui/menu";
import { CustomerJobSection } from "./customer-tracker";
import { JobWizard } from "./job-wizard";
import { PricesFooter } from "./price-options";
import { ContactButtons } from "./tracker-panel";

const TABS: StageTab[] = [
  { id: "active", label: "On the go", filter: (job) => job.status !== "completed", empty: { title: "Nothing on the go", body: "Press Post a job and it lands here, on the map, for tradesmen to price." } },
  { id: "done", label: "Finished", filter: (job) => job.status === "completed", empty: { title: "Nothing finished yet", body: "Jobs move here once the work is done." } },
];

function DetailsForm({ me, onSaved }: { me: MeDTO; onSaved: (me: MeDTO) => void }) {
  const [name, setName] = useState(me.name);
  const [phone, setPhone] = useState(me.phone);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const parsed = customerProfileSchema.safeParse({ name, phone });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const saved = await api<{ me: MeDTO }>("/api/my/profile", { method: "PUT", body: parsed.data });
      toast.success("Details saved");
      onSaved(saved.me);
    } catch (error) {
      if (error instanceof ApiFailure && Object.keys(error.fields).length > 0) setErrors(error.fields);
      else toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-3.5" data-testid="my-details-form">
      <TextField label="Your name" name="myName" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
      <TextField label="Mobile number" name="myPhone" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={errors.phone} hint="Your next job starts with these filled in" />
      <div>
        <p className="text-[13px] font-medium text-zinc-800">Email</p>
        <p className="mt-1 break-all rounded-xl bg-zinc-50 px-3.5 py-2.5 text-sm text-zinc-600 ring-1 ring-inset ring-zinc-200">{me.email}</p>
        <p className="mt-1.5 text-xs text-zinc-500">This is what you sign in with. To change it, ask {BRAND.company}.</p>
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy}>
          Save details
        </Button>
      </div>
    </form>
  );
}

/**
 * A signed-in customer's home: every job of theirs on the map, how each one
 * is getting on, and a button to post another without needing a new link.
 */
export function CustomerAccountApp({ me: initialMe, initialFeed }: { me: MeDTO; initialFeed: CustomerFeed }) {
  const { feed, error, refresh } = useFeed<CustomerFeed>("/api/my", initialFeed);
  const clock = useNow();
  const stage = useRef<StageHandle>(null);
  const [me, setMe] = useState(initialMe);
  const [posting, setPosting] = useState<MediaDTO[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [dialog, setDialog] = useState<null | "details" | "password">(null);
  const [sent, setSent] = useState<string | null>(null);

  // Signed out elsewhere, the password changed, or the account was switched off: back to the door.
  const signedOut = error?.status === 401;
  useEffect(() => {
    if (signedOut) leaveFor("/account");
  }, [signedOut]);

  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSent(null), 9000);
    return () => clearTimeout(timer);
  }, [sent]);

  const startPosting = async () => {
    if (starting) return;
    setStarting(true);
    // Photos added to a form that was started and left are still there to carry on with.
    const pending = await api<{ media: MediaDTO[] }>("/api/my/uploads").catch(() => ({ media: [] }));
    setStarting(false);
    setPosting(pending.media);
  };

  const signOut = async () => {
    await api("/api/account/signout", { method: "POST", body: {} }).catch(() => undefined);
    leaveFor("/account");
  };

  if (posting) {
    return (
      <JobWizard
        base="/api/my"
        submitUrl="/api/my/jobs"
        draftId={`account:${me.id}`}
        prefill={{ name: me.name, phone: me.phone, email: me.email }}
        pending={posting}
        footnote={`Signed in as ${me.email}`}
        onBack={() => setPosting(null)}
        onSubmitted={async (job) => {
          setPosting(null);
          await refresh();
          if (!job) return;
          setSent(job.ref);
          // The map has only just been put back on screen: give it a moment before pointing at the new pin.
          setTimeout(() => stage.current?.select(job.id), 400);
        }}
      />
    );
  }

  return (
    <>
      <MapStage
        ref={stage}
        jobs={feed?.jobs as JobDTO[] | undefined}
        now={Math.max(clock, feed?.now ?? 0)}
        failed={Boolean(error) && !feed}
        frameKey={`account:${me.id}`}
        rememberAs={`account:${me.id}`}
        tabs={TABS}
        listTitle="Your jobs"
        listFooter={BRAND.phone ? <ContactButtons /> : undefined}
        topBar={
          <>
            <span className="hidden sm:block">
              <Logo />
            </span>
            <LogoMark className="sm:hidden" />
            <span className="ml-auto flex min-w-0 items-center gap-2">
              <Inbox role="customer" base="/api/my" />
              <Button variant="brand" size="md" onClick={() => void startPosting()} loading={starting} data-testid="post-job" className="h-9 px-3">
                <Plus className="size-4" />
                Post a job
              </Button>
              <Menu
                label={me.email}
                trigger={
                  <button
                    type="button"
                    aria-label="Your account"
                    data-testid="customer-account"
                    className="grid size-9 shrink-0 place-items-center rounded-full bg-zinc-900 text-[12.5px] font-semibold text-white transition-transform hover:scale-105 active:scale-95"
                  >
                    {initials(me.name || me.email)}
                  </button>
                }
              >
                <MenuItem icon={<UserRound className="size-4" />} onSelect={() => setDialog("details")} testId="my-details">
                  My details
                </MenuItem>
                <MenuItem icon={<KeyRound className="size-4" />} onSelect={() => setDialog("password")} testId="my-password">
                  Change password
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon={<LogOut className="size-4" />} onSelect={() => void signOut()} testId="customer-signout">
                  Sign out
                </MenuItem>
              </Menu>
            </span>
          </>
        }
        banner={
          <AnimatePresence>
            {sent && (
              <motion.div
                initial={{ opacity: 0, y: -8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ type: "spring", stiffness: 380, damping: 30 }}
                className="flex items-center gap-3 rounded-2xl bg-emerald-600 py-2.5 pl-4 pr-2 text-white shadow-float"
                role="status"
                data-testid="sent-banner"
              >
                <PartyPopper className="size-5 shrink-0" />
                <span className="min-w-0 flex-1 text-[13.5px] leading-snug">
                  <span className="font-semibold">That&apos;s sent{me.name ? `, ${firstName(me.name)}` : ""}.</span> {sent} is on the {BRAND.name} map.
                </span>
                <button
                  type="button"
                  aria-label="Dismiss"
                  onClick={() => setSent(null)}
                  className="grid size-8 shrink-0 place-items-center rounded-lg text-white/80 hover:bg-white/15 hover:text-white"
                >
                  <X className="size-4" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        }
        detail={(job) =>
          job.role === "customer"
            ? {
                body: <CustomerJobSection job={job} acceptUrl={`/api/my/jobs/${job.id}/accept`} refresh={refresh} />,
                footer: job.options.length > 0 ? <PricesFooter job={job} /> : undefined,
              }
            : { body: null }
        }
      />

      <Dialog open={dialog === "details"} onOpenChange={(open) => !open && setDialog(null)} title="My details" className="sm:max-w-md">
        <DialogHeader title="My details" subtitle="What we know you by" />
        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto p-5 pb-safe">
          <DetailsForm
            me={me}
            onSaved={(next) => {
              setMe(next);
              setDialog(null);
            }}
          />
        </div>
      </Dialog>
      <Dialog open={dialog === "password"} onOpenChange={(open) => !open && setDialog(null)} title="Change password" className="sm:max-w-md">
        <DialogHeader title="Change password" subtitle={me.email} />
        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto p-5 pb-safe">
          <PasswordChangeForm onDone={() => setDialog(null)} />
        </div>
      </Dialog>
    </>
  );
}
