"use client";
import { roles } from "@/lib/operations";
import { useState } from "react";
import { api, errorMessage } from "@/lib/client/api";
import { toast } from "sonner";
const field = "block rounded-lg border border-zinc-200 p-2 text-sm w-full";
type Agent = { role: string; region: string; name: string; id: string };
export function Support({ manage = false }: { manage?: boolean }) {
  const [staff, list] = useState<Agent[]>([]);
  const submit = async (body?: unknown) => {
    try {
      if (manage) list(await api<Agent[]>("/api/admin/staff", { body }));
      else {
        await api("/api/staff", { body, method: body ? "POST" : "DELETE" });
        location.reload();
      }
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <details
      open={!manage}
      onToggle={(e) => {
        if (manage && e.currentTarget.open) void submit();
      }}
      className="rounded-xl bg-white p-3 text-sm"
    >
      <summary className="cursor-pointer font-semibold">{manage ? "Manage staff" : "Staff sign in"}</summary>
      <p className="my-2 text-xs text-zinc-600">Each staff account signs in at /staff</p>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(Object.fromEntries(new FormData(e.currentTarget)));
          e.currentTarget.reset();
        }}
      >
        {manage && (
          <>
            <select className={field} name="role" aria-label="Staff role">
              {roles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <input className={field} name="region" maxLength={5} placeholder="Postcode district for regional managers" />
          </>
        )}
        <input className={field} autoComplete="username" required minLength={3} name="name" placeholder="Staff name" />
        <input
          className={field}
          autoComplete={manage ? "new-password" : "current-password"}
          required
          type="password"
          name="password"
          minLength={14}
          placeholder="Password · 14 characters or more"
        />
        <button className="rounded-lg bg-zinc-900 px-3 py-2 text-white">{manage ? "Add staff account" : "Sign in"}</button>
      </form>
      {staff.map((s) => (
        <button
          key={s.id}
          className="block p-2 text-red-700"
          onClick={() => {
            if (confirm("Disable access for " + s.name + "?")) void submit({ disable: s.id });
          }}
        >
          Disable {s.name} · {s.role} {s.region}
        </button>
      ))}
    </details>
  );
}
export function Leave() {
  return (
    <button
      onClick={async () => {
        await api("/api/staff", { method: "DELETE" });
        location.reload();
      }}
    >
      Sign out
    </button>
  );
}
