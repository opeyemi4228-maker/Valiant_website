/**
 * Creates a Super admin (or resets one's password), for the first sign-in or
 * when every Super admin is locked out. Everyone else is added from the Team
 * page inside the dashboard.
 *
 *   npm run admin:create -- you@example.com "Your Name"
 *
 * Prints a temporary password once; it must be changed at first sign-in.
 */

import { neon } from "@neondatabase/serverless";
import { hashPassword, temporaryPassword } from "../lib/admin/password.mjs";

const [email, ...nameParts] = process.argv.slice(2);
const name = nameParts.join(" ").trim();

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !name) {
  console.error('Usage: npm run admin:create -- you@example.com "Your Name"');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set. Put it in .env.local.");
  process.exit(1);
}

const sql = neon(process.env.DATABASE_URL);
const password = temporaryPassword();
const hash = await hashPassword(password);

const [row] = await sql`
  insert into admins (email, name, role, password_hash, must_change_password, active)
  values (${email.toLowerCase()}, ${name}, 'super_admin', ${hash}, true, true)
  on conflict (email) do update
    set role = 'super_admin', state = null, password_hash = excluded.password_hash,
        must_change_password = true, active = true
  returning id, (xmax = 0) as created`;

await sql`delete from admin_sessions where admin_id = ${row.id}`;
await sql`insert into audit_log (admin_id, action, target) values (null, ${row.created ? "admin.created_by_script" : "admin.reset_by_script"}, ${email.toLowerCase()})`;

console.log(`\n${row.created ? "Created" : "Reset"} Super admin ${email.toLowerCase()}.`);
console.log(`Temporary password: ${password}`);
console.log("Sign in at /admin/login. You'll be asked to choose a new password.\n");
