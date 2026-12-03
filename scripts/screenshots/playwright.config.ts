import path from "node:path";
import { defineConfig } from "@playwright/test";
import base, { told } from "../../playwright.config";

/**
 * The screenshots in the README and under docs/screenshots/ are taken by a script, from made-up
 * data, so they can be taken again whenever a screen changes:
 *
 *   npm run screenshots
 *
 * It starts the same throwaway copy the browser tests use (same build, same stand-ins for the
 * outside services, an empty database of its own), fills it with a story of invented customers,
 * tradesmen and jobs, and photographs each screen. Nothing here can reach the real site or its
 * data. The one difference from the tests is the map: these load the real basemap, so they need
 * the internet.
 *
 * It shares a build folder and two ports with the browser tests, so run one, then the other.
 */
const root = path.join(__dirname, "..", "..");
const [stub, app] = base.webServer as { command: string; port: number; env: Record<string, string> }[];

export default defineConfig({
  ...base,
  testDir: __dirname,
  testMatch: /.*\.shots\.ts$/,
  timeout: 15 * 60_000,
  outputDir: path.join(root, ".playwright", "studio-results"),
  use: {
    ...base.use,
    trace: "off",
    screenshot: "off",
    // A button that has moved fails its own picture after a few seconds, and the rest carry on.
    actionTimeout: 10_000,
    // A date box is drawn by the browser in the browser's own language, month first unless it is
    // told otherwise, whatever the page says. On Linux, Chrome takes its language from here.
    launchOptions: { ...base.use?.launchOptions, env: { ...(process.env as Record<string, string>), LANGUAGE: "en_GB" } },
  },
  webServer: [
    { ...stub, cwd: root, reuseExistingServer: false },
    {
      ...app,
      cwd: root,
      reuseExistingServer: false,
      timeout: 300_000,
      env: told({
        ...app.env,
        DATA_DIR: path.join(root, ".playwright", "studio-data"),
        // The business's name is its own. Its number, address and bank account here are invented,
        // like every person and job in the pictures.
        COMPANY_LEGAL_NAME: "Sleak Property Services LTD",
        COMPANY_NUMBER: "00000000",
        COMPANY_REGISTERED_OFFICE: "1 Example Street, Blackpool, FY1 4BJ",
        PAY_BANK_NAME: "Sleak Property Services LTD",
        PAY_BANK_ACCOUNT: "12345678",
        PAY_BANK_SORT_CODE: "00-11-22",
        // Only ever written into the text that would be sent about a job. Nothing is sent, and nothing here pays by card.
        PUBLIC_URL: "https://sleakfix.example",
      }),
    },
  ],
});
