import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildConfig, buildFolder, dataFolder, leaveOut, namesIn, restrict, SETTINGS_FILES, settingsIn, UNLISTED_SETTINGS } from "../e2e/support/test-copy.mjs";

/**
 * The checks a test copy is started behind (tests/e2e/support/start-app.mjs). They are tried here
 * and never by starting a copy with a dangerous setting: on a machine that runs a live copy from
 * the same folder, a check that failed would have emptied the real data to prove it.
 */

/** The real repository, which is only ever read from here. */
const repo = path.join(__dirname, "..", "..");
const inRepo = (file: string): string => readFileSync(path.join(repo, file), "utf8");

/** A stand-in for the repository: a new folder with nothing of anybody's in it. */
let root = "";
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "sleakfix-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("where a test copy keeps its data, which is emptied before every run", () => {
  it("takes a folder directly inside .playwright, however that is written", () => {
    const folder = path.join(root, ".playwright", "data");
    for (const asked of [".playwright/data", ".playwright/data/", "./.playwright/data", ".playwright/other/../data", folder]) {
      expect(dataFolder(root, asked), asked).toBe(folder);
    }
  });

  it("refuses anywhere else, whatever words the name has in it", () => {
    const elsewhere = [
      undefined,
      "",
      "data",
      ".playwright",
      ".playwright/",
      ".playwright/.",
      ".playwright/../data",
      ".playwright-old/data",
      ".playwright/data/uploads",
      "../.playwright/data",
      "/",
      root,
      path.join(root, "data"),
    ];
    for (const asked of elsewhere) expect(() => dataFolder(root, asked), String(asked)).toThrow(/directly inside \.playwright/);
  });

  it("refuses a link, which could lead to the real data", () => {
    mkdirSync(path.join(root, "data"));
    mkdirSync(path.join(root, ".playwright"));
    symlinkSync(path.join(root, "data"), path.join(root, ".playwright", "data"));
    expect(() => dataFolder(root, ".playwright/data")).toThrow(/directly inside \.playwright/);
    // The folder beside it is still fine.
    expect(dataFolder(root, ".playwright/attack-data")).toBe(path.join(root, ".playwright", "attack-data"));
  });

  it("refuses everything when .playwright is itself a link", () => {
    mkdirSync(path.join(root, "elsewhere"));
    symlinkSync(path.join(root, "elsewhere"), path.join(root, ".playwright"));
    expect(() => dataFolder(root, ".playwright/data")).toThrow(/directly inside \.playwright/);
  });
});

describe("where a test copy is built", () => {
  it("builds into .next-e2e, or another folder of the tests' own if told to", () => {
    expect(buildFolder(root, undefined)).toBe(".next-e2e");
    expect(buildFolder(root, "")).toBe(".next-e2e");
    expect(buildFolder(root, ".next-e2e")).toBe(".next-e2e");
    expect(buildFolder(root, ".next-attack")).toBe(".next-attack");
  });

  it("never builds into .next, where a live copy is served from, or into anything that isn't a build folder", () => {
    const elsewhere = [".next", "./.next", ".next/", ".next-", ".next-e2e/..", ".next-e2e/../.next", ".next-e2e/server", "data", "src", ".", "..", "/tmp/build", path.join(root, ".next-e2e")];
    for (const asked of elsewhere) expect(() => buildFolder(root, asked), asked).toThrow(/never \.next/);
  });

  it("refuses a link, which could lead to the live build", () => {
    mkdirSync(path.join(root, ".next"));
    symlinkSync(path.join(root, ".next"), path.join(root, ".next-e2e"));
    expect(() => buildFolder(root, ".next-e2e")).toThrow(/never \.next/);
  });
});

