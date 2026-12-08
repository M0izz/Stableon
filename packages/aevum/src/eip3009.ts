import type { Address, Hex } from "viem";
import { tusd8Domain } from "./contracts";

/** EIP-712 types for the message a backer or payer signs for ProofCrowd EIP-3009 settlement. */
export const receiveWithAuthorizationTypes = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export interface VaultAuthorization {
  from: Address;
  /** Must be the ProofCrowdVault contract. */
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  /** Must match `ProofCrowdVault.authorizationNonce(...)` or service order nonce. */
  nonce: Hex;
}

/**
 * Typed data for `signTypedData` (viem / wagmi). Pass the result straight to the wallet.
 */
export function vaultAuthorizationTypedData(chainId: number, token: Address, message: VaultAuthorization) {
  return {
    domain: tusd8Domain(chainId, token),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization" as const,
    message,
  };
}

/** A signature window that is valid at once (validAfter = 0, so clock drift can't reject it) and lasts `seconds`. */
export function authorizationWindow(seconds = 600, nowMs = Date.now()) {
  const now = BigInt(Math.floor(nowMs / 1000));
  return { validAfter: 0n, validBefore: now + BigInt(seconds) };
}
