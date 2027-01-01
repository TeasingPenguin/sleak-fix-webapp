import { ApiFailure } from "./api";
import { sendFile } from "./upload";
import type { WorkPhase } from "../types";

type Draft = { id: string; owner: string; job: string; phase: WorkPhase; data: ArrayBuffer; iv: Uint8Array<ArrayBuffer>; error?: string };
let opening: Promise<IDBDatabase> | undefined;
function database() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("sleak-work", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("photos", { keyPath: "id" }).createIndex("owner", "owner");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
async function store<T>(action: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("photos", "readwrite"),
      req = action(tx.objectStore("photos"));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
// Never persist the trade link or an unencrypted photo. Rotating the link invalidates local drafts.
async function scope(base: string) {
  const digest = async (p: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(p + base));
  const key = await crypto.subtle.importKey("raw", await digest("work-key:"), "AES-GCM", false, ["encrypt", "decrypt"]);
  const owner = Array.from(new Uint8Array(await digest("work-owner:"))).join("-");
  return { owner, key };
}
function params(d: Pick<Draft, "id" | "job" | "phase" | "iv">) {
  return { name: "AES-GCM", iv: d.iv, additionalData: new TextEncoder().encode([d.id, d.job, d.phase].join(":")) };
}
export async function drafts(base: string): Promise<Draft[]> {
  const { owner } = await scope(base);
  return store((s) => s.index("owner").getAll(owner));
}
const changed = () => window.dispatchEvent(new Event("work-queue"));
export async function discard(id: string) {
  await store((s) => s.delete(id));
  changed();
}
const busy = new Set<string>();
export async function deliver(base: string, d: Draft, progress?: (n: number) => void) {
  if (!navigator.onLine || busy.has(d.id)) return false;
  busy.add(d.id);
  try {
    const { key, owner } = await scope(base);
    if (owner !== d.owner) return false;
    const bytes = await crypto.subtle.decrypt(params(d), key, d.data);
    await sendFile(base + "/jobs/" + encodeURIComponent(d.job) + "/photos?kind=image&phase=" + d.phase + "&uploadId=" + d.id, new Blob([bytes], { type: "image/jpeg" }), progress);
    await discard(d.id);
    return true;
  } catch (e) {
    if (e instanceof ApiFailure && e.status >= 400 && e.status < 500) {
      await store((s) => s.put({ ...d, error: e.message }));
      changed();
      throw e;
    }
    return false;
  } finally {
    busy.delete(d.id);
  }
}
export async function queuePhoto(url: string, phase: WorkPhase, body: Blob, progress: (n: number) => void) {
  const [base, path] = url.split("/jobs/"),
    job = path.split("/")[0];
  let draft: Draft;
  try {
    const { owner, key } = await scope(base);
    const meta = { owner, id: crypto.randomUUID(), job, phase, iv: crypto.getRandomValues(new Uint8Array(12)) };
    draft = { ...meta, data: await crypto.subtle.encrypt(params(meta), key, await body.arrayBuffer()) };
    await store((s) => s.add(draft));
    changed();
  } catch {
    if (!navigator.onLine) throw new Error("No offline storage available. Keep your original photo and try again online.");
    await sendFile(url + "?kind=image&phase=" + phase, body, progress);
    return true;
  }
  return deliver(base, draft, progress);
}
