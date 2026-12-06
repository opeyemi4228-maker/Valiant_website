import Anthropic from "@anthropic-ai/sdk";
import { memberContext, SYSTEM } from "@/lib/assistant";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit, readJson } from "@/lib/submissions";
import { balanceOf, periodOf } from "@/lib/wallet";

let client = null;
const anthropic = () => (client ??= new Anthropic());

const MAX_TURNS = 20;
const MAX_CHARS = 2000;
const MAX_ATTACHMENTS = 3;
// One request reaches us at 4.5 MB at most; base64 adds a third.
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
const MAX_TEXT_FILE_CHARS = 60_000;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

/**
 * Turns the files on the member's newest question into content blocks:
 * photos as images, PDFs as documents, plain text inline. Anything else is
 * named, so the assistant can say it can't open that kind of file.
 * Returns { blocks } or { error }.
 */
function attachmentBlocks(list) {
  const files = Array.isArray(list) ? list.slice(0, MAX_ATTACHMENTS) : [];
  const blocks = [];
  let total = 0;
  for (const f of files) {
    if (!f || typeof f !== "object") continue;
    const name = (typeof f.name === "string" ? f.name : "file").replace(/[\u0000-\u001f]/g, "").slice(0, 120);
    const mime = typeof f.mime === "string" ? f.mime.toLowerCase() : "";
    const data = typeof f.data === "string" ? f.data.replace(/^data:[^,]+,/, "").replace(/\s/g, "") : "";
    if (!data || !/^[A-Za-z0-9+/=]+$/.test(data)) return { error: `"${name}" couldn't be read.` };
    total += Math.floor((data.length * 3) / 4);
    if (total > MAX_ATTACHMENT_BYTES) return { error: "Attachments can add up to 3 MB per question." };
    if (IMAGE_TYPES.includes(mime)) {
      blocks.push({ type: "image", source: { type: "base64", media_type: mime, data } });
    } else if (mime === "application/pdf") {
      blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data }, title: name });
    } else if (mime.startsWith("text/") || /\.(txt|csv|md)$/i.test(name)) {
      const text = Buffer.from(data, "base64").toString("utf8").slice(0, MAX_TEXT_FILE_CHARS);
      blocks.push({ type: "text", text: `The member attached "${name}":\n\n${text}` });
    } else {
      blocks.push({ type: "text", text: `The member attached "${name}" (${mime || "unknown type"}), which you can't open. Say so briefly and ask them to send a photo or PDF instead.` });
    }
  }
  return { blocks };
}

/**
 * POST /assistant { messages: [{ role: "user" | "assistant", text }] }: one
 * reply from the Valiant assistant. The phone keeps the conversation and
 * sends the recent turns; nothing is stored on our side.
 */
export const POST = withMember(async (request, member) => {
  if (!process.env.ANTHROPIC_API_KEY) return fail(503, "The assistant opens soon.");
  if (await overLimit(`assistant:${member.id}`, { limit: 40, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "You've asked a lot this hour. Please try again a little later.");
  }
  const body = await readJson(request, Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 128 * 1024);
  const raw = Array.isArray(body?.messages) ? body.messages.slice(-MAX_TURNS) : [];
  const hasFiles = (m) => Array.isArray(m?.attachments) && m.attachments.length > 0;
  const messages = raw
    .filter((m) => (m?.role === "user" || m?.role === "assistant") && ((typeof m.text === "string" && m.text.trim()) || hasFiles(m)))
    .map((m) => {
      let text = typeof m.text === "string" ? m.text.trim().slice(0, MAX_CHARS) : "";
      // Earlier turns send only the names of what was attached, so the thread still makes sense.
      const names = Array.isArray(m.attachmentNames) ? m.attachmentNames.filter((n) => typeof n === "string").slice(0, MAX_ATTACHMENTS) : [];
      if (m.role === "user" && names.length) text = `${text}\n\n[Attached earlier: ${names.map((n) => n.slice(0, 120)).join(", ")}]`.trim();
      return { role: m.role, content: text || "(See the attached files.)", files: m.role === "user" ? m.attachments : null };
    });
  // The conversation must start with the member and end with their question.
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== "user") return fail(422, "Ask a question first.");

  // Only the newest question carries files; the API reads them before the words.
  const last = messages[messages.length - 1];
  const attached = attachmentBlocks(last.files);
  if (attached.error) return fail(413, attached.error);
  for (const m of messages) delete m.files;
  if (attached.blocks.length) last.content = [...attached.blocks, { type: "text", text: last.content }];

  const [paid, balance] = await Promise.all([
    db()`select 1 from dues_charges where member_id = ${member.id} and period = ${periodOf()}`.catch(() => []),
    balanceOf(member.id).catch(() => 0),
  ]);

  let response;
  try {
    response = await anthropic().beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      // If the model declines, the API re-runs the request on a suitable fallback model.
      fallbacks: "default",
      output_config: { effort: "low" },
      system: [
        { type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } },
        { type: "text", text: memberContext(member, { duesPaid: paid.length > 0, balance: balance / 100 }) },
      ],
      messages,
    });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return fail(429, "The assistant is busy. Please try again in a minute.");
    if (error instanceof Anthropic.APIError) {
      console.error(`[assistant] API error ${error.status}:`, error.message);
      return fail(502, "The assistant couldn't answer just now. Please try again.");
    }
    throw error;
  }

  if (response.stop_reason === "refusal") {
    return reply({ text: "I can't help with that one. For anything about your membership, call the Movement on +234 908 655 5555." });
  }
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  return reply({ text: text || "Sorry, I don't have an answer for that. Please ask another way." });
});
