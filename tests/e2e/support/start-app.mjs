// Builds the app and serves it for the end-to-end tests, starting from an empty data folder
// so every run sees exactly the seeded demo data. What the copy may be given, and where it may
// keep and build things, is decided in test-copy.mjs beside this file, which has tests of its own.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildConfig, buildFolder, dataFolder, restrict, SETTINGS_FILES } from "./test-copy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (file) => {
  try {
    return readFileSync(path.join(root, file), "utf8");
  } catch {
    return "";
  }
};

// Nothing is emptied, built or started until all three of these have passed.
let dataDir = "";
let buildDir = "";
try {
  dataDir = dataFolder(root, process.env.DATA_DIR);
  buildDir = buildFolder(root, process.env.NEXT_DIST_DIR);
  buildConfig(root);
} catch (error) {
  console.error(`Refusing to start: ${error.message}`);
  process.exit(1);
}
rmSync(dataDir, { recursive: true, force: true });

// The copy is left knowing only what its test told it. Whoever starts this says which settings
// those are (E2E_SETTINGS, their names); any other setting of the app's that `.env.local` or the
// shell would have given it is blanked, and the folders it keeps and builds things in are the two
// checked above whatever anything else says. See `restrict` and `leaveOut` for the rules.
function ownSettingsOnly() {
  const left = restrict(process.env, { files: SETTINGS_FILES.map(read), example: read(".env.example"), dataDir, buildDir });
  if (left.fromFiles.length > 0) console.log(`Left out of this test copy (they belong to the real one): ${left.fromFiles.join(", ")}`);
  if (left.fromShell.length > 0) console.log(`Set in the shell that started this, and left out as well: ${left.fromShell.join(", ")}`);
}

/**
 * Starts Next, and is the only thing here that does. The settings are gone over first, every
 * time: Next reads the settings files afresh each time it starts, and one of them may have
 * changed since they were last looked at (the build takes a minute or two). Going over them
 * again says nothing unless something new has turned up.
 */
function next(how, ...args) {
  ownSettingsOnly();
  return how(path.join(root, "node_modules", ".bin", "next"), args, { cwd: root, stdio: "inherit", env: process.env });
}

ownSettingsOnly();
if (spawnSync(process.execPath, [path.join(root, "scripts", "prepare.mjs")], { cwd: root, stdio: "inherit", env: process.env }).status !== 0) process.exit(1);
// E2E_SKIP_BUILD=1 reuses the last test build, for quick re-runs while writing tests.
if (process.env.E2E_SKIP_BUILD !== "1" && next(spawnSync, "build").status !== 0) process.exit(1);

const server = next(spawn, "start", "-p", process.env.PORT || "3310", "-H", "127.0.0.1");
const stop = () => server.kill("SIGTERM");
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
server.on("exit", (code) => process.exit(code ?? 0));
