import { Keyring } from "@polkadot/keyring";
import { isHex } from "@polkadot/util";
import type { KeyringPair } from "@polkadot/keyring/types";

/**
 * Build the submitting account from a raw Ethereum-style (ECDSA) private key in
 * SIGNER_PRIVATE_KEY. Moonbeam/Moonriver/Moonbase use H160 accounts, so the
 * keyring type is "ethereum".
 */
export function loadSigner(): KeyringPair {
  const pk = process.env.SIGNER_PRIVATE_KEY?.trim();
  if (!pk) {
    throw new Error("SIGNER_PRIVATE_KEY is not set (required with --execute). See .env.example.");
  }
  if (!isHex(pk) || pk.length !== 66) {
    throw new Error("SIGNER_PRIVATE_KEY must be a 0x-prefixed 32-byte hex string.");
  }
  const keyring = new Keyring({ type: "ethereum" });
  return keyring.addFromUri(pk);
}