describe("the configuration a test build is made with", () => {
  const line = '  distDir: process.env.NEXT_DIST_DIR || ".next",';
  const config = (...lines: string[]): string => ["const nextConfig = {", ...lines, "};", "export default nextConfig;"].join("\n");

  it("is next.config.ts, with the line in it that sends a build where NEXT_DIST_DIR says", () => {
    writeFileSync(path.join(root, "next.config.ts"), config("  poweredByHeader: false,", line));
    expect(() => buildConfig(root)).not.toThrow();
    // And the real one, which is only read.
    expect(() => buildConfig(repo)).not.toThrow();
  });

  it("is refused when another file is there that Next could use in its place", () => {
    writeFileSync(path.join(root, "next.config.ts"), config(line));
    for (const other of ["next.config.js", "next.config.mjs", "next.config.cjs", "next.config.mts"]) {
      writeFileSync(path.join(root, other), "export default {};");
      expect(() => buildConfig(root), other).toThrow(`${other} could be used in place of next.config.ts`);
      rmSync(path.join(root, other));
    }
    expect(() => buildConfig(root)).not.toThrow();
  });

  it("is refused when the line has gone, or is only a comment, or the file isn't there", () => {
    expect(() => buildConfig(root)).toThrow(/has to take distDir from NEXT_DIST_DIR/);
    for (const instead of ["", '  // distDir: process.env.NEXT_DIST_DIR || ".next",', '  distDir: ".next",', '  distDir: process.env.NEXT_DIST_DIRECTORY || ".next",']) {
      writeFileSync(path.join(root, "next.config.ts"), config(instead));
      expect(() => buildConfig(root), instead).toThrow(/has to take distDir from NEXT_DIST_DIR/);
    }
  });

  it("is refused when it asks for a static export, which Next builds in .next wherever it is told to", () => {
    writeFileSync(path.join(root, "next.config.ts"), config(line, '  output: "export",'));
    expect(() => buildConfig(root)).toThrow(/static export/);
    // Any other kind is built where distDir says.
    writeFileSync(path.join(root, "next.config.ts"), config(line, '  output: "standalone",'));
    expect(() => buildConfig(root)).not.toThrow();
  });
});

/**
 * Layouts that reading a file a line at a time would miss, each with the names Next loads from
 * it: a name with its `=` or its value on the next line, and names after a rarer kind of line break.
 */
const AWKWARD: [text: string, loaded: string[]][] = [
  ["A\n=1", ["A"]],
  ["export B\n= 2", ["B"]],
  ["C:\nvalue", ["C"]],
  ["# a comment\u2028D=4\u2029# another\u2029E=5", ["D", "E"]],
];

describe("the names a settings file sets", () => {
  it("finds every form Next reads", () => {
    const text = ["A=1", "export B=2", "  C = 3", "D: 4", "E.F-G=5", "H=", "I=first # and a comment", 'J="one', 'two"', "", "# K=6", "only words"].join("\n");
    expect(namesIn(text)).toEqual(["A", "B", "C", "D", "E.F-G", "H", "I", "J"]);
  });

  it("whatever the line endings, and with a byte order mark", () => {
    for (const end of ["\n", "\r\n", "\r"]) expect(namesIn(["A=1", "B: 2", "export C=3"].join(end)), JSON.stringify(end)).toEqual(["A", "B", "C"]);
    expect(namesIn("\uFEFFA=1\nB=2")).toEqual(["A", "B"]);
  });

  it("finds a name whose = or value is on the next line, and one after a rarer kind of line break", () => {
    for (const [text, loaded] of AWKWARD) expect(namesIn(text), JSON.stringify(text)).toEqual(loaded);
  });

  it("gives each name once", () => {
    expect(namesIn("A=1\nB=2\nA=3")).toEqual(["A", "B"]);
  });
});

/**
 * Next's own reader of settings files (`@next/env`, which `next build` and `next start` both
 * call), asked in a process of its own so that nothing it loads lands in this one. It is given an
 * empty folder and says which files it looked for there, then which names it would load from
 * each of the texts it is handed, and how many of them it couldn't read at all.
 */
