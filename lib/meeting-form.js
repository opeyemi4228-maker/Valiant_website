/** Checks a meeting as a leader fills it in, for calling one and for changing it. */

import { text } from "@/lib/submissions";

export const MODES = ["room", "online", "physical"];

export function checkMeeting(body, { allowPast = false } = {}) {
  const errors = {};
  const title = text(body.title, 120);
  const details = text(body.details, 2000);
  const mode = MODES.includes(body.mode) ? body.mode : "physical";
  const location = text(body.location, 200);
  const link = text(body.link, 300);
  const minutes = Number.parseInt(body.minutes, 10);
  const startsAt = new Date(body.startsAt);
  if (title.length < 3) errors.title = "Give the meeting a title.";
  if (Number.isNaN(startsAt.getTime())) errors.startsAt = "Choose a date and time.";
  else if (!allowPast && startsAt.getTime() < Date.now() - 5 * 60_000) errors.startsAt = "Choose a time in the future.";
  else if (startsAt.getTime() > Date.now() + 366 * 86_400_000) errors.startsAt = "Choose a date within the next year.";
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 1440) errors.minutes = "Between 15 minutes and a day.";
  if (mode === "physical" && location.length < 3) errors.location = "Say where it will hold.";
  if (mode === "online" && !/^https:\/\/\S+\.\S+/.test(link)) errors.link = "Paste the meeting link (starting https://).";
  if (Object.keys(errors).length) return { errors };
  return {
    meeting: {
      title,
      details,
      mode,
      minutes,
      startsAt,
      location: mode === "physical" ? location : mode === "room" ? "Valiant video meeting" : location || "Online",
      link: mode === "online" ? link : null,
    },
  };
}
