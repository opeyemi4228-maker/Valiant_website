import Link from "next/link";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, CalendarCheck, Download, HeartHandshake, Landmark, Search, Wallet } from "lucide-react";
import clsx from "clsx";
import { requireAdmin } from "@/lib/admin/auth";
import { listTransactions, moneyOverview } from "@/lib/admin/platform";
import { Columns } from "@/components/admin/charts";
import { ButtonLink, Card, EmptyState, fmt, naira, PageTitle, Stat, when } from "@/components/admin/ui";

export const metadata = { title: "Money" };

const KINDS = [
  ["", "All"],
  ["deposit", "Deposits"],
  ["withdrawal", "Withdrawals"],
  ["dues", "Dues"],
  ["gift", "Gifts to causes"],
  ["reward", "Rewards"],
  ["reversal", "Reversals"],
];

const KIND_LABEL = { deposit: "Deposit", withdrawal: "Withdrawal", dues: "Dues", gift: "Gift", reward: "Reward", reversal: "Reversal" };
const STATUS_TONE = {
  success: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  pending: "bg-amber-50 text-amber-800 ring-amber-200",
  failed: "bg-flame/10 text-flame ring-flame/25",
};
const LEVEL = { national: "National", state: "States", lga: "LGAs", ward: "Wards" };

