# crowdloan-tools
Tools to aid the crowdloan contribution generation and claiming

## Tools

- [`contribution_getter`](./contribution_getter) — retrieve crowdloan contributions from a parachain's child-trie.
- [`contribution_inserter`](./contribution_inserter) — insert crowdloan contribution data on chain.
- [`rewards_migration`](./rewards_migration) — permissionlessly settle every outstanding crowdloan reward via `crowdloanRewards.completeUnclaimedRewards`, ahead of the pallet's removal.
