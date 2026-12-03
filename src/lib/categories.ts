/**
 * The trades a job can be filed under. Shared by the customer form, the map
 * filters, tradesman profiles and the seed data, so the ids are stable strings
 * that are safe to store.
 */
export const CATEGORY_IDS = [
  "plumbing",
  "electrical",
  "heating",
  "roofing",
  "painting",
  "plastering",
  "joinery",
  "tiling",
  "flooring",
  "garden",
  "cleaning",
  "handyman",
  "other",
] as const;

export type CategoryId = (typeof CATEGORY_IDS)[number];

export type Category = {
  id: CategoryId;
  label: string;
  /** Short label for tight spots such as map chips. */
  short: string;
  /** Example jobs, shown as a hint in the customer form. */
  hint: string;
  /** Solid colour used for dots, tiles and the fallback marker. */
  color: string;
  /** Soft tint used behind the icon. */
  tint: string;
};

export const CATEGORIES: Record<CategoryId, Category> = {
  plumbing: {
    id: "plumbing",
    label: "Plumbing",
    short: "Plumbing",
    hint: "Leaks, taps, toilets, pipework",
    color: "#0284c7",
    tint: "#e0f2fe",
  },
  electrical: {
    id: "electrical",
    label: "Electrical",
    short: "Electrical",
    hint: "Fuse boards, sockets, lighting, testing",
    color: "#d97706",
    tint: "#fef3c7",
  },
  heating: {
    id: "heating",
    label: "Heating & boilers",
    short: "Heating",
    hint: "Boiler repairs, radiators, servicing",
    color: "#dc2626",
    tint: "#fee2e2",
  },
  roofing: {
    id: "roofing",
    label: "Roofing & gutters",
    short: "Roofing",
    hint: "Slipped tiles, moss, gutters, flat roofs",
    color: "#475569",
    tint: "#e2e8f0",
  },
  painting: {
    id: "painting",
    label: "Painting & decorating",
    short: "Decorating",
    hint: "Rooms, exteriors, wallpapering",
    color: "#7c3aed",
    tint: "#ede9fe",
  },
  plastering: {
    id: "plastering",
    label: "Plastering",
    short: "Plastering",
    hint: "Skimming, patch repairs, rendering",
    color: "#a16207",
    tint: "#fef9c3",
  },
  joinery: {
    id: "joinery",
    label: "Joinery & carpentry",
    short: "Joinery",
    hint: "Doors, skirting, fitted furniture",
    color: "#92400e",
    tint: "#fde8d0",
  },
  tiling: {
    id: "tiling",
    label: "Tiling & bathrooms",
    short: "Bathrooms",
    hint: "Tiling, resealing, bathroom refits",
    color: "#0d9488",
    tint: "#ccfbf1",
  },
  flooring: {
    id: "flooring",
    label: "Flooring",
    short: "Flooring",
    hint: "Laminate, vinyl, carpet, sanding",
    color: "#be185d",
    tint: "#fce7f3",
  },
  garden: {
    id: "garden",
    label: "Fencing & gardens",
    short: "Gardens",
    hint: "Fence panels, hedges, landscaping",
    color: "#15803d",
    tint: "#dcfce7",
  },
  cleaning: {
    id: "cleaning",
    label: "Exterior cleaning",
    short: "Cleaning",
    hint: "Jet washing, patios, driveways, cladding",
    color: "#0891b2",
    tint: "#cffafe",
  },
  handyman: {
    id: "handyman",
    label: "Handyman",
    short: "Handyman",
    hint: "Odd jobs, TV mounting, flat-pack, repairs",
    color: "#4f46e5",
    tint: "#e0e7ff",
  },
  other: {
    id: "other",
    label: "Something else",
    short: "Other",
    hint: "Not sure? Pick this and describe it",
    color: "#52525b",
    tint: "#e4e4e7",
  },
};

export const CATEGORY_LIST: Category[] = CATEGORY_IDS.map((id) => CATEGORIES[id]);

export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === "string" && (CATEGORY_IDS as readonly string[]).includes(value);
}

export function categoryOf(id: string): Category {
  return isCategoryId(id) ? CATEGORIES[id] : CATEGORIES.other;
}

/** How soon the customer wants the work done. */
export const TIMEFRAME_IDS = ["emergency", "week", "month", "flexible"] as const;
export type TimeframeId = (typeof TIMEFRAME_IDS)[number];

export const TIMEFRAMES: Record<TimeframeId, { id: TimeframeId; label: string; short: string; hint: string }> = {
  emergency: { id: "emergency", label: "Urgent", short: "Urgent", hint: "Within 48 hours" },
  week: { id: "week", label: "This week", short: "This week", hint: "In the next 7 days" },
  month: { id: "month", label: "This month", short: "This month", hint: "In the next few weeks" },
  flexible: { id: "flexible", label: "Flexible", short: "Flexible", hint: "No rush" },
};

export const TIMEFRAME_LIST = TIMEFRAME_IDS.map((id) => TIMEFRAMES[id]);

