import { sniff, SNIFF_BYTES } from "@/lib/filetype";
import { LIMITS } from "@/lib/schemas";
import type { ApiError, MediaDTO } from "@/lib/types";
import { ApiFailure } from "./api";

/** Longest edge, in pixels, of the photo we keep and of its thumbnail. */
const FULL_EDGE = 2000;
const THUMB_EDGE = 480;

export type Prepared = {
  kind: "image" | "video";
  /** What gets uploaded as the file itself. */
  body: Blob;
  thumb: Blob | null;
  width: number | null;
  height: number | null;
  duration: number | null;
};

function fail(message: string): ApiFailure {
  return new ApiFailure(0, { error: "unsupported", message });
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))), "image/jpeg", quality));
}

function draw(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, edge: number): HTMLCanvasElement {
  const scale = Math.min(1, edge / Math.max(sourceWidth, sourceHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sourceWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2d context");
  // JPEG has no transparency: put white behind PNGs rather than letting them go black.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Shrinks a photo in the browser before it's sent. A phone photo is often
 * 5 to 12 MB; this gets it under 1 MB, which is the difference between an
 * upload that works on a van's 4G and one that doesn't. It also turns the
 * photo upright and strips the location data phones embed.
 */
async function prepareImage(file: File): Promise<Prepared> {
  const source = await decodeImage(file);
  try {
    const full = draw(source.image, source.width, source.height, FULL_EDGE);
    const thumb = draw(source.image, source.width, source.height, THUMB_EDGE);
    return { kind: "image", body: await toBlob(full, 0.86), thumb: await toBlob(thumb, 0.78), width: full.width, height: full.height, duration: null };
  } finally {
    source.release();
  }
}

/** How big a profile photo is kept: plenty for a circle the size of a thumbnail. */
const FACE_EDGE = 480;

/**
 * Turns any photo into a small square one for a profile: the middle of the
 * picture, upright, redrawn, which also drops whatever the phone wrote into
 * the file about where it was taken.
 */
export async function prepareFace(file: File): Promise<Blob> {
  if (kindOf(file) !== "image") throw fail("Choose a photo: a JPG or PNG.");
  const source = await decodeImage(file);
  try {
    const side = Math.min(source.width, source.height);
    const edge = Math.min(FACE_EDGE, side);
    const canvas = document.createElement("canvas");
    canvas.width = edge;
    canvas.height = edge;
    const context = canvas.getContext("2d");
    if (!context) throw fail("That photo couldn't be read here. Try another.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, edge, edge);
    context.imageSmoothingQuality = "high";
    context.drawImage(source.image, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, edge, edge);
    return await toBlob(canvas, 0.86);
  } finally {
    source.release();
  }
}

/** How big a picture of somebody's ID is kept: enough for the small print on a driving licence to be read. */
const ID_EDGE = 2200;

/**
 * Gets a photo of somebody's ID, or their selfie, ready to send: upright,
 * redrawn (which drops whatever the phone wrote into it about where it was
 * taken), and no bigger than it needs to be to be read.
 */
export async function prepareIdPicture(file: File): Promise<Blob> {
  if (kindOf(file) !== "image") throw fail("Choose a photo: a JPG or PNG. If it's a PDF, take a photo of it instead.");
  const source = await decodeImage(file);
  try {
    return await toBlob(draw(source.image, source.width, source.height, ID_EDGE), 0.9);
  } finally {
    source.release();
  }
}

/**
 * Gets a plain photo ready to send as it is: a tradesman's picture of the
 * work, or of their insurance certificate. Upright, redrawn (which drops
 * where it was taken), and small enough to go up on a van's 4G.
 */
export async function preparePicture(file: File): Promise<Blob> {
  if (kindOf(file) !== "image") throw fail("Choose a photo: a JPG or PNG. If it's a PDF, take a photo or a screenshot of it instead.");
  const source = await decodeImage(file);
  try {
    return await toBlob(draw(source.image, source.width, source.height, FULL_EDGE), 0.86);
  } finally {
    source.release();
  }
}

type Decoded = { image: CanvasImageSource; width: number; height: number; release: () => void };

/**
 * Decodes a photo, upright. Tries the fast path first, then the same without
 * the orientation option (older Safari rejects it), then a plain <img>, which
 * every browser has and which applies the photo's rotation itself.
 */
async function decodeImage(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    for (const options of [{ imageOrientation: "from-image" } as ImageBitmapOptions, undefined]) {
      try {
        const bitmap = await (options ? createImageBitmap(file, options) : createImageBitmap(file));
        return { image: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
      } catch {
        // try the next way
      }
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    return { image, width: image.naturalWidth, height: image.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw fail("That photo's format can't be read here. Try a JPG or PNG, or take a screenshot of it.");
  }
}

/** Reads a video's size and length and grabs a frame to use as its poster. The video itself is sent untouched. */
async function prepareVideo(file: File): Promise<Prepared> {
  if (file.size > LIMITS.videoBytes) {
    throw fail(`That video is too big (the limit is ${Math.round(LIMITS.videoBytes / 1024 / 1024)} MB). Trim it, or send a shorter clip.`);
  }
  // The server only keeps MP4, MOV and WebM. Find out now rather than after uploading all of it.
  const kind = sniff(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()));
  if (kind?.kind !== "video") {
    throw fail("That video's format isn't supported. Use an MP4, MOV or WebM file.");
  }
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 8000);
      video.onloadeddata = () => {
        clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error("decode"));
      };
    });
    // A little way in: the very first frame is often black.
    const target = Math.min(0.6, (video.duration || 1) / 4);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 2500);
      video.onseeked = () => {
        clearTimeout(timer);
        resolve();
      };
      video.currentTime = target;
    });
    const thumb = video.videoWidth > 0 ? await toBlob(draw(video, video.videoWidth, video.videoHeight, THUMB_EDGE), 0.78) : null;
    return {
      kind: "video",
      body: file,
      thumb,
      width: video.videoWidth || null,
      height: video.videoHeight || null,
      duration: Number.isFinite(video.duration) ? video.duration : null,
    };
  } catch {
    // The browser can't play it (some phone formats on some desktops). Send it anyway, without a poster.
    return { kind: "video", body: file, thumb: null, width: null, height: null, duration: null };
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute("src");
    video.load();
  }
}

