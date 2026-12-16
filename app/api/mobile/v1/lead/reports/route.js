import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaOf } from "@/lib/leaders";
import { reply } from "@/lib/mobile-api";

const imageUrl = (id) => (id ? `/api/mobile/v1/members/images/${id}` : null);

/** GET /lead/reports?status=open|closed: reports about members who live in the leader's area. */
export const GET = withLeader(async (request, _member, leader) => {
  const status = new URL(request.url).searchParams.get("status") === "closed" ? "closed" : "open";
  const a = areaOf(leader);
  const rows = await db()`
    select r.*, m.data->>'name' as reported_name, m.photo_id as reported_photo, m.reference as reported_ref,
      m.data->>'ward' as reported_ward, rp.data->>'name' as reporter_name, rv.data->>'name' as reviewer_name,
      (select count(*) from member_reports x where x.reported_id = r.reported_id)::int as times_reported
    from member_reports r
    join members m on m.id = r.reported_id
    left join members rp on rp.id = r.reporter_id
    left join members rv on rv.id = r.reviewed_by_member
    where (${status} = 'open') = (r.status = 'open')
      and (${a.state}::text is null or m.data->>'state' = ${a.state})
      and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
      and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
    order by r.created_at desc
    limit 50`;
  return reply({
    reports: rows.map((r) => ({
      id: String(r.id),
      reason: r.reason,
      details: r.details,
      status: r.status,
      createdAt: new Date(r.created_at).toISOString(),
      reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
      reviewedBy: r.reviewer_name || null,
      reported: { id: String(r.reported_id), name: r.reported_name || "A Valiant", photo: imageUrl(r.reported_photo), reference: r.reported_ref, ward: r.reported_ward || "", timesReported: r.times_reported },
      // Reporters stay private to keep members safe; leaders see only a first name.
      reporter: r.reporter_name ? r.reporter_name.split(/\s+/)[0] : "A Valiant",
    })),
  });
}, "moderate");
