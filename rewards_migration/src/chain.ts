import type { ApiPromise } from "@polkadot/api";
import type { SubmittableExtrinsic } from "@polkadot/api/types";
import type { StorageKey } from "@polkadot/types";
import type { Codec } from "@polkadot/types/types";
import type { GenericEvent } from "@polkadot/types";

/**
 * Typed boundary over the dynamically-typed polkadot-js API.
 *
 * `crowdloanRewards` is moonbeam-specific and `completeUnclaimedRewards` is not
 * yet in any published type augmentation, so the unavoidable casts all live here
 * (rather than scattered through the codebase), exposing a small, well-typed
 * surface to the rest of the script.
 */

interface RewardInfoCodec extends Codec {
  totalReward: { toBigInt(): bigint };
  claimedReward: { toBigInt(): bigint };
}

interface OptionLike extends Codec {
  isSome: boolean;
  unwrap(): Codec;
}

function isOption(value: Codec): value is OptionLike {
  return typeof (value as Partial<OptionLike>).isSome === "boolean";
}

/** Whether the runtime exposes the storage this migration reads. */
export function hasAccountsPayable(api: ApiPromise): boolean {
  // biome-ignore lint/suspicious/noExplicitAny: dynamic pallet lookup
  return Boolean((api.query as any).crowdloanRewards?.accountsPayable);
}

/** Whether the runtime exposes the (post-release) settlement extrinsic. */
export function hasCompleteExtrinsic(api: ApiPromise): boolean {
  // biome-ignore lint/suspicious/noExplicitAny: dynamic pallet lookup
  return Boolean((api.tx as any).crowdloanRewards?.completeUnclaimedRewards);
}

/** Build `crowdloanRewards.completeUnclaimedRewards(target)`. */
export function completeUnclaimedRewards(
  api: ApiPromise,
  target: string
): SubmittableExtrinsic<"promise"> {
  // biome-ignore lint/suspicious/noExplicitAny: extrinsic not in published types yet
  return (api.tx as any).crowdloanRewards.completeUnclaimedRewards(target);
}

/** One page of `crowdloanRewards.accountsPayable` entries. */
export async function accountsPayablePage(
  api: ApiPromise,
  pageSize: number,
  startKey?: string
): Promise<[StorageKey, Codec][]> {
  // biome-ignore lint/suspicious/noExplicitAny: dynamic storage access
  return (api.query as any).crowdloanRewards.accountsPayable.entriesPaged({
    args: [],
    pageSize,
    startKey,
  });
}

/**
 * Normalise an `accountsPayable` value (which may arrive as the bare struct or
 * an `Option<struct>`) into `{ total, claimed }`, or null if unusable.
 */
export function readRewardInfo(value: Codec): { total: bigint; claimed: bigint } | null {
  const info = isOption(value) ? (value.isSome ? value.unwrap() : null) : value;
  if (!info) return null;
  const reward = info as RewardInfoCodec;
  if (!reward.totalReward || !reward.claimedReward) return null;
  return { total: reward.totalReward.toBigInt(), claimed: reward.claimedReward.toBigInt() };
}

/** Amount from a `crowdloanRewards.RewardsPaid` event, or null if it isn't one. */
export function rewardsPaidAmount(api: ApiPromise, event: GenericEvent): bigint | null {
  // biome-ignore lint/suspicious/noExplicitAny: dynamic event lookup
  const variant = (api.events as any).crowdloanRewards?.RewardsPaid;
  if (!variant?.is(event)) return null;
  return (event.data[1] as unknown as { toBigInt(): bigint }).toBigInt();
}

/** Free balance of an account, in plancks. */
export async function freeBalance(api: ApiPromise, address: string): Promise<bigint> {
  // biome-ignore lint/suspicious/noExplicitAny: substrate augmentation not imported
  const account = (await (api.query as any).system.account(address)) as {
    data: { free: { toBigInt(): bigint } };
  };
  return account.data.free.toBigInt();
}
