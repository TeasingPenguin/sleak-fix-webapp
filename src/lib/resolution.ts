export type CaseFile = {
  agreements?: import("./types").AgreementDTO[];
  id: string;
  job: string;
  ref: string;
  title: string;
  owner: string;
  due: number;
  opened: number;
  closed: number | null;
  outcome: string;
  decision: string;
  notes: { id: string; by: string; body: string; photo: boolean; at: number }[];
};
export type Review = { id: number; person?: string; kind: string; reason: string; at: number; until: number | null; appeal: string; decision: string; reviewed: number | null };
export const penalties = {
  warning: "Written warning",
  restrict: "24-hour chat pause",
  week: "7-day new job suspension",
  investigate: "Suspend new work pending investigation",
  remove: "Permanent removal from new work",
};
export const outcomes = ["Remedial work", "Partial refund", "Full refund", "Dismissed", "Resolved by agreement"] as const;
