/**
 * What a tradesman who signed themselves up from the home page has to add
 * before they see any jobs: at least two of these (Jordan, 3 December 2026).
 * Adding counts; the admin still checks each one before a customer is shown it.
 */
export const SETUP_ITEMS = [
  { id: "id", label: "Photo ID" },
  { id: "photo", label: "Profile picture" },
  { id: "insurance", label: "Public liability certificate" },
  { id: "google", label: "Google Business Profile" },
  { id: "facebook", label: "Facebook page" },
  { id: "yell", label: "Yell.com page" },
] as const;
export type SetupItem = (typeof SETUP_ITEMS)[number]["id"];
export const SETUP_NEEDED = 2;
