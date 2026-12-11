// Starts a throwaway copy of the app, with its own empty database, and turns attack.mjs loose on it.
//
//   npm run test:attack
//
// It reuses the build the browser tests made if there is one (E2E_SKIP_BUILD=1), and builds otherwise.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PORT = process.env.ATTACK_PORT ?? "3320";
const PASSCODE = "135791113151";

// Where the throwaway copy "sends" its codes: a sender of our own that only keeps them. That way
// the attack can count exactly how many texts and emails the app could be made to send, and can
// read a code the way its owner would, off their phone, without the admin ever being shown it.
const OUTBOX_PORT = String(Number(PORT) + 1);
const OUTBOX_SECRET = "attack-only-codes-secret";
const sent = [];
createServer((req, res) => {
  const answer = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "GET" && req.url === "/outbox") return answer(200, { sent });
  if (req.method !== "POST" || req.url !== "/codes") return answer(404, {});
  if (req.headers["x-sleakfix-secret"] !== OUTBOX_SECRET) return answer(401, {});
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const { channel, to, code } = JSON.parse(body);
    sent.push({ channel, to, code });
    answer(200, { ok: true });
  });
}).listen(Number(OUTBOX_PORT), "127.0.0.1");

// A stand-in for the payment service: the same one the browser tests use. It sets up checkouts, has a
// link that "pays" one, and keeps what it was asked, so the attack can see exactly what the app told it.
const STRIPE_PORT = String(Number(PORT) + 2);
const STRIPE_STUB = `http://127.0.0.1:${STRIPE_PORT}`;
const stripe = spawn(process.execPath, [path.join(root, "tests", "e2e", "support", "postcode-stub.mjs")], { cwd: root, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, PORT: STRIPE_PORT } });

// Everything the throwaway copy is told. Its names are listed for start-app.mjs (E2E_SETTINGS), which
// blanks any other setting of the app's that `.env.local` or the shell would have given the copy.
const settings = {
  PORT,
  NEXT_DIST_DIR: ".next-e2e",
  // Directly inside .playwright/, which is the only place start-app.mjs will agree to wipe.
  DATA_DIR: path.join(root, ".playwright", "attack-data"),
  ADMIN_PASSCODE: PASSCODE,
  SESSION_SECRET: "attack-only-secret-not-used-anywhere-real-0123456789",
  // Nothing here should need to look a postcode up; if something tries, it gets the stand-in and never the real service.
  POSTCODES_API_URL: STRIPE_STUB,
  CODES_WEBHOOK_URL: `http://127.0.0.1:${OUTBOX_PORT}/codes`,
  CODES_WEBHOOK_SECRET: OUTBOX_SECRET,
  STRIPE_SECRET_KEY: "rk_test_e2e",
  STRIPE_API_URL: `${STRIPE_STUB}/stripe`,
  STRIPE_CHECKOUT_ORIGIN: STRIPE_STUB,
  STRIPE_VERIFY_ORIGIN: STRIPE_STUB,
  STRIPE_CONNECT_ORIGIN: STRIPE_STUB,
  // What the live site sets too: the one address a payment is ever sent back to, whatever a request claims.
  PUBLIC_URL: `http://127.0.0.1:${PORT}`,
  OUTREACH_AGENT_KEY: "attack-agent-key-0123456789-0123456789",
  // These two are written into the build, and this build is shared with the browser tests (whichever
  // runs first makes it). So they have to be given here exactly as playwright.config.ts gives them:
  // a build made without the phone number has no "ring us" buttons, and the browser test that looks
  // for one fails.
  R2_ENDPOINT: "http://127.0.0.1:3311",
  NEXT_PUBLIC_CONTACT_PHONE: "07700 900999",
  NEXT_TELEMETRY_DISABLED: "1",
};
const server = spawn(process.execPath, [path.join(root, "tests", "e2e", "support", "start-app.mjs")], {
  cwd: root,
  stdio: ["ignore", "inherit", "inherit"],
  env: { ...process.env, ...settings, E2E_SETTINGS: Object.keys(settings).join(",") },
});

const stop = (code) => {
  server.kill("SIGTERM");
  stripe.kill("SIGTERM");
  process.exit(code);
};
process.on("SIGINT", () => stop(130));
process.on("SIGTERM", () => stop(143));
server.on("exit", (code) => {
  console.error(`The throwaway copy stopped by itself (${code}).`);
  process.exit(1);
});

function listening() {
  return new Promise((resolve) => {
    const socket = net.connect(Number(PORT), "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

const deadline = Date.now() + 300_000;
while (!(await listening())) {
  if (Date.now() > deadline) {
    console.error("The throwaway copy never came up.");
    stop(1);
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}

const attack = spawn(process.execPath, [path.join(root, "tests", "attack", "attack.mjs")], {
  stdio: "inherit",
  env: { ...process.env, BASE: `http://127.0.0.1:${PORT}`, PASSCODE, APP: root, OUTBOX: `http://127.0.0.1:${OUTBOX_PORT}`, STRIPE_STUB },
});
attack.on("exit", (code) => {
  server.removeAllListeners("exit");
  stop(code ?? 1);
});
