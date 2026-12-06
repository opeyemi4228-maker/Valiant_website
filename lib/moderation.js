/**
 * A light, rule-based safety scan for posts and comments, ported from the
 * Valiant platform. A match never blocks the post; it marks it for the
 * coordinators' review queue. Swap for a real classifier later: callers
 * only depend on scan().
 */

const PATTERNS = [
  {
    category: "scam",
    re: /\b(send (me )?(money|cash|₦|naira)|gift ?card|bitcoin|crypto|forex|ponzi|wire transfer|western union|bank (details|account|otp|pin)|account number|your otp|activation fee|processing fee|clearance fee|you(?:'ve| have) won|claim your (prize|reward)|double your (money|investment)|urgent(?:ly)? (transfer|send)|verify your (account|bvn|nin) (now|urgently))\b/i,
  },
  {
    category: "threat",
    re: /\b(i(?:'| a)?m? ?(will|gonna|going to)? ?(kill|hurt|beat|harm|destroy|finish|deal with|eliminate|attack) (you|u|him|her|them)|kill you|shoot you|stab|bomb|burn (you|your|down)|come for you|watch your back|you(?:'ll| will) (regret|pay|suffer))\b/i,
  },
  {
    category: "harassment",
    re: /\b(stupid fool|useless (idiot|fool)|i hate you|shut up (idiot|fool)|worthless)\b/i,
  },
];

/** Which categories, if any, a piece of text triggers. */
export function scan(text) {
  const body = (text ?? "").trim();
  if (!body) return [];
  return PATTERNS.filter(({ re }) => re.test(body)).map(({ category }) => category);
}