function askNext(mode: "production" | "development" | "test", texts: string[] = []): { looked: string[]; names: string[][]; failed: number } {
  // Found the way Next finds it: from where Next itself is installed.
  const reader = createRequire(createRequire(path.join(repo, "package.json")).resolve("next")).resolve("@next/env");
  const script = `
    const fs = require("node:fs");
    const path = require("node:path");
    const [at, folder, mode] = process.argv.slice(1);
    // Only ever a folder of the test's own. A path that wasn't whole would be looked for in
    // whichever folder this was started from.
    if (!path.isAbsolute(folder)) throw new Error("No folder to look in.");
    const reader = require(at);
    let failed = 0;
    const quiet = { info() {}, error() { failed++; } };
    const looked = [];
    const stat = fs.statSync;
    fs.statSync = (file, ...rest) => {
      if (path.dirname(String(file)) === folder) looked.push(path.basename(String(file)));
      return stat(file, ...rest);
    };
    reader.loadEnvConfig(folder, mode === "development", quiet);
    const names = JSON.parse(fs.readFileSync(0, "utf8")).map((contents) => {
      const [, loaded] = reader.processEnv([{ path: ".env", contents, env: {} }], folder, quiet, true);
      reader.resetEnv();
      return Object.keys(loaded ?? {});
    });
    process.stdout.write(JSON.stringify({ looked, names, failed }));`;
  const answer = execFileSync(process.execPath, ["-e", script, reader, root, mode], {
    cwd: root,
    input: JSON.stringify(texts),
    env: { PATH: process.env.PATH, NODE_ENV: mode },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    // A reader that hung would otherwise hold the whole run up, and never say which test it was.
    timeout: 30_000,
  });
  return JSON.parse(answer);
}

/** Texts made by throwing the pieces of a settings file together. The same ones every run, so that a failure can be had again. */
function thrownTogether(howMany: number): string[] {
  // Settings in the forms Next takes, one in a form it doesn't (the last: a tab before the colon),
  // and whatever could come before, between or after them. `$Z` and `${Y}` stand for a value that
  // uses another setting. None uses itself: Next can't read a file where one does, and is slow to say so.
  const settings = ["A=", "B = ", "c: ", "export D=", "_e.f-g=", "H\n=", "export\nI\t:\t"];
  const pieces = [...settings, "A", "1", "=", ":", " ", "\t", "\n", "\n", "\r", "\r\n", "\u2028", "\u2029", "\uFEFF", "\u00A0", "\f", "\v", "#", "'", '"', "`", "\\", "export ", "$Z", "${Y}"];
  let seed = 20261203;
  const dice = (sides: number): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * sides);
  };
  return Array.from({ length: howMany }, () => Array.from({ length: 1 + dice(12) }, () => pieces[dice(pieces.length)]).join(""));
}

describe("Next's own reader of settings files, asked directly", () => {
  it("looks for the files in the list and for no others, in its three modes between them", () => {
    const looked = (["production", "development", "test"] as const).flatMap((mode) => askNext(mode).looked);
    expect([...new Set(looked)].sort()).toEqual([...SETTINGS_FILES].sort());
  });

  it("loads no name that namesIn doesn't find, however a file is laid out", () => {
    const texts = [...AWKWARD.map(([text]) => text), "A=1\nexport B=2\nC: 3", "export\nB = 2", "# a comment\u2028D=4\u2029E=5", 'F="one\ntwo"\nG=3', "\uFEFFH=1", ...thrownTogether(4000)];
    const { names, failed } = askNext("production", texts);
    // A text Next couldn't read would count as one with no names in it, and prove nothing.
    expect(failed).toBe(0);
    // Next really does take the awkward ones, which is why they have to be found.
    expect(names.slice(0, AWKWARD.length)).toEqual(AWKWARD.map(([, loaded]) => loaded));
    const missed = texts.flatMap((text, at) => names[at].filter((name) => !namesIn(text).includes(name)).map((name) => `${name} in ${JSON.stringify(text)}`));
    expect(missed).toEqual([]);
    // Enough of them have to have had something to find for that to mean anything.
    expect(names.filter((found) => found.length > 0).length).toBeGreaterThan(1000);
  });
});

