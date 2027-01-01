"use client";
import { useState } from "react";
import { api, errorMessage } from "@/lib/client/api";
import { toast } from "sonner";
export function PushControl({ url, trade }: { url: string; trade: boolean }) {
  const [busy, set] = useState(false);
  const name = "push-prefs-" + (trade ? "trade" : "other");
  const [prefs, update] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(name) ?? "{}");
    } catch {
      return {};
    }
  });
  async function save(remove: boolean) {
    set(true);
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
        throw new Error("Use a supported browser. On iPhone add the app to your Home Screen first.");
      if (!remove && (await Notification.requestPermission()) !== "granted") throw new Error("Allow notifications in your device settings.");
      await navigator.serviceWorker.register("/sleak-worker.js");
      const reg = await navigator.serviceWorker.ready,
        path = url + "?push=1";
      let sub = await reg.pushManager.getSubscription();
      if (remove) {
        if (sub) {
          await api(path, { body: { remove: sub.endpoint } });
          await sub.unsubscribe();
        }
      } else {
        const { publicKey } = await api<{ publicKey: string }>(path);
        const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/") + "="), (c) => c.charCodeAt(0));
        sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        await api(path, { body: { subscription: sub.toJSON(), prefs: { messages: true, prices: true, visits: true, billing: true, leads: false, ...prefs } } });
        localStorage.setItem(name, JSON.stringify(prefs));
      }
      toast.success(remove ? "Device alerts off" : "Device alerts saved");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      set(false);
    }
  }
  return (
    <details className="mx-3 mt-2 rounded-lg border border-zinc-200 p-2 text-xs">
      <summary className="cursor-pointer font-semibold">Device alerts when the app is closed</summary>
      <p className="my-2">On shared devices, turn alerts off before signing out. On iPhone use the Home Screen app.</p>
      {Object.entries({
        messages: "Messages",
        visits: "Bookings and progress",
        prices: "Prices",
        billing: "Support and billing",
        ...(trade ? { leads: "Matching jobs within 20 miles of your base" } : {}),
      }).map(([key, title]) => (
        <label key={key} className="block py-1">
          <input type="checkbox" checked={prefs[key] ?? key !== "leads"} onChange={(e) => update({ ...prefs, [key]: e.target.checked })} /> {title}
        </label>
      ))}
      <button className="mr-4 rounded-lg bg-zinc-900 p-2 text-white" disabled={busy} onClick={() => save(false)}>
        Enable or update
      </button>
      <button disabled={busy} onClick={() => save(true)}>
        Turn off
      </button>
    </details>
  );
}
