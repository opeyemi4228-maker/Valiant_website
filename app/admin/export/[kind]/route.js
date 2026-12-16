import { audit, authorize } from "@/lib/admin/auth";
import { listChoirs, listMembers, listMessages } from "@/lib/admin/data";
import { MEMBER_STATUSES } from "@/lib/admin/roles";
import { listDuesPayers, listTransactions } from "@/lib/admin/platform";

const naira = (kobo) => (Number(kobo ?? 0) / 100).toFixed(2);

const KINDS = {
  members: {
    permission: "members.export",
    load: async (admin, params) =>
      (
        await listMembers(
          admin,
          { q: params.get("q") ?? "", state: params.get("state") ?? "", status: params.get("status") ?? "", nin: params.get("nin") ?? "" },
          { all: true }
        )
      ).rows,
    columns: [
      ["Reference", "reference"],
      ["Name", "name"],
      ["Phone", "phone"],
      ["Age", "age"],
      ["Occupation", "occupation"],
      ["State", "state"],
      ["LGA", "lga"],
      ["Ward", "ward"],
      ["Polling unit", "pollingUnit"],
      ["Polling unit code", "pollingUnitCode"],
      ["Registered with", (r) => (r.registration === "nin" ? "NIN" : "Details")],
      ["NIN last 4", "ninLast4"],
      ["NIN matched with NIMC", (r) => (r.hasNin ? (r.ninVerified ? "Yes" : "No") : "")],
      ["Status", (r) => MEMBER_STATUSES[r.status]?.label],
      ["Status note", "statusNote"],
      ["Reviewed by", "reviewer"],
      ["Joined", "receivedAt"],
    ],
  },
  messages: {
    permission: "messages.view",
    load: () => listMessages(),
    columns: [
      ["Name", "name"],
      ["Email", "email"],
      ["Phone", "phone"],
      ["Topic", "topic"],
      ["Message", "message"],
      ["Received", "receivedAt"],
      ["Handled", "handledAt"],
      ["Handled by", "handler"],
    ],
  },
  transactions: {
    permission: "money.view",
    load: (admin, params) => listTransactions({ kind: params.get("kind") ?? "", status: params.get("status") ?? "", q: params.get("q") ?? "" }, { all: true }),
    columns: [
      ["When", "at"],
      ["Kind", "kind"],
      ["Amount (NGN)", (r) => naira(r.amount)],
      ["Status", "status"],
      ["Settled", "settledAt"],
      ["Note", "note"],
      ["Member reference", (r) => r.member?.reference ?? ""],
      ["Member name", (r) => r.member?.name ?? ""],
      ["Member phone", (r) => r.member?.phone ?? ""],
      ["State", (r) => r.member?.state ?? ""],
      ["Reference", "reference"],
      ["Provider reference", "providerRef"],
    ],
  },
  dues: {
    permission: "money.view",
    load: (admin, params) => listDuesPayers(params.get("period") ?? undefined),
    columns: [
      ["Month", "period"],
      ["Member reference", "reference"],
      ["Name", "name"],
      ["Phone", "phone"],
      ["State", "state"],
      ["LGA", "lga"],
      ["Ward", "ward"],
      ["Amount (NGN)", (r) => r.naira.toFixed(2)],
      ["Paid", "paidAt"],
    ],
  },
  choirs: {
    permission: "choirs.view",
    load: () => listChoirs(),
    columns: [
      ["Reference", "reference"],
      ["Choir", "choirName"],
      ["Church", "church"],
      ["Denomination", "denomination"],
      ["Town", "town"],
      ["Members", "members"],
      ["Supervisor", "supervisorName"],
      ["Supervisor phone", "supervisorPhone"],
      ["Supervisor email", "supervisorEmail"],
      ["Video", "videoUrl"],
      ["Received", "receivedAt"],
    ],
  },
};

/* Quote every cell, and defuse anything a spreadsheet would run as a formula. */
const cell = (value) => {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};

export async function GET(request, { params }) {
  const { kind } = await params;
  const spec = KINDS[kind];
  if (!spec) return new Response("Not found.", { status: 404 });
  const admin = await authorize(spec.permission);
  if (!admin) return new Response("You don't have permission to export this.", { status: 403 });

  const query = new URL(request.url).searchParams;
  const rows = await spec.load(admin, query);
  const value = (row, key) => (typeof key === "function" ? key(row) : row[key]);
  const csv = [
    spec.columns.map(([h]) => cell(h)).join(","),
    ...rows.map((r) => spec.columns.map(([, k]) => cell(value(r, k))).join(",")),
  ].join("\r\n");

  audit(admin.id, `export.${kind}`, null, { rows: rows.length, filters: Object.fromEntries(query) });
  const date = new Date().toISOString().slice(0, 10);
  const area = admin.role === "coordinator" ? `-${admin.state.toLowerCase().replace(/\W+/g, "-")}` : "";

  return new Response("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="valiant-${kind}${area}-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
