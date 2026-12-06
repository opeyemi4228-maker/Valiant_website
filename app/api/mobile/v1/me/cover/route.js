import { fail, reply, withMember } from "@/lib/mobile-api";
import { imageUrl, removeImage, saveImage } from "@/lib/profile";
import { overLimit, readJson } from "@/lib/submissions";

/** POST /me/cover { image: { mime, data, width, height } } → { cover } */
export const POST = withMember(async (request, member) => {
  if (await overLimit(`cover:${member.id}`, { limit: 20, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "You've changed this a lot this hour. Please wait a little.");
  }
  const body = await readJson(request, 700 * 1024);
  if (!body?.image) return fail(422, "Choose a photo.");
  const id = await saveImage(member, "cover", body.image);
  if (!id) return fail(413, "That photo is too large or not a JPEG or PNG. Please choose another.");
  return reply({ cover: imageUrl(id) });
});

/** DELETE /me/cover → { cover: null } */
export const DELETE = withMember(async (_request, member) => {
  await removeImage(member, "cover");
  return reply({ cover: null });
});
