"use client";

import { useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";

/**
 * A row of boxes for a short code: four for a tradesman's PIN, six for a code
 * sent by text or email. Typing moves along, Backspace moves back, and a
 * pasted or auto-filled code fills every box at once.
 */
export function PinInput({
  value,
  onChange,
  onComplete,
  disabled,
  invalid,
  label,
  length = 4,
  idPrefix = "pin",
  autoFocus = true,
  size = "lg",
  otp = true,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Called with the whole code as soon as the last digit goes in. */
  onComplete: (pin: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  label: string;
  /** How many digits. */
  length?: number;
  /** The start of each box's test id: `pin-0`, `pin-1`… */
  idPrefix?: string;
  autoFocus?: boolean;
  /** `md` fits six boxes across a phone. */
  size?: "lg" | "md";
  /** Whether a phone may offer to fill it in from a text it has just received. */
  otp?: boolean;
}) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");
  const last = length - 1;

  const apply = (next: string, focusIndex: number) => {
    const clean = next.replace(/\D/g, "").slice(0, length);
    onChange(clean);
    boxes.current[Math.min(last, focusIndex)]?.focus();
    if (clean.length === length) onComplete(clean);
  };

  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace") {
      event.preventDefault();
      if (digits[index]) apply(value.slice(0, index), index);
      else if (index > 0) apply(value.slice(0, index - 1), index - 1);
    } else if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      boxes.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < last) {
      event.preventDefault();
      boxes.current[index + 1]?.focus();
    }
  };

  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, length);
    if (pasted) apply(pasted, pasted.length);
  };

  return (
    <div role="group" aria-label={label} className={cn("flex justify-center", size === "lg" ? "gap-3" : "gap-1.5 sm:gap-2")} onPaste={onPaste}>
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(node) => {
            boxes.current[index] = node;
          }}
          data-testid={`${idPrefix}-${index}`}
          aria-label={`Digit ${index + 1} of ${length}`}
          aria-invalid={invalid}
          inputMode="numeric"
          pattern="[0-9]*"
          // The first box takes a one-time-code or password-manager fill of the whole code.
          autoComplete={index === 0 && otp ? "one-time-code" : "off"}
          maxLength={index === 0 ? length : 1}
          disabled={disabled}
          autoFocus={autoFocus && index === 0}
          value={digit}
          onFocus={(event) => event.target.select()}
          onKeyDown={onKeyDown(index)}
          onChange={(event) => {
            const typed = event.target.value.replace(/\D/g, "");
            if (!typed) return;
            // More than one character means a paste or autofill landed in this box.
            if (typed.length > 1) apply(typed, typed.length);
            else apply(value.slice(0, index) + typed, index + 1);
          }}
          className={cn(
            "bg-white text-center font-mono font-semibold text-zinc-900 caret-brand-500 shadow-sm ring-1 ring-inset transition-all duration-150",
            "focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-zinc-50 disabled:text-zinc-400",
            size === "lg" ? "size-16 rounded-2xl text-[28px]" : "h-12 w-10 rounded-xl text-[22px] sm:w-11",
            invalid ? "ring-red-400" : digit ? "ring-zinc-400" : "ring-zinc-200",
          )}
          style={{ fontSize: size === "lg" ? 28 : 22 }}
        />
      ))}
    </div>
  );
}
