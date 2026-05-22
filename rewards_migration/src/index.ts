import { ApiPromise, WsProvider } from "@polkadot/api";
import { parseArgs } from "node:util";
import { writeFileSync } from "node:fs";
import { NETWORKS, isNetworkName, type NetworkName } from "./networks.ts";
import { scanOutstanding } from "./scan.ts";
import { submitIndividual, type SettleResult } from "./submit.ts";
import { hasAccountsPayable, hasCompleteExtrinsic, freeBalance } from "./chain.ts";
import { loadSigner } from "./signer.ts";

const HELP = `
crowdloan-rewards-migration — settle every outstanding crowdloan reward via
crowdloanRewards.completeUnclaimedRewards, ahead of the pallet's removal.

Each settlement is sent as its own extrinsic, which is Pays::No (free) on success.

Usage: bun run src/index.ts [options]

Options:
  --network <name>     moonbeam | moonriver | moonbase   (default: moonbeam)
  --endpoint <wss>     override the preset endpoint
  --window <n>         concurrent in-flight txs           (default: 50)
  --page-size <n>      AccountsPayable keys fetched per scan page (default: 1000)
                         lower it if a forked/proxied RPC rate-limits the scan
  --limit <n>          process at most N targets (largest first) — handy for a trial
  --execute            actually submit; without it the tool only scans (dry run)
  --help

Env:
  SIGNER_PRIVATE_KEY   0x-prefixed Ethereum-style key (required with --execute)
`;

function fmt(raw: bigint, decimals: number, token: string): string {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${v / base}${frac ? `.${frac}` : ""} ${token}`;
}

function parseIntOpt(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer`);
  return n;
}

async function main() {
  const { values } = parseArgs({
    options: {
      network: { type: "string", default: "moonbeam" },
      endpoint: { type: "string" },
      window: { type: "string", default: "50" },
      "page-size": { type: "string", default: "1000" },
      limit: { type: "string" },
      execute: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(HELP);
    return;
  }

  const networkName = values.network as string;
  if (!isNetworkName(networkName)) {
    throw new Error(`--network must be one of: moonbeam, moonriver, moonbase (got "${networkName}")`);
  }
  const window = parseIntOpt(values.window, "window") ?? 50;
  const pageSize = parseIntOpt(values["page-size"], "page-size") ?? 1000;
  const limit = parseIntOpt(values.limit, "limit");
  const network = NETWORKS[networkName as NetworkName];
  const endpoint = values.endpoint ?? network.endpoint;

  console.log(`Connecting to ${network.name} at ${endpoint} ...`);
  const provider = new WsProvider(endpoint);
  const api = await ApiPromise.create({ provider, noInitWarn: true });

  try {
    const chain = await api.rpc.system.chain();
    const specVersion = api.runtimeVersion.specVersion.toString();
    const decimals = api.registry.chainDecimals[0] ?? 18;
    const token = api.registry.chainTokens[0] ?? network.token;
    console.log(`Connected: ${chain.toString()} (spec ${specVersion}, ${token}/${decimals}dp)\n`);

    if (!hasAccountsPayable(api)) {
      throw new Error("This runtime has no crowdloanRewards.accountsPayable storage.");
    }
    const canExecute = hasCompleteExtrinsic(api);
    if (!canExecute) {
      console.log(
        "Note: crowdloanRewards.completeUnclaimedRewards is not present on this runtime yet — " +
          "scan/dry-run still works, but --execute will refuse until it is released.\n"
      );
    }

    console.log("Scanning crowdloanRewards.accountsPayable for outstanding rewards ...");
    let targets = await scanOutstanding(api, {
      pageSize,
      onProgress: (scanned, found) =>
        process.stdout.write(`\r  scanned ${scanned} entries, ${found} outstanding`),
    });
    process.stdout.write("\n");

    targets.sort((a, b) => (b.outstanding > a.outstanding ? 1 : -1));
    const totalOutstanding = targets.reduce((s, t) => s + t.outstanding, 0n);
    console.log(
      `\nFound ${targets.length} account(s) with outstanding rewards, totalling ${fmt(totalOutstanding, decimals, token)}.`
    );
    if (targets.length > 0) {
      console.log("Largest:");
      for (const t of targets.slice(0, 5)) {
        console.log(`  ${t.target}  ${fmt(t.outstanding, decimals, token)}`);
      }
      if (targets.length > 5) console.log(`  ... and ${targets.length - 5} more`);
    }

    if (limit !== undefined && limit < targets.length) {
      targets = targets.slice(0, limit);
      console.log(`\n--limit ${limit}: processing only the ${targets.length} largest.`);
    }

    if (targets.length === 0) {
      console.log("\nNothing to settle. Done.");
      return;
    }

    if (!values.execute) {
      console.log("\nDRY RUN — no transactions sent.");
      console.log("Re-run with --execute (and SIGNER_PRIVATE_KEY set) to settle.");
      return;
    }

    if (!canExecute) {
      throw new Error(
        "Cannot --execute: crowdloanRewards.completeUnclaimedRewards is not on this runtime yet."
      );
    }

    const signer = loadSigner();
    const balance = await freeBalance(api, signer.address);
    console.log(`\nSigner: ${signer.address}  (free balance ${fmt(balance, decimals, token)})`);
    console.log(`EXECUTING against ${network.name}: settling ${targets.length} account(s).\n`);

    const onProgress = (done: number, total: number, latest: SettleResult[]) => {
      for (const r of latest) {
        const tag = r.ok ? "ok " : "ERR";
        const extra = r.error ? ` — ${r.error}` : ` — ${fmt(r.drained, decimals, token)}`;
        console.log(`  [${done}/${total}] ${tag} ${r.target}${extra}`);
      }
    };

    const results = await submitIndividual(api, signer, targets, { window, onProgress });

    const ok = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    const drained = results.reduce((s, r) => s + r.drained, 0n);

    console.log(`\n===== Summary (${network.name}) =====`);
    console.log(`  settled:       ${ok.length} / ${targets.length}`);
    console.log(`  failed:        ${failed.length}`);
    console.log(`  total drained: ${fmt(drained, decimals, token)}`);
    if (failed.length) {
      console.log("  failures:");
      for (const r of failed) console.log(`    ${r.target} — ${r.error}`);
    }

    const reportPath = `report-${network.name}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    writeFileSync(
      reportPath,
      JSON.stringify(
        { network: network.name, when: new Date().toISOString(), targets: targets.length, results },
        (_k, v) => (typeof v === "bigint" ? v.toString() : v),
        2
      )
    );
    console.log(`\nReport written to ${reportPath}`);

    if (failed.length > 0) process.exitCode = 1;
  } finally {
    await api.disconnect();
  }
}

main().catch((err) => {
  console.error(`\nError: ${err?.message ?? err}`);
  process.exit(1);
});