export const PROPERTY_TYPE_IDS = ["house", "flat", "bungalow", "commercial", "other"] as const;
export type PropertyTypeId = (typeof PROPERTY_TYPE_IDS)[number];
export const PROPERTY_TYPES: Record<PropertyTypeId, string> = {
  house: "House",
  flat: "Flat",
  bungalow: "Bungalow",
  commercial: "Commercial",
  other: "Other",
};

export const CUSTOMER_TYPE_IDS = ["owner", "landlord", "tenant", "agent"] as const;
export type CustomerTypeId = (typeof CUSTOMER_TYPE_IDS)[number];
export const CUSTOMER_TYPES: Record<CustomerTypeId, string> = {
  owner: "Homeowner",
  landlord: "Landlord",
  tenant: "Tenant",
  agent: "Letting agent",
};

export const CONTACT_METHOD_IDS = ["phone", "whatsapp", "email"] as const;
export type ContactMethodId = (typeof CONTACT_METHOD_IDS)[number];
export const CONTACT_METHODS: Record<ContactMethodId, string> = {
  phone: "Phone call",
  whatsapp: "WhatsApp",
  email: "Email",
};

/** Budget shortcuts offered in the forms. `null` bounds mean open-ended. */
export const BUDGET_PRESETS: { id: string; label: string; min: number | null; max: number | null }[] = [
  { id: "u100", label: "Under £100", min: null, max: 100 },
  { id: "100-250", label: "£100 – £250", min: 100, max: 250 },
  { id: "250-500", label: "£250 – £500", min: 250, max: 500 },
  { id: "500-1000", label: "£500 – £1,000", min: 500, max: 1000 },
  { id: "1000-2500", label: "£1,000 – £2,500", min: 1000, max: 2500 },
  { id: "2500+", label: "£2,500+", min: 2500, max: null },
];

export const JOB_STATUS_IDS = ["open", "paused", "awarded", "in_progress", "completed", "archived"] as const;
export type JobStatus = (typeof JOB_STATUS_IDS)[number];

export const JOB_STATUSES: Record<JobStatus, { label: string; hint: string }> = {
  open: { label: "Open", hint: "Tradesmen can see this job and send prices" },
  paused: { label: "Paused", hint: "Hidden from tradesmen until you reopen it" },
  awarded: { label: "Awarded", hint: "A price has been accepted" },
  in_progress: { label: "In progress", hint: "The tradesman has confirmed and the work is booked in or under way" },
  completed: { label: "Completed", hint: "The work is done" },
  archived: { label: "Archived", hint: "Hidden from the map" },
};

/** The statuses in which a job belongs to the tradesman whose price was accepted. */
export const WON_STATUS_IDS = ["awarded", "in_progress", "completed"] as const satisfies readonly JobStatus[];

export function isWonStatus(status: string): boolean {
  return (WON_STATUS_IDS as readonly string[]).includes(status);
}

export const QUOTE_STATUS_IDS = ["submitted", "withdrawn", "accepted", "declined"] as const;
export type QuoteStatus = (typeof QUOTE_STATUS_IDS)[number];

/** The proofs a tradesman's profile can carry, in the order they are shown. */
export const LINK_KIND_IDS = ["google", "facebook", "yell", "company"] as const;
/** The ones whose figures a tradesman may type in themselves, for the admin to approve. The others are read from the service. */
export const OWN_FIGURES: readonly (typeof LINK_KIND_IDS)[number][] = ["facebook", "yell"];
export const LINK_KINDS: Record<(typeof LINK_KIND_IDS)[number], { label: string; short: string; ask: string; typedAsk: string }> = {
  google: { label: "Google", short: "Google", ask: "Your business name and town", typedAsk: "Your business name and town" },
  facebook: { label: "Facebook", short: "Facebook", ask: "Your page's name, or its link", typedAsk: "Your page's name, or its link" },
  yell: { label: "Yell", short: "Yell", ask: "Your business name, or its Yell link", typedAsk: "Your business name, or its Yell link" },
  company: { label: "Companies House", short: "Company", ask: "Your company name or number", typedAsk: "Your company name or number" },
};

export const VAT_MODE_IDS = ["none", "inc", "plus"] as const;
export type VatMode = (typeof VAT_MODE_IDS)[number];
export const VAT_MODES: Record<VatMode, { label: string; short: string }> = {
  none: { label: "No VAT to add", short: "no VAT" },
  inc: { label: "Price includes VAT", short: "inc. VAT" },
  plus: { label: "Plus VAT", short: "+ VAT" },
};

/** Where to look for a business by name on each of them, for when the admin has to find one by hand. */
export const LINK_SEARCH: Record<(typeof LINK_KIND_IDS)[number], (name: string) => string> = {
  google: (name) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}`,
  facebook: (name) => `https://www.facebook.com/search/pages/?q=${encodeURIComponent(name)}`,
  yell: (name) => `https://www.yell.com/ucs/UcsSearchAction.do?keywords=${encodeURIComponent(name)}`,
  company: (name) => `https://find-and-update.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(name)}`,
};