export function kindOf(file: File): "image" | "video" | null {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) return "image";
  if (/\.(mp4|mov|m4v|webm)$/i.test(file.name)) return "video";
  return null;
}

export function prepare(file: File): Promise<Prepared> {
  const kind = kindOf(file);
  if (kind === "image") return prepareImage(file);
  if (kind === "video") return prepareVideo(file);
  return Promise.reject(fail("Only photos and videos can be added."));
}

/** Sends a blob with progress. `fetch` still can't report upload progress, so this uses XHR. */
export function send<T>(method: string, url: string, body: Blob, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.responseType = "json";
    xhr.setRequestHeader("content-type", body.type || "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      const data = xhr.response as unknown;
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else {
        // Our own errors arrive as JSON with a message. Anything else came from a proxy in
        // front of the app, and the one worth explaining is its own size limit: trying
        // the same file again would only fail the same way.
        const shaped =
          data && typeof data === "object" && "message" in data
            ? (data as ApiError)
            : xhr.status === 413
              ? { error: "too_large", message: "That file is too big to send. Trim it, or send a shorter clip." }
              : { error: "upload_failed", message: "That upload didn't work. Please try again." };
        reject(new ApiFailure(xhr.status, shaped));
      }
    };
    xhr.onerror = () => reject(new ApiFailure(0, { error: "network", message: "The upload was interrupted. Check your connection and try again." }));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/** The name each big file is being sent under, so pressing Retry carries on instead of starting again. */
const sending = new WeakMap<Blob, Map<string, string>>();
/** How long to wait before each new try of a part that failed: about two minutes of no signal in all. */
const WAITS = [1, 2, 4, 8, 15, 30, 30, 30];

function pause(seconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, seconds * 1000);
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Sends a file to an uploads address: a small one whole, a big one (only ever
 * a video) in parts. A part that fails is sent again, from wherever the server
 * says it had got to.
 */
export async function sendFile<T>(url: string, body: Blob, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<T> {
  if (body.size <= LIMITS.partBytes || !new URLSearchParams(url.split("?")[1]).getAll("kind").includes("video")) return send<T>("POST", url, body, onProgress, signal);

  const names = sending.get(body) ?? new Map<string, string>();
  sending.set(body, names);
  // Made by hand: `randomUUID` is missing on older phones.
  const id = names.get(url) ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  names.set(url, id);

  let offset = 0;
  let furthest = 0;
  let tries = 0;
  for (;;) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const from = offset;
    const part = body.slice(from, from + LIMITS.partBytes);
    try {
      const answer = await send<T | { received: number }>("POST", `${url}&upload=${id}&offset=${from}&total=${body.size}`, part, (f) => onProgress?.((from + f * part.size) / body.size), signal);
      if (!(answer && typeof answer === "object" && "received" in answer)) {
        // Sent. Choosing the same file again later is a new upload.
        names.delete(url);
        return answer as T;
      }
      offset = answer.received;
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      const at = error.code === "part_offset" ? error.data.at : undefined;
      const again = typeof at === "number" || error.code === "part_busy" || error.code === "uploads_full" || error.status === 0 || error.status === 408 || (error.status >= 500 && error.status !== 507);
      if (!again || tries >= WAITS.length) throw error;
      if (typeof at === "number") offset = at;
      // Being told where to carry on from isn't worth waiting over the first time.
      if (typeof at !== "number" || tries > 0) await pause(WAITS[tries], signal);
      tries++;
    }
    if (offset > furthest) {
      furthest = offset;
      tries = 0;
    }
  }
}

/**
 * Uploads one prepared file and then its preview image.
 *
 * @param uploadsUrl  e.g. `/api/c/<token>/uploads` or `/api/admin/uploads?draft=<key>`
 */
export async function upload(uploadsUrl: string, name: string, prepared: Prepared, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<MediaDTO> {
  const [path, existing = ""] = uploadsUrl.split("?");
  const query = new URLSearchParams(existing);
  query.set("kind", prepared.kind);
  query.set("name", name.slice(0, 120));
  if (prepared.width) query.set("w", String(prepared.width));
  if (prepared.height) query.set("h", String(prepared.height));
  if (prepared.duration) query.set("duration", prepared.duration.toFixed(1));

  const created = await sendFile<{ media: MediaDTO }>(`${path}?${query}`, prepared.body, (f) => onProgress(f * (prepared.thumb ? 0.95 : 1)), signal);
  if (!prepared.thumb) return created.media;
  try {
    const withThumb = await send<{ media: MediaDTO }>("PUT", `${path}/${created.media.id}/thumb`, prepared.thumb, undefined, signal);
    onProgress(1);
    return withThumb.media;
  } catch (error) {
    if (error instanceof DOMException) throw error;
    // The file itself is safely stored; a missing preview only costs a little speed.
    return created.media;
  }
}
