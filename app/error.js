"use client";

import Link from "next/link";
import { Sunrise } from "@/components/PageHero";

export default function SiteError({ reset }) {
  return (
    <section className="grain relative isolate flex min-h-svh items-center overflow-hidden bg-ink text-white">
      <Sunrise />
      <div className="container-x py-40">
        <p className="eyebrow flex items-center gap-3 text-ember">
          <span className="h-px w-8 bg-current" />
          Something went wrong
        </p>
        <h1 className="display mt-6 text-[clamp(2.6rem,7vw,6.5rem)]">
          A brief
          <br />
          <span className="text-ember">setback.</span>
        </h1>
        <p className="mt-6 max-w-md text-lg text-white/70">This page didn&apos;t load properly. Please try again; if it keeps happening, contact us.</p>
        <div className="mt-10 flex flex-wrap gap-3">
          <button onClick={reset} className="rounded-full bg-ember px-6 py-3.5 text-[15px] font-extrabold text-ink transition-transform hover:-translate-y-0.5">
            Try again
          </button>
          <Link href="/" className="rounded-full px-6 py-3.5 text-[15px] font-bold ring-1 ring-white/25 hover:bg-white/10">
            Back to home
          </Link>
        </div>
      </div>
    </section>
  );
}