describe("the settings the example file lists", () => {
  it("counts the ones written as comments, and nothing that is only words", () => {
    const example = ["# What the passcode is for.", "ADMIN_PASSCODE=", "", "# STRIPE_SECRET_KEY=", "#PUBLIC_URL=https://your-domain", "# Words: with SOMETHING=1 part of the way along.", "# lower_case=1"].join("\n");
    expect(settingsIn(example)).toEqual(["ADMIN_PASSCODE", "STRIPE_SECRET_KEY", "PUBLIC_URL"]);
  });

  it("finds, in the real file, every setting that holds a key or says where something is kept", () => {
    // If the file were ever laid out in a way this can't read, a real key in the shell would stop being left out.
    const listed = settingsIn(inRepo(".env.example"));
    const matter = [
      "ADMIN_PASSCODE",
      "SESSION_SECRET",
      "DATA_DIR",
      "ID_CHECKS_DIR",
      "TWILIO_ACCOUNT_SID",
      "TWILIO_AUTH_TOKEN",
      "RESEND_API_KEY",
      "GHL_API_TOKEN",
      "GHL_LOCATION_ID",
      "GHL_ADD_CONTACTS",
      "CODES_WEBHOOK_URL",
      "CODES_WEBHOOK_SECRET",
      "GOOGLE_PLACES_API_KEY",
      "COMPANIES_HOUSE_API_KEY",
      "FACEBOOK_APP_TOKEN",
      "STRIPE_SECRET_KEY",
      "R2_ENDPOINT",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
      "R2_BUCKET",
      "R2_BACKUP_BUCKET",
      "T3_TRADES_WEBHOOK_URL",
      "OUTREACH_AGENT_KEY",
      "PUBLIC_URL",
    ];
    for (const name of matter) expect(listed, name).toContain(name);
  });
});

