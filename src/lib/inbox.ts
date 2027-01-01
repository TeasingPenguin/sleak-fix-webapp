export type ChatRole = "staff" | "admin" | "customer" | "trade";
export type ChatLine = { id: number; at: number; from: ChatRole | "system"; body: string; blocked: boolean; mine: boolean; report?: string; restricted?: boolean };
export type Followup = { source: string; owner: string; action: string; due: string; lost: string };
export type Room = {
  followup?: Followup;
  closed: boolean;
  finished: boolean;
  acknowledged: boolean;
  job: string;
  channel: string;
  title: string;
  ref: string;
  label: string;
  unread: number;
  lines: ChatLine[];
  held: boolean;
  issue: boolean;
  won: boolean;
  visit?: { day: string; time: string };
  extra?: { id: number; amount: number; reason: string; base: number };
  costs?: number[];
};
export const journeys = [
  "On my way",
  "Arriving in 10 minutes",
  "Arriving in 30 minutes",
  "Delayed by 30 minutes",
  "Delayed",
  "On site",
  "No access",
  "Return visit needed",
] as const;

export type HistoryEntry = {
  id:number; at:number; author:string; trade:string; body:string;
  system:boolean; blocked:boolean; previousCustomer:boolean;
};
export type HistoryPage = {entries:HistoryEntry[];before:number|null};
