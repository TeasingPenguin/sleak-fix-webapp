"use client";

import { CalendarCheck, CalendarClock, CalendarPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/client/api";
import { useAction } from "@/lib/client/use-action";
import { cn } from "@/lib/cn";
import { addDays, ukDay } from "@/lib/late";
import type { StartDTO } from "@/lib/types";
import { visitWords } from "@/lib/visit";
import { Button } from "../ui/button";

const CALENDAR = "inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-50 px-3.5 text-[13px] font-medium text-emerald-900 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-100";

/**
 * Agreeing when the tradesman arrives, for either side. One suggests a day and
 * time; the other agrees or suggests another. Once the job is booked in too,
 * either can save it to their calendar. Only a date and time are ever sent.
 */
export function StartDate({ start, notBefore, other, url, refresh, readOnly = false, className }: { start: StartDTO; notBefore: string | null; other: string; url: string; refresh: () => unknown; readOnly?: boolean; className?: string }) {
  const { pending, run } = useAction(refresh);
  const [today] = useState(() => ukDay(Date.now()));
  const [changing, setChanging] = useState(false);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  // Agreed before there were times: the day stands, and a time still has to be settled.
  const noTime = start.on !== null && start.time === null;
  const min = notBefore && notBefore > today ? notBefore : today;
  const theirs = start.on !== null && start.time !== null && !start.agreed && !start.yours;
  const picking = !readOnly && (changing || start.on === null);

  const suggest = async (event: FormEvent) => {
    event.preventDefault();
    if (!day || !time) return;
    if (await run("suggest", () => api(url, { body: { action: "suggest", startOn: day, startTime: time } }), "Sent")) {
      setChanging(false);
      setDay("");
      setTime("");
    }
  };

  return (
    <div className={cn("rounded-2xl bg-white p-4 ring-1 ring-inset", theirs || (start.on === null && !readOnly) ? "ring-amber-300" : "ring-zinc-200", className)} data-testid="start-date" data-state={start.agreed ? "agreed" : start.on === null ? "none" : start.yours ? "waiting" : "answer"}>
      <p className="flex items-center gap-2 text-[14px] font-semibold text-zinc-900">
        {start.agreed ? <CalendarCheck className="size-4 shrink-0 text-emerald-600" /> : <CalendarClock className="size-4 shrink-0 text-zinc-500" />}
        {start.on === null ? "What day and time should the tradesman arrive?" : start.agreed ? `${noTime ? "Starts" : "Arriving"} ${visitWords(start.on, start.time)}` : start.yours ? `You suggested ${visitWords(start.on, start.time)}` : `${other} suggested ${visitWords(start.on, start.time)}`}
      </p>
      <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-600">
        {start.agreed
          ? noTime
            ? "You've agreed the day. Suggest it again with an arrival time to get reminders."
            : start.calendar
              ? "It's booked. You'll both get a text confirming it, then reminders 1 hour and 10 minutes before. If you suggest another time, this one is cancelled."
              : "You've both agreed this. It's booked once the tradesman presses Book it in. If you suggest another time, this one is cancelled."
          : start.on === null
            ? `Suggest a day and arrival time. ${other} can agree or suggest another.`
            : start.yours
              ? `Waiting for ${other.toLowerCase()} to agree or suggest another time.`
              : "Agree to this, or suggest another time."}
      </p>
      {start.calendar && (
        <div className="mt-3 flex flex-wrap gap-2" data-testid="add-to-calendar">
          <a href={start.calendar.google} target="_blank" rel="noreferrer" className={CALENDAR} data-testid="calendar-google">
            <CalendarPlus className="size-4" />
            Google Calendar
          </a>
          <a href={start.calendar.file} className={CALENDAR} data-testid="calendar-file">
            <CalendarPlus className="size-4" />
            Apple, Outlook or other
          </a>
        </div>
      )}
      {!readOnly && !picking && (
        <div className="mt-3 flex flex-wrap gap-2">
          {theirs && start.on && start.time && (
            <Button variant="primary" size="sm" className="h-9 px-3.5" loading={pending === "agree"} disabled={start.on < min} onClick={() => void run("agree", () => api(url, { body: { action: "agree", startOn: start.on, startTime: start.time } }), "Visit agreed")} data-testid="start-agree">
              Agree to this time
            </Button>
          )}
          <Button variant="secondary" size="sm" className="h-9 px-3.5" disabled={pending !== null} onClick={() => setChanging(true)} data-testid="start-change">
            {start.agreed ? "Change the time" : "Suggest another time"}
          </Button>
        </div>
      )}
      {picking && (
        <form onSubmit={suggest} className="mt-3 flex flex-wrap gap-2">
          <input
            type="date"
            aria-label="Arrival day"
            required
            min={min}
            max={addDays(today, 365)}
            value={day}
            onChange={(event) => setDay(event.target.value)}
            className="h-10 min-w-0 flex-1 rounded-xl bg-white px-3 text-base text-zinc-900 outline-none ring-1 ring-inset ring-zinc-300 focus:ring-2 focus:ring-brand-500"
            data-testid="start-day"
          />
          <input
            type="time"
            aria-label="Arrival time"
            required
            value={time}
            onChange={(event) => setTime(event.target.value.slice(0, 5))}
            className="h-10 w-32 rounded-xl bg-white px-3 text-base text-zinc-900 outline-none ring-1 ring-inset ring-zinc-300 focus:ring-2 focus:ring-brand-500"
            data-testid="start-time"
          />
          <Button type="submit" variant="primary" size="sm" className="h-10 px-3.5" loading={pending === "suggest"} disabled={!day || !time} data-testid="start-suggest">
            Suggest
          </Button>
          {changing && (
            <Button variant="ghost" size="sm" className="h-10" onClick={() => setChanging(false)}>
              Cancel
            </Button>
          )}
        </form>
      )}
    </div>
  );
}
