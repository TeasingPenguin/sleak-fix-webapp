"use client";
import { useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import { preparePicture } from "@/lib/client/upload";
import { JobHistory } from "./admin/job-history";
import { outcomes, penalties, type CaseFile, type Review } from "@/lib/resolution";
import { Dialog } from "./ui/dialog";
const field = "block w-full rounded-lg bg-white p-2 text-sm ring-1 ring-zinc-200";
const button = "rounded-lg bg-zinc-900 px-3 py-2 text-xs text-white";
const date = (n: number) => new Date(n).toLocaleDateString("en-GB", { dateStyle: "medium" });
export function Resolution({ url, admin, refresh, staff = false }: { staff?: boolean; url: string; admin: boolean; refresh: () => void }) {
  const [open, show] = useState(false),
    [data, set] = useState<{ cases: CaseFile[]; reviews: Review[] }>(),
    [busy, lock] = useState(false);
  const [selected, select] = useState("");
  const path = url + "?reviews=1";
  async function run(body?: unknown) {
    lock(true);
    try {
      set(await api(path, { body }));
      if (body) {
        toast.success("Recorded");
        refresh();
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      lock(false);
    }
  }
  function form(id: string, action: string, label: string, placeholder: string) {
    return (
      <details className="rounded-lg bg-zinc-100 p-3">
        <summary className="cursor-pointer font-semibold">{label}</summary>
        <form
          className="mt-3 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run({ id, action, ...Object.fromEntries(f) });
          }}
        >
          {action === "resolve" && (
            <>
              <select className={field} name="outcome">
                {outcomes.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
              <p className="text-xs">For a refund, use Finance separately. Closing the case resumes normal collection rules.</p>
            </>
          )}
          {action === "assign" && <input type="date" name="due" required className={field} />}
          <textarea name="body" required className={field} placeholder={placeholder} maxLength={1600} />
          <button className={button}>Confirm</button>
        </form>
      </details>
    );
  }
  return (
    <>
      <button
        className="mx-3 mt-2 rounded-lg bg-zinc-900 p-2 text-xs font-semibold text-white"
        onClick={() => {
          show(true);
          void run();
        }}
      >
        {staff ? "Manage complaints" : "Reviews · Disputes and appeals"}
      </button>
      <Dialog open={open} onOpenChange={show} title="Reviews" variant="drawer" className="sm:max-w-lg">
        <fieldset disabled={busy} className="scroll-slim h-full space-y-3 overflow-y-auto bg-zinc-50 p-4 text-sm">
          <h2 className="text-xl font-bold">Resolution centre</h2>
          <button className={button} onClick={() => run()}>
            Refresh
          </button>
          <h3 className="font-bold">Work disputes</h3>
          {!data?.cases.length && <p>No recorded cases</p>}
          {data?.cases.map((c) => (
            <details
              onToggle={(e) => {
                if (admin && e.currentTarget.open) select(c.id);
              }}
              key={c.id}
              className="space-y-2 rounded-xl bg-white p-3 shadow-sm"
            >
              <summary className="cursor-pointer font-semibold">
                {c.ref} · {c.title} · {c.closed ? "Closed" : "Due " + date(c.due)}
              </summary>
              <p>
                Case {c.id} · {c.owner} · Opened {date(c.opened)}
              </p>
              {admin && selected === c.id && (
                <>
                  <JobHistory id={c.job} />
                  {c.agreements?.map((a) => (
                    <details key={a.id}>
                      <summary className="cursor-pointer">
                        {a.party} · {a.what} · {date(a.at)}
                      </summary>
                      {[...a.ticked, ...a.told].map((s, i) => (
                        <p key={i} className="py-1">
                          {s.text}
                        </p>
                      ))}
                    </details>
                  ))}
                </>
              )}
              {c.notes.map((n) => (
                <article key={n.id} className="border-t border-zinc-100 py-2">
                  <small>
                    {n.by} · {date(n.at)}
                  </small>
                  <p className="wrap-anywhere">{n.body}</p>
                  {n.photo && (
                    <a className="underline" href={path + "&case=" + c.id + "&photo=" + n.id} target="_blank" rel="noreferrer">
                      View private evidence
                    </a>
                  )}
                </article>
              ))}
              {staff ? (
                form(c.id, "assign", "Assign and set deadline", "Case owner")
              ) : c.closed ? (
                <p>
                  {c.outcome} {c.decision}
                </p>
              ) : (
                <>
                  <p className="text-xs">Only you and the admin can see your evidence. Leave out personal details.</p>
                  <label className="block">
                    Add a photo
                    <input
                      className={field}
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        lock(true);
                        try {
                          const res = await fetch(path + "&case=" + c.id, { method: "POST", body: await preparePicture(file) });
                          const result = await res.json();
                          if (!res.ok) throw new Error(result.message);
                          set(result);
                          toast.success("Photo received");
                        } catch (e) {
                          toast.error(errorMessage(e));
                        } finally {
                          lock(false);
                        }
                      }}
                    />
                  </label>
                  {form(c.id, "note", "Add evidence", "Your account of what happened")}
                  {admin && (
                    <>
                      {form(c.id, "assign", "Assign and set deadline", "Case owner")}
                      {form(c.id, "resolve", "Record decision", "Explain the outcome to the customer")}
                    </>
                  )}
                </>
              )}
            </details>
          ))}
          {!staff && <h3 className="font-bold">Account conduct</h3>}
          {!staff && !data?.reviews.length && <p>No recorded decisions</p>}
          {data?.reviews.map((r) => (
            <article className="space-y-2 rounded-xl bg-white p-3 shadow-sm" key={r.id}>
              <strong>
                {r.person} · {penalties[r.kind as keyof typeof penalties]}
              </strong>
              <p>
                {date(r.at)} · {r.reason}
              </p>
              {r.until && <p>Until {new Date(r.until).toLocaleString("en-GB")}</p>}
              {r.appeal && <p>Appeal · {r.appeal}</p>}
              <p>{r.decision}</p>
              {!r.reviewed &&
                (admin ? (
                  <>
                    {form(String(r.id), "lift", "Lift restriction", "Explain why")}
                    {r.appeal && !r.decision && form(String(r.id), "uphold", "Uphold decision", "Explain the review outcome")}
                  </>
                ) : (
                  !r.appeal && form(String(r.id), "appeal", "Appeal", "Why should this be reviewed?")
                ))}
            </article>
          ))}
        </fieldset>
      </Dialog>
    </>
  );
}
