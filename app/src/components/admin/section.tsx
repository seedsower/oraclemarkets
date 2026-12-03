import type { ReactNode } from "react";

/** One block of the admin page: titled card with a one-line purpose and an optional count. */
export function AdminSection(p: {
  id: string;
  title: string;
  description?: ReactNode;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section
      id={p.id}
      aria-labelledby={`${p.id}-h`}
      className="scroll-mt-[72px] rounded-xl border border-line bg-surface/40"
    >
      <header className="px-[18px] md:px-[22px] pt-[16px] pb-[12px] border-b border-line">
        <h2 id={`${p.id}-h`} className="flex items-center gap-[10px] text-[17px] text-text-hi">
          {p.title}
          {p.count !== undefined && p.count > 0 && (
            <span className="font-mono text-[11px] text-bg bg-accent rounded-full px-[7px] py-[1px]">
              {p.count}
            </span>
          )}
        </h2>
        {p.description && (
          <p className="mt-[4px] text-[13px] leading-[1.55] text-text-dim max-w-[70ch]">
            {p.description}
          </p>
        )}
      </header>
      <div className="p-[18px] md:p-[22px]">{p.children}</div>
    </section>
  );
}

/** A titled part inside a section (e.g. "Groups" and "Binary markets"). */
export function SubBlock(p: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="[&+&]:mt-[22px] [&+&]:pt-[18px] [&+&]:border-t [&+&]:border-line">
      <div className="flex items-baseline justify-between gap-[12px] mb-[10px]">
        <h3 className="text-[12px] uppercase tracking-[0.08em] text-muted">{p.title}</h3>
        {p.hint && <span className="text-[12px] text-muted">{p.hint}</span>}
      </div>
      {p.children}
    </div>
  );
}

export interface NavItem {
  id: string;
  label: string;
  count?: number;
}

/** Jump links: a sticky list on wide screens, a scrolling row on phones. */
export function AdminNav({ items }: { items: NavItem[] }) {
  return (
    <nav aria-label="Admin sections" className="lg:sticky lg:top-[24px]">
      <ul className="flex lg:flex-col gap-[4px] overflow-x-auto no-scrollbar -mx-[4px] px-[4px]">
        {items.map((i) => (
          <li key={i.id} className="shrink-0">
            <a
              href={`#${i.id}`}
              className="flex items-center justify-between gap-[10px] rounded-md px-[10px] py-[7px] text-[14px] text-text-dim hover:text-text-hi hover:bg-surface"
            >
              {i.label}
              {!!i.count && (
                <span className="font-mono text-[11px] text-accent tabular-nums">{i.count}</span>
              )}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="text-[13px] text-muted">{children}</p>
);
