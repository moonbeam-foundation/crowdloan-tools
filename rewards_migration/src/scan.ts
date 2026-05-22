import type { ApiPromise } from "@polkadot/api";
import { accountsPayablePage, readRewardInfo } from "./chain.ts";

export interface Outstanding {
  /** 0x-prefixed H160 address of the reward target. */
  target: string;
  total: bigint;
  claimed: bigint;
  outstanding: bigint;
}

/**
 * Enumerate the whole `crowdloanRewards.accountsPayable` map (paging until
 * exhausted) and return every entry that still has an unclaimed balance.
 *
 * Settling removes the entry from storage, so re-running the migration after a
 * partial pass naturally skips everything already drained — the scan is the
 * source of truth, no external checkpoint needed.
 */
export async function scanOutstanding(
  api: ApiPromise,
  opts: { pageSize?: number; onProgress?: (scanned: number, found: number) => void } = {}
): Promise<Outstanding[]> {
  const pageSize = opts.pageSize ?? 1000;
  const found: Outstanding[] = [];
  let startKey: string | undefined;
  let scanned = 0;

  for (;;) {
    const entries = await accountsPayablePage(api, pageSize, startKey);
    if (entries.length === 0) break;

    for (const [key, value] of entries) {
      scanned++;
      const reward = readRewardInfo(value);
      if (!reward) continue;
      const outstanding = reward.total - reward.claimed;
      if (outstanding > 0n) {
        found.push({
          target: key.args[0]!.toString(),
          total: reward.total,
          claimed: reward.claimed,
          outstanding,
        });
      }
    }

    opts.onProgress?.(scanned, found.length);
    if (entries.length < pageSize) break;
    startKey = entries[entries.length - 1]![0].toHex();
  }

  return found;
}
