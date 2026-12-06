import { fail, reply, withMember } from "@/lib/mobile-api";
import { operation } from "@/lib/payment-operation";
import { reconcilePayout } from "@/lib/payout-reconciliation";
import { overLimit, readJson, text } from "@/lib/submissions";
import { balanceOf, naira } from "@/lib/wallet";

export const POST = withMember(async (request, member) => {
  const reference = text((await readJson(request))?.reference, 128);
  const row = await operation(reference, member.id);
  if (!row || row.kind !== "withdrawal") return fail(404, "That withdrawal was not found.");
  if (await overLimit(`payout-check:${member.id}`, { limit: 20, windowMs: 60_000 })) return fail(429, "Please wait before checking again.");
  try { await reconcilePayout(row); }
  catch (error) {
    console.error("[wallet] reconciliation unavailable:", reference, error.message);
    return fail(503, "The bank has not confirmed this withdrawal. Your funds remain in their current state; please check again later.");
  }
  const current = await operation(reference, member.id);
  return reply({ reference, status: current.status, balance: naira(await balanceOf(member.id)) });
});
