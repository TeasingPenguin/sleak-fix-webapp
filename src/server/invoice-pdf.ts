import { PDFDocument, rgb, StandardFonts, type PDFFont } from "pdf-lib";
import { BRAND } from "@/lib/brand";
import { formatDate, formatPence } from "@/lib/format";

/**
 * Draws a tradesman's invoice to the business as a one-page PDF, for those who
 * have no software of their own to make one with. The invoice is from the
 * tradesman and carries their details; only the look is the app's.
 *
 * It deliberately has no bank details on it. Those are stored encrypted, and a
 * file would be a second copy in the clear.
 */
export type InvoicePdf = {
  number: string;
  at: number;
  from: { name: string; contact: string; address: string; email: string; phone: string; vatNumber: string };
  to: { name: string; office: string };
  job: { ref: string; title: string; area: string };
  netPence: number;
  vatPence: number;
  totalPence: number;
};

/** The built-in fonts only have Western European letters, and throw at anything else. */
const PLAIN: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "…": "..." };
export function plain(text: string): string {
  return [...text.normalize("NFC").replace(/\s+/g, " ").trim()]
    .map((c) => {
      if (PLAIN[c]) return PLAIN[c];
      if (/[\x20-\x7e\xa1-\xff]/.test(c)) return c;
      const base = c.normalize("NFD")[0];
      return /[\x20-\x7e]/.test(base) ? base : "?";
    })
    .join("");
}

/** Breaks text into lines that fit, cutting a single word that is too long on its own. */
function wrap(text: string, font: PDFFont, size: number, width: number, most: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of plain(text).split(" ")) {
    let rest = word;
    const joined = line ? `${line} ${rest}` : rest;
    if (font.widthOfTextAtSize(joined, size) <= width) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    while (font.widthOfTextAtSize(rest, size) > width) {
      let end = rest.length - 1;
      while (end > 1 && font.widthOfTextAtSize(rest.slice(0, end), size) > width) end--;
      lines.push(rest.slice(0, end));
      rest = rest.slice(end);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.slice(0, most);
}

export async function drawInvoice(data: InvoicePdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(plain(`Invoice ${data.number}`));
  pdf.setAuthor(plain(data.from.name));
  pdf.setCreationDate(new Date(data.at));
  const page = pdf.addPage([595, 842]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.09, 0.11);
  const grey = rgb(0.42, 0.42, 0.46);
  const left = 48;
  const right = 547;

  const put = (text: string, x: number, y: number, size = 10, font = regular, color = ink) => page.drawText(plain(text), { x, y, size, font, color });
  const putRight = (text: string, y: number, size = 10, font = regular, color = ink) => put(text, right - font.widthOfTextAtSize(plain(text), size), y, size, font, color);

  page.drawRectangle({ x: 0, y: 742, width: 595, height: 100, color: ink });
  page.drawRectangle({ x: 0, y: 737, width: 595, height: 5, color: rgb(0.96, 0.45, 0.09) });
  put("INVOICE", left, 782, 26, bold, rgb(1, 1, 1));
  putRight(wrap(data.number, bold, 13, 250, 1)[0] ?? "", 794, 13, bold, rgb(1, 1, 1));
  putRight(formatDate(data.at), 775, 10, regular, rgb(0.82, 0.82, 0.85));

  const block = (title: string, x: number, name: string, details: string[]) => {
    put(title, x, 708, 8, bold, grey);
    let y = 691;
    for (const line of wrap(name, bold, 12, 230, 2)) {
      put(line, x, y, 12, bold);
      y -= 15;
    }
    for (const detail of details.filter(Boolean)) {
      for (const line of wrap(detail, regular, 9.5, 230, 4)) {
        put(line, x, y, 9.5, regular, grey);
        y -= 13;
      }
    }
  };
  block("FROM", left, data.from.name, [data.from.contact === data.from.name ? "" : data.from.contact, data.from.address, data.from.phone, data.from.email, data.from.vatNumber ? `VAT number ${data.from.vatNumber}` : ""]);
  block("BILL TO", 312, data.to.name, [data.to.office]);

  page.drawRectangle({ x: left, y: 516, width: right - left, height: 26, color: rgb(0.95, 0.95, 0.96) });
  put("Work done", left + 12, 525, 9, bold, grey);
  putRight("Amount", 525, 9, bold, grey);
  let y = 494;
  for (const line of wrap(`${data.job.ref} ${data.job.title}`, bold, 11, 360, 3)) {
    put(line, left + 12, y, 11, bold);
    y -= 15;
  }
  put(wrap(data.job.area, regular, 9.5, 360, 1)[0] ?? "", left + 12, y, 9.5, regular, grey);
  putRight(formatPence(data.netPence), 494, 11);
  y -= 22;
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.75, color: rgb(0.85, 0.85, 0.87) });
  if (data.vatPence > 0) {
    y -= 22;
    put("Before VAT", 340, y, 10, regular, grey);
    putRight(formatPence(data.netPence), y);
    y -= 18;
    put("VAT at 20%", 340, y, 10, regular, grey);
    putRight(formatPence(data.vatPence), y);
  }
  y -= 30;
  put("Total", 340, y, 14, bold);
  putRight(formatPence(data.totalPence), y, 16, bold);

  put(`Please pay into the bank account saved in our ${BRAND.name} account.`, left, 72, 9, regular, grey);
  if (data.vatPence === 0) put("No VAT is charged on this invoice.", left, 58, 9, regular, grey);
  putRight(`Made with ${BRAND.name}`, 72, 9, bold, grey);
  return pdf.save();
}
