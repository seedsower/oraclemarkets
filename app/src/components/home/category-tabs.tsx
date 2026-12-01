import Link from "next/link";

export interface HomeTab {
  key: string;
  label: string;
  href: string;
}

/** The category row under the header; scrolls sideways on phones. */
export function CategoryTabs({ tabs, active }: { tabs: HomeTab[]; active: string }) {
  return (
    <nav aria-label="Categories" className="border-b border-line">
      <ul className="max-w-[1240px] mx-auto px-[16px] md:px-[32px] flex gap-[4px] overflow-x-auto no-scrollbar">
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <li key={t.key} className="shrink-0">
              <Link
                href={t.href}
                scroll={false}
                aria-current={on ? "page" : undefined}
                className={`block px-[10px] py-[12px] text-[14px] border-b-2 -mb-px transition-colors ${
                  on
                    ? "border-text-hi text-text-hi font-medium"
                    : "border-transparent text-muted hover:text-text-hi"
                }`}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
