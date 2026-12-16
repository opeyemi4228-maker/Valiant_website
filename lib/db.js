/**
 * The Neon Postgres connection. Queries go over HTTP, which suits serverless
 * functions: no socket to keep open, no pool to exhaust under heavy traffic.
 * The schema lives in scripts/db-setup.mjs.
 */

import "server-only";
import { neon, neonConfig } from "@neondatabase/serverless";

/**
 * No request waits on the database forever: a query that hasn't answered in
 * 25 seconds (a network fault, a stuck compute) fails, and the route answers
 * 503 so phones back off. The database itself also stops any statement
 * after 30 seconds (statement_timeout, set on the database).
 */
const QUERY_TIMEOUT_MS = 25_000;
neonConfig.fetchFunction = (url, init = {}) => {
  const timeout = AbortSignal.timeout(QUERY_TIMEOUT_MS);
  return fetch(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
};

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
