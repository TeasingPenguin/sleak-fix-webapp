import sharp from "sharp";

/**
 * The pictures the story needs that aren't photos of work: a face for each tradesman's
 * profile, the two pictures somebody sends to have their ID checked, and an insurance
 * certificate. All of them are drawn here, so nobody's face or documents are in the
 * screenshots.
 */

/** Text that is safe inside the drawing, whatever is in it ("Smith & Sons"). */
const xml = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const jpeg = (svg: string, width: number, height: number): Promise<Buffer> =>
  sharp(Buffer.from(svg)).resize(width, height).jpeg({ quality: 90 }).toBuffer();

export type Look = { skin: string; hair: string; style: "short" | "long" | "bun" | "bald"; shirt: string; wall: string; beard?: boolean };

/**
 * A drawn head and shoulders, standing in for the photo of their face a tradesman puts on their
 * profile. The app asks for a face with no logo, name or number in it, and that is what this is.
 */
export function portrait(look: Look): Promise<Buffer> {
  const cap = `<path d="M194 268 C186 132 454 132 446 268 C428 216 382 196 320 196 C258 196 212 216 194 268 Z" fill="${look.hair}"/>`;
  const behind = look.style === "long" ? `<path d="M176 470 C120 120 520 120 464 470 Z" fill="${look.hair}"/>` : look.style === "bun" ? `<circle cx="320" cy="132" r="50" fill="${look.hair}"/>` : "";
  const beard = look.beard ? `<path d="M206 318 C214 462 426 462 434 318 C412 372 228 372 206 318 Z" fill="${look.hair}"/>` : "";
  return jpeg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640">
      <rect width="640" height="640" fill="${look.wall}"/>
      ${behind}
      <path d="M70 640 C70 452 570 452 570 640 Z" fill="${look.shirt}"/>
      <rect x="272" y="378" width="96" height="104" rx="34" fill="${look.skin}"/>
      <rect x="272" y="378" width="96" height="60" fill="rgba(0,0,0,0.10)"/>
      <ellipse cx="320" cy="288" rx="126" ry="142" fill="${look.skin}"/>
      ${look.style === "bald" ? "" : cap}
      ${beard}
      <circle cx="274" cy="292" r="10" fill="#2b2622"/>
      <circle cx="366" cy="292" r="10" fill="#2b2622"/>
      <path d="M280 346 Q320 376 360 346" stroke="${look.beard ? "#f4efe9" : "#2b2622"}" stroke-width="8" fill="none" stroke-linecap="round"/>
    </svg>`,
    640,
    640,
  );
}

/** A made-up driving licence, marked as a specimen across the middle. */
export function specimenLicence(name: string): Promise<Buffer> {
  return jpeg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="900" viewBox="0 0 1400 900">
      <rect width="1400" height="900" fill="#cfd8dc"/>
      <rect x="110" y="110" width="1180" height="680" rx="44" fill="#f6d9e3" stroke="#b9889c" stroke-width="4"/>
      <rect x="110" y="110" width="1180" height="96" rx="44" fill="#c2587f"/>
      <rect x="110" y="170" width="1180" height="36" fill="#c2587f"/>
      <text x="170" y="175" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="44" fill="#fff">DRIVING LICENCE</text>
      <text x="1230" y="175" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="40" fill="#fff">SPECIMEN</text>
      <rect x="170" y="260" width="300" height="380" rx="14" fill="#e9eef1" stroke="#9aa7ad" stroke-width="3"/>
      <circle cx="320" cy="400" r="78" fill="#9aa7ad"/>
      <path d="M190 640 C190 520 450 520 450 640 Z" fill="#9aa7ad"/>
      <g font-family="Helvetica, Arial, sans-serif" fill="#3b2a31">
        <text x="530" y="300" font-size="26" fill="#8a5f70">1. Surname  2. First names</text>
        <text x="530" y="352" font-size="46" font-weight="700">${xml(name.toUpperCase())}</text>
        <text x="530" y="420" font-size="26" fill="#8a5f70">3. Date and place of birth</text>
        <text x="530" y="468" font-size="38">01.01.1985  UNITED KINGDOM</text>
        <text x="530" y="536" font-size="26" fill="#8a5f70">4a. Issued  4b. Expires</text>
        <text x="530" y="584" font-size="38">01.06.2021   31.05.2031</text>
        <text x="530" y="652" font-size="26" fill="#8a5f70">5. Number</text>
        <text x="530" y="700" font-size="38" font-family="monospace">SPECI 850101 XX9XX 00</text>
      </g>
      <text x="700" y="520" text-anchor="middle" transform="rotate(-18 700 520)" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="150" fill="rgba(194,88,127,0.20)">SPECIMEN</text>
    </svg>`,
    1400,
    900,
  );
}

/** A drawn head and shoulders against a wall, holding the same card up: a stand-in for a selfie. */
export function specimenSelfie(): Promise<Buffer> {
  return jpeg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1300" viewBox="0 0 1000 1300">
      <defs><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e7e2d8"/><stop offset="1" stop-color="#d3cdc0"/></linearGradient></defs>
      <rect width="1000" height="1300" fill="url(#w)"/>
      <circle cx="500" cy="470" r="190" fill="#b8a08a"/>
      <path d="M310 420 C320 250 680 250 690 420 C640 340 360 340 310 420 Z" fill="#5a4636"/>
      <path d="M150 1300 C150 880 850 880 850 1300 Z" fill="#33475b"/>
      <rect x="560" y="900" width="330" height="210" rx="18" fill="#f6d9e3" stroke="#b9889c" stroke-width="4" transform="rotate(-8 725 1005)"/>
      <rect x="560" y="900" width="330" height="40" rx="18" fill="#c2587f" transform="rotate(-8 725 1005)"/>
      <text x="500" y="1240" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="64" fill="rgba(255,255,255,0.55)">SPECIMEN</text>
    </svg>`,
    1000,
    1300,
  );
}

/** A made-up certificate of public liability insurance. */
export function specimenCertificate(business: string, insurer: string): Promise<Buffer> {
  return jpeg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1300" viewBox="0 0 1000 1300">
      <rect width="1000" height="1300" fill="#fbfaf7"/>
      <rect x="50" y="50" width="900" height="1200" fill="none" stroke="#1f3a5f" stroke-width="6"/>
      <g font-family="Helvetica, Arial, sans-serif" fill="#1f3a5f" text-anchor="middle">
        <text x="500" y="190" font-size="54" font-weight="700">${xml(insurer)}</text>
        <text x="500" y="290" font-size="38">Certificate of public liability insurance</text>
        <text x="500" y="470" font-size="30" fill="#51606f">Insured</text>
        <text x="500" y="530" font-size="46" font-weight="700">${xml(business)}</text>
        <text x="500" y="700" font-size="30" fill="#51606f">Limit of indemnity</text>
        <text x="500" y="760" font-size="46" font-weight="700">£2,000,000</text>
        <text x="500" y="1150" font-size="34" font-weight="700" fill="#b03a3a">SPECIMEN: not a real policy</text>
      </g>
    </svg>`,
    1000,
    1300,
  );
}
