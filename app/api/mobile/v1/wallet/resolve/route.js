import { fail, reply, withMember } from "@/lib/mobile-api";
import { payoutsReady, validateAccount } from "@/lib/monnify";
import { overLimit } from "@/lib/submissions";

/** GET /wallet/resolve?bankCode=&accountNumber=: the name on an account, shown before any money is sent. */
export const GET = withMember(async (request, member) => {
  if (!payoutsReady()) return fail(503, "Withdrawals open soon.");
  const url = new URL(request.url);
  const bankCode = url.searchParams.get("bankCode") || "";
  const accountNumber = url.searchParams.get("accountNumber") || "";
  if (!/^\d{10}$/.test(accountNumber) || !/^\w{2,10}$/.test(bankCode)) return fail(422, "Enter a 10-digit account number and choose a bank.");
  if (await overLimit(`resolve:${member.id}`, { limit: 20, windowMs: 10 * 60 * 1000 })) return fail(429, "Please wait a moment.");
  try {
    const r = await validateAccount(accountNumber, bankCode);
    return reply({ accountName: r.accountName, accountNumber: r.accountNumber, bankCode: r.bankCode });
  } catch {
    return fail(404, "That account number doesn't match the bank. Check both and try again.");
  }
});
