import type { IdPart, IdStage } from "./types";

/**
 * The words around checking somebody's ID, shared by the tradesman's screen,
 * the admin's and the server, so all three say the same thing.
 */

export const ID_PARTS = ["document", "face"] as const satisfies readonly IdPart[];

export function isIdPart(value: unknown): value is IdPart {
  return typeof value === "string" && (ID_PARTS as readonly string[]).includes(value);
}

export const ID_PART_WORDS: Record<IdPart, { title: string; short: string; ask: string }> = {
  document: { title: "Your passport or driving licence", short: "Photo ID", ask: "A clear photo of the page or card with your picture on it. All four corners in, nothing covered." },
  face: { title: "A selfie", short: "Selfie", ask: "Your face, straight on, in good light. No hat or sunglasses." },
};

/** How long pictures that nobody has decided on are kept before they are deleted. */
export const ID_KEEP_DAYS = 30;

/** The most one picture may weigh. They are shrunk in the browser first, so this is generous. */
export const ID_FILE_BYTES = 10 * 1024 * 1024;

/** The fewest pixels along a picture's shorter side for the writing on an ID to be read, and the most along its longer side that anybody's phone takes. */
export const ID_MIN_EDGE = 320;
export const ID_MAX_EDGE = 12_000;

/**
 * Why a check was sent back, as the tradesman is told. The admin picks one,
 * and can add a line of their own.
 */
export const SEND_BACK_IDS = ["blurry", "cut_off", "face", "expired", "wrong_document", "name", "other"] as const;
export type SendBackId = (typeof SEND_BACK_IDS)[number];

export const SEND_BACK: Record<SendBackId, { label: string; told: string }> = {
  blurry: { label: "Too blurred or dark to read", told: "The photo of your ID was too blurred or too dark to read." },
  cut_off: { label: "Part of the ID is cut off or covered", told: "Part of your ID was cut off or covered. All four corners need to be in the photo." },
  face: { label: "The selfie doesn't match the ID", told: "We couldn't match your selfie to the photo on your ID. Take it facing the camera, in good light, with nothing covering your face." },
  expired: { label: "The ID has run out", told: "The ID you sent has run out. Send one that is still in date." },
  wrong_document: { label: "Not a passport or driving licence", told: "That wasn't a passport or a photocard driving licence. We can only accept one of those." },
  name: { label: "The name isn't the one on file", told: "The name on the ID isn't the name we have for you. Get in touch so we can put it right." },
  other: { label: "Something else", told: "We couldn't accept what you sent." },
};

/** The stages somebody passes through in the admin's list, in order, with what each means. */
export const ID_STAGE_IDS = ["part", "ready", "sent_back", "verified"] as const satisfies readonly IdStage[];

export const ID_STAGES: Record<IdStage, { label: string; hint: string; empty: string; color: string; tint: string }> = {
  part: { label: "Part sent", hint: "One of the two pictures is in", empty: "Nobody is half-way through.", color: "#a1a1aa", tint: "#f4f4f5" },
  ready: { label: "Ready to check", hint: "Both pictures are in. Yours to look at", empty: "Nothing waiting for you.", color: "#d97706", tint: "#fef3c7" },
  sent_back: { label: "Sent back", hint: "Asked to send them again", empty: "Nobody has been sent back.", color: "#dc2626", tint: "#fee2e2" },
  verified: { label: "Verified", hint: "Ticked in the last two weeks", empty: "Nobody verified lately.", color: "#1d7bf2", tint: "#dbeafe" },
};
