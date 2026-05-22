# Rewards-migration

A one-shot operational tool that permissionlessly settles **every outstanding
crowdloan reward** on a Moonbeam-family chain by calling
`crowdloanRewards.completeUnclaimedRewards(target)` for each account that still
has an unclaimed balance.

This is the companion to the lazy-migration extrinsic added in
[moonbeam-foundation/moonbeam#3756](https://github.com/moonbeam-foundation/moonbeam/pull/3756):
once that extrinsic is released, run this to drain the remaining
`AccountsPayable` entries ahead of the pallet's full removal.

## How it works

1. Connects to the chain and enumerates the entire
   `crowdloanRewards.accountsPayable` map.
2. Keeps every entry where `total_reward - claimed_reward > 0`.
3. Submits `completeUnclaimedRewards(target)` for each as its own extrinsic,
   which is `Pays::No` (free) on success. Transactions are pipelined in windows
   of concurrent submissions.

Settling **removes** the entry from storage, so the scan is the source of truth:
re-running after a partial pass automatically skips everything already drained.
No external checkpoint file is needed; the run is idempotent.

## Requirements

- [Bun](https://bun.sh) (developed against 1.2.x)
- For `--execute`: an Ethereum-style (ECDSA / H160) account with a small balance.
  `completeUnclaimedRewards` is `Pays::No` on success, but the
  transaction-payment pre-check still reserves the inclusion fee before
  refunding it, so the signer must be fundable. **Failed** calls pay fees.

## Install dependencies

From this directory:

```bash
bun install
cp .env.example .env   # then set SIGNER_PRIVATE_KEY (only needed for --execute)
```

## Run

Dry run (default — scans and reports, sends nothing; works even before the
extrinsic is released):

```bash
bun run settle-rewards -- --network moonbeam
```

Execute (free settlements, one extrinsic per target):

```bash
SIGNER_PRIVATE_KEY=0x... bun run settle-rewards -- --network moonbeam --execute
```

Trial against a few accounts first:

```bash
SIGNER_PRIVATE_KEY=0x... bun run settle-rewards -- \
  --network moonbase --execute --limit 5
```

### Options

| Flag | Default | Meaning |
| --- | --- | --- |
| `--network <name>` | `moonbeam` | `moonbeam` \| `moonriver` \| `moonbase` (preset endpoint) |
| `--endpoint <wss>` | — | Override the preset endpoint |
| `--window <n>` | `50` | Concurrent in-flight txs |
| `--page-size <n>` | `1000` | `AccountsPayable` keys fetched per scan page (lower it if a forked/proxied RPC rate-limits the scan) |
| `--limit <n>` | — | Process at most N targets (largest first) — for a trial run |
| `--execute` | off | Actually submit. Without it, dry run only |
| `--help` | | Show help |

### Submission

One `completeUnclaimedRewards` per target. Each success is `Pays::No` (free);
the tool pipelines `--window` transactions at a time and re-reads the on-chain
nonce per window so the local counter self-heals after each window settles.

## Output

Live per-transaction progress, a final summary (settled / failed counts, total
drained, any failures with decoded errors), and a
`report-<network>-<timestamp>.json` artifact with the full per-result detail.

## Safety notes

- Default is a **dry run**; you must pass `--execute` to send anything.
- Start with `--limit` and/or `--network moonbase` to rehearse.
- The tool never logs or persists `SIGNER_PRIVATE_KEY`.
