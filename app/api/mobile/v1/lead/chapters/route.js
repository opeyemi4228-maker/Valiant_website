import { db } from "@/lib/db";
import { states } from "@/lib/geography";
import { stateTree, wardUnits } from "@/lib/geography-server";
import { withLeader } from "@/lib/lead-api";
import { APPOINTS, areaOf, BADGES, canAppoint, canManage, contains, stateLabel, TITLES } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";

const imageUrl = (id) => (id ? `/api/mobile/v1/members/images/${id}` : null);

const holderView = (r) =>
  r && {
    appointmentId: String(r.id),
    memberId: String(r.member_id),
    name: r.name || "A Valiant",
    photo: imageUrl(r.photo_id),
    phone: r.phone,
    level: r.level,
    title: TITLES[r.level],
    since: new Date(r.appointed_at).toISOString(),
  };

/**
 * GET /lead/chapters?state=&lga=&wardCode=
 *
 * The structure below a place, with live member counts and who holds each
 * seat: the nation's states, a state's LGAs, an LGA's wards, or a ward's
 * polling units. A leader starts at their own seat and can only go down from
 * it. Each seat says whether this leader may appoint to it or remove its holder.
 */
export const GET = withLeader(async (request, _member, leader) => {
  const url = new URL(request.url);
  const mine = areaOf(leader);
  // Where we are: what was asked for, but never above the leader's own seat.
  const want = {
    state: url.searchParams.get("state") || null,
    lga: url.searchParams.get("lga") || null,
    wardCode: url.searchParams.get("wardCode") || null,
  };
  const here = {
    state: mine.state ?? want.state,
    lga: mine.lga ?? (want.state || mine.state ? want.lga : null),
    wardCode: mine.wardCode ?? (want.lga || mine.lga ? want.wardCode : null),
  };
  if (!contains(mine, { state: here.state, lga: here.lga, wardCode: here.wardCode })) return fail(403, "That area is outside your jurisdiction.");

  let tree = null;
  let lgaRecord = null;
  let wardRecord = null;
  if (here.state) {
    if (!states.some((s) => s.name === here.state)) return fail(404, "That state couldn't be found.");
    tree = await stateTree(here.state);
    if (!tree) return fail(503, "The map of wards couldn't be loaded. Please try again.");
  }
  if (here.lga) {
    lgaRecord = tree.lgas.find((l) => l.name === here.lga);
    if (!lgaRecord) return fail(404, "That LGA couldn't be found.");
  }
  if (here.wardCode) {
    wardRecord = lgaRecord.wards.find((w) => w.code === here.wardCode);
    if (!wardRecord) return fail(404, "That ward couldn't be found.");
  }

  // The children of this place, as seats.
  let childLevel;
  let children;
  if (!here.state) {
    childLevel = "state";
    children = states.map((s) => ({ key: s.name, name: stateLabel(s.name), state: s.name, lga: null, ward: null, wardCode: null }));
  } else if (!here.lga) {
    childLevel = "lga";
    children = tree.lgas.map((l) => ({ key: `${here.state}|${l.name}`, name: `${l.name} LGA`, state: here.state, lga: l.name, ward: null, wardCode: null, count: l.wards.length }));
  } else if (!here.wardCode) {
    childLevel = "ward";
    children = lgaRecord.wards.map((w) => ({ key: w.code, name: `${w.name} Ward`, state: here.state, lga: here.lga, ward: w.name, wardCode: w.code, count: w.units }));
  } else {
    childLevel = "pu";
    children = (await wardUnits(here.wardCode)).map(([n, name]) => ({ key: `${here.wardCode}-${n}`, name, state: here.state, lga: here.lga, ward: wardRecord.name, wardCode: here.wardCode }));
  }

  const groupBy = { state: "state", lga: "lga", ward: "wardCode", pu: "pollingUnitCode" }[childLevel];
  const [counts, holders, admins, [total]] = await Promise.all([
    db()`select m.data->>${groupBy} as k, count(*)::int as members,
        count(*) filter (where m.status = 'verified')::int as verified,
        count(*) filter (where m.received_at > now() - interval '30 days')::int as recent
      from members m
      where (${here.state}::text is null or m.data->>'state' = ${here.state})
        and (${here.lga}::text is null or m.data->>'lga' = ${here.lga})
        and (${here.wardCode}::text is null or m.data->>'wardCode' = ${here.wardCode})
      group by 1`,
    childLevel === "pu"
      ? []
      : db()`select l.*, m.data->>'name' as name, m.photo_id, m.phone from leaders l join members m on m.id = l.member_id
          where l.ended_at is null and l.level = ${childLevel} and l.place_key = any(${children.map((c) => c.key)}::text[])`,
    here.state
      ? []
      : db()`select l.*, m.data->>'name' as name, m.photo_id, m.phone from leaders l join members m on m.id = l.member_id
          where l.ended_at is null and l.level in ('super', 'national') order by l.level desc, l.appointed_at`,
    db()`select count(*)::int as members, count(*) filter (where m.status = 'verified')::int as verified from members m
      where (${here.state}::text is null or m.data->>'state' = ${here.state})
        and (${here.lga}::text is null or m.data->>'lga' = ${here.lga})
        and (${here.wardCode}::text is null or m.data->>'wardCode' = ${here.wardCode})`,
  ]);

  // The seat for this place itself (shown at the top), when it isn't the nation.
  const hereLevel = here.wardCode ? "ward" : here.lga ? "lga" : here.state ? "state" : null;
  const hereKey = here.wardCode ?? (here.lga ? `${here.state}|${here.lga}` : here.state);
  const [hereHolder] = hereLevel
    ? await db()`select l.*, m.data->>'name' as name, m.photo_id, m.phone from leaders l join members m on m.id = l.member_id
        where l.ended_at is null and l.level = ${hereLevel} and l.place_key = ${hereKey}`
    : [];

  const countOf = new Map(counts.map((c) => [c.k, c]));
  const holderOf = new Map(holders.map((h) => [h.place_key, h]));
  const seats = children.map((c) => {
    const n = countOf.get(childLevel === "state" ? c.state : childLevel === "lga" ? c.lga : childLevel === "ward" ? c.wardCode : c.key);
    const h = holderOf.get(c.key);
    return {
      level: childLevel,
      key: c.key,
      name: c.name,
      place: { state: c.state, lga: c.lga, ward: c.ward, wardCode: c.wardCode },
      units: c.count ?? null,
      members: n?.members ?? 0,
      verified: n?.verified ?? 0,
      recent: n?.recent ?? 0,
      holder: holderView(h),
      canAppoint: childLevel !== "pu" && !h && canAppoint(leader, childLevel),
      canRemove: Boolean(h) && canManage(leader, h),
    };
  });

  const crumbs = [{ label: "Nigeria", state: null, lga: null, wardCode: null, locked: mine.state !== null }];
  if (here.state) crumbs.push({ label: stateLabel(here.state), state: here.state, lga: null, wardCode: null, locked: mine.lga !== null });
  if (here.lga) crumbs.push({ label: `${here.lga} LGA`, state: here.state, lga: here.lga, wardCode: null, locked: mine.wardCode !== null });
  if (here.wardCode) crumbs.push({ label: `${wardRecord.name} Ward`, state: here.state, lga: here.lga, wardCode: here.wardCode, locked: false });

  return reply({
    crumbs,
    here: {
      level: hereLevel ?? "national",
      name: crumbs[crumbs.length - 1].label,
      place: here,
      members: total.members,
      verified: total.verified,
      holder: holderView(hereHolder),
      canAppoint: Boolean(hereLevel) && !hereHolder && canAppoint(leader, hereLevel) && contains(mine, here),
      canRemove: Boolean(hereHolder) && canManage(leader, hereHolder),
    },
    childLevel,
    childTitle: childLevel === "pu" ? null : TITLES[childLevel],
    seats,
    // National leadership, shown at the top of the national view.
    admins: admins.map((r) => ({ ...holderView(r), badge: BADGES[r.level], canRemove: canManage(leader, r) })),
    canAppointNational: canAppoint(leader, "national"),
    canAppointSuper: canAppoint(leader, "super"),
    appoints: APPOINTS[leader.level],
  });
});
