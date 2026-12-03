import type { ReactNode } from "react";
import { Logo } from "@/components/ui/logo";

export type TermsSection = { id: string; title: string; body: ReactNode };

export function P({ children }: { children: ReactNode }) {
  return <p className="mt-2.5 first:mt-0">{children}</p>;
}

export function Points({ children }: { children: ReactNode }) {
  return <ul className="mt-2.5 list-disc space-y-1.5 pl-5 first:mt-0">{children}</ul>;
}

/**
 * The page a set of terms is read on. Plain, printable, and open to anybody:
 * a customer has to be able to read what they are agreeing to before they
 * are anywhere near a button.
 */
export function TermsPage({ title, lead, version, sections, other, testId }: { title: string; lead: ReactNode; version: string; sections: TermsSection[]; other: { href: string; label: string }; testId: string }) {
  return (
    <main className="min-h-dvh bg-zinc-50 px-4 py-8 sm:py-12" data-testid={testId}>
      <article className="mx-auto w-full max-w-[720px] rounded-[28px] bg-white p-6 shadow-[0_0_0_1px_rgb(24_24_27/0.05)] sm:p-10">
        <Logo />
        <h1 className="mt-7 text-[28px] font-semibold leading-tight tracking-tight text-zinc-900">{title}</h1>
        <div className="mt-2.5 text-[15px] leading-relaxed text-zinc-600">{lead}</div>
        <nav aria-label="Sections" className="mt-6 rounded-2xl bg-zinc-50 p-4 ring-1 ring-inset ring-zinc-200">
          <ol className="grid gap-x-6 gap-y-1.5 text-[13.5px] sm:grid-cols-2">
            {sections.map((section, index) => (
              <li key={section.id}>
                <a href={`#${section.id}`} className="text-zinc-700 underline-offset-2 hover:text-zinc-900 hover:underline">
                  {index + 1}. {section.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        {sections.map((section, index) => (
          <section key={section.id} id={section.id} className="mt-8 scroll-mt-6">
            <h2 className="text-[18px] font-semibold tracking-tight text-zinc-900">
              {index + 1}. {section.title}
            </h2>
            <div className="mt-2.5 text-[14.5px] leading-relaxed text-zinc-700">{section.body}</div>
          </section>
        ))}
        <footer className="mt-10 border-t border-zinc-100 pt-5 text-[13px] leading-relaxed text-zinc-500">
          <p>Version of {version}. The version you agreed to is the one that applies to your job.</p>
          <p className="mt-1.5">
            <a href={other.href} className="font-medium text-brand-700 underline underline-offset-2">
              {other.label}
            </a>
          </p>
        </footer>
      </article>
    </main>
  );
}
