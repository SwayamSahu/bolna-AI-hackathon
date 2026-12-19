"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { cx } from "./ui";

const LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/patients/new", label: "Add patient" },
  { href: "/test-agent", label: "Test voice agent" },
  { href: "/settings", label: "Settings" },
];

export function NavLinks() {
  return (
    <Suspense fallback={<Links path="" />}>
      <ActiveLinks />
    </Suspense>
  );
}

function ActiveLinks() {
  return <Links path={usePathname()} />;
}

function Links({ path }: { path: string }) {
  return (
    <nav className="-mx-1 flex min-w-0 gap-1 overflow-x-auto text-sm" aria-label="Main">
      {LINKS.map((l) => {
        const active = path === l.href || (l.href !== "/dashboard" && path.startsWith(l.href));
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={cx("whitespace-nowrap rounded-md px-2.5 py-1.5", active ? "bg-slate-100 font-medium text-slate-900" : "text-slate-600 hover:bg-slate-50")}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
