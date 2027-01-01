import { formatIsoDay } from "./format";

/**
 * An arranged visit: a day and an arrival time, as a clock on a wall in the UK
 * shows them. Everything that has to know the actual moment (reminders, a
 * calendar entry) works it out here, so summer time is dealt with once.
 */

/** A time of day, `HH:MM`, on the 24-hour clock. */
export const isClockTime = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

const LONDON = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

/** How far ahead of UTC a clock in London is at a moment, in milliseconds. */
function londonOffset(at: number): number {
  const part = Object.fromEntries(LONDON.formatToParts(at).map((p) => [p.type, p.value]));
  return Date.parse(`${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:00Z`) - Math.floor(at / 60_000) * 60_000;
}

/** The moment a UK day and time stand for. */
export function ukMoment(day: string, time: string): number {
  const asIfUtc = Date.parse(`${day}T${time}:00Z`);
  // Worked out twice: near a clock change the first answer can fall on the wrong side of it.
  return asIfUtc - londonOffset(asIfUtc - londonOffset(asIfUtc));
}

/** "Tue 8 Dec at 09:00". */
export const visitWords = (day: string, time: string | null): string => `${formatIsoDay(day)}${time ? ` at ${time}` : ""}`;

/** How long a visit is put in a calendar for. It marks when they arrive, not how long the job takes. */
export const VISIT_MINUTES = 60;

export type CalendarEntry = { minutes?: number; uid: string; at: number; changedAt: number; title: string; details: string; location: string };

/** `20261208T090000Z`, which both Google and calendar files use. */
const stamp = (at: number): string => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, "");

/** A page in Google Calendar with the visit filled in, for them to save. Nothing is sent to Google unless they press it. */
export function googleCalendarUrl(entry: CalendarEntry): string {
  const query = new URLSearchParams({
    action: "TEMPLATE",
    text: entry.title,
    dates: `${stamp(entry.at)}/${stamp(entry.at + (entry.minutes ?? VISIT_MINUTES) * 60_000)}`,
    details: entry.details,
    location: entry.location,
  });
  return `https://calendar.google.com/calendar/render?${query.toString()}`;
}

/** Text as a calendar file wants it. A line break would otherwise start a new field, which is how one could be slipped in. */
const escaped = (text: string): string =>
  text
    .replace(/\\/g, "\\\\")
    .replace(/\r\n?|\n/g, "\\n")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/([,;])/g, "\\$1");

/** Lines are at most 75 bytes; a longer one carries on after a break and a space. Never cut through a character. */
function folded(line: string): string {
  const out: string[] = [];
  let now = "";
  let bytes = 0;
  for (const character of line) {
    const size = new TextEncoder().encode(character).length;
    if (bytes + size > 74) {
      out.push(now);
      now = "";
      bytes = 0;
    }
    now += character;
    bytes += size;
  }
  out.push(now);
  return out.join("\r\n ");
}

/** A calendar file, for Apple, Outlook and the rest. The same job keeps the same `uid`, so opening a newer one moves the visit. */
export function calendarFile(entry: CalendarEntry): string {
  return (
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Sleak Fix//Visits//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      `UID:${entry.uid}`,
      `SEQUENCE:${Math.floor(entry.changedAt / 1000) % 2_000_000_000}`,
      `DTSTAMP:${stamp(entry.changedAt)}`,
      `DTSTART:${stamp(entry.at)}`,
      `DTEND:${stamp(entry.at + (entry.minutes ?? VISIT_MINUTES) * 60_000)}`,
      `SUMMARY:${escaped(entry.title)}`,
      `DESCRIPTION:${escaped(entry.details)}`,
      `LOCATION:${escaped(entry.location)}`,
      "STATUS:CONFIRMED",
      "END:VEVENT",
      "END:VCALENDAR",
    ]
      .map(folded)
      .join("\r\n") + "\r\n"
  );
}
