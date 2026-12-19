"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const INTERVAL_MS = 3000;
const MAX_DURATION_MS = 15 * 60_000;

/**
 * While calls are active, asks the server to reconcile them (authoritative Bolna fetch,
 * also a fallback for missed webhooks) and refreshes the page when anything changes.
 */
export function ActiveCallsRefresher({ attemptIds }: { attemptIds: string[] }) {
  const router = useRouter();
  const key = attemptIds.join(",");
  const startedAt = useRef(0);
  const [stalled, setStalled] = useState(false);

  useEffect(() => {
    if (!key) return;
    const ids = key.split(",");
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    startedAt.current = Date.now();

    async function tick() {
      if (cancelled) return;
      if (Date.now() - startedAt.current > MAX_DURATION_MS) {
        setStalled(true);
        return;
      }
      let changed = false;
      try {
        const results = await Promise.all(
          ids.map(async (id) => {
            const res = await fetch(`/api/calls/${id}/refresh`, { method: "POST", cache: "no-store" });
            if (!res.ok) throw new Error(String(res.status));
            return (await res.json()) as { changed: boolean };
          }),
        );
        changed = results.some((r) => r.changed);
        failures = 0;
      } catch {
        failures += 1;
      }
      if (changed) router.refresh();
      if (!cancelled) timer = setTimeout(tick, INTERVAL_MS * Math.min(1 + failures, 5));
    }
    timer = setTimeout(tick, 1000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, router]);

  if (stalled) {
    return (
      <p className="px-4 py-2 text-xs text-amber-800" role="status">
        Still waiting on a call update.{" "}
        <button className="font-medium underline" onClick={() => router.refresh()}>
          Refresh
        </button>
      </p>
    );
  }
  return <span className="sr-only" role="status">Call status updates automatically.</span>;
}
