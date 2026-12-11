// What a test copy may be given. Kept apart from start-app.mjs, which builds and starts things,
// so that these checks can be tested without starting anything (tests/unit/test-copy.test.ts).
// On a machine that also runs a live copy from this folder, they are what stands between a test
// run and that copy's data, its build and the accounts it is connected to.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** Every file Next might read settings from, whichever mode it thinks it is in. */
export const SETTINGS_FILES = [".env", ".env.local", ".env.production", ".env.production.local", ".env.development", ".env.development.local", ".env.test", ".env.test.local"];

/**
 * The settings the app reads that `.env.example` leaves out, because a deployment has no reason
 * to set them: where each outside service is, which the tests point at stand-ins, how often
 * things are looked at, and where a build goes. docs/configuration.md explains each, and a test
 * keeps this list, that page, `.env.example` and the code in step.
 */
export const UNLISTED_SETTINGS = [
  "TWILIO_API_URL",
  "RESEND_API_URL",
  "GHL_API_URL",
  "GHL_CHECK_AFTER_MS",
  "STRIPE_API_URL",
  "STRIPE_CHECKOUT_ORIGIN",
  "STRIPE_VERIFY_ORIGIN",
  "STRIPE_CONNECT_ORIGIN",
  "GOOGLE_PLACES_API_URL",
  "COMPANIES_HOUSE_API_URL",
  "FACEBOOK_API_URL",
  "FACEBOOK_API_VERSION",
  "POSTCODES_API_URL",
  "VISIT_TEXTS_EVERY_MS",
  "KEEP_FILES_EVERY_MS",
  "NEXT_DIST_DIR",
];

