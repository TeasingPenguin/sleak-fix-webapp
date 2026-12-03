// Runs before `dev`, `build` and after `install`. Two small jobs:
//
// 1. Copies MapLibre's web worker into `public/`. MapLibre 6 loads its worker
//    from a URL at runtime, and the bundler can't hand it one, so the file has
//    to be served as a static asset. Copying it here keeps it in step with the
//    installed version.
// 2. Creates `.env.local` with a random admin passcode the first time, so the
//    app is never left running with no passcode or a well-known one.

import { randomInt } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const worker = path.join(root, "node_modules", "maplibre-gl", "dist", "maplibre-gl-worker.mjs");
if (existsSync(worker)) {
  const out = path.join(root, "public", "vendor");
  const copy = path.join(out, "maplibre-gl-worker.mjs");
  mkdirSync(out, { recursive: true });
  // A copy of the app that is running serves this file. So it is left alone when it is already
  // right, and otherwise swapped in one move, and nobody is ever sent half of it.
  if (!existsSync(copy) || !readFileSync(copy).equals(readFileSync(worker))) {
    const fresh = `${copy}.${process.pid}.new`;
    copyFileSync(worker, fresh);
    renameSync(fresh, copy);
  }
} else {
  console.warn("[prepare] maplibre-gl is not installed yet; skipping the worker copy.");
}

const env = path.join(root, ".env.local");
if (!existsSync(env)) {
  // Twelve digits: still typed on a phone's number pad, but far too many to guess through
  // the sign-in limits, which matters as soon as the app is on a public address.
  const passcode = String(randomInt(1_000_000_000_000)).padStart(12, "0");
  writeFileSync(
    env,
    [
      "# Local settings. This file is ignored by git: never commit it.",
      "",
      "# The passcode for the admin view at /admin. Change it to anything you like and restart.",
      `ADMIN_PASSCODE=${passcode}`,
      "",
      "# Shown to customers and tradesmen as the number to ring or WhatsApp.",
      "NEXT_PUBLIC_CONTACT_PHONE=",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  console.log(`\n[prepare] Created .env.local. Your admin passcode is ${passcode}\n`);
}
