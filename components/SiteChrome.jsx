"use client";

import { usePathname } from "next/navigation";

/** The public header and footer step aside for the admin dashboard, which has its own. */
export default function SiteChrome({ children }) {
  const pathname = usePathname();
  return pathname?.startsWith("/admin") ? null : children;
}
