/**
 * Who may do what in the dashboard. Shared by server checks and the UI, so a
 * button is only shown to someone the server would let press it.
 *
 * Coordinators work within one state: every member query they make is
 * filtered to it on the server, whatever the browser asks for.
 */

export const ROLES = {
  super_admin: { label: "Super admin", note: "Everything, including the team and the activity log" },
  admin: { label: "Admin", note: "All members, verification, messages and choir entries" },
  coordinator: { label: "State coordinator", note: "Members in one state, and their verification" },
};

const GRANTS = {
  "members.view": ["super_admin", "admin", "coordinator"],
  "members.review": ["super_admin", "admin", "coordinator"],
  "members.export": ["super_admin", "admin", "coordinator"],
  "messages.view": ["super_admin", "admin"],
  "choirs.view": ["super_admin", "admin"],
  "moderation.manage": ["super_admin", "admin", "coordinator"],
  "team.manage": ["super_admin"],
  "leaders.manage": ["super_admin"],
  "audit.view": ["super_admin"],
  // The app's money and how it is used: wallets, dues, causes, sign-ins, posts and chats.
  "money.view": ["super_admin"],
  "app.view": ["super_admin"],
};

export function can(admin, permission) {
  return Boolean(admin && GRANTS[permission]?.includes(admin.role));
}

export const MEMBER_STATUSES = {
  pending: { label: "Pending", tone: "bg-amber-50 text-amber-800 ring-amber-200" },
  verified: { label: "Verified", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  rejected: { label: "Rejected", tone: "bg-flame/10 text-flame ring-flame/25" },
};
