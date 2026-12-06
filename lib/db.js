/**
 * The Neon Postgres connection. Queries go over HTTP, which suits serverless
 * functions: no socket to keep open, no pool to exhaust under heavy traffic.
 * The schema lives in scripts/db-setup.mjs.
 */

import "server-only";
import { neon } from "@neondatabase/serverless";

let client;

export function db() {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set.");
    client = neon(url);
  }
  return client;
}

/** The unique constraint a failed insert ran into, if that's why it failed. */
export function violatedConstraint(error) {
  return error?.code === "23505" ? error.constraint ?? "" : null;
}
