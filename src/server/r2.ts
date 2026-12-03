import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { pipeline } from "node:stream/promises";

/**
 * Cloudflare R2, where videos and backups are kept. It speaks Amazon's S3
 * language, and this is the little of it the app needs: put, look, delete, and
 * a link that works for a while.
 *
 * Nothing but Node's own modules is imported, so `scripts/get-backup.mjs` can use it too.
 */

export type R2 = { endpoint: URL; keyId: string; secret: string; main: string; backup: string };

/** All five settings, or it is off and files stay on this server. */
export function r2Config(env: Record<string, string | undefined> = process.env): R2 | null {
  const [endpoint, keyId, secret, main, backup] = ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_BACKUP_BUCKET"].map((name) => env[name]?.trim() ?? "");
  if (!endpoint || !keyId || !secret || !main || !backup || main === backup) return null;
  if (!/^https:\/\/[a-z0-9.-]+\.r2\.cloudflarestorage\.com$|^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint)) return null;
  return { endpoint: new URL(endpoint), keyId, secret, main, backup };
}

const UNSIGNED = "UNSIGNED-PAYLOAD";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const hmac = (key: string | Buffer, value: string) => createHmac("sha256", key).update(value).digest();
const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const pathOf = (bucket: string, key: string) => `/${bucket}/${key.split("/").map(encode).join("/")}`;
const stamp = (now: number) => new Date(now).toISOString().replace(/[-:]|\.\d{3}/g, "");

function sign(r2: R2, method: string, path: string, query: string, headers: Record<string, string>, at: string) {
  const names = Object.keys(headers).sort();
  const signed = names.join(";");
  const scope = `${at.slice(0, 8)}/auto/s3/aws4_request`;
  const asked = [method, path, query, names.map((n) => `${n}:${headers[n]}\n`).join(""), signed, UNSIGNED].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${r2.secret}`, at.slice(0, 8)), "auto"), "s3"), "aws4_request");
  return { scope, signed, signature: hmac(key, ["AWS4-HMAC-SHA256", at, scope, sha(asked)].join("\n")).toString("hex") };
}

/** A link to one file that works until it runs out. Whoever holds it can open the file, so check who is asking first. */
export function signedUrl(r2: R2, key: string, options: { mime: string; seconds: number; method?: "GET" | "HEAD"; now?: number }): string {
  const at = stamp(options.now ?? Date.now());
  const path = pathOf(r2.main, key);
  const values: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${r2.keyId}/${at.slice(0, 8)}/auto/s3/aws4_request`,
    "X-Amz-Date": at,
    "X-Amz-Expires": String(options.seconds),
    "X-Amz-SignedHeaders": "host",
    "response-cache-control": "private, max-age=3600",
    "response-content-disposition": "inline",
    "response-content-type": options.mime,
  };
  const query = Object.keys(values).sort().map((n) => `${encode(n)}=${encode(values[n])}`).join("&");
  const { signature } = sign(r2, options.method ?? "GET", path, query, { host: r2.endpoint.host }, at);
  return `${r2.endpoint.origin}${path}?${query}&X-Amz-Signature=${signature}`;
}

/** Sends one request. The answer's body is the caller's to read. */
export async function ask(r2: R2, method: "GET" | "HEAD" | "PUT" | "DELETE", bucket: string, key: string, file?: { path: string; bytes: number; md5: string; mime: string }): Promise<IncomingMessage> {
  const at = stamp(Date.now());
  const path = pathOf(bucket, key);
  const headers: Record<string, string> = { host: r2.endpoint.host, "x-amz-content-sha256": UNSIGNED, "x-amz-date": at };
  if (file) Object.assign(headers, { "content-md5": Buffer.from(file.md5, "hex").toString("base64"), "content-type": file.mime });
  const { scope, signed, signature } = sign(r2, method, path, "", headers, at);
  const send = r2.endpoint.protocol === "https:" ? httpsRequest : httpRequest;
  const request = send(new URL(path, r2.endpoint), {
    method,
    headers: { ...headers, ...(file ? { "content-length": file.bytes } : {}), authorization: `AWS4-HMAC-SHA256 Credential=${r2.keyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}` },
  });
  // No movement at all for a minute, in either direction.
  request.setTimeout(60_000, () => request.destroy(new Error("R2 stopped answering")));
  const answer = new Promise<IncomingMessage>((resolve, reject) => {
    // Left on for good: a connection that drops after the answer has begun must not bring the app down.
    request.on("error", reject);
    request.once("response", (response) => {
      response.on("error", () => undefined);
      resolve(response);
    });
  });
  if (file) {
    // The answer is what is waited for, not the sending: R2 can refuse before it has read the whole
    // file, the sending then fails, and the answer is the one that says why.
    const sent = pipeline(createReadStream(file.path), request);
    sent.catch(() => undefined);
  } else {
    request.end();
  }
  return answer;
}

/** Whether exactly this file is there. A file sent in one go has its MD5 as its ETag. */
export async function has(r2: R2, bucket: string, key: string, file: { bytes: number; md5: string }): Promise<boolean> {
  const answer = await ask(r2, "HEAD", bucket, key);
  answer.resume();
  if (answer.statusCode === 404) return false;
  if (answer.statusCode !== 200) throw new Error(`R2 answered ${answer.statusCode} when looking for a file`);
  return Number(answer.headers["content-length"]) === file.bytes && answer.headers.etag === `"${file.md5}"`;
}

/** Copies a file there and checks it arrived whole. Looks first, because a backup that is there is locked and can't be sent again. */
export async function put(r2: R2, bucket: string, key: string, file: { path: string; bytes: number; md5: string; mime: string }): Promise<void> {
  if (await has(r2, bucket, key, file)) return;
  const answer = await ask(r2, "PUT", bucket, key, file);
  answer.resume();
  if (answer.statusCode !== 200) throw new Error(`R2 answered ${answer.statusCode} when sent a file`);
  if (!(await has(r2, bucket, key, file))) throw new Error("R2's copy of a file doesn't match it");
}

/** Deletes a file. False when it is still locked. One that isn't there counts as deleted. */
export async function remove(r2: R2, bucket: string, key: string): Promise<boolean> {
  const answer = await ask(r2, "DELETE", bucket, key);
  answer.resume();
  if (answer.statusCode === 409) return false;
  if (answer.statusCode !== 204 && answer.statusCode !== 200 && answer.statusCode !== 404) throw new Error(`R2 answered ${answer.statusCode} when deleting a file`);
  return true;
}
