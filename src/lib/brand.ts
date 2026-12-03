/**
 * Names and contact details shown to customers and tradesmen. Change them in
 * `.env.local` rather than here.
 */
export const BRAND = {
  name: process.env.NEXT_PUBLIC_BRAND_NAME || "Sleak Fix",
  company: process.env.NEXT_PUBLIC_BRAND_COMPANY || "Sleak Property Services",
  /** Shown on customer and tradesman pages as the number to ring or WhatsApp. */
  phone: process.env.NEXT_PUBLIC_CONTACT_PHONE || "",
} as const;
