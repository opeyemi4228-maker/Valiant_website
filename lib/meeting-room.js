/**
 * The video room of a meeting held in the app, through LiveKit (the same
 * project as calls). The caller and leaders above them join as hosts; hosts
 * can start and stop a recording, which LiveKit writes to the Movement's
 * storage (RECORDING_S3_* below).
 *
 *   RECORDING_S3_BUCKET, RECORDING_S3_REGION, RECORDING_S3_ACCESS_KEY,
 *   RECORDING_S3_SECRET, RECORDING_S3_ENDPOINT (for R2, Spaces, MinIO…),
 *   RECORDING_PUBLIC_BASE_URL (optional: where the files can be downloaded)
 */

import "server-only";
import { AccessToken, EgressClient, EncodedFileOutput, EncodedFileType, RoomServiceClient, S3Upload, TrackSource } from "livekit-server-sdk";
import { meetingRoomName } from "@/lib/meetings";

const host = () => process.env.LIVEKIT_URL.replace(/^ws/, "http");

/** Most people in one meeting room. */
export const ROOM_MAX = 300;

export async function openMeetingRoom(meeting) {
  try {
    await new RoomServiceClient(host(), process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET).createRoom({
      name: meetingRoomName(meeting.id),
      emptyTimeout: 10 * 60,
      departureTimeout: 60,
      maxParticipants: ROOM_MAX,
    });
  } catch (error) {
    console.error("[meetings] createRoom failed:", error.message);
  }
}

/**
 * A pass into the meeting's room. It gets someone in for 15 minutes; LiveKit
 * renews it while they stay connected, so a removed person's old pass soon
 * stops working. Hosts manage the room through our API (POST
 * /lead/meetings/:id), never with powers in the phone's own pass.
 */
export async function meetingPass(meeting, member, { host: isHost }) {
  const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
    identity: String(member.id),
    name: member.data?.name || "A Valiant",
    ttl: "15m",
    metadata: JSON.stringify({ host: isHost }),
  });
  at.addGrant({ roomJoin: true, room: meetingRoomName(meeting.id), canPublish: true, canSubscribe: true, canPublishData: true });
  return { url: process.env.LIVEKIT_URL, token: await at.toJwt() };
}

const rooms = () => new RoomServiceClient(host(), process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);

async function muteMic(room, participant) {
  const mics = (participant.tracks ?? []).filter((t) => t.source === TrackSource.MICROPHONE && !t.muted);
  for (const t of mics) await rooms().mutePublishedTrack(room, participant.identity, t.sid, true);
  return mics.length > 0;
}

/** Mutes one person's microphone. They can unmute themselves. */
export async function muteOne(meeting, memberId) {
  const room = meetingRoomName(meeting.id);
  return muteMic(room, await rooms().getParticipant(room, String(memberId)));
}

/** Mutes everyone but the host who asked. Answers how many microphones were on. */
export async function muteAll(meeting, exceptId) {
  const room = meetingRoomName(meeting.id);
  const people = (await rooms().listParticipants(room)).filter((p) => p.identity !== String(exceptId));
  const done = await Promise.allSettled(people.map((p) => muteMic(room, p)));
  return done.filter((d) => d.status === "fulfilled" && d.value).length;
}

/** Takes someone out of the room. Someone already gone is fine. */
export async function removeFromRoom(meetingId, memberId) {
  try {
    await rooms().removeParticipant(meetingRoomName(meetingId), String(memberId));
  } catch (error) {
    console.error("[meetings] removeParticipant:", error.message);
  }
}

/** Closes the room for everyone. */
export const endRoom = (meeting) => rooms().deleteRoom(meetingRoomName(meeting.id));

const egress = () => new EgressClient(host(), process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);

/** Starts recording the whole room (everyone's video and sound, in the speaker layout) to an MP4. */
export async function startRecording(meeting) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const filepath = `meetings/${meeting.id}/valiant-meeting-${meeting.id}-${stamp}.mp4`;
  const output = new EncodedFileOutput({
    fileType: EncodedFileType.MP4,
    filepath,
    output: {
      case: "s3",
      value: new S3Upload({
        bucket: process.env.RECORDING_S3_BUCKET,
        region: process.env.RECORDING_S3_REGION || "auto",
        accessKey: process.env.RECORDING_S3_ACCESS_KEY,
        secret: process.env.RECORDING_S3_SECRET,
        endpoint: process.env.RECORDING_S3_ENDPOINT || "",
        forcePathStyle: Boolean(process.env.RECORDING_S3_ENDPOINT),
      }),
    },
  });
  const info = await egress().startRoomCompositeEgress(meetingRoomName(meeting.id), output, { layout: "speaker" });
  return { egressId: info.egressId, filepath };
}

export async function stopRecording(egressId) {
  try {
    await egress().stopEgress(egressId);
  } catch (error) {
    // Already stopped (the room closed, or LiveKit ended it): nothing to do.
    console.error("[meetings] stopEgress:", error.message);
  }
}