const month = (period) => new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(new Date(`${period}-15T00:00:00Z`));
const monthLong = (period) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${period}-15T00:00:00Z`));

export default async function MoneyPage({ searchParams }) {
  await requireAdmin("money.view");
  const { kind: rawKind = "", status = "", q = "" } = await searchParams;
  const kind = KINDS.some(([k]) => k === rawKind) ? rawKind : "";
  const [m, transactions] = await Promise.all([moneyOverview(), listTransactions({ kind, status, q })]);
  const filters = new URLSearchParams({ ...(kind && { kind }), ...(status && { status }), ...(q && { q }) }).toString();

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageTitle kicker="Valiant App" title="Money" intro="Every naira in the app: what members hold in their wallets, what came in and went out, monthly dues, and gifts to causes.">
        <ButtonLink href={`/admin/export/dues?period=${m.period}`}>
          <Download className="size-4" /> Dues payers ({month(m.period)})
        </ButtonLink>
        <ButtonLink href={`/admin/export/transactions${filters ? `?${filters}` : ""}`} primary>
          <Download className="size-4" /> Export transactions
        </ButtonLink>
      </PageTitle>

      {m.pending?.withdrawals > 0 && (
        <p className="flex items-center gap-3 rounded-2xl bg-amber-50 px-5 py-4 font-semibold text-amber-900 ring-1 ring-amber-200">
          <AlertTriangle className="size-5 shrink-0" />
          {fmt(m.pending.withdrawals)} {m.pending.withdrawals === 1 ? "withdrawal is" : "withdrawals are"} on the way to members&apos; banks ({naira(m.pending.withdrawalsKobo)}).
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Held in wallets"
          Icon={Wallet}
          value={m.wallets ? naira(m.wallets.held) : null}
          note={m.wallets && `${fmt(m.wallets.funded)} of ${fmt(m.wallets.total)} wallets have money in them.`}
        />
        <Stat
          label="Deposits this month"
          Icon={ArrowDownLeft}
          tone="bg-emerald-50 text-emerald-700"
          value={m.flows ? naira(m.flows.deposits_month) : null}
          note={m.flows && `${naira(m.flows.deposits)} from ${fmt(m.flows.depositors)} ${m.flows.depositors === 1 ? "member" : "members"} since launch.`}
        />
        <Stat
          label="Withdrawals this month"
          Icon={ArrowUpRight}
          tone="bg-sand text-ink"
          value={m.flows ? naira(m.flows.withdrawals_month) : null}
          note={m.flows && `${naira(m.flows.withdrawals)} paid out since launch.${m.pending?.failed30 ? ` ${fmt(m.pending.failed30)} failed payments in 30 days.` : ""}`}
        />
        <Stat
          label={`Dues paid, ${monthLong(m.period)}`}
          Icon={CalendarCheck}
          tone="bg-ink text-ember"
          value={m.dues ? fmt(m.dues.payers) : null}
          note={m.dues && `${naira(m.dues.kobo)} this month. ${fmt(m.dues.payersBefore)} paid last month; ${fmt(m.dues.ever)} have ever paid.`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <h2 className="font-bold">Dues subscribers by month</h2>
          <p className="mt-1 text-sm text-stone">Members whose monthly dues were paid from their wallet. Hover a bar for the count.</p>
          <div className="mt-6">
            {m.duesTrend.some((r) => r.payers) ? (
              <Columns rows={m.duesTrend.map((r) => ({ label: month(r.period), count: r.payers }))} unit="payers" />
            ) : (
              <p className="py-12 text-center text-sm text-stone">No dues have been paid yet.</p>
            )}
          </div>
          {m.dues && (
            <p className="mt-4 text-sm text-stone">
              Dues collected since launch: <strong className="text-ink">{naira(m.flows?.dues)}</strong>. Gifts to causes:{" "}
              <strong className="text-ink">{naira(m.flows?.gifts)}</strong>. Rewards paid: <strong className="text-ink">{naira(m.flows?.rewards)}</strong>.
            </p>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <h2 className="flex items-center gap-2 font-bold">
            <Landmark className="size-4 text-rust" /> Treasuries
          </h2>
          <p className="mt-1 text-sm text-stone">Each month&apos;s dues are shared between the ward, LGA, state and national treasuries.</p>
          <ul className="mt-5 divide-y divide-line/60">
            {m.treasuries.map((t) => (
              <li key={t.level} className="flex items-baseline justify-between gap-3 py-3">
                <span className="font-semibold">
                  {LEVEL[t.level]}
                  {t.level !== "national" && <span className="ml-2 text-sm font-normal text-stone">{fmt(t.places)} with funds</span>}
                </span>
                <span className="font-bold tabular-nums">{naira(t.kobo)}</span>
              </li>
            ))}
          </ul>
          {m.accounts !== null && <p className="mt-3 text-sm text-stone">{fmt(m.accounts)} members have their own bank account number for adding money.</p>}
        </Card>
      </div>

      <Card>
        <h2 className="flex items-center gap-2 font-bold">
          <HeartHandshake className="size-4 text-rust" /> Causes
        </h2>
        {m.causes.length ? (
          <ul className="mt-5 grid gap-4 md:grid-cols-2">
            {m.causes.map((c) => {
              const pct = Math.min(100, Math.round((c.raised / c.goal) * 100));
              return (
                <li key={c.id} className={clsx("rounded-2xl bg-cream/60 p-4 ring-1 ring-line/50", !c.active && "opacity-70")}>
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-semibold">{c.title}</p>
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs font-bold text-stone ring-1 ring-line">{c.active ? c.level : "Closed"}</span>
                  </div>
                  <div className="mt-3 h-2 rounded-full bg-[#f3ece4]">
                    <div className="h-full rounded-full bg-ember" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="mt-2 text-sm text-stone">
                    <strong className="text-ink">{naira(c.raised)}</strong> of {naira(c.goal)} ({pct}%) from {fmt(c.donors)} {c.donors === 1 ? "donor" : "donors"}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-stone">No causes yet.</p>
        )}
      </Card>

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">Transactions</h2>
            <p className="text-sm text-stone">The latest 60 that match. Export for the full list.</p>
          </div>
          <form className="relative w-full sm:w-80">
            {kind && <input type="hidden" name="kind" value={kind} />}
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-stone" />
            <input
              name="q"
              defaultValue={q}
              placeholder="Name, phone or reference"
              aria-label="Search transactions"
              className="w-full rounded-xl bg-white py-2.5 pl-10 pr-4 text-sm ring-1 ring-line outline-none focus:ring-2 focus:ring-ember"
            />
          </form>
        </div>

        <nav aria-label="Kind of transaction" className="flex flex-wrap gap-1 rounded-xl bg-white p-1 ring-1 ring-line/60 sm:w-fit">
          {KINDS.map(([k, label]) => (
            <Link
              key={k || "all"}
              href={`/admin/money?${new URLSearchParams({ ...(k && { kind: k }), ...(q && { q }) })}`}
              aria-current={kind === k ? "page" : undefined}
              className={clsx("rounded-lg px-3.5 py-2 text-sm font-bold transition", kind === k ? "bg-ink text-white" : "text-stone hover:text-ink")}
            >
              {label}
            </Link>
          ))}
        </nav>

        {transactions.length ? (
          <div className="overflow-x-auto rounded-[1.5rem] bg-white ring-1 ring-line/60">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-line/60 text-xs uppercase tracking-[0.12em] text-stone">
                <tr>
                  <th className="px-4 py-3.5 font-bold">When</th>
                  <th className="px-4 py-3.5 font-bold">Member</th>
                  <th className="px-4 py-3.5 font-bold">Kind</th>
                  <th className="px-4 py-3.5 text-right font-bold">Amount</th>
                  <th className="px-4 py-3.5 font-bold">Status</th>
                  <th className="px-4 py-3.5 font-bold">Reference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {transactions.map((t) => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap px-4 py-3.5 text-stone">{when(t.at)}</td>
                    <td className="px-4 py-3.5">
                      {t.member ? (
                        <Link href={`/admin/members?q=${encodeURIComponent(t.member.reference)}`} className="font-semibold hover:underline">
                          {t.member.name || t.member.reference}
                          <span className="block text-xs font-normal text-stone">
                            {t.member.reference}
                            {t.member.state && ` · ${t.member.state}`}
                          </span>
                        </Link>
                      ) : (
                        <span className="text-stone">Deleted account</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      {KIND_LABEL[t.kind] ?? t.kind}
                      {t.note && <span className="block text-xs text-stone">{t.note}</span>}
                    </td>
                    <td className={clsx("whitespace-nowrap px-4 py-3.5 text-right font-bold tabular-nums", t.amount > 0 ? "text-emerald-700" : "text-ink")}>
                      {t.amount > 0 ? "+" : "−"}
                      {naira(Math.abs(t.amount))}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-bold capitalize ring-1", STATUS_TONE[t.status])}>{t.status}</span>
                    </td>
                    <td className="max-w-[12rem] truncate px-4 py-3.5 font-mono text-xs text-stone" title={t.reference}>
                      {t.reference}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState Icon={Wallet} title="No transactions" body={q || kind ? "Nothing matches. Try another search or kind." : "Wallet activity from the app appears here."} />
        )}
      </section>
    </div>
  );
}
