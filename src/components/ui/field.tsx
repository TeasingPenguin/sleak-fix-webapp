"use client";

import type { InputHTMLAttributes, ReactNode, Ref, TextareaHTMLAttributes } from "react";
import { useId } from "react";
import { cn } from "@/lib/cn";

const CONTROL =
  "w-full rounded-xl bg-white px-3.5 text-zinc-900 shadow-sm ring-1 ring-inset ring-zinc-200 transition-shadow placeholder:text-zinc-400 " +
  "hover:ring-zinc-300 focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-zinc-50 disabled:text-zinc-500 " +
  "aria-[invalid=true]:ring-red-400 aria-[invalid=true]:focus:ring-red-500";

type FieldShell = {
  label?: ReactNode;
  /** Shown under the control in grey. */
  hint?: ReactNode;
  /** Shown under the control in red, and replaces the hint. */
  error?: string;
  optional?: boolean;
  className?: string;
};

/** Label, control and message wired together for screen readers. */
export function Field({ label, hint, error, optional, className, children }: FieldShell & { children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode }) {
  const id = useId();
  const messageId = `${id}-msg`;
  const message = error || hint;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={id} className="flex items-baseline justify-between text-[13px] font-medium text-zinc-800">
          <span>{label}</span>
          {optional && <span className="text-xs font-normal text-zinc-400">Optional</span>}
        </label>
      )}
      {children({ id, describedBy: message ? messageId : undefined, invalid: Boolean(error) })}
      {message && (
        <p id={messageId} role={error ? "alert" : undefined} className={cn("text-xs leading-snug", error ? "text-red-600" : "text-zinc-500")}>
          {message}
        </p>
      )}
    </div>
  );
}

export type TextFieldProps = FieldShell & Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "prefix"> & { ref?: Ref<HTMLInputElement>; inputClassName?: string; prefix?: ReactNode; suffix?: ReactNode };

export function TextField({ label, hint, error, optional, className, inputClassName, prefix, suffix, ...props }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {({ id, describedBy, invalid }) => (
        <div className="relative">
          {prefix && <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-zinc-500">{prefix}</span>}
          <input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className={cn(CONTROL, "h-11", prefix && "pl-8", suffix && "pr-10", inputClassName)}
            {...props}
          />
          {suffix && <span className="absolute inset-y-0 right-1.5 flex items-center">{suffix}</span>}
        </div>
      )}
    </Field>
  );
}

export type TextAreaProps = FieldShell & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className"> & { ref?: Ref<HTMLTextAreaElement> };

export function TextArea({ label, hint, error, optional, className, rows = 4, ...props }: TextAreaProps) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {({ id, describedBy, invalid }) => (
        <textarea id={id} rows={rows} aria-describedby={describedBy} aria-invalid={invalid} className={cn(CONTROL, "resize-y py-2.5 leading-relaxed")} {...props} />
      )}
    </Field>
  );
}

/** A row of pill choices where exactly one (or none) is picked. */
export function ChoiceChips<T extends string>({
  value,
  onChange,
  options,
  label,
  error,
  allowNone = false,
  className,
  size = "md",
}: {
  value: T | null;
  onChange: (value: T | null) => void;
  options: { value: T; label: ReactNode; hint?: string }[];
  label?: ReactNode;
  error?: string;
  /** Tapping the selected chip again clears it. */
  allowNone?: boolean;
  className?: string;
  size?: "sm" | "md";
}) {
  const id = useId();
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label && (
        <span id={id} className="text-[13px] font-medium text-zinc-800">
          {label}
        </span>
      )}
      <div role="radiogroup" aria-labelledby={label ? id : undefined} className="flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              title={option.hint}
              onClick={() => onChange(selected && allowNone ? null : option.value)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full font-medium ring-1 ring-inset transition-colors",
                size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm",
                selected ? "bg-zinc-900 text-white ring-zinc-900" : "bg-white text-zinc-700 ring-zinc-200 hover:bg-zinc-50 hover:ring-zinc-300",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