/** A link can lead anywhere, and what it led to would be emptied or built over. Something that isn't there yet can't be one. */
function isLink(file) {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Where a test copy keeps its data. The folder is emptied before every run, so it has to be one
 * of the tests' own: a folder directly inside `.playwright/`. Where it really is gets checked,
 * not what its name contains: `.playwright/../data` has the right word in it and is the real data.
 *
 * @param {string} root The repository's folder.
 * @param {string | undefined} asked What DATA_DIR says.
 * @returns {string} The folder, in full.
 */
export function dataFolder(root, asked) {
  const home = path.join(root, ".playwright");
  const folder = asked ? path.resolve(root, asked) : "";
  if (path.dirname(folder) !== home || isLink(home) || isLink(folder)) {
    throw new Error("DATA_DIR must be a folder directly inside .playwright/, so that real data can't be wiped.");
  }
  return folder;
}

/**
 * Where a test copy is built. Left to itself Next builds into `.next`, and on a machine that also
 * runs a live copy that is the folder the live copy is served from: building over it serves broken
 * pages until the copy is restarted. So a test build goes in a folder of the tests' own.
 *
 * @param {string} root The repository's folder.
 * @param {string | undefined} asked What NEXT_DIST_DIR says.
 * @returns {string} The folder's name.
 */
export function buildFolder(root, asked) {
  const name = asked || ".next-e2e";
  if (!/^\.next-[A-Za-z0-9_-]+$/.test(name) || isLink(path.join(root, name))) {
    throw new Error("NEXT_DIST_DIR must name a build folder of the tests' own, such as .next-e2e: never .next, which a live copy is served from.");
  }
  return name;
}

/**
 * Makes sure a build really will go where NEXT_DIST_DIR says. That is the work of one line in
 * next.config.ts, so that file has to be the configuration Next uses, and has to have the line
 * still. Next looks for next.config.js and next.config.mjs before it looks for next.config.ts:
 * one of those left beside it would win, know nothing of NEXT_DIST_DIR, and build over `.next`.
 * Any other next.config file is refused with them, since which it prefers is Next's to change.
 * A static export (`output: "export"`) is refused as well: Next builds one of those in `.next`
 * and only puts the finished pages where distDir says.
 *
 * These are trip wires for a slip, not a reading of the file: they look for a line.
 *
 * @param {string} root The repository's folder.
 */
export function buildConfig(root) {
  const others = readdirSync(root).filter((name) => /^next\.config\.\w+$/.test(name) && name !== "next.config.ts");
  if (others.length > 0) {
    throw new Error(`${others.join(" and ")} could be used in place of next.config.ts, which is what sends a test build to a folder of its own and never to .next. Take ${others.length > 1 ? "them" : "it"} away first.`);
  }
  let config = "";
  try {
    config = readFileSync(path.join(root, "next.config.ts"), "utf8");
  } catch {
    // Not there: said below.
  }
  if (!/^\s*distDir:\s*process\.env\.NEXT_DIST_DIR\b/m.test(config)) {
    throw new Error("next.config.ts has to take distDir from NEXT_DIST_DIR. Without that a test build would go into .next, which a live copy is served from.");
  }
  if (/^\s*output:\s*["'`]export["'`]/m.test(config)) {
    throw new Error('next.config.ts asks for a static export (output: "export"), and Next builds one of those in .next whatever distDir says. A test build can\'t be made that way.');
  }
}

/**
 * The names a settings file sets, read the way Next reads one: `NAME=value`, `export NAME=value`
 * and `NAME: value`, with any kind of line ending. The pattern is the start of Next's own, and
 * like Next's it goes over the whole text, not a line at a time: the end of a line counts as
 * white space to it, so a name on one line with its `=` on the next is still a name.
 *
 * Next then reads a value, and this doesn't, so a value that runs over several lines can add
 * names here that Next wouldn't load. Blanking those costs nothing; missing one could cost a
 * great deal. A test asks Next's reader about a few thousand files and expects every name it
 * loads to be found here.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function namesIn(text) {
  const names = new Set();
  for (const found of text.matchAll(/^\s*(?:export\s+)?([\w.-]+)(?=\s*=|:\s)/gm)) names.add(found[1]);
  return [...names];
}

/**
 * The settings `.env.example` lists, where an optional one is written as a comment (`# NAME=`).
 *
 * @param {string} example
 * @returns {string[]}
 */
export function settingsIn(example) {
  const names = new Set();
  for (const line of example.split(/\r\n?|\n/)) {
    const name = /^#?\s*([A-Z][A-Z0-9_]*)=/.exec(line)?.[1];
    if (name) names.add(name);
  }
  return [...names];
}

/**
 * Blanks, in `env`, every setting a test copy must not be given, and says which they were.
 *
 * Next reads `.env.local` out of the folder it is started from, and on a machine that also runs a
 * live copy that file is the live site's: the folder real ID pictures are kept in, the key to a
 * real texting account. A test copy that picked those up could delete somebody's passport photo
 * or text a real customer. There are two ways it could, and a rule for each.
 *
 * From the files: whatever one of them sets, and nothing has set already, is blanked. Next leaves
 * alone what is already set, even to nothing, so it can't load it afterwards.
 *
 * From the shell that started the tests: somebody who has loaded `.env.local` into their shell
 * has every one of those settings set already, where the first rule can't tell them from the
 * test's own. So each of the app's settings that is set, and that the test didn't give, is
 * blanked as well: the ones `.env.example` lists and the few it leaves out (UNLISTED_SETTINGS),
 * which between them are every setting the code reads. Other names are left alone: a file can
 * set things that aren't the app's (a time zone, say), and the shell's own are not this
 * script's to take away.
 *
 * @param {Record<string, string | undefined>} env Changed in place.
 * @param {{ files: string[], example: string, given: string[] }} known The text of each settings file, the text of `.env.example`, and the names the test gave.
 * @returns {{ fromFiles: string[], fromShell: string[] }}
 */
export function leaveOut(env, { files, example, given }) {
  const fromFiles = [];
  for (const name of new Set(files.flatMap(namesIn))) {
    if (env[name] !== undefined) continue;
    env[name] = "";
    fromFiles.push(name);
  }
  const fromShell = [];
  for (const name of new Set([...settingsIn(example), ...UNLISTED_SETTINGS])) {
    if (!env[name] || given.includes(name)) continue;
    env[name] = "";
    fromShell.push(name);
  }
  return { fromFiles, fromShell };
}

/**
 * Makes `env` a test copy's own, and says what was left out of it. Everything start-app.mjs does
 * to the settings is here, so that it can be tested: what `leaveOut` blanks, and then six things
 * that are decided here whatever a file, the shell or the test itself says.
 *
 * Doing it again changes nothing unless a settings file has changed, and start-app.mjs does do it
 * again, just before each time it starts Next: Next reads those files afresh every time, and the
 * build in between takes a minute or two.
 *
 * @param {Record<string, string | undefined>} env Changed in place.
 * @param {{ files: string[], example: string, dataDir: string, buildDir: string }} known The text of each settings file and of `.env.example`, and the two folders as `dataFolder` and `buildFolder` gave them.
 * @returns {{ fromFiles: string[], fromShell: string[] }}
 */
export function restrict(env, { files, example, dataDir, buildDir }) {
  const decidedHere = {
    // The two folders that were checked.
    DATA_DIR: dataDir,
    NEXT_DIST_DIR: buildDir,
    // Pictures of ID go inside the throwaway data folder, never where real ones are kept.
    ID_CHECKS_DIR: path.join(dataDir, "id-checks"),
    // With NODE_ENV=test in the shell, Next would read `.env.test` as well and build something
    // the tests weren't written for.
    NODE_ENV: "production",
    // Two of Next's own, either of which can put another configuration in place of
    // next.config.ts, and then the build goes wherever that one says: into `.next`, usually.
    // The first is for a server Next has packed up to run by itself. The second names a module
    // that a hosting service uses to change the configuration as it is loaded.
    __NEXT_PRIVATE_STANDALONE_CONFIG: "",
    NEXT_ADAPTER_PATH: "",
  };
  const given = [...Object.keys(decidedHere), ...(env.E2E_SETTINGS ?? "").split(",").filter(Boolean)];
  const left = leaveOut(env, { files, example, given });
  Object.assign(env, decidedHere);
  return left;
}