describe("every setting the code reads", () => {
  /** Next's and Node's own, which say how the app is being run and are nobody's to set. */
  const NOT_SETTINGS = ["NODE_ENV", "NEXT_RUNTIME"];
  /** Read by a name held in a variable, where a search of the code can't see which name it is. */
  const BY_VARIABLE: Record<string, string[]> = { "src/server/r2.ts": ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_BACKUP_BUCKET"] };

  /** The source files in these places, each by its path from the top of the repository. */
  function sources(...places: string[]): string[] {
    return places.flatMap((place) => {
      if (statSync(path.join(repo, place)).isDirectory()) return sources(...readdirSync(path.join(repo, place)).map((name) => `${place}/${name}`));
      return /\.(ts|tsx|mjs)$/.test(place) ? [place] : [];
    });
  }

  /** The settings one file's text reads: `process.env.NAME`, or `env.NAME` where the settings were handed in. */
  function namesRead(text: string): string[] {
    return [...text.matchAll(/\benv(?:\??\.|\[["'])([A-Z][A-Z0-9_]*)\b/g)].map((found) => found[1]);
  }

  /** The settings those files read. */
  function readIn(files: string[]): string[] {
    const names = new Set<string>();
    for (const file of files) for (const name of [...namesRead(inRepo(file)), ...(BY_VARIABLE[file] ?? [])]) names.add(name);
    return [...names].filter((name) => !NOT_SETTINGS.includes(name)).sort();
  }

  /**
   * What one file's text does with the settings that `namesRead` couldn't follow.
   *
   * `process.env.NAME` is a read it sees. `env = process.env` hands the settings on under the
   * one name it looks for, and so does a parameter typed as the settings. Anything else could
   * read a setting unseen: another name for them, taking them apart, copying them, going
   * through them one by one.
   */
  function lostIn(text: string): string[] {
    const lost: string[] = [];
    const from = (at: number): string => text.slice(at, at + 40).split("\n")[0];
    for (const found of text.matchAll(/\bprocess\s*(?:\??\.|\[)\s*["']?env\b/g)) {
      const after = text.slice(found.index + found[0].length);
      const read = found[0] === "process.env" && /^\.[A-Z][A-Z0-9_]*\b/.test(after);
      const handedOn = found[0] === "process.env" && /\benv(?::[^=(){};]*)?\s*=\s*$/.test(text.slice(Math.max(0, found.index - 80), found.index));
      if (!read && !handedOn) lost.push(from(found.index));
    }
    // The same settings by another route.
    for (const found of text.matchAll(/["'](?:node:)?process["']/g)) lost.push(from(found.index));
    // Whatever they are handed on to keeps the name.
    for (const found of text.matchAll(/(\w+)\??\s*:\s*(?:Env\b|Record<string,\s*string\s*\|\s*undefined>)/g)) if (found[1] !== "env") lost.push(from(found.index));
    // And nothing comes out of them except by name.
    for (const found of text.matchAll(/(?:\.\.\.|=\s*|\b(?:in|of)\s+)env\b(?!\s*(?:\??\.|\[))/g)) lost.push(from(found.index));
    return lost;
  }

  const app = sources("src", "next.config.ts");

  it("is one a test copy can be kept from: the example file lists it, or it is one of the few that file leaves out", () => {
    const listed = [...settingsIn(inRepo(".env.example")), ...UNLISTED_SETTINGS];
    expect(readIn(app).filter((name) => !listed.includes(name))).toEqual([]);
    // And neither list has anything in it that the code has stopped reading.
    expect(listed.filter((name) => !readIn(app).includes(name))).toEqual([]);
  });

  it("is read by a name that a search of the code can see, or is noted above", () => {
    expect(app.filter((file) => /\benv(?:\?\.)?\[[^"'\]]/.test(inRepo(file)))).toEqual(Object.keys(BY_VARIABLE));
    // In a file that does, everything written like the name of a setting has to be in its list.
    for (const [file, noted] of Object.entries(BY_VARIABLE)) {
      const written = [...inRepo(file).matchAll(/["']([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)["']/g)].map((found) => found[1]);
      expect([...new Set(written)].sort(), file).toEqual([...noted].sort());
    }
  });

  it("is read from the settings themselves or from something called env, and in no way the search can't follow", () => {
    expect(app.flatMap((file) => lostIn(inRepo(file)).map((what) => `${file}: ${what}`))).toEqual([]);
  });

  it("would be noticed if it were read some other way", () => {
    // Each of these reads a setting, or could, where the search would find no name.
    const unseen = [
      "const { ADMIN_PASSCODE } = process.env;",
      "const settings = process.env;",
      "const key = process.env[name];",
      'const key = process["env"].STRIPE_SECRET_KEY;',
      "const key = process?.env.STRIPE_SECRET_KEY;",
      "connect(process.env);",
      "for (const name of Object.keys(process.env)) use(name);",
      'import { env as settings } from "node:process";',
      "function connect(settings: Env) {}",
      "function connect(settings: Record<string, string | undefined>) {}",
      "const { STRIPE_SECRET_KEY } = env;",
      "const settings = env;",
      "const copy = { ...env };",
      "for (const name in env) use(name);",
    ];
    for (const text of unseen) expect(lostIn(text), text).not.toEqual([]);
    // And these are the ways the code does read them, each of which it can follow.
    const seen = [
      "const key = process.env.STRIPE_SECRET_KEY;",
      "function connect(env: Env = process.env) { return env.STRIPE_SECRET_KEY; }",
      "function connect(env: Record<string, string | undefined> = process.env) { return env?.STRIPE_SECRET_KEY; }",
      'const key = env["STRIPE_SECRET_KEY"] ?? "";',
      "const { now, env = process.env } = options;",
      "type Options = { now: number; env?: Env };",
      "send(to, env, fetcher);",
      "const values = NAMES.map((name) => env[name]);",
    ];
    for (const text of seen) expect(lostIn(text), text).toEqual([]);
    expect(seen.map((text) => namesRead(text).join())).toEqual(["STRIPE_SECRET_KEY", "STRIPE_SECRET_KEY", "STRIPE_SECRET_KEY", "STRIPE_SECRET_KEY", "", "", "", ""]);
  });

  it("is explained on the configuration page, the scripts' own included", () => {
    const page = inRepo("docs/configuration.md");
    // Written as code there: `NAME`, or `NAME=1` where the page says what to set it to.
    expect(readIn(sources("src", "next.config.ts", "scripts")).filter((name) => !new RegExp(`\`${name}\\b`).test(page))).toEqual([]);
  });
});

describe("what a test copy is left without", () => {
  const example = ["ADMIN_PASSCODE=", "# TWILIO_AUTH_TOKEN=", "# GHL_API_TOKEN=", "# PUBLIC_URL=https://your-domain"].join("\n");

  it("is everything a settings file would have given it, unless the test set it first", () => {
    const env: Record<string, string | undefined> = { ADMIN_PASSCODE: "for-the-test" };
    const live = ["ADMIN_PASSCODE=real", "TWILIO_AUTH_TOKEN=real", "ID_CHECKS_DIR: /real/pictures", "export GHL_API_TOKEN=real"].join("\r\n");
    const left = leaveOut(env, { files: ["", live], example, given: ["ADMIN_PASSCODE"] });
    // Blank and not missing: Next leaves alone what is already set, even to nothing.
    expect(env).toEqual({ ADMIN_PASSCODE: "for-the-test", TWILIO_AUTH_TOKEN: "", ID_CHECKS_DIR: "", GHL_API_TOKEN: "" });
    expect(left).toEqual({ fromFiles: ["TWILIO_AUTH_TOKEN", "ID_CHECKS_DIR", "GHL_API_TOKEN"], fromShell: [] });
  });

  it("is a real key the shell had set, as if the live site's file had been loaded into it", () => {
    const env: Record<string, string | undefined> = { ADMIN_PASSCODE: "for-the-test", TWILIO_AUTH_TOKEN: "real", GHL_API_TOKEN: "real", PATH: "/usr/bin" };
    const left = leaveOut(env, { files: ["TWILIO_AUTH_TOKEN=real\nGHL_API_TOKEN=real\nPATH=/somewhere"], example, given: ["ADMIN_PASSCODE"] });
    // The app's own settings go. The shell's keep what the shell gave them.
    expect(env).toEqual({ ADMIN_PASSCODE: "for-the-test", TWILIO_AUTH_TOKEN: "", GHL_API_TOKEN: "", PATH: "/usr/bin" });
    expect(left).toEqual({ fromFiles: [], fromShell: ["TWILIO_AUTH_TOKEN", "GHL_API_TOKEN"] });
  });

  it("is a setting the example file leaves out, where the shell had that set", () => {
    // Where the real payment service is, with no stand-in given in its place.
    const env: Record<string, string | undefined> = { STRIPE_API_URL: "https://api.stripe.com", GHL_API_URL: "http://127.0.0.1:3311/ghl", TZ: "Europe/London" };
    const left = leaveOut(env, { files: [], example, given: ["GHL_API_URL"] });
    expect(env).toEqual({ STRIPE_API_URL: "", GHL_API_URL: "http://127.0.0.1:3311/ghl", TZ: "Europe/London" });
    expect(left).toEqual({ fromFiles: [], fromShell: ["STRIPE_API_URL"] });
  });

  it("is every one of the app's settings, when nothing says which the test gave", () => {
    const env: Record<string, string | undefined> = { ADMIN_PASSCODE: "typed by hand", PUBLIC_URL: "https://real.example", HOME: "/home/somebody" };
    leaveOut(env, { files: [], example, given: [] });
    expect(env).toEqual({ ADMIN_PASSCODE: "", PUBLIC_URL: "", HOME: "/home/somebody" });
  });
});

describe("the settings a test copy is started with", () => {
  const example = ["ADMIN_PASSCODE=", "# DATA_DIR=", "# ID_CHECKS_DIR=", "# GHL_API_TOKEN="].join("\n");
  const live = "ID_CHECKS_DIR=/real/pictures\nGHL_API_TOKEN=real";
  const folders = { dataDir: path.join("/repo", ".playwright", "data"), buildDir: ".next-e2e" };
  /** What the six settings decided for it have to be, whatever it was started with. */
  const decided = {
    DATA_DIR: folders.dataDir,
    NEXT_DIST_DIR: ".next-e2e",
    ID_CHECKS_DIR: path.join(folders.dataDir, "id-checks"),
    NODE_ENV: "production",
    __NEXT_PRIVATE_STANDALONE_CONFIG: "",
    NEXT_ADAPTER_PATH: "",
  };

  it("keeps and builds things where the checks said, and nowhere a file or the shell says", () => {
    const env: Record<string, string | undefined> = {
      E2E_SETTINGS: "ADMIN_PASSCODE,DATA_DIR",
      ADMIN_PASSCODE: "for-the-test",
      DATA_DIR: ".playwright/data",
      // All of these are the shell's, and each would send something of the test's to a real place.
      ID_CHECKS_DIR: "/real/pictures",
      NEXT_DIST_DIR: ".next-e2e/../.next",
      NODE_ENV: "test",
      __NEXT_PRIVATE_STANDALONE_CONFIG: '{"distDir":".next"}',
      NEXT_ADAPTER_PATH: "/somewhere/adapter.js",
    };
    const left = restrict(env, { files: [live], example, ...folders });
    expect(env).toEqual({ E2E_SETTINGS: "ADMIN_PASSCODE,DATA_DIR", ADMIN_PASSCODE: "for-the-test", GHL_API_TOKEN: "", ...decided });
    expect(left).toEqual({ fromFiles: ["GHL_API_TOKEN"], fromShell: [] });
  });

  it("can't be told otherwise by the test's own list of what it gave", () => {
    const env: Record<string, string | undefined> = { E2E_SETTINGS: "ID_CHECKS_DIR,NODE_ENV,NEXT_DIST_DIR", ID_CHECKS_DIR: "/real/pictures", NODE_ENV: "development", NEXT_DIST_DIR: ".next" };
    restrict(env, { files: [], example, ...folders });
    expect(env).toEqual({ E2E_SETTINGS: "ID_CHECKS_DIR,NODE_ENV,NEXT_DIST_DIR", ...decided });
  });

  it("changes nothing when it is done again, unless a settings file has changed in between", () => {
    const env: Record<string, string | undefined> = { E2E_SETTINGS: "ADMIN_PASSCODE", ADMIN_PASSCODE: "for-the-test" };
    expect(restrict(env, { files: [live], example, ...folders })).toEqual({ fromFiles: ["ID_CHECKS_DIR", "GHL_API_TOKEN"], fromShell: [] });
    const after = { ...env };
    expect(restrict(env, { files: [live], example, ...folders })).toEqual({ fromFiles: [], fromShell: [] });
    expect(env).toEqual(after);
    // While the build ran, a key was added to the live site's file. Next would read it when the copy starts.
    expect(restrict(env, { files: [`${live}\nSTRIPE_SECRET_KEY=real`], example, ...folders })).toEqual({ fromFiles: ["STRIPE_SECRET_KEY"], fromShell: [] });
    expect(env).toEqual({ ...after, STRIPE_SECRET_KEY: "" });
  });
});
