export const roles = ["support", "dispatch", "verification", "finance", "regional"] as const;
export type Operator = { id: string; name: string; role: (typeof roles)[number] | "admin"; region: string };
export const owner: Operator = { id: "desk", name: "Super admin", role: "admin", region: "" };
export type Slot = {
  job: string;
  ref: string;
  title: string;
  town: string;
  status: string;
  trade: string;
  crew: string;
  minutes: number;
  travel: number;
  day: string;
  time: string;
  agreed: boolean;
  quotes: { id: string; name: string }[];
};
export type Schedule = {
  slots: Slot[];
  trades: { id: string; name: string }[];
  crews: { id: string; trade: string; name: string; van: string }[];
  holidays: { id: string; trade: string; crew: string; first: string; last: string }[];
};
export type MoneyRow = {
  id: string;
  ref: string;
  title: string;
  received: number;
  debt: number;
  owed: number;
  paidTrade: number;
  refunded: number;
  payments: { id: string; amount: number }[];
  requests: { id: string; amount: number; reason: string; status: string; requester: string; provider: string | null; reconciliation: string | null }[];
};
export type Figures = {
  jobs: number;
  converted: number;
  acquired: number;
  revenue: number;
  profit: number;
  debt: number;
  owed: number;
  spend: number;
  quoteHours: number;
  quoted: number;
  atRisk: number;
  paid: number;
};
export type Operations = {
  role: Operator["role"];
  calendar?: Schedule;
  money?: MoneyRow[];
  directory?: { id: string; name: string }[];
  qualifications?: { trade: string; name: string; reference: string; expiry: string; passed: boolean; reviewer: string; at: number; expired: boolean }[];

  checks?: { id: string; name: string; kind: string; url: string; seen: number }[];
  audit?: { actor: string; activity: string; subject: string; detail: string; at: number }[];
  stats?: { summary: Figures; groups: Record<string, Record<string, Figures>>; today: number; week: number; month: number; risks: string[]; upcoming: string[] };
};
