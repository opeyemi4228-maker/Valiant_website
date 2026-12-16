/**
 * How many Valiants live in each place, built for a million members at once.
 * Counting the members table on every request does not scale (the nation
 * count reads every row), so the stats cron counts every place in one pass
 * every few minutes and requests read the result by key. A place the cron
 * has not seen yet (a brand-new polling unit, or before the first run) is
 * counted live: new places are small, so that stays cheap. So is every
 * place when the cron hasn't run for 30 minutes.
 */

import "server-only";
import { db } from "@/lib/db";

/** Counts every place in one pass over members, then drops places nobody lives in any more. */
export async function refreshPlaceStats() {
  // One statement: count, save only places whose numbers changed, and drop places nobody lives in now.
  const [{ places }] = await db()`
    with m as (
      select data->>'state' as s, data->>'lga' as l, data->>'wardCode' as w, data->>'pollingUnitCode' as p,
        received_at > now() - interval '7 days' as fresh
      from members
    ), g as (
      select
        case when grouping(s) = 0 and grouping(l) = 0 then 'lga' when grouping(s) = 0 then 'state'
             when grouping(w) = 0 then 'ward' when grouping(p) = 0 then 'pu' else 'nation' end as level,
        case when grouping(s) = 0 and grouping(l) = 0 then s || '|' || l when grouping(s) = 0 then s
             when grouping(w) = 0 then w when grouping(p) = 0 then p else '' end as key,
        count(*)::int as members, (count(*) filter (where fresh))::int as new_week
      from m group by grouping sets ((s, l), (s), (w), (p), ())
    ), saved as (
      insert into place_stats (level, key, members, new_week, updated_at)
      select level, key, members, new_week, now() from g where key is not null
      on conflict (level, key) do update set members = excluded.members, new_week = excluded.new_week, updated_at = excluded.updated_at
        where place_stats.members <> excluded.members or place_stats.new_week <> excluded.new_week
    ), gone as (
      delete from place_stats s where s.level <> 'run' and not exists (select 1 from g where g.level = s.level and g.key = s.key)
    ), run as (
      -- When the counts were last taken: requests trust them only while this is recent.
      insert into place_stats (level, key, updated_at) values ('run', '', now())
      on conflict (level, key) do update set updated_at = now()
    )
    select count(*)::int as places from g where key is not null`;
  return places;
}

/** One place counted live, using the index for its level. */
async function liveCount(level, key) {
  const q = db();
  const week = "7 days";
  let rows;
  if (level === "nation") rows = await q`select count(*)::int as members, (count(*) filter (where received_at > now() - ${week}::interval))::int as new_week from members`;
  else if (level === "state") rows = await q`select count(*)::int as members, (count(*) filter (where received_at > now() - ${week}::interval))::int as new_week from members where data->>'state' = ${key}`;
  else if (level === "lga") {
    const [state, lga] = key.split("|");
    rows = await q`select count(*)::int as members, (count(*) filter (where received_at > now() - ${week}::interval))::int as new_week from members where data->>'state' = ${state} and data->>'lga' = ${lga}`;
  } else if (level === "ward") rows = await q`select count(*)::int as members, (count(*) filter (where received_at > now() - ${week}::interval))::int as new_week from members where data->>'wardCode' = ${key}`;
  else rows = await q`select count(*)::int as members, (count(*) filter (where received_at > now() - ${week}::interval))::int as new_week from members where data->>'pollingUnitCode' = ${key}`;
  return rows[0] ?? { members: 0, new_week: 0 };
}

/**
 * Counts for several places: { "<level>|<key>": { members, new_week } }.
 * `places` is a list of [level, key]; a missing key is skipped.
 */
export async function placeCounts(places) {
  const wanted = places.filter(([, key]) => key != null);
  if (!wanted.length) return {};
  const levels = wanted.map(([level]) => level);
  const keys = wanted.map(([, key]) => String(key));
  // Trusted only while the cron keeps them fresh: if it stops (no CRON_SECRET,
  // a failed run), places are counted live until it runs again.
  const rows = await db()`
    select s.level, s.key, s.members, s.new_week
    from unnest(${levels}::text[], ${keys}::text[]) as w(level, key)
    join place_stats s on s.level = w.level and s.key = w.key
    where exists (select 1 from place_stats r where r.level = 'run' and r.key = '' and r.updated_at > now() - interval '30 minutes')`;
  const out = {};
  for (const r of rows) out[`${r.level}|${r.key}`] = { members: r.members, new_week: r.new_week };
  await Promise.all(
    wanted.map(async ([level, key]) => {
      const id = `${level}|${key}`;
      if (!out[id]) out[id] = await liveCount(level, String(key));
    })
  );
  return out;
}

/** How many Valiants live in one place. */
export async function placeCount(level, key) {
  const counts = await placeCounts([[level, key]]);
  return counts[`${level}|${key}`]?.members ?? 0;
}
