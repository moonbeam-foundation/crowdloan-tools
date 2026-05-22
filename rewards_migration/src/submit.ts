import type { ApiPromise } from "@polkadot/api";
import type { ISubmittableResult } from "@polkadot/types/types";
import type { DispatchError } from "@polkadot/types/interfaces";
import type { KeyringPair } from "@polkadot/keyring/types";
import type { Outstanding } from "./scan.ts";
import { completeUnclaimedRewards, rewardsPaidAmount } from "./chain.ts";

export interface SettleResult {
  /** Target address. */
  target: string;
  /** Extrinsic was included with no dispatch error. */
  ok: boolean;
  /** Amount paid out, from the RewardsPaid event (0 if it failed). */
  drained: bigint;
  error?: string;
  blockHash?: string;
}

export interface SubmitOptions {
  /** Concurrent in-flight transactions. */
  window?: number;
  /** Per-transaction inclusion timeout. */
  timeoutMs?: number;
  onProgress?: (done: number, total: number, latest: SettleResult[]) => void;
}

function decodeError(api: ApiPromise, err: DispatchError): string {
  if (err.isModule) {
    const meta = api.registry.findMetaError(err.asModule);
    return `${meta.section}.${meta.name}`;
  }
  return err.toString();
}

/** Sign, submit, and resolve once the extrinsic is in a block (or times out). Never rejects. */
function send(
  api: ApiPromise,
  signer: KeyringPair,
  target: string,
  nonce: number,
  timeoutMs: number
): Promise<SettleResult> {
  return new Promise((resolve) => {
    let done = false;
    let unsub: () => void = () => {};
    const finish = (r: SettleResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        unsub();
      } catch {
        /* already unsubscribed */
      }
      resolve(r);
    };
    const timer = setTimeout(
      () => finish({ target, ok: false, drained: 0n, error: "timeout waiting for inclusion" }),
      timeoutMs
    );

    completeUnclaimedRewards(api, target)
      .signAndSend(signer, { nonce }, (result: ISubmittableResult) => {
        if (result.isError) {
          finish({ target, ok: false, drained: 0n, error: "transaction dropped, invalid, or usurped" });
          return;
        }
        if (result.status.isInBlock) {
          const blockHash = result.status.asInBlock.toHex();
          if (result.dispatchError) {
            finish({ target, ok: false, drained: 0n, error: decodeError(api, result.dispatchError), blockHash });
            return;
          }
          let drained = 0n;
          for (const { event } of result.events) {
            const paid = rewardsPaidAmount(api, event);
            if (paid !== null) drained += paid;
          }
          finish({ target, ok: true, drained, blockHash });
        }
      })
      .then((u) => {
        unsub = u;
      })
      .catch((e) => finish({ target, ok: false, drained: 0n, error: e?.message ?? String(e) }));
  });
}

/**
 * One `completeUnclaimedRewards` per target — `Pays::No` (free) on success.
 * Transactions are pipelined in windows of `window` concurrent submissions; the
 * on-chain next nonce is re-read per window so the local counter self-heals
 * after each window settles.
 */
export async function submitIndividual(
  api: ApiPromise,
  signer: KeyringPair,
  targets: Outstanding[],
  opts: SubmitOptions = {}
): Promise<SettleResult[]> {
  const window = opts.window ?? 50;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const results: SettleResult[] = [];

  for (let i = 0; i < targets.length; i += window) {
    const chunk = targets.slice(i, i + window);
    const base = (await api.rpc.system.accountNextIndex(signer.address)).toNumber();
    const batch = await Promise.all(
      chunk.map((t, j) => send(api, signer, t.target, base + j, timeoutMs))
    );
    results.push(...batch);
    opts.onProgress?.(results.length, targets.length, batch);
  }
  return results;
}
