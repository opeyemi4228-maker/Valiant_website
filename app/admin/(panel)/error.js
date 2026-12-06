"use client";

import { RotateCcw } from "lucide-react";

export default function AdminError({ reset }) {
  return (
    <div className="mx-auto grid max-w-lg place-items-center rounded-[1.5rem] bg-white px-6 py-20 text-center ring-1 ring-line/60">
      <p className="text-lg font-bold">This page couldn&apos;t load</p>
      <p className="mt-2 text-stone">Usually the database was briefly out of reach. Try again in a moment.</p>
      <button
        onClick={reset}
        className="mt-6 inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-bold text-white hover:bg-maroon"
      >
        <RotateCcw className="size-4" /> Try again
      </button>
    </div>
  );
}
