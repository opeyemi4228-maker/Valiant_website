import { fail, reply, withMember } from "@/lib/mobile-api";
import { listBanks, payoutsReady } from "@/lib/monnify";

let cache = null;

/** GET /wallet/banks: Nigerian banks for withdrawals, cached for a day. */
export const GET = withMember(async () => {
  if (!payoutsReady()) return fail(503, "Withdrawals open soon.");
  if (!cache || cache.at < Date.now() - 86_400_000) {
    const banks = await listBanks();
    cache = { at: Date.now(), banks: banks.map((b) => ({ name: b.name, code: b.code })).sort((a, b) => a.name.localeCompare(b.name)) };
  }
  return reply({ banks: cache.banks });
});
