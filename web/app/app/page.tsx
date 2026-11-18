import type { Metadata } from "next";
import { Suspense } from "react";
import TekiApp from "@/components/TekiApp";

export const metadata: Metadata = { title: "TEKI" };

export default function AppPage() {
  return (
    <Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-zinc-500">Loading TEKI…</div>}>
      <TekiApp />
    </Suspense>
  );
}
