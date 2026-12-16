import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { readJson, text } from "@/lib/submissions";

/**
 * POST /devices { platform, device, expoToken?, voipToken?, voipType? }:
 * where to reach this phone. `expoToken` is for messages, `voipToken` for
 * ringing a closed app (Firebase on Android, APNs on iPhone). A token belongs to
 * one row only: it moves with whoever signed in last, so a shared phone never
 * receives the previous member's messages, and a phone never gets one twice.
 */
export const POST = withMember(async (request, member) => {
  const body = await readJson(request);
  const device = text(body?.device, 120);
  const platform = ["ios", "android", "web"].includes(body?.platform) ? body.platform : null;
  if (!device || !platform) return fail(422, "Say which device this is.");
  const expoToken = typeof body.expoToken === "string" && /^Expo(nent)?PushToken\[[^\]]{10,200}\]$/.test(body.expoToken) ? body.expoToken : null;
  const voipToken = typeof body.voipToken === "string" && /^[A-Za-z0-9:_\-.]{20,300}$/.test(body.voipToken) ? body.voipToken : null;
  const voipType = voipToken ? (platform === "ios" ? "apns" : "fcm") : null;
  if (!expoToken && !voipToken) return fail(422, "No token to save.");

  if (expoToken) await db()`update member_devices set expo_token = null where expo_token = ${expoToken} and not (member_id = ${member.id} and device = ${device})`;
  if (voipToken) await db()`update member_devices set voip_token = null where voip_token = ${voipToken} and not (member_id = ${member.id} and device = ${device})`;
  await db()`
    insert into member_devices (member_id, device, platform, expo_token, voip_token, voip_type)
    values (${member.id}, ${device}, ${platform}, ${expoToken}, ${voipToken}, ${voipType})
    on conflict (member_id, device) do update set
      platform = excluded.platform,
      expo_token = coalesce(excluded.expo_token, member_devices.expo_token),
      voip_token = coalesce(excluded.voip_token, member_devices.voip_token),
      voip_type = coalesce(excluded.voip_type, member_devices.voip_type),
      updated_at = now()`;
  return reply({ ok: true });
});
