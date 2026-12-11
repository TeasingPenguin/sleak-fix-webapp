import path from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests. They build the app into its own folder and run it against
 * a throwaway database seeded with the demo data, so they never touch the
 * real `data/` folder or a server you already have running.
 *
 *   npm run test:e2e
 *
 * Uses the Chrome already installed on this machine (no browser download).
 */
const PORT = 3310;
const STUB_PORT = 3311;
const STUB = `http://127.0.0.1:${STUB_PORT}`;
export const E2E_PASSCODE = "2468101214";

/**
 * What a test copy is told, with the names of those settings listed for it (E2E_SETTINGS). That
 * list is how start-app.mjs knows which settings are the test's: any other setting of the app's
 * that `.env.local` or the shell would have given the copy is blanked before it starts.
 */
export const told = (settings: Record<string, string>): Record<string, string> => ({
  ...settings,
  E2E_SETTINGS: Object.keys(settings)
    .filter((name) => name !== "E2E_SETTINGS")
    .join(","),
});

export default defineConfig({
  testDir: "tests/e2e",
  // One server and one database are shared by every test, so they run one at a time.
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  outputDir: ".playwright/results",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    // Camera moves and spring animations are skipped, which makes the tests fast and steady.
    reducedMotion: "reduce",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      // MapLibre needs WebGL; headless Chrome gets it from the software renderer.
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
    },
  },
  webServer: [
    {
      command: "node tests/e2e/support/postcode-stub.mjs",
      port: STUB_PORT,
      reuseExistingServer: false,
      env: { PORT: String(STUB_PORT) },
    },
    {
      command: "node tests/e2e/support/start-app.mjs",
      port: PORT,
      reuseExistingServer: false,
      timeout: 240_000,
      stdout: "pipe",
      env: told({
        PORT: String(PORT),
        NEXT_DIST_DIR: ".next-e2e",
        DATA_DIR: path.join(__dirname, ".playwright", "data"),
        ADMIN_PASSCODE: E2E_PASSCODE,
        SESSION_SECRET: "e2e-only-secret-not-used-anywhere-real-0123456789",
        POSTCODES_API_URL: STUB,
        // Texts go to a stand-in for the texting service, which keeps them for the tests to read.
        // Nothing sends email here but the GoHighLevel stand-in below, so nearly every emailed code
        // takes the other path: the admin passes it on.
        TWILIO_ACCOUNT_SID: "ACe2e00000000000000000000000000000",
        TWILIO_AUTH_TOKEN: "e2e-texting-token",
        TWILIO_API_URL: STUB,
        VISIT_TEXTS_EVERY_MS: "1000",
        // A stand-in for GoHighLevel, which has two contacts and sends to nobody else.
        GHL_API_TOKEN: "e2e-ghl-token",
        GHL_LOCATION_ID: "e2eLocation0000000001",
        GHL_EMAIL_FROM: "Sleak Fix <codes@sleakfix.example>",
        GHL_API_URL: `${STUB}/ghl`,
        // Texting local trades: T3 is a stand-in that only keeps what it was told, and the test plays Claude.
        T3_TRADES_WEBHOOK_URL: `${STUB}/t3-hook`,
        OUTREACH_AGENT_KEY: "e2e-agent-key-0123456789-0123456789",
        TRADES_FROM_NUMBER: "+447700900111",
        PUBLIC_URL: `http://127.0.0.1:${PORT}`,
        // Google and Companies House can be searched (against stand-ins). Facebook can't, so it takes the typed-in path.
        GOOGLE_PLACES_API_KEY: "e2e-google-key",
        GOOGLE_PLACES_API_URL: STUB,
        COMPANIES_HOUSE_API_KEY: "e2e-companies-key",
        COMPANIES_HOUSE_API_URL: STUB,
        // Card payments go to a stand-in for Stripe, which shows a page with a Pay link and takes no money.
        STRIPE_SECRET_KEY: "rk_test_e2e",
        STRIPE_API_URL: `${STUB}/stripe`,
        STRIPE_CHECKOUT_ORIGIN: STUB,
        STRIPE_VERIFY_ORIGIN: STUB,
        STRIPE_CONNECT_ORIGIN: STUB,
        // Videos are kept in a stand-in for R2. R2_ENDPOINT is written into the build (the pages' security policy): keep it the same in tests/attack/run.mjs.
        R2_ENDPOINT: STUB,
        R2_ACCESS_KEY_ID: "e2e-r2-id",
        R2_SECRET_ACCESS_KEY: "e2e-r2-secret",
        R2_BUCKET: "e2e-videos",
        R2_BACKUP_BUCKET: "e2e-backup",
        KEEP_FILES_EVERY_MS: "1000",
        // Who the business is, for the terms pages.
        COMPANY_LEGAL_NAME: "Sleak Property Services LTD",
        COMPANY_NUMBER: "00000000",
        COMPANY_REGISTERED_OFFICE: "1 Test Street, Testtown, TE5 7ST",
        PAY_BANK_NAME: "Test Company LTD",
        PAY_BANK_ACCOUNT: "12345678",
        PAY_BANK_SORT_CODE: "00-11-22",
        PAY_BANK_REFERENCE: "Your Name or Address",
        CONTACT_EMAIL: "hello@sleakfix.example",
        // Written into the build, which the break-in test shares: keep it the same in tests/attack/run.mjs.
        NEXT_PUBLIC_CONTACT_PHONE: "07700 900999",
        NEXT_TELEMETRY_DISABLED: "1",
      }),
    },
  ],
});
