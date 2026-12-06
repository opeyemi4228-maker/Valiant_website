/**
 * Server-side checks for the places a member picks. The browser sends names
 * and codes, but nothing it sends is trusted: each one is looked up in the
 * same INEC tables the dropdowns use (public/geo), and what we store is the
 * table's own spelling and code. A forged LGA, ward or polling unit is refused.
 *
 * The tables are traced into the /api/join function by next.config.mjs
 * (outputFileTracingIncludes), so they are on disk in production too.
 */

import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { states } from "@/lib/geography";

const GEO_DIR = path.join(process.cwd(), "public", "geo");
const LGA_CODE = /^[A-Z]{3}-\d{3}$/;

// Parsed tables, kept for the life of the server instance.
const cache = new Map();

async function readTable(file) {
  if (!cache.has(file)) {
    const pending = readFile(path.join(GEO_DIR, file), "utf8")
      .then(JSON.parse)
      .catch((error) => {
        cache.delete(file);
        throw error;
      });
    cache.set(file, pending);
  }
  return cache.get(file);
}

/**
 * Resolves a member's place against INEC's register.
 *
 * Returns { ok: true, place } with canonical values, { ok: false, errors } when
 * something doesn't exist, or { ok: null } if the tables can't be read (the
 * caller then falls back to plain text checks rather than turning members away).
 */
export async function resolvePlace({ state, lga, ward, pollingUnitCode, unitsRequired }) {
  const entry = states.find((s) => s.name === state);
  if (!entry) return { ok: false, errors: { state: "Select your state." } };

  let tree;
  try {
    tree = await readTable(`${entry.slug}.json`);
  } catch (error) {
    console.error("[geo] could not read state table:", error.message);
    return { ok: null };
  }

  const lgaRecord = tree.lgas.find((l) => l.name === lga);
  if (!lgaRecord) return { ok: false, errors: { lga: "Select your LGA from the list." } };
  const wardRecord = lgaRecord.wards.find((w) => w.name === ward);
  if (!wardRecord) return { ok: false, errors: { ward: "Select your ward from the list." } };

  const place = {
    state: entry.name,
    stateCode: tree.code,
    lga: lgaRecord.name,
    ward: wardRecord.name,
    wardCode: wardRecord.code,
    pollingUnit: "",
    pollingUnitCode: "",
  };

  let units = [];
  if (LGA_CODE.test(lgaRecord.code)) {
    try {
      const table = await readTable(path.join("pu", `${lgaRecord.code}.json`));
      units = table[wardRecord.code.slice(-2)] ?? [];
    } catch {
      // Some LGAs have no unit file; the ward then has no listed units.
    }
  }

  if (pollingUnitCode) {
    const number = String(pollingUnitCode).startsWith(`${wardRecord.code}-`) ? String(pollingUnitCode).slice(wardRecord.code.length + 1) : null;
    const unit = number && units.find(([n]) => n === number);
    if (!unit) return { ok: false, errors: { pollingUnitCode: "Select your polling unit from the list." } };
    const repeats = units.filter(([, name]) => name === unit[1]).length > 1;
    place.pollingUnitCode = `${wardRecord.code}-${unit[0]}`;
    place.pollingUnit = repeats ? `${unit[1]} (unit ${unit[0]})` : unit[1];
  } else if (unitsRequired && units.length) {
    return { ok: false, errors: { pollingUnitCode: "Select your polling unit." } };
  }

  return { ok: true, place };
}

/** A state's tree from INEC's register (LGAs and their wards), or null. */
export async function stateTree(name) {
  const entry = states.find((s) => s.name === name);
  if (!entry) return null;
  try {
    return await readTable(`${entry.slug}.json`);
  } catch (error) {
    console.error("[geo] could not read state table:", error.message);
    return null;
  }
}

/** A ward's polling units as [number, name] pairs (empty when the LGA has no unit file). */
export async function wardUnits(wardCode) {
  const lgaCode = String(wardCode).split("-").slice(0, 2).join("-");
  if (!LGA_CODE.test(lgaCode)) return [];
  try {
    const table = await readTable(path.join("pu", `${lgaCode}.json`));
    return table[String(wardCode).slice(-2)] ?? [];
  } catch {
    return [];
  }
}
