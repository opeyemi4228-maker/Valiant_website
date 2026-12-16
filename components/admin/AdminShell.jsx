"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, ExternalLink, Flag, History, LayoutGrid, LogOut, Mail, Menu, Music, Network, Search, ShieldCheck, Smartphone, UserCog, Users, Wallet, X } from "lucide-react";
import clsx from "clsx";
import { signOut } from "@/app/admin/actions";
import { can, ROLES } from "@/lib/admin/roles";

const SECTIONS = [
  {
    title: "Workspace",
    items: [
      { label: "Overview", href: "/admin", Icon: LayoutGrid },
      { label: "Members", href: "/admin/members", Icon: Users, badge: "pending", permission: "members.view" },
      { label: "Messages", href: "/admin/messages", Icon: Mail, badge: "unread", permission: "messages.view" },
      { label: "Moderation", href: "/admin/moderation", Icon: Flag, badge: "reports", permission: "moderation.manage" },
      { label: "Choir entries", href: "/admin/choirs", Icon: Music, permission: "choirs.view" },
    ],
  },
  {
    title: "Valiant App",
    items: [
      { label: "Money", href: "/admin/money", Icon: Wallet, permission: "money.view" },
      { label: "App activity", href: "/admin/app", Icon: Smartphone, permission: "app.view" },
    ],
  },
  {
    title: "Administration",
    items: [
      { label: "Team", href: "/admin/team", Icon: ShieldCheck, permission: "team.manage" },
      { label: "Leadership", href: "/admin/leaders", Icon: Network, permission: "leaders.manage" },
      { label: "Activity", href: "/admin/activity", Icon: History, permission: "audit.view" },
      { label: "Your account", href: "/admin/account", Icon: UserCog },
    ],
  },
];

const initials = (name) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

function Sidebar({ admin, counts, onNavigate }) {
  const pathname = usePathname();
  const active = (href) => (href === "/admin" ? pathname === href : pathname.startsWith(href));

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-[72px] items-center gap-3 px-6">
        <span className="grid size-10 place-items-center rounded-xl bg-maroon">
          <Image src="/images/eagle.png" alt="" width={28} height={28} className="size-7 object-contain" />
        </span>
        <div className="leading-tight">
          <p className="font-bold">Valiant Admin</p>
          <p className="text-xs text-stone">{admin.role === "coordinator" ? `${admin.state} chapter` : "The Valiant Movement"}</p>
        </div>
      </div>

      <nav className="mt-2 flex-1 space-y-6 overflow-y-auto px-3 py-2">
        {SECTIONS.map((section) => {
          const items = section.items.filter((i) => !i.permission || can(admin, i.permission));
          if (!items.length) return null;
          return (
            <div key={section.title}>
              <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-stone/80">{section.title}</p>
              <ul className="space-y-1">
                {items.map(({ label, href, Icon, badge }) => {
                  const on = active(href);
                  const n = badge ? counts[badge] : 0;
                  return (
                    <li key={href}>
                      <Link
                        href={href}
                        onClick={onNavigate}
                        aria-current={on ? "page" : undefined}
                        className={clsx(
                          "relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-semibold transition-colors",
                          on ? "bg-ember/12 text-rust" : "text-ink/70 hover:bg-sand/70 hover:text-ink"
                        )}
                      >
                        {on && <span className="absolute -left-3 bottom-2 top-2 w-1 rounded-r-full bg-ember" />}
                        <Icon className="size-[18px]" />
                        <span className="flex-1">{label}</span>
                        {n > 0 && (
                          <span
                            title={badge === "pending" ? `${n} waiting for verification` : badge === "reports" ? `${n} to review` : `${n} not yet handled`}
                            className={clsx("rounded-full px-2 py-0.5 text-xs font-bold tabular-nums", on ? "bg-ember text-ink" : "bg-sand text-rust")}
                          >
                            {n.toLocaleString("en-NG")}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-line/70 p-3">
        <a
          href="/"
          target="_blank"
          rel="noopener"
          className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-semibold text-ink/70 hover:bg-sand/70 hover:text-ink"
        >
          <ExternalLink className="size-[18px]" /> Public website
        </a>
      </div>
    </div>
  );
}

function AccountMenu({ admin }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative ml-auto">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-3 rounded-2xl py-1.5 pl-1.5 pr-3 transition hover:bg-sand/70"
      >
        <span className="grid size-10 place-items-center rounded-full bg-maroon text-sm font-bold text-ember">{initials(admin.name)}</span>
        <span className="hidden text-left leading-tight sm:block">
          <span className="block text-sm font-bold">{admin.name}</span>
          <span className="block text-xs text-stone">
            {ROLES[admin.role].label}
            {admin.state && ` · ${admin.state}`}
          </span>
        </span>
        <ChevronDown className={clsx("hidden size-4 text-stone transition-transform sm:block", open && "rotate-180")} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl bg-white p-2 shadow-[0_20px_60px_-15px_rgba(18,7,5,0.35)] ring-1 ring-line">
          <div className="px-3 py-2.5">
            <p className="truncate text-sm font-bold">{admin.name}</p>
            <p className="truncate text-xs text-stone">{admin.email}</p>
          </div>
          <div className="my-1 h-px bg-line/70" />
          <Link role="menuitem" href="/admin/account" onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-sand/70">
            <UserCog className="size-4" /> Your account
          </Link>
          <form action={signOut}>
            <button role="menuitem" type="submit" className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-flame hover:bg-flame/5">
              <LogOut className="size-4" /> Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

export default function AdminShell({ admin, counts, children }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => setOpen(false), [pathname]);

  const search = (e) => {
    e.preventDefault();
    router.push(`/admin/members?q=${encodeURIComponent(query.trim())}`);
  };

  return (
    <div className="lg:pl-[264px]">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[264px] border-r border-line/70 bg-white lg:block">
        <Sidebar admin={admin} counts={counts} />
      </aside>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button aria-label="Close menu" onClick={() => setOpen(false)} className="absolute inset-0 bg-ink/40 backdrop-blur-sm" />
          <aside className="absolute inset-y-0 left-0 w-[280px] bg-white shadow-2xl">
            <button onClick={() => setOpen(false)} aria-label="Close menu" className="absolute right-3 top-4 grid size-10 place-items-center rounded-xl hover:bg-sand">
              <X className="size-5" />
            </button>
            <Sidebar admin={admin} counts={counts} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <header className="sticky top-0 z-30 flex h-[72px] items-center gap-3 border-b border-line/70 bg-white/85 px-4 backdrop-blur-xl sm:px-8">
        <button onClick={() => setOpen(true)} aria-label="Open menu" className="grid size-10 shrink-0 place-items-center rounded-xl hover:bg-sand lg:hidden">
          <Menu className="size-5" />
        </button>
        <form onSubmit={search} role="search" className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-stone" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search members"
            aria-label="Search members by name, phone or reference"
            className="w-full rounded-xl border border-line/80 bg-[#f6f2ed] py-2.5 pl-10 pr-4 text-sm outline-none transition focus:border-ember focus:bg-white focus:ring-4 focus:ring-ember/15"
          />
        </form>
        <AccountMenu admin={admin} />
      </header>

      <main className="px-4 py-8 sm:px-8 sm:py-10">{children}</main>
    </div>
  );
}
