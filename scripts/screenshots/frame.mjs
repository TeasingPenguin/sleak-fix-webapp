#!/usr/bin/env node
/**
 * Puts a browser window or a phone round each raw screenshot in .playwright/studio-shots/, and builds
 * the pictures that hold several at once: the one at the top of the README and the rows of
 * phones. Everything lands in docs/screenshots/ as WebP.
 *
 * `npm run screenshots` takes the pictures and then runs this. On its own:
 * `node scripts/screenshots/frame.mjs`.
 *
 * It frames what the last run took and leaves every other picture as it was. After a run that
 * took only some (SHOTS_ONLY), a picture that holds several screens is rebuilt only if all of
 * them were taken. If one was and the rest weren't, that picture would go on showing the old
 * screen, so this says which, gives the pattern that takes everything needed, and fails.
 */
import { existsSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RAW = path.join(ROOT, ".playwright", "studio-shots");
const OUT = path.join(ROOT, "docs", "screenshots");

/** Whatever the machine has that is closest: the words in a picture are a few captions. */
const FONT = "Lato, Inter, 'Helvetica Neue', Arial, sans-serif";
const INK = "#18181b";
const BRAND = "#f39a2b";

const xml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const svg = (width, height, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`);
const raw = (name) => path.join(RAW, `${name}.png`);
const blur = (amount) => `<defs><filter id="soft" x="-30%" y="-30%" width="160%" height="170%"><feGaussianBlur stdDeviation="${amount}"/></filter></defs>`;

/** Resizes a picture and rounds its corners: all four, or only the bottom two. */
async function cut(input, width, height, radius, corners = "all") {
  const shape =
    corners === "all"
      ? `<rect width="${width}" height="${height}" rx="${radius}"/>`
      : `<path d="M0 0 H${width} V${height - radius} a${radius} ${radius} 0 0 1 -${radius} ${radius} H${radius} a${radius} ${radius} 0 0 1 -${radius} -${radius} Z"/>`;
  return sharp(input)
    .resize(width, height, { fit: "fill" })
    .ensureAlpha()
    .composite([{ input: svg(width, height, shape), blend: "dest-in" }])
    .png()
    .toBuffer();
}

/**
 * A framed picture: `image` has clear space all round for the shadow, and `inset` is how far in
 * the frame itself starts, so something can be placed by where its frame is.
 */
async function windowed(input, width) {
  const size = await sharp(input).metadata();
  const height = Math.round((size.height / size.width) * width);
  const bar = 44;
  const radius = 14;
  const inset = 72;
  const frameHeight = height + bar;
  const canvas = { width: width + inset * 2, height: frameHeight + inset * 2 };
  const mid = inset + bar / 2;
  const back = svg(
    canvas.width,
    canvas.height,
    `${blur(26)}
    <rect x="${inset + 10}" y="${inset + 24}" width="${width - 20}" height="${frameHeight}" rx="${radius}" fill="rgba(24,24,27,0.30)" filter="url(#soft)"/>
    <rect x="${inset}" y="${inset}" width="${width}" height="${frameHeight}" rx="${radius}" fill="#f4f4f5"/>
    <circle cx="${inset + 24}" cy="${mid}" r="6" fill="#ff5f57"/>
    <circle cx="${inset + 44}" cy="${mid}" r="6" fill="#febc2e"/>
    <circle cx="${inset + 64}" cy="${mid}" r="6" fill="#28c840"/>
    <rect x="${inset + width / 2 - 170}" y="${inset + 9}" width="340" height="26" rx="13" fill="#fff" stroke="#e4e4e7"/>
    <text x="${inset + width / 2}" y="${inset + 27}" text-anchor="middle" font-family="${FONT}" font-size="13.5" fill="#71717a">sleakfix.com</text>`,
  );
  const edge = svg(canvas.width, canvas.height, `<rect x="${inset + 0.5}" y="${inset + 0.5}" width="${width - 1}" height="${frameHeight - 1}" rx="${radius}" fill="none" stroke="rgba(24,24,27,0.16)"/>`);
  const image = await sharp(back)
    .composite([
      { input: await cut(input, width, height, radius, "bottom"), left: inset, top: inset + bar },
      { input: edge, left: 0, top: 0 },
    ])
    .png()
    .toBuffer();
  return { image, inset, width, height: frameHeight };
}

/** The same for a phone: `width` is the screen's, and the frame is a little wider. */
async function phoned(input, width) {
  const size = await sharp(input).metadata();
  const height = Math.round((size.height / size.width) * width);
  const bezel = Math.round(width * 0.032);
  const outer = Math.round(width * 0.15);
  const inset = Math.round(width * 0.17);
  const frame = { width: width + bezel * 2, height: height + bezel * 2 };
  const canvas = { width: frame.width + inset * 2, height: frame.height + inset * 2 };
  const back = svg(
    canvas.width,
    canvas.height,
    `${blur(Math.round(width * 0.05))}
    <rect x="${inset + 8}" y="${inset + Math.round(width * 0.06)}" width="${frame.width - 16}" height="${frame.height}" rx="${outer}" fill="rgba(24,24,27,0.34)" filter="url(#soft)"/>
    <rect x="${inset}" y="${inset}" width="${frame.width}" height="${frame.height}" rx="${outer}" fill="${INK}"/>
    <rect x="${inset + 1.5}" y="${inset + 1.5}" width="${frame.width - 3}" height="${frame.height - 3}" rx="${outer - 1.5}" fill="none" stroke="#52525b" stroke-width="1.5"/>`,
  );
  const image = await sharp(back)
    .composite([{ input: await cut(input, width, height, outer - bezel), left: inset + bezel, top: inset + bezel }])
    .png()
    .toBuffer();
  return { image, inset, width: frame.width, height: frame.height };
}

/** The soft background several pictures sit on together, in the app's own colours. */
function stage(width, height) {
  const sheet = `<rect width="${width}" height="${height}" rx="40"`;
  return svg(
    width,
    height,
    `<defs>
      <linearGradient id="base" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7f4ef"/><stop offset="1" stop-color="#eef0ee"/></linearGradient>
      <radialGradient id="warm" cx="0.9" cy="0.05" r="0.7"><stop offset="0" stop-color="#fcdaac" stop-opacity="0.85"/><stop offset="1" stop-color="#fcdaac" stop-opacity="0"/></radialGradient>
      <radialGradient id="cool" cx="0.04" cy="0.95" r="0.7"><stop offset="0" stop-color="#cddfee" stop-opacity="0.9"/><stop offset="1" stop-color="#cddfee" stop-opacity="0"/></radialGradient>
    </defs>
    ${sheet} fill="url(#base)"/>${sheet} fill="url(#warm)"/>${sheet} fill="url(#cool)"/>`,
  );
}

/** Where a framed picture goes on a stage, by the top left corner of its frame. */
const place = (framed, left, top) => ({ input: framed.image, left: Math.round(left - framed.inset), top: Math.round(top - framed.inset) });

/** A small dark label that says whose screen this is. */
function label(text, left, top) {
  const width = Math.round(text.length * 15.5 + 52);
  return `<rect x="${left}" y="${top}" width="${width}" height="52" rx="26" fill="${INK}"/>
    <circle cx="${left + 26}" cy="${top + 26}" r="7" fill="${BRAND}"/>
    <text x="${left + 44}" y="${top + 35}" font-family="${FONT}" font-size="26" font-weight="700" fill="#fff">${xml(text)}</text>`;
}

/** The names written this time, so what was left alone can be said at the end. */
const written = new Set();
const save = (buffer, name) => {
  written.add(name);
  return sharp(buffer).webp({ quality: 86, alphaQuality: 92, effort: 5 }).toFile(path.join(OUT, `${name}.webp`));
};

/** The picture at the top of the README: the admin's map, with a customer's phone and a tradesman's. */
const HERO = ["admin-map-job", "customer-prices-phone", "tradesman-list"];
async function hero() {
  const width = 2400;
  const height = 1380;
  const desk = await windowed(raw("admin-map-job"), 1640);
  const customer = await phoned(raw("customer-prices-phone"), 316);
  const tradesman = await phoned(raw("tradesman-list"), 316);
  const words = svg(width, height, `${label("The business", 96, 70)}${label("The customer", 1618, 364)}${label("The tradesman", 1998, 264)}`);
  const picture = await sharp(stage(width, height))
    .composite([place(desk, 96, 150), place(customer, 1618, 444), place(tradesman, 1998, 344), { input: words, left: 0, top: 0 }])
    .png()
    .toBuffer();
  await save(picture, "hero");
}

/** A row of phones with a number and a few words under each. */
async function row(name, steps) {
  const screen = 440;
  const phones = await Promise.all(steps.map(([shot]) => phoned(raw(shot), screen)));
  const gap = 76;
  const margin = 110;
  const top = 100;
  const each = phones[0].width;
  const width = margin * 2 + each * phones.length + gap * (phones.length - 1);
  const height = top + phones[0].height + 190;
  const captions = steps
    .map(([, title, more], i) => {
      const centre = margin + i * (each + gap) + each / 2;
      const y = top + phones[0].height + 74;
      return `<circle cx="${centre}" cy="${y - 12}" r="24" fill="${BRAND}"/>
        <text x="${centre}" y="${y - 2}" text-anchor="middle" font-family="${FONT}" font-size="26" font-weight="700" fill="${INK}">${i + 1}</text>
        <text x="${centre}" y="${y + 56}" text-anchor="middle" font-family="${FONT}" font-size="32" font-weight="700" fill="${INK}">${xml(title)}</text>
        <text x="${centre}" y="${y + 94}" text-anchor="middle" font-family="${FONT}" font-size="23" fill="#52525b">${xml(more)}</text>`;
    })
    .join("");
  const picture = await sharp(stage(width, height))
    .composite([...phones.map((phone, i) => place(phone, margin + i * (each + gap), top)), { input: svg(width, height, captions), left: 0, top: 0 }])
    .png()
    .toBuffer();
  await save(picture, name);
}

const ROWS = {
  "journey-customer": [
    ["customer-form", "Describe the job", "From a link, with photos or a video"],
    ["customer-prices-phone", "Compare prices", "Checked tradesmen, no names yet"],
    ["customer-accept-phone", "Agree the terms", "Every box is theirs to tick"],
    ["customer-bill", "Pay when it's done", "Card, Klarna or bank transfer"],
  ],
  "journey-customer-after": [
    ["customer-map-phone", "Prices arrive", "The job on a map, with a banner"],
    ["customer-booked", "A day is agreed", "With calendar links and reminders"],
    ["customer-review", "Rate the work", "Stars now, words once checked"],
    ["customer-paid", "Paid and recorded", "The page says so from then on"],
  ],
  "journey-tradesman": [
    ["tradesman-pin", "A link and a PIN", "No account needed to start"],
    ["tradesman-list", "Jobs nearby", "Only the rough area is shown"],
    ["tradesman-job", "Open a job", "Photos and scope, no customer details"],
    ["tradesman-price", "Send a price", "With what's included and what isn't"],
  ],
  "journey-tradesman-work": [
    ["tradesman-won", "The job is theirs", "Now the address and name appear"],
    ["tradesman-book", "Book it in", "Their own boxes to tick"],
    ["tradesman-work", "Agree the day", "Both sides have to say yes"],
    ["tradesman-work-photos", "Before and after", "Photos in, then the invoice"],
  ],
};

async function main() {
  if (!existsSync(RAW)) throw new Error("There are no screenshots to frame yet. Take them first: npm run screenshots");
  const names = (await readdir(RAW)).filter((file) => file.endsWith(".png")).map((file) => file.slice(0, -4)).sort();
  // Each picture is written over the one before it and nothing is cleared out first: after a run
  // that took only a few, the rest of the folder has to be as it was.
  await mkdir(OUT, { recursive: true });

  for (const name of names) {
    const size = await sharp(raw(name)).metadata();
    const upright = size.height > size.width;
    // A wide window (the board, the sheet) keeps its extra width.
    const framed = upright ? await phoned(raw(name), 420) : await windowed(raw(name), size.width / size.height > 1.75 ? 2000 : 1600);
    await save(framed.image, name);
  }

  // The pictures that hold several screens, and which screens each holds.
  const whole = { hero: HERO, ...Object.fromEntries(Object.entries(ROWS).map(([name, steps]) => [name, steps.map(([shot]) => shot)])) };
  const stale = [];
  for (const [name, shots] of Object.entries(whole)) {
    const taken = shots.filter((shot) => names.includes(shot));
    if (taken.length === shots.length) await (name === "hero" ? hero() : row(name, ROWS[name]));
    else if (taken.length > 0) stale.push(`${name} still shows the old ${taken.join(" and ")}`);
  }
  console.log(`Framed ${names.length} screenshots into ${path.relative(ROOT, OUT)}/`);
  const left = (await readdir(OUT)).filter((file) => file.endsWith(".webp") && !written.has(file.slice(0, -5)));
  if (left.length > 0) console.log(`Left as they were: ${left.length} that weren't taken this time. One whose screen has gone for good is deleted by hand.`);

  if (stale.length > 0) {
    // Taking the screens one picture is missing can leave another short, so follow it through.
    const needed = new Set(names);
    for (let grown = true; grown; ) {
      grown = false;
      for (const shots of Object.values(whole)) {
        if (!shots.some((shot) => needed.has(shot)) || shots.every((shot) => needed.has(shot))) continue;
        for (const shot of shots) needed.add(shot);
        grown = true;
      }
    }
    console.error(`\nNot rebuilt, because only some of its screens were taken:\n  ${stale.join("\n  ")}\nTo put that right, take them together:\n  SHOTS_ONLY='^(${[...needed].sort().join("|")})$' npm run screenshots`);
    process.exitCode = 1;
  }
}

await main();
